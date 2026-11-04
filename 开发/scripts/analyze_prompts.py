# -*- coding: utf-8 -*-
"""analyze_prompts.py — 按提示词版本统计 AI 对战战绩，辅助大模型提示词 A/B 调优。

用法：
    python analyze_prompts.py            # 读 gomoku/gomoku_games.db
    python analyze_prompts.py <db路径>   # 指定数据库

输出：
    1) 每个 prompt_version 下大模型(dsp)的总战绩与胜率、疑似掉线/异常局；
    2) 按 (版本, 黑方, 白方) 的明细表（局数/黑胜/白胜/和/平均手数）。
只统计 deleted=0 的有效对局。
"""
import os
import sqlite3
import sys
from collections import defaultdict

# Windows 控制台默认 GBK，强制 UTF-8 避免中文乱码
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

BASE = os.path.dirname(os.path.abspath(__file__))
# 脚本位于 gomoku/scripts/，数据库在 gomoku/ 上一级
DB_PATH = os.path.join(BASE, "..", "gomoku_games.db")


def load(db_path):
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT prompt_version, black_ai, white_ai, result, winner, total "
        "FROM games WHERE deleted=0"
    ).fetchall()
    conn.close()
    return rows


def summarize(rows):
    # 明细：按 (版本, 黑方, 白方) 分组
    detail = defaultdict(lambda: {"games": 0, "black_win": 0, "white_win": 0,
                                  "draw": 0, "moves_sum": 0})
    # 大模型视角：每个版本里含 dsp 的对局战绩
    dsp = defaultdict(lambda: {"games": 0, "win": 0, "lose": 0, "draw": 0, "abort": 0})

    for r in rows:
        pv = r["prompt_version"] or "?"
        ba = r["black_ai"] or "?"
        wa = r["white_ai"] or "?"
        total = r["total"] or 0
        winner = r["winner"] or 0

        s = detail[(pv, ba, wa)]
        s["games"] += 1
        s["moves_sum"] += total
        if winner == 1:
            s["black_win"] += 1
        elif winner == 2:
            s["white_win"] += 1
        else:
            s["draw"] += 1

        if "dsp" not in (ba, wa):
            continue
        d = dsp[pv]
        d["games"] += 1
        dsp_side = 1 if ba == "dsp" else 2   # 大模型执黑=1 / 执白=2
        if winner == 0:
            d["draw"] += 1
        elif winner == dsp_side:
            d["win"] += 1
        else:
            d["lose"] += 1
        # 疑似异常：极短局且大模型判负（掉线/连续非法落点）
        if total <= 3 and winner not in (0, dsp_side):
            d["abort"] += 1
    return detail, dsp


def render(rows, detail, dsp):
    print("=" * 72)
    print("大模型提示词版本战绩对比（deleted 已过滤，共 %d 局）" % len(rows))
    print("=" * 72)
    if not rows:
        print("暂无对局数据。")
        return

    print("\n【各版本 · 大模型(dsp)总战绩】")
    print("  %-22s %6s %6s %6s %6s %7s %7s" %
          ("prompt_version", "局数", "胜", "负", "和", "胜率", "掉线局"))
    for pv in sorted(dsp):
        s = dsp[pv]
        rate = s["win"] * 100.0 / s["games"] if s["games"] else 0.0
        print("  %-22s %6d %6d %6d %6d %6.0f%% %7d" %
              (pv, s["games"], s["win"], s["lose"], s["draw"], rate, s["abort"]))

    print("\n【明细 · 按 (版本, 黑方, 白方)】")
    print("  %-22s %-10s %-10s %6s %6s %6s %6s %8s" %
          ("prompt_version", "黑方", "白方", "局数", "黑胜", "白胜", "和", "平均手"))
    for (pv, ba, wa) in sorted(detail):
        s = detail[(pv, ba, wa)]
        avg = s["moves_sum"] * 1.0 / s["games"] if s["games"] else 0.0
        print("  %-22s %-10s %-10s %6d %6d %6d %6d %8.1f" %
              (pv, ba, wa, s["games"], s["black_win"], s["white_win"], s["draw"], avg))
    print("\n" + "=" * 72)


def main():
    db = sys.argv[1] if len(sys.argv) > 1 else DB_PATH
    if not os.path.isfile(db):
        print("数据库不存在：%s" % db)
        sys.exit(1)
    rows = load(db)
    detail, dsp = summarize(rows)
    render(rows, detail, dsp)


if __name__ == "__main__":
    main()
