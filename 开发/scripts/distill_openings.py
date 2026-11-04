#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""distill_openings.py —— 离线开局蒸馏（#55）。

运行时 fusion 不启动任何 exe；本脚本是**离线**工具：让强引擎（老师，默认 rapfi25）
通过本地代理（http://127.0.0.1:8766）自对弈，记录每局完整着法与胜负，再按旋转对称
归一化，统计黑第 3 手 / 白第 4 手 / 黑第 5 手在各前序下的高频高胜选择，产出可审查的
开局候选，供人工确认后并入 fusionlib/openings.py（替换经自对弈验证偏软的固定定式）。

特点：
- 黑 1 固定天元，白 2 在中心 5×5 随机（--open-plies 2），第 3 手起全部由老师走，
  这样黑 3 / 白 4 / 黑 5 都是“老师在真实多样化前序下的决策”，样本才有蒸馏价值。
- 对称归一：同一开局的 90/180/270° 旋转合并计数（与 openings.py 的旋转反查口径一致）。
- 原始对局逐局追加写入 JSONL，可多次运行累积；脚本本身不改 fusionlib 任何代码。

用法（需代理在跑：pythonw gomoku_llm_server.py）：
  python scripts/distill_openings.py --games 40 --teacher rapfi25 --timeout 1200
  python scripts/distill_openings.py --games 4 --teacher rapfi25   # 小样本验证管线
产出（gomoku/data/）：
  distill_games_<teacher>.jsonl   每局 {moves, winner, forbid, teacher}
  distill_openings_<teacher>.json 黑3/白4/黑5 归一化候选（含样本数与黑胜率）

