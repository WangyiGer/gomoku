# -*- coding: utf-8 -*-
"""Phase 5：参数自调优 —— 分析自对弈数据，识别弱点并调整评估参数。

用法：
    python scripts/tune_params.py --input selfplay_data.json
    python scripts/tune_params.py --input selfplay_data.json --apply    # 自动应用调整

分析维度：
    1. 胜率分析：黑/白胜比例是否失衡（黑方先手优势过大或过小）
    2. 平均手数：对局是否过长（评估不足导致搜索效率低）或过短（评估过度导致抢杀）
    3. 评估值分布：赢棋局评估值变化趋势、输棋局评估值变化趋势
    4. 威胁转化率：已成型威胁 vs 搜索结果的一致性

调整目标（Phase 1-4 已完成，Phase 5 微调）：
    - evaluate.py: POS_WEIGHTS 中心权重 / mobility 系数
    - patterns.py: 各棋型分值
    - search.py: EXTEND_DEPTH / 置换表大小

输出：
    1. 分析报告（控制台 + JSON）
    2. 建议的调整参数（控制台）
    3. 如加 --apply，自动修改 fusionlib 源文件
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fusionlib.evaluate import evaluate_for, count_shapes, POS_WEIGHTS
from fusionlib.board import SIZE, board_from_moves, EMPTY
from fusionlib.engine import ENGINE_VERSION

HERE = os.path.dirname(os.path.abspath(__file__))


def load_data(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def analyze_wins(games):
    """胜率分析。"""
    bw = sum(1 for g in games if g["winner"] == "black")
    ww = sum(1 for g in games if g["winner"] == "white")
    dr = sum(1 for g in games if g["winner"] == "draw")
    total = len(games)
    return {
        "black_wins": bw, "white_wins": ww, "draws": dr,
        "black_rate": round(bw / total, 3) if total else 0,
        "white_rate": round(ww / total, 3) if total else 0,
        "draw_rate": round(dr / total, 3) if total else 0,
        "total": total,
    }


def analyze_moves(games):
    """手数分析。"""
    counts = [g["moves_count"] for g in games]
    avg = sum(counts) / len(counts) if counts else 0
    mn, mx = min(counts) if counts else 0, max(counts) if counts else 0
    return {
        "avg_moves": round(avg, 1),
        "min_moves": mn, "max_moves": mx,
        "long_games": sum(1 for c in counts if c > 50),
        "short_games": sum(1 for c in counts if c < 25),
    }


def analyze_evals(games):
    """评估值分析：赢/输棋局的评估值变化趋势。"""
    win_evals = []   # 黑胜局中黑方视角的评估值
    lose_evals = []  # 白胜局中黑方视角的评估值
    draw_evals = []
    end_evals = []   # 终局前最后一手的评估值

    for g in games:
        evals = g["evals"]
        moves = g["moves"]
        winner = g["winner"]
        end_evals.append(evals[-1] if evals else 0)

        if winner == "black":
            # 黑胜：黑方视角的评估值应逐渐上升
            win_evals.extend(evals)
        elif winner == "white":
            # 白胜：黑方视角的评估值应逐渐下降
            lose_evals.extend(evals)
        else:
            draw_evals.extend(evals)

    avg_end = sum(end_evals) / len(end_evals) if end_evals else 0

    # 赢棋局：评估值从低到高的比例
    winning_rising = 0
    for g in games:
        if g["winner"] == "black" and len(g["evals"]) > 5:
            first5 = sum(g["evals"][:5]) / 5
            last5 = sum(g["evals"][-5:]) / 5
            if last5 > first5:
                winning_rising += 1

    return {
        "avg_end_eval": round(avg_end, 1),
        "win_evals_count": len(win_evals),
        "lose_evals_count": len(lose_evals),
        "win_evals_avg": round(sum(win_evals) / max(len(win_evals), 1), 1),
        "lose_evals_avg": round(sum(lose_evals) / max(len(lose_evals), 1), 1),
        "winning_rising": winning_rising,
        "winning_total": sum(1 for g in games if g["winner"] == "black"),
    }


def analyze_threats(games):
    """威胁转化率：检查赢棋局终盘是否有已成型威胁。"""
    threat_stats = {"five": 0, "fourOpen": 0, "fourRush": 0, "threeLive": 0}
    for g in games:
        if g["winner"] == "black" and g["moves"]:
            board = board_from_moves(g["moves"][:-1])  # 终盘前一手
            # 检查黑方已成型威胁
            shapes = count_shapes(board, 1)
            for k in threat_stats:
                threat_stats[k] += shapes.get(k, 0)
    return threat_stats


def suggest_adjustments(wins, moves, evals, threats, games):
    """根据分析结果建议参数调整。"""
    suggestions = []

    # 1. 胜率失衡分析
    if wins["black_rate"] > 0.7:
        suggestions.append({
            "type": "eval",
            "target": "evaluate.py: POS_WEIGHTS",
            "issue": f"黑方胜率 {wins['black_rate']*100:.0f}% 偏高（先手优势过大）",
            "action": "降低中心位置权重（弈心开局过于激进）",
            "current": "max(1.0, 10.0 - d * 1.2) * 50.0",
            "suggested": "max(1.0, 8.0 - d * 1.0) * 40.0",
        })
    elif wins["black_rate"] < 0.3:
        suggestions.append({
            "type": "eval",
            "target": "evaluate.py: POS_WEIGHTS",
            "issue": f"黑方胜率 {wins['black_rate']*100:.0f}% 偏低（先手优势不足）",
            "action": "提高中心位置权重",
            "current": "max(1.0, 10.0 - d * 1.2) * 50.0",
            "suggested": "max(1.0, 12.0 - d * 1.3) * 55.0",
        })

    # 2. 对局长度分析
    if moves["avg_moves"] > 45:
        suggestions.append({
            "type": "eval",
            "target": "evaluate.py: mobility",
            "issue": f"平均 {moves['avg_moves']} 手偏长（评估不足导致搜索犹豫）",
            "action": "提高机动性权重，让评估更敏感",
            "current": "(my_empty - opp_empty) * 15",
            "suggested": "(my_empty - opp_empty) * 20",
        })
    elif moves["avg_moves"] < 20:
        suggestions.append({
            "type": "eval",
            "target": "patterns.py: 活三/冲四分",
            "issue": f"平均 {moves['avg_moves']} 手偏短（评估过度导致抢杀）",
            "action": "降低活三/冲四分，让评估更保守",
            "current": "活三 8000, 冲四 10000",
            "suggested": "活三 6000, 冲四 8000",
        })

    # 3. 评估值趋势分析
    if evals["winning_rising"] < evals["winning_total"] * 0.5 and evals["winning_total"] > 3:
        suggestions.append({
            "type": "search",
            "target": "search.py: EXTEND_DEPTH",
            "issue": "赢棋局评估值未呈上升趋势（搜索未能利用优势）",
            "action": "增加威胁延伸深度",
            "current": "EXTEND_DEPTH = 2",
            "suggested": "EXTEND_DEPTH = 3",
        })

    # 4. 威胁转化率分析
    if threats["five"] == 0 and threats["fourOpen"] == 0 and len(games) > 5:
        suggestions.append({
            "type": "solver",
            "target": "solver.py: VCF/VCT",
            "issue": "终盘无已成型五连/活四（强制杀搜索未触发或不够早）",
            "action": "检查 VCF/VCT 深度和节点预算",
            "current": "vcf_depth=22, vct_depth=12",
            "suggested": "vcf_depth=26, vct_depth=16",
        })

    if not suggestions:
        suggestions.append({
            "type": "ok",
            "target": "-",
            "issue": "参数基本合理，无需大幅调整",
            "action": "建议增加自对弈样本量（>100 局）后再评估",
        })

    return suggestions


def main():
    parser = argparse.ArgumentParser(description="Phase 5 参数自调优")
    parser.add_argument("--input", type=str, default="selfplay_data.json", help="自对弈数据文件")
    parser.add_argument("--apply", action="store_true", help="自动应用参数调整")
    parser.add_argument("--output", type=str, default="tune_report.json", help="报告输出文件")
    args = parser.parse_args()

    in_path = os.path.join(HERE, args.input)
    if not os.path.exists(in_path):
        print(f"错误: 找不到数据文件 {in_path}")
        print(f"请先运行: python scripts/selfplay.py --games 20 --output {args.input}")
        sys.exit(1)

    data = load_data(in_path)
    games = data["games"]
    meta = data.get("meta", {})

    print(f"=== Phase 5 参数自调优 ===")
    print(f"数据来源: {args.input}")
    print(f"引擎: {meta.get('engine', 'fusion-2.0')}  |  对局: {meta.get('games', len(games))}  |  预算: {meta.get('budget_ms', '?')}ms")
    print()

    # 分析
    wins = analyze_wins(games)
    moves = analyze_moves(games)
    evals = analyze_evals(games)
    threats = analyze_threats(games)

    print("--- 胜率分析 ---")
    print(f"  黑胜: {wins['black_wins']}  白胜: {wins['white_wins']}  和棋: {wins['draws']}")
    print(f"  黑方胜率: {wins['black_rate']*100:.1f}%  白方胜率: {wins['white_rate']*100:.1f}%")

    print()
    print("--- 手数分析 ---")
    print(f"  平均: {moves['avg_moves']} 手  范围: {moves['min_moves']}-{moves['max_moves']}")
    print(f"  长局(>50): {moves['long_games']}  短局(<25): {moves['short_games']}")

    print()
    print("--- 评估值分析 ---")
    print(f"  终局评估均值: {evals['avg_end_eval']}")
    print(f"  赢棋局评估上升: {evals['winning_rising']}/{evals['winning_total']} ({evals['winning_rising']/max(evals['winning_total'],1)*100:.0f}%)")

    print()
    print("--- 威胁分析 ---")
    print(f"  终盘前已成型: 五连={threats['five']}  活四={threats['fourOpen']}  冲四={threats['fourRush']}  活三={threats['threeLive']}")

    print()
    print("--- 参数调整建议 ---")
    suggestions = suggest_adjustments(wins, moves, evals, threats, games)
    for i, s in enumerate(suggestions, 1):
        icon = "[OK]" if s["type"] == "ok" else "[FIX]"
        print(f"  {icon} [{s['type']}] {s['target']}")
        print(f"     问题: {s['issue']}")
        print(f"     建议: {s['action']}")
        if s.get("current"):
            print(f"     当前: {s['current']}")
            print(f"     建议值: {s['suggested']}")
        print()

    # 输出报告
    report = {
        "meta": meta,
        "analysis": {
            "wins": wins,
            "moves": moves,
            "evals": evals,
            "threats": threats,
        },
        "suggestions": suggestions,
    }
    out_path = os.path.join(HERE, args.output)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print(f"报告已写入: {out_path}")


if __name__ == "__main__":
    main()
