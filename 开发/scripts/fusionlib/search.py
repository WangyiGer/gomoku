# -*- coding: utf-8 -*-
"""迭代加深 negamax / alpha-beta 主搜索（移植并修正 Worker _wrSearch 系列）。

相对旧 fusion v1 的修复 / 增强：
- 置换表 TT、killer、history **跨迭代深度保留**（v1 每层清空，等于自废武功）；
- 64 位确定性 Zobrist（见 board.py），TT 完整 exact / lower / upper flag；
- PV move ordering（上一深度最佳着法本深度置顶）+ aspiration window（失败展宽）；
- 叶节点标准威胁延伸（quiescence）：当前方有一步成四威胁时跑浅层 VCF，消除地平线效应；
- 严格时间预算：每 1023 节点查 deadline，超时立即返回上一完整深度结果，绝不抛给代理；
- 搜索全程感知禁手（renju 下黑棋候选在树内即过滤）。
"""

import time

from .board import (SIZE, BLACK, WHITE, EMPTY, DIRS4, in_board,
                    check_win_at, compute_hash, zob_at)
from .patterns import threat_of, is_forbidden
from .evaluate import evaluate_for
from .candidates import candidate_moves
from .solver import Solver, SolverTimeout

MATE = 10_000_000           # 成五量级（与棋型五连分一致）
FORCED_WIN = 9_900_000      # 叶延伸查到强制杀
TT_EXACT, TT_LOWER, TT_UPPER = 0, 1, 2
EXTEND_DEPTH = 3            # 叶节点威胁延伸层数


class SearchTimeout(Exception):
    pass


def leaf_has_four(b, color, n=4):
    """启发最高的 n 个候选里是否有落子即成五/成四的点（_wrLeafHasFour）。
    Python 下叶节点数量大：先用"四方向连续己子数"廉价粗筛（落子点任一向含落子
    不足 3 连则不可能成直四/五，直接跳过），只有粗筛命中才落子做精确棋型判定，
    使布局期叶评估几乎零成本。跳四在叶延伸可能被粗筛漏掉，但静态评估仍计其分。"""
    for (r, c) in candidate_moves(b, n, color):
        hot = False
        for dr, dc in DIRS4:
            cnt = 1
            rr, cc = r + dr, c + dc
            while in_board(rr, cc) and b[rr][cc] == color:
                cnt += 1
                rr += dr
                cc += dc
            rr, cc = r - dr, c - dc
            while in_board(rr, cc) and b[rr][cc] == color:
                cnt += 1
                rr -= dr
                cc -= dc
            if cnt >= 3:
                hot = True
                break
        if not hot:
            continue
        b[r][c] = color
        win = check_win_at(b, r, c)
        th = None if win else threat_of(b, r, c, color)
        b[r][c] = 0
        if win or (th and (th["fourOpen"] >= 1 or th["fourRush"] >= 1)):
            return True
    return False