注意：小样本（<30 局）只用于验证管线，不足以改写定式；建议每类前序至少 20+ 个样本、
总计数百局后，只采纳“样本数足够且黑/白胜率显著占优”的选择，避免把噪声固化进开局库。
"""
import argparse
import json
import os
import random
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, REPO)

from fusionlib.board import BLACK, WHITE, board_from_moves, check_win_at, in_board  # noqa: E402

URL = "http://127.0.0.1:8766/ask_engine"
DATA_DIR = os.path.join(REPO, "data")
SIZE = 15
MAX_PLIES = 120          # 超过判和，防异常对局死循环


def ask(teacher, moves, timeout, forbid):
    body = json.dumps({"moves": moves, "timeout": timeout,
                       "engine": teacher, "forbid": bool(forbid)}).encode("utf-8")
    req = urllib.request.Request(URL, data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout / 1000.0 + 45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def winner_of(moves):
    """根据完整着法判定胜负：返回 BLACK / WHITE / 0（和）。"""
    b = board_from_moves(moves)
    r, c = moves[-1][0], moves[-1][1]
    return check_win_at(b, r, c)   # 内部以落子点颜色统计，返回胜方颜色或 0


def opening_prefix(rng, open_plies):
    """黑 1 固定天元，其后 open_plies-1 手在中心 5×5 随机，返回坐标 [[r,c],...]。"""
    pre = [[SIZE // 2, SIZE // 2]]
    for _ in range(open_plies - 1):
        while True:
            r, c = rng.randint(5, 9), rng.randint(5, 9)
            if [r, c] not in pre:
                pre.append([r, c])
                break
    return pre


def rot(rc, k):
    r, c = rc
    for _ in range(k):
        r, c = c, SIZE - 1 - r     # 顺时针 90°
    return [r, c]


def normalized(moves):
    """返回 0/90/180/270 旋转中字典序最小的着法序列（对称归一的标准表示）。"""
    cands = []
    for k in range(4):
        cands.append(tuple(tuple(rot(rc, k)) for rc in moves))
    return min(cands)


def play_one(teacher, timeout, forbid, open_plies, rng):
    moves = opening_prefix(rng, open_plies)
    illegal = 0
    while len(moves) < MAX_PLIES:
        r = ask(teacher, moves, timeout, forbid)
        if not r.get("ok"):
            illegal += 1
            # 老师异常：在邻域随机合法点兜底，保证对局完整（并记录，便于剔除）
            cand = None
            for rr in range(SIZE):
                for cc in range(SIZE):
                    if [rr, cc] not in moves and abs(rr - 7) <= 5 and abs(cc - 7) <= 5:
                        cand = [rr, cc]
            if cand is None:
                break
            moves.append(cand)
        else:
            moves.append([r["move"]["r"], r["move"]["c"]])
        w = winner_of(moves)
        if w:
            return moves, w, illegal
        if len(moves) >= SIZE * SIZE:
            break
    return moves, 0, illegal


def accumulate(stats, moves, win, open_plies):
    """把一局结果累计进 stats（黑3/白4/黑5，index 2/3/4，须为老师手）。

    和棋局也计入 n（draw+1），避免“只统计分胜负局”导致样本虚高、偏向能早早分出胜负
    的选择；汇总时该方视角得分 = (胜 + 0.5×和) / n。
    """
    if len(moves) < 5 or open_plies > 2:
        return
    for ply in (3, 4, 5):
        idx = ply - 1
        prefix = moves[:idx]
        choice = moves[idx]
        pn = normalized(prefix)
        cn = tuple(rot(choice, _rot_k(prefix, pn)))
        key = json.dumps([list(p) for p in pn])
        bucket = stats[ply].setdefault(key, {})
        rec = bucket.setdefault(json.dumps(list(cn)),
                                {"n": 0, "black_win": 0, "white_win": 0, "draw": 0})
        rec["n"] += 1
        if win == BLACK:
            rec["black_win"] += 1
        elif win == WHITE:
            rec["white_win"] += 1
        else:
            rec["draw"] += 1


def build_summary(stats, teacher, forbid, bw, ww, draw, bad, games):
    summary = {"teacher": teacher, "forbid": forbid, "games": games,
               "black_win": bw, "white_win": ww, "draw": draw, "illegal_games": bad,
               "candidates": {}}
    for ply in (3, 4, 5):
        rows = []
        side = BLACK if ply % 2 == 1 else WHITE
        for prefix, choices in stats[ply].items():
            for choice, rec in choices.items():
                wins = rec["black_win"] if side == BLACK else rec["white_win"]
                rate = (wins + 0.5 * rec["draw"]) / rec["n"] if rec["n"] else 0.0
                rows.append({"prefix": json.loads(prefix), "move": json.loads(choice),
                             "n": rec["n"], "wins": wins, "draw": rec["draw"],
                             "side_win_rate": round(rate, 3)})
        rows.sort(key=lambda x: (x["n"], x["side_win_rate"]), reverse=True)
        summary["candidates"]["ply%d" % ply] = rows[:30]
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--games", type=int, default=40)
    ap.add_argument("--teacher", default="rapfi25")
    ap.add_argument("--timeout", type=int, default=1200, help="每手思考上限 ms")
    ap.add_argument("--forbid", type=int, default=0, help="0 无禁手 / 1 renju")
    ap.add_argument("--open-plies", type=int, default=2)
    ap.add_argument("--seed", type=int, default=20261003)
    ap.add_argument("--replay", default="",
                    help="只离线重算：指定已采集的 JSONL 路径，不调用引擎，直接重新统计")
    args = ap.parse_args()

    os.makedirs(DATA_DIR, exist_ok=True)
    stats = {3: {}, 4: {}, 5: {}}
    bw = ww = draw = bad = 0
    games = 0

    # ---------- 离线重算模式：不调引擎，从累积 JSONL 重新统计 ----------
    if args.replay:
        if not os.path.exists(args.replay):
            raise SystemExit("找不到 JSONL：" + args.replay)
        with open(args.replay, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                rec = json.loads(line)
                moves, win, illegal = rec["moves"], rec["winner"], rec.get("illegal", 0)
                games += 1
                if win == BLACK:
                    bw += 1
                elif win == WHITE:
                    ww += 1
                else:
                    draw += 1
                if illegal:
                    bad += 1
                accumulate(stats, moves, win, args.open_plies)
        out_json = args.replay.replace(".jsonl", "_openings.json")
        teacher = args.teacher
        summary = build_summary(stats, teacher, args.forbid, bw, ww, draw, bad, games)
        with open(out_json, "w", encoding="utf-8") as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)
        print("[replay] %s 共 %d 局 -> %s" % (args.replay, games, out_json))
        print("黑胜 %d / 白胜 %d / 和 %d；含非法手对局 %d" % (bw, ww, draw, bad))
        return

    # ---------- 对弈采集模式 ----------
    jsonl = os.path.join(DATA_DIR, "distill_games_%s.jsonl" % args.teacher)
    out_json = os.path.join(DATA_DIR, "distill_openings_%s.json" % args.teacher)
    rng = random.Random(args.seed)

    with open(jsonl, "a", encoding="utf-8") as jf:
        for g in range(args.games):
            t0 = time.time()
            moves, win, illegal = play_one(args.teacher, args.timeout,
                                           args.forbid, args.open_plies, rng)
            jf.write(json.dumps({"teacher": args.teacher, "forbid": args.forbid,
                                 "moves": moves, "winner": win,
                                 "illegal": illegal}, ensure_ascii=False) + "\n")
            jf.flush()
            games += 1
            if win == BLACK:
                bw += 1
            elif win == WHITE:
                ww += 1
            else:
                draw += 1
            if illegal:
                bad += 1
            accumulate(stats, moves, win, args.open_plies)
            print("局%2d/%d 胜方=%s %2d手 非法%d %5.1fs"
                  % (g + 1, args.games, {BLACK: "黑", WHITE: "白", 0: "和"}[win],
                     len(moves), illegal, time.time() - t0), flush=True)

    summary = build_summary(stats, args.teacher, args.forbid, bw, ww, draw, bad, games)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    print("\n==== 蒸馏汇总（老师=%s, %d 局）====" % (args.teacher, args.games))
    print("黑胜 %d / 白胜 %d / 和 %d；含非法手对局 %d" % (bw, ww, draw, bad))
    print("原始对局：%s" % jsonl)
    print("开局候选：%s" % out_json)
    print("提示：样本不足时勿并入 openings.py；建议每前序 20+ 样本、总计数百局。")


def _rot_k(original_moves, normalized_tuple):
    """找到把 original 变成归一表示所用的旋转次数 k。"""
    for k in range(4):
        cand = tuple(tuple(rot(rc, k)) for rc in original_moves)
        if cand == normalized_tuple:
            return k
    return 0


if __name__ == "__main__":
    main()
