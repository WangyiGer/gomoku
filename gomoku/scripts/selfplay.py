# -*- coding: utf-8 -*-
"""自对弈数据收集：fusion vs fusion，收集棋谱 + 评估值 + 胜负，供参数自调优（Phase 5）。

用法：
    python scripts/selfplay.py --games 50 --budget 2000 --output selfplay_data.json
    python scripts/selfplay.py --games 10 --budget 500 --verbose    # 快速验证

输出 JSON 结构：
    {
      "meta": {"games": N, "budget_ms": X, "date": "...", "engine": "fusion-2.0"},
      "games": [
        {"winner": "black"|"white"|"draw", "moves": [[r,c],...], "evals": [...], "time_ms": [...], "moves_count": N}
      ],
      "stats": {"black_wins": X, "white_wins": Y, "draws": Z, "avg_moves": F, "avg_time_ms": F}
    }

Phase 5 调参流程：
    1. 运行本脚本收集数据 -> selfplay_data.json
    2. 用 scripts/tune_params.py 分析并调整参数
    3. 重新收集数据验证改善
"""
import argparse
import json
import os
import random
import sys
import time

# 确保 fusionlib 在 path 中
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fusionlib.board import (SIZE, EMPTY, BLACK, WHITE, new_board,
                             board_from_moves, side_to_move, check_win_at,
                             board_full, stone_count)
from fusionlib.evaluate import evaluate_for, count_shapes
from fusionlib.engine import fusion_move, ENGINE_VERSION
from fusionlib import openings

MAX_MOVES = 200   # 安全上限，防止无限循环


def opening_prefix(rng, open_plies):
    """黑第 1 手固定天元；其后 open_plies-1 手在中心 5×5（坐标 5..9）内随机。"""
    moves = [[7, 7]]
    while len(moves) < open_plies:
        r = rng.randint(5, 9)
        c = rng.randint(5, 9)
        if [r, c] not in moves:
            moves.append([r, c])
    return moves


def run_one_game(budget_ms, forbid=0, verbose=False, open_plies=0):
    """跑一局自对弈，返回 {winner, moves, evals, time_ms, moves_count}。"""
    rng = random.Random()
    moves = opening_prefix(rng, open_plies) if open_plies > 0 else []
    evals = []
    time_ms = []
    winner = "draw"

    for _ in range(MAX_MOVES - len(moves)):
        me = side_to_move(len(moves))
        t0 = time.time()
        result = fusion_move(moves, forbid=forbid, budget_ms=budget_ms,
                             report=True)
        t1 = time.time()
        r, c = result["r"], result["c"]
        moves.append([r, c])

        # 记录评估值（己方视角）
        board = board_from_moves(moves)
        evals.append(evaluate_for(board, me))

        # 记录耗时
        time_ms.append(round((t1 - t0) * 1000, 1))

        # 检查胜负
        win = check_win_at(board, r, c)
        if win:
            winner = "black" if win == BLACK else "white"
            break

        if board_full(board):
            winner = "draw"
            break

    return {
        "winner": winner,
        "moves": moves,
        "evals": evals,
        "time_ms": time_ms,
        "moves_count": len(moves),
    }


def main():
    parser = argparse.ArgumentParser(description="自对弈数据收集（Phase 5 参数自调优）")
    parser.add_argument("--games", type=int, default=20, help="对局数（默认 20）")
    parser.add_argument("--budget", type=int, default=2000, help="每手预算 ms（默认 2000）")
    parser.add_argument("--forbid", type=int, default=0, help="0=无禁手 1=有禁手（默认 0）")
    parser.add_argument("--output", type=str, default="selfplay_data.json", help="输出文件")
    parser.add_argument("--verbose", action="store_true", help="打印每局详情")
    parser.add_argument("--open-plies", type=int, default=0, help="随机开局手数（0=无，建议 4-6）")
    parser.add_argument("--seed", type=int, default=None, help="随机种子（可复现）")
    args = parser.parse_args()

    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), args.output)

    print(f"=== 自对弈数据收集 ===")
    print(f"引擎: {ENGINE_VERSION}  |  对局: {args.games}  |  预算: {args.budget}ms  |  禁手: {'有' if args.forbid else '无'}")
    print(f"输出: {out_path}")
    print()

    games = []
    start = time.time()

    for i in range(args.games):
        game = run_one_game(args.budget, args.forbid, args.verbose, args.open_plies)
        games.append(game)
        elapsed = time.time() - start
        rate = elapsed / (i + 1)
        remain = rate * (args.games - i - 1)
        print(f"  局 {i+1:3d}/{args.games}  胜方: {game['winner']:5s}  "
              f"手数: {game['moves_count']:3d}  均耗: {game['time_ms'][-1] if game['time_ms'] else 0:.0f}ms  "
              f"[{elapsed:.0f}s / 余 {remain:.0f}s]")

    total_time = time.time() - start

    # 统计
    bw = sum(1 for g in games if g["winner"] == "black")
    ww = sum(1 for g in games if g["winner"] == "white")
    dr = sum(1 for g in games if g["winner"] == "draw")
    avg_moves = sum(g["moves_count"] for g in games) / len(games) if games else 0
    avg_time = sum(sum(g["time_ms"]) / max(len(g["time_ms"]), 1) for g in games) / len(games) if games else 0

    stats = {
        "black_wins": bw,
        "white_wins": ww,
        "draws": dr,
        "avg_moves": round(avg_moves, 1),
        "avg_time_ms": round(avg_time, 0),
    }

    data = {
        "meta": {
            "games": args.games,
            "budget_ms": args.budget,
            "forbid": args.forbid,
            "date": time.strftime("%Y-%m-%d %H:%M:%S"),
            "engine": ENGINE_VERSION,
            "seed": args.seed,
        },
        "games": games,
        "stats": stats,
    }

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    print()
    print(f"=== 结果 ===")
    print(f"  黑胜: {bw}  白胜: {ww}  和棋: {dr}")
    print(f"  平均手数: {avg_moves:.1f}  平均单局耗时: {avg_time:.0f}ms")
    print(f"  总耗时: {total_time:.1f}s")
    print(f"  数据已写入: {out_path}")
    print(f"  -> 下一步: python scripts/tune_params.py --input {args.output}")


if __name__ == "__main__":
    main()