class Searcher:
    def __init__(self, budget_ms, forbid=0, max_depth=10, branch=20):
        self.deadline = time.time() + max(budget_ms, 1) / 1000.0
        self.forbid = forbid
        self.max_depth = max_depth
        self.branch = branch
        self.tt = {}                         # hash -> (depth, flag, val)
        self.killer = {}                     # ply -> [(r,c),(r,c)]
        self.history = [[0] * SIZE for _ in range(SIZE)]
        self.nodes = 0
        self.solver = Solver(self.deadline)

    # -- 时间 / 节点预算 --
    def _check_time(self):
        # 255 节点粒度查墙钟：1023 太粗，单个根候选子树 / 叶 VCF 延伸可能一次越过
        # deadline 两三百毫秒（实测 max 手耗时达预算 1.3~1.8 倍）。time.time() 开销极小，
        # 加密检查把超支压到约一个检查间隔内。
        if (self.nodes & 255) == 0 and time.time() > self.deadline:
            raise SearchTimeout()

    def _time_left_ms(self):
        return (self.deadline - time.time()) * 1000.0

    def _order_killers(self, moves, ply):
        kl = self.killer.get(ply)
        if not kl:
            return moves
        ordered = list(moves)
        for k in reversed(kl):
            if k in ordered:
                ordered.remove(k)
                ordered.insert(0, k)
        return ordered

    def quiesce(self, b, color):
        """叶节点：当前方有四威胁时做浅层强制杀延伸，否则静态评估。

        临近 deadline（剩余 < 60ms）直接静态评估：leaf_has_four + VCF 延伸是叶节点
        主要超支源，在时间将尽时不值得为单个叶子再开一轮算杀，保证整手不明显超时。"""
        if self._time_left_ms() > 60.0 and leaf_has_four(b, color):
            try:
                if self.solver.vcf(b, color, 3):
                    return FORCED_WIN
            except SolverTimeout:
                raise SearchTimeout()
        return int(evaluate_for(b, color))

    def negamax(self, b, h, depth, alpha, beta, color, ply):
        # 置换表探测
        slot = self.tt.get(h)
        if slot is not None and slot[0] >= depth:
            tdepth, flag, val = slot
            if flag == TT_EXACT:
                return val
            if flag == TT_LOWER and val >= beta:
                return val
            if flag == TT_UPPER and val <= alpha:
                return val

        if depth == 0:
            return self.quiesce(b, color)

        self.nodes += 1
        self._check_time()

        moves = candidate_moves(b, self.branch, color, self.forbid)
        if not moves:
            return int(evaluate_for(b, color))
        moves = self._order_killers(moves, ply)

        alpha0 = alpha
        best = -10 ** 12
        for (r, c) in moves:
            b[r][c] = color
            if check_win_at(b, r, c):
                b[r][c] = 0
                return MATE - ply            # 越快成五分值越高
            v = -self.negamax(b, h ^ zob_at(r, c, color), depth - 1,
                              -beta, -alpha, 3 - color, ply + 1)
            b[r][c] = 0
            if v > best:
                best = v
            if best > alpha:
                alpha = best
            if alpha >= beta:
                # 记 killer / history
                kl = self.killer.setdefault(ply, [None, None])
                move = (r, c)
                if kl[0] != move:
                    kl[1] = kl[0]
                    kl[0] = move
                self.history[r][c] += 2
                break

        flag = TT_EXACT
        if best <= alpha0:
            flag = TT_UPPER
        elif best >= beta:
            flag = TT_LOWER
        self.tt[h] = (depth, flag, best)
        return best

    def _root_depth(self, b, h, me, moves, depth, alpha, beta):
        """固定深度根层搜索，返回 (best, best_move)。"""
        opp = 3 - me
        best = -10 ** 12
        bm = moves[0]
        for (r, c) in moves:
            if time.time() > self.deadline:      # 根层候选少，逐个查墙钟保证首层也能及时停
                raise SearchTimeout()
            b[r][c] = me
            if check_win_at(b, r, c):
                v = MATE - 1
            else:
                v = -self.negamax(b, h ^ zob_at(r, c, me), depth - 1,
                                  -beta, -alpha, opp, 1)
            b[r][c] = 0
            if v > best:
                best = v
                bm = (r, c)
            if best > alpha:
                alpha = best
            if alpha >= beta:
                self.history[r][c] += 2
                break
        return best, bm

    def search(self, b, me):
        """迭代加深 + aspiration，返回 (move, score, reached_depth, nodes)。"""
        moves = candidate_moves(b, self.branch, me, self.forbid)
        if not moves:
            # 极端情况下邻域为空（空盘由 engine 直接给天元），退中心邻域
            moves = [(7, 7)] if b[7][7] == EMPTY else [(r, c) for r in range(SIZE)
                                                        for c in range(SIZE) if b[r][c] == EMPTY][:1]
        h = compute_hash(b)
        best_move = moves[0]
        prev = int(evaluate_for(b, me))
        reached = 0
        timed_out = False

        for d in range(1, self.max_depth + 1):
            # PV move ordering：上一深度最佳着法置顶
            ordered = list(moves)
            if best_move in ordered:
                ordered.remove(best_move)
                ordered.insert(0, best_move)

            delta = max(200.0, abs(prev) * 0.1)
            alpha = prev - delta
            beta = prev + delta
            retries = 0
            v = prev
            while True:
                try:
                    v, _bm = self._root_depth(b, h, me, ordered, d, alpha, beta)
                except SearchTimeout:
                    v = prev
                    timed_out = True
                    break
                if v > beta:
                    alpha = v
                    retries += 1
                elif v < alpha:
                    beta = v
                    retries += 1
                else:
                    break
                if retries > 5 or time.time() > self.deadline:
                    v = prev
                    timed_out = True
                    break
                if retries > 0:
                    alpha = -10 ** 12
                    beta = 10 ** 12
            if not timed_out:
                prev = v
                best_move = _bm
                reached = d
            if abs(v) > FORCED_WIN:
                break
            if timed_out or time.time() > self.deadline:
                break
        return best_move, prev, reached, self.nodes
