# -*- coding: utf-8 -*-
"""fusion 自研引擎决策编排：choose_move / fusion_move。

优先级（融合职业棋理与经验库铁律，算杀永远先于盲目防守）：
  空盘天元 → 开局库 → 己成五 → 堵彼成五 → 己活四 → 己 VCF/VCT 强制杀
  → 真堵对方活四/冲四/活三（我方无强制杀时必须守）→ 迭代加深 αβ 搜索 → 兜底。

运行时只使用本库（纯 Python、单进程、标准库），不启动任何外部引擎、不联网。
"""

import os
import random
import time

from .board import (SIZE, EMPTY, BLACK, WHITE,
                    board_from_moves, side_to_move,
                    stone_count, compute_hash)
from .patterns import threat_of, is_forbidden
from .evaluate import evaluate_for, count_shapes
from .candidates import (candidate_moves, win_moves, vcf_moves, vct_moves)
from .solver import find_kill
from .search import Searcher
from . import openings

ENGINE_VERSION = "fusion-2.4"

# 跨手置换表：整盘棋共用一张（旧版每手新建 Searcher，TT 每手清零）。
# 代理是多线程的，但 TT 以局面 Zobrist 为键、值只依赖该局面，天然可共享；
# 最坏情况只是并发时互相挤占容量，不会污染着法。
_TT = {}
MAX_DEPTH = 30          # 只作安全上限，实际由时间预算决定深度

# 固定节点数模式（环境变量 FUSION_NODE_LIMIT=N）：把主搜索从「时间预算」换成
# 「节点预算」，并跳过时间型的算杀搜索，使整个决策**可复现**——A/B 对拍用。
# 只影响测试，正常对局不设置该变量。
NODE_LIMIT = int(os.environ.get("FUSION_NODE_LIMIT", "0") or 0)

# 固定深度模式（环境变量 FUSION_FIXED_DEPTH=N）：完全按深度搜到底，无视时间，
# 用于确定性 A/B——同一局面必然给出同一着法，且不会因 quiesce 内 VCF 的单节点
# 成本波动而拖慢整局。只影响测试，正常对局不设置。
FIXED_DEPTH = int(os.environ.get("FUSION_FIXED_DEPTH", "0") or 0)


def reset_search_cache():
    """清空跨手置换表、评估缓存与威胁扫描缓存（基准测试 / A-B 对拍时保证同口径）。"""
    from .evaluate import reset_eval_cache
    from .candidates import reset_scan_cache
    from .patterns import reset_line_cache
    _TT.clear()
    reset_eval_cache()
    reset_scan_cache()
    reset_line_cache()


def _depth_for_budget(ms):
    """保留旧接口供外部调用；新搜索以时间为主，深度上限统一给 MAX_DEPTH。"""
    return MAX_DEPTH


def _legal(forbid, me, r, c, board):
    return not (forbid and me == BLACK and is_forbidden(board, r, c))


def _opening_move(board, me, history, rng, forbid):
    """无状态开局库（黑 5 用黑 3 坐标反查全部旋转开局，不依赖跨手记忆）。"""
    hlen = len(history)
    if stone_count(board) == 0:
        return (7, 7), "天元开局"
    if me == BLACK and hlen == 2:
        r, c, _name = openings.opening_third(rng)
        if board[r][c] == EMPTY:
            return (r, c), "开局库"
    elif me == WHITE and hlen == 3:
        b3 = history[2]
        p = openings.opening_white4((b3[0], b3[1]), rng)
        if p and board[p[0]][p[1]] == EMPTY:
            return p, "开局库"
    elif me == BLACK and hlen == 4:
        w4 = history[3]
        cands = []
        for _name, m in openings.BLACK5.items():
            for p in m.get("%d,%d" % (w4[0], w4[1]), []):
                if board[p[0]][p[1]] == EMPTY and _legal(forbid, BLACK, p[0], p[1], board):
                    cands.append(p)
        uniq = list(dict.fromkeys(cands))
        if uniq:
            return uniq[rng.randrange(len(uniq))], "开局库"
    return None


def _resolve_block(board, me, opp, forbid):
    """只应对对方**盘上已成型**的活四 / 活三（冲四成五由主流程步骤 2 处理）。

    在邻域候选里枚举，落我方一子后用纯线扫描 count_shapes 复核对方盘上不再有成五 /
    活四 / 冲四 / 活三才算"真堵"，并在真堵点里选对己方局面最有利者（一子两用）。
    count_shapes 不修改棋盘，避免临时落子判定误删已有棋子。

    返回 (最佳点, 真堵点列表)：真堵点通常有 1~4 个，多于一个时交给调用方做窄根搜索
    ——「堵哪一端」在五子棋里经常直接决定胜负，静态评估挑不准。

    注：2.4 试过「扩充候选 + 无解时选对方威胁最小的一手」，同开局 A/B 反而从 13:7
    掉到 8:12（防守过度、丢掉反击），已回退。保留此注释避免重复踩坑。
    """
    cur = count_shapes(board, opp)
    if cur["fourOpen"] <= 0 and cur["threeLive"] <= 0:
        return None, []
    best = None
    best_score = -10 ** 12
    safe_pts = []
    for (r, c) in candidate_moves(board, 24, me, forbid):
        board[r][c] = me
        t = count_shapes(board, opp)
        safe = (t["five"] == 0 and t["fourOpen"] == 0
                and t["fourRush"] == 0 and t["threeLive"] == 0)
        if safe:
            safe_pts.append((r, c))
            sc = evaluate_for(board, me)
            if sc > best_score:
                best_score = sc
                best = (r, c)
        board[r][c] = EMPTY
    if best is not None:
        return best, safe_pts
    # 一手无法解净（双活三 / 活四等必杀局，且己方无反杀）：堵启发最高的威胁点
    for (r, c) in candidate_moves(board, 24, me, forbid):
        return (r, c), []
    return None, []


