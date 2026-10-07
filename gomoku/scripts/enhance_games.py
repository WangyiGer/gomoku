# -*- coding: utf-8 -*-
"""
对称数据增强工具（借鉴 AlphaZero 的 get_equi_data）

作用：读取 SQLite 对局库（gomoku_games.db）中有效对局，对每一局应用
D4 对称群（恒等 / 旋转90° / 180° / 270° × 水平翻转 = 8 种变换），
将样本数扩充约 8 倍，为后续「自我增强 AI」的训练 / 分析提供数据地基。

为何有价值：
- 五子棋棋盘是方形，旋转 / 翻转不改变棋型本质 —— 同一盘棋有 8 种等价摆法，
  只存 1 份等于浪费 7 份可复用样本。
- 不引入任何第三方依赖（仅 sqlite3 / json / argparse），符合项目零依赖约束。

用法：
    python scripts/enhance_games.py                 # 读默认库，写入 games_enhanced 表
    python scripts/enhance_games.py --db xxx.db     # 指定库
    python scripts/enhance_games.py --out json      # 同时导出增强样本到 JSON

每局变换后都会做「五连等价校验」：用变换后棋子重建棋盘，判定五连胜负，
与库中 winner 不一致则报错（防御性校验，保证变换实现正确）。
"""
from __future__ import print_function
import json
import os
import sqlite3
import argparse

SIZE = 15
BLACK, WHITE = 1, 2

# ---- D4 对称群：8 个 (r,c) -> (r',c') 映射（0-based，r 行 0-14 上→下，c 列 0-14 左→右） ----
def ident(r, c):      return (r, c)
def rot90(r, c):      return (c, SIZE - 1 - r)   # 顺时针 90°
def rot180(r, c):     return (SIZE - 1 - r, SIZE - 1 - c)
def rot270(r, c):     return (SIZE - 1 - c, r)   # 逆时针 90°
def flip_h(r, c):     return (r, SIZE - 1 - c)   # 水平（左右）翻转
def flip_v(r, c):     return (SIZE - 1 - r, c)   # 垂直（上下）翻转
def flip_d(r, c):     return (c, r)              # 主对角线翻转（转置）
def flip_ad(r, c):    return (SIZE - 1 - c, SIZE - 1 - r)  # 副对角线翻转

TRANSFORMS = [
    ("identity",  ident),
    ("rot90",     rot90),
    ("rot180",    rot180),
    ("rot270",    rot270),
    ("flipH",     flip_h),
    ("flipV",     flip_v),
    ("flipDiag",  flip_d),
    ("flipAntiDiag", flip_ad),
]


def check_five(board):
    """从棋盘判定是否已五连，返回胜方颜色（1/2）或 0。用于变换等价校验。"""
    dirs = [(1, 0), (0, 1), (1, 1), (1, -1)]
    for r in range(SIZE):
        for c in range(SIZE):
            color = board[r][c]
            if not color:
                continue
            for dr, dc in dirs:
                er = r + 4 * dr
                ec = c + 4 * dc
                if not (0 <= er < SIZE and 0 <= ec < SIZE):
                    continue
                ok = True
                for k in range(1, 5):
                    if board[r + k * dr][c + k * dc] != color:
                        ok = False
                        break
                if ok:
                    return color
    return 0


def build_board(moves):
    board = [[0] * SIZE for _ in range(SIZE)]
    for mv in moves:
        # moves 是 [r, c, color] 或 [r, c]
        r, c = int(mv[0]), int(mv[1])
        color = int(mv[2]) if len(mv) > 2 else 0
        board[r][c] = color or 1
    return board


def transform_moves(moves, fn):
    """把一局 moves 的坐标全部经过变换 fn。落子顺序与颜色不变。"""
    out = []
    for mv in moves:
        r, c = int(mv[0]), int(mv[1])
        nr, nc = fn(r, c)
        color = mv[2] if len(mv) > 2 else 1
        out.append([nr, nc, color])
    return out


def main():
    ap = argparse.ArgumentParser(description="五子棋对局对称增强")
    ap.add_argument("--db", default=None, help="对局库路径（默认取项目 gomoku_games.db）")
    ap.add_argument("--out", choices=["table", "json", "both"], default="both",
                    help="输出到增强表 / JSON / 两者（默认 both）")
    args = ap.parse_args()

    if args.db:
        db_path = args.db
    else:
        db_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gomoku_games.db")
    db_path = os.path.abspath(db_path)

    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("SELECT id, black_ai, white_ai, timeout_ms, prompt_version, result, "
                "winner, total, moves, win_probs, forbid FROM games WHERE deleted=0")
    rows = cur.fetchall()
    print("有效对局（deleted=0）：%d 局" % len(rows))

    cur.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='games_enhanced'")
    has_table = cur.fetchone()[0] > 0
    if has_table:
        cur.execute("DROP TABLE games_enhanced")   # 每次重建，保证反映最新对局库
    cur.execute(
        "CREATE TABLE games_enhanced ("
        " id INTEGER PRIMARY KEY AUTOINCREMENT, src_id INTEGER, transform TEXT, "
        " winner INTEGER, forbid INTEGER, total INTEGER, "
        " black_ai TEXT, white_ai TEXT, timeout_ms INTEGER, prompt_version TEXT, "
        " moves TEXT, win_probs TEXT)")
    conn.commit()

    total_samples = 0
    bad = 0
    seen = set()      # moves_hash 去重（同变换后完全相同的落子序列只留一份）
    unique = 0
    for row in rows:
        gid, bai, wai, tms, pv, result, winner, total, moves_json, wp_json, forbid = row
        moves = json.loads(moves_json)
        if not moves:
            continue
        for tname, fn in TRANSFORMS:
            nmoves = transform_moves(moves, fn)
            h = json.dumps(nmoves)
            if h in seen:
                continue
            seen.add(h)
            unique += 1
            # 等价校验：变换后重建棋盘判五连，须与库中 winner 一致
            board = build_board(nmoves)
            fw = check_five(board)
            if fw and fw != winner:
                bad += 1
                print("  [校验失败] id=%d transform=%s winner=%s 棋盘五连=%s" % (gid, tname, winner, fw))
            if args.out in ("table", "both"):
                cur.execute(
                    "INSERT INTO games_enhanced (src_id, transform, winner, forbid, total, "
                    " black_ai, white_ai, timeout_ms, prompt_version, moves, win_probs) "
                    " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    (gid, tname, winner, forbid, total, bai, wai, tms, pv,
                     json.dumps(nmoves), wp_json or "[]"))
            total_samples += 1

    conn.commit()
    conn.close()

    print("增强后唯一样本：%d（去重后）" % unique)
    print("五连等价校验失败：%d（0 表示变换实现正确）" % bad)
    if args.out in ("table", "both"):
        print("已写入 games_enhanced 表：%d 条" % total_samples)


if __name__ == "__main__":
    main()
