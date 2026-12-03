#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""profile_fusion.py —— fusion 引擎热点剖析（先 profiling 再动手，别猜）。

两种口径：
  --mode depth   固定深度确定性模式（FUSION_FIXED_DEPTH=N），纯主搜索热点，
                 同局面可复现，用于优化前后同口径对比；
  --mode time    真实时间预算模式（budget_ms），完整决策管线（含 find_kill），
                 看每手实际耗时分布。

局面集：确定性种子生成的布局期 / 中盘 / 战术局面（含活三冲四），共 8 个，
优化前后用同一局面集对比。输出 cProfile 前 30 热点 + 每局面耗时/节点数。

用法：
  python scripts/profile_fusion.py --mode depth --depth 6
  python scripts/profile_fusion.py --mode time --budget 800
  python scripts/profile_fusion.py --mode depth --depth 6 --json logs/prof_before.json
"""
import argparse
import cProfile
import io
import json
import os
import pstats
import random
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
for _p in (HERE, REPO):
    if _p not in sys.path:
        sys.path.insert(0, _p)


def build_positions():
    """8 个确定性局面：4 个随机中心布局（8~20 子）+ 4 个手工战术局面。"""
    from fusionlib.board import new_board, board_from_moves
    positions = []
    # 随机布局：中心 7x7 交替撒子（种子固定，可复现）
    for seed, n in ((11, 8), (23, 12), (37, 16), (51, 20)):
        rng = random.Random(seed)
        occ = {(7, 7)}
        moves = [(7, 7)]
        center = [(r, c) for r in range(4, 11) for c in range(4, 11)]
        while len(moves) < n:
            cand = [p for p in center if p not in occ]
            p = rng.choice(cand)
            occ.add(p)
            moves.append(p)
        positions.append(("rand%d_%d子" % (seed, n), [list(p) for p in moves]))
    # 战术局面：黑活三 + 白冲四（轮黑）；黑双三雏形；黑冲四连杀线；中盘缠斗
    tactical = [
        ("黑活三白冲四", [(7, 7), (7, 8), (8, 7), (6, 8), (9, 7), (5, 8), (10, 10), (4, 8)]),
        ("黑双三雏形", [(7, 7), (8, 8), (7, 8), (8, 6), (6, 7), (9, 9), (8, 9), (6, 6)]),
        ("黑冲四连杀", [(7, 7), (7, 8), (8, 7), (8, 8), (9, 7), (9, 8), (10, 7), (6, 6), (11, 7), (5, 5)]),
        ("中盘缠斗", [(7, 7), (8, 8), (8, 7), (7, 8), (6, 6), (9, 9), (6, 8), (8, 6),
                      (5, 9), (9, 5), (10, 4), (6, 9), (7, 9), (7, 5), (10, 8), (4, 10)]),
    ]
    for name, mv in tactical:
        positions.append((name, [list(p) for p in mv]))
    return positions


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["depth", "time"], default="depth")
    ap.add_argument("--depth", type=int, default=6)
    ap.add_argument("--budget", type=int, default=800)
    ap.add_argument("--json", default=None, help="把每局面耗时/节点/着法写入 JSON（前后对比用）")
    args = ap.parse_args()

    if args.mode == "depth":
        os.environ["FUSION_FIXED_DEPTH"] = str(args.depth)
        os.environ.pop("FUSION_NODE_LIMIT", None)
    else:
        os.environ.pop("FUSION_FIXED_DEPTH", None)
        os.environ.pop("FUSION_NODE_LIMIT", None)

    from fusionlib import engine
    from fusionlib.board import board_from_moves, side_to_move

    positions = build_positions()
    results = []

    def run_all():
        for name, mv in positions:
            engine.reset_search_cache()
            b = board_from_moves(mv)
            me = side_to_move(len(mv))
            t0 = time.time()
            out = engine.choose_move(b, me, budget_ms=args.budget, forbid=0,
                                     history=mv, want_report=True)
            ms = (time.time() - t0) * 1000.0
            results.append({"name": name, "plies": len(mv), "ms": round(ms, 1),
                            "move": [out["r"], out["c"]], "reason": out["reason"],
                            "nodes": out.get("nodes", 0), "depth": out.get("depth", 0)})
            print("  %-14s %2d子  %8.1fms  d=%-2s nodes=%-8s -> (%d,%d) %s"
                  % (name, len(mv), ms, out.get("depth", "-"), out.get("nodes", "-"),
                     out["r"], out["c"], out["reason"]), flush=True)

    pr = cProfile.Profile()
    print("=== fusion %s 剖析 mode=%s depth=%s budget=%d ==="
          % (engine.ENGINE_VERSION, args.mode, args.depth if args.mode == "depth" else "-", args.budget))
    pr.enable()
    run_all()
    pr.disable()

    s = io.StringIO()
    ps = pstats.Stats(pr, stream=s).sort_stats("tottime")
    ps.print_stats(30)
    print(s.getvalue())
    s2 = io.StringIO()
    pstats.Stats(pr, stream=s2).sort_stats("cumulative").print_stats(20)
    print(s2.getvalue())

    total = sum(r["ms"] for r in results)
    print("总耗时 %.1fms（8 局面）" % total)
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump({"version": engine.ENGINE_VERSION, "mode": args.mode,
                       "depth": args.depth, "budget": args.budget,
                       "total_ms": round(total, 1), "positions": results}, f,
                      ensure_ascii=False, indent=2)
        print("已写入 " + args.json)


if __name__ == "__main__":
    main()