def choose_move(board, me, budget_ms=1500, forbid=0, history=None, want_report=False):
    """返回 {"r","c","reason", ...}。board 为 15x15（0/1/2），me 为当前行棋方。"""
    history = history or []
    start = time.time()
    opp = 3 - me
    rng = random.Random(compute_hash(board) & 0xFFFFFFFF)
    report = {"nodes": 0, "depth": 0, "score": 0, "kill": 0}

    def done(r, c, reason, **extra):
        out = {"r": int(r), "c": int(c), "reason": reason}
        report.update(extra)
        if want_report:
            out.update(report)
        return out

    if stone_count(board) == 0:
        return done(7, 7, "天元开局")

    # 开局库
    op = _opening_move(board, me, history, rng, forbid)
    if op is not None:
        return done(op[0][0], op[0][1], op[1])

    # 1) 己成五
    for (r, c) in win_moves(board, me):
        return done(r, c, "成五连珠", kill=1)

    # 2) 堵彼成五（冲四成五点 / 活四端点）
    for (r, c) in win_moves(board, opp):
        if _legal(forbid, me, r, c, board):
            return done(r, c, "封堵对方成五")

    # 3) 己活四（活四必杀；此时对方已无立即成五点，安全）。vcf_moves 排序中
    #    成五点已在步骤 1 处理，这里取首个落子即成「活四」的点（单冲四交给 VCF）。
    for (r, c) in vcf_moves(board, me):
        board[r][c] = me
        th = threat_of(board, r, c, me)
        board[r][c] = EMPTY
        if th["fourOpen"] >= 1 and _legal(forbid, me, r, c, board):
            return done(r, c, "活四必杀", kill=1)

    # 4) 己 VCF / VCT 强制杀。只有当我方已能造出活三/冲四（存在威胁种子）时才
    #    可能成杀；布局期无种子直接跳过，把全部预算让给主搜索（避免每手空耗算杀）。
    if (not NODE_LIMIT) and (not FIXED_DEPTH) and vct_moves(board, me):
        kill_budget = max(100.0, min(budget_ms * 0.35, 1200.0))
        kill = find_kill(board, me, budget_ms=kill_budget,
                         vcf_depth=22, vct_depth=12)
        if kill["kind"] >= 1 and _legal(forbid, me, kill["r"], kill["c"], board):
            return done(kill["r"], kill["c"],
                        "连续冲四杀(VCF)" if kill["kind"] == 1 else "连续威胁杀(VCT)",
                        kill=kill["kind"], kill_moves=kill["moves"])

    # 5) 对方活四 / 冲四 / 活三：我方无强制杀，必须真堵。
    #    真堵点往往不止一个（活三两端、双威胁的多个解点），"堵哪一端"经常直接
    #    决定胜负——多于一个安全点时用剩余预算做**窄根搜索**，只在真堵点里挑。
    blk, safe_pts = _resolve_block(board, me, opp, forbid)
    if blk is not None:
        if len(safe_pts) >= 2:
            elapsed = (time.time() - start) * 1000.0
            remain = max(60.0, budget_ms - elapsed - 20.0)
            searcher = Searcher(remain, forbid=forbid,
                                max_depth=(FIXED_DEPTH or MAX_DEPTH),
                                branch=len(safe_pts), tt=_TT,
                                depth_only=bool(FIXED_DEPTH),
                                node_limit=(max(400, NODE_LIMIT // 2) if NODE_LIMIT else 0))
            (mr, mc), score, depth, nodes = searcher.search(board, me, safe_pts)
            if depth > 0 and _legal(forbid, me, mr, mc, board):
                return done(mr, mc, "堵点窄搜 d=%d" % depth, depth=depth,
                            nodes=nodes, score=int(score))
        return done(blk[0], blk[1], "化解对方威胁")

    # 6) 迭代加深 αβ 搜索（用剩余预算）
    elapsed = (time.time() - start) * 1000.0
    remain = max(80.0, budget_ms - elapsed - 20.0)
    searcher = Searcher(remain, forbid=forbid,
                        max_depth=(FIXED_DEPTH or MAX_DEPTH), branch=16, tt=_TT,
                        depth_only=bool(FIXED_DEPTH), node_limit=NODE_LIMIT)
    (mr, mc), score, depth, nodes = searcher.search(board, me)
    if _legal(forbid, me, mr, mc, board):
        return done(mr, mc, "深度搜索 d=%d" % depth, depth=depth,
                    nodes=nodes, score=int(score))

    # 7) 兜底：候选最佳 / 任意空点
    cand = candidate_moves(board, 20, me, forbid)
    if cand:
        return done(cand[0][0], cand[0][1], "局面选点")
    for r in range(SIZE):
        for c in range(SIZE):
            if board[r][c] == EMPTY and _legal(forbid, me, r, c, board):
                return done(r, c, "局面选点")
    return done(7, 7, "无可用点")


def fusion_move(moves, forbid=0, budget_ms=1500, report=False):
    """兼容旧 scripts/fusion_engine.py 的对外入口。

    moves：[[r, c], ...] 历史着法（黑先）；forbid：0 无禁手 / 1 连珠禁手；
    budget_ms：思考预算；report：是否附带 depth/nodes/score 调试信息。
    返回 {"r","c","reason"[,...]}。
    """
    board = board_from_moves(moves)
    me = side_to_move(len(moves))
    return choose_move(board, me, budget_ms=budget_ms, forbid=forbid,
                       history=moves, want_report=report)
