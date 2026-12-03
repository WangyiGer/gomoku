# -*- coding: utf-8 -*-
"""迭代加深 negamax / alpha-beta 主搜索（移植并修正 Worker _wrSearch 系列）。

相对旧 fusion v1 的修复 / 增强：
- 置换表 TT、killer、history **跨迭代深度保留**（v1 每层清空，等于自废武功）；
- 64 位确定性 Zobrist（见 board.py），TT 完整 exact / lower / upper flag；
- PV move ordering（上一深度最佳着法本深度置顶）+ aspiration window（失败展宽）；
- 叶节点标准威胁延伸（quiescence）：当前方有一步成四威胁时跑浅层 VCF，消除地平线效应；
- 严格时间预算：每 1023 节点查 deadline，超时立即返回上一完整深度结果，绝不抛给代理；
- 搜索全程感知禁手（renju 下黑棋候选在树内即过滤）。

fusion-2.1 搜索层升级（本轮"加算法"的主体）：
1. **PVS / negascout**：根层首个着法全窗口，其余先零窗口试探，失败高再全窗口复搜，
   配合好的排序可省 20~30% 节点；
2. **LMR（late move reduction）**：深度 >=3、第 4 个以后、且该手没造出三的着法先
   减 1 层搜，超出 alpha 再按原深度复搜——安静着法不再平分预算；
3. **四连延伸（check extension）**：落子后同色连子 >=4（造出四/冲四）时该路径深度
   不递减，等于把战术线自动算深一层，安静局面不付代价；
4. **动态分支宽度**：根 20 → 1~2 层 16/14 → 更深 12→8，深层的第 15~20 个候选本来
   就极少成为最佳着法，砍掉换深度；
5. **跨手置换表**：TT 由 engine 持有并跨手复用（旧版每手新建 Searcher，整盘棋
   每手都从空表开始）；
6. **按威胁触发的静态延伸**：只有上一手造出 >=3 连（局面变战术）时才在叶节点跑
   leaf_has_four + 浅层 VCF，安静叶子直接静态评估，砍掉大量无效算杀。
"""

import time

from .board import (SIZE, BLACK, WHITE, EMPTY, DIRS4, in_board, win_run,
                    check_win_at, compute_hash, zob_at)
from .patterns import (threat_of, is_forbidden, line_strs_at, has_four_pat)
from .evaluate import evaluate_for
from .evalstate import EvalState
from .candidates import candidate_moves
from .solver import Solver, SolverTimeout

MATE = 10_000_000           # 成五量级（与棋型五连分一致）
FORCED_WIN = 9_900_000      # 叶延伸查到强制杀
INF = 10 ** 12
TT_EXACT, TT_LOWER, TT_UPPER = 0, 1, 2
EXTEND_DEPTH = 3            # 叶节点威胁延伸层数
TT_LIMIT = 400000           # 跨手置换表条目上限（约 40~60MB）


class SearchTimeout(Exception):
    pass


def leaf_has_four(b, color, n=4, flat=None, stones=None):
    """启发最高的 n 个候选里是否有落子即成五/成四的点（_wrLeafHasFour）。
    Python 下叶节点数量大：先用"四方向连续己子数"廉价粗筛（落子点任一向含落子
    不足 3 连则不可能成直四/五，直接跳过），只有粗筛命中才落子做精确棋型判定，
    使布局期叶评估几乎零成本。跳四在叶延伸可能被粗筛漏掉，但静态评估仍计其分。"""
    for (r, c) in candidate_moves(b, n, color, flat=flat, stones=stones):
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
        strs = line_strs_at(b, r, c, color)
        b[r][c] = 0
        # 与旧版 check_win_at + threat_of(fourOpen/fourRush) 完全等价：
        # 9 格串内任一 5 格窗必含中心子，五/活四/冲四都是 C 层子串判定。
        for s in strs:
            if "11111" in s or "011110" in s or has_four_pat(s):
                return True
    return False


class Searcher:
    def __init__(self, budget_ms, forbid=0, max_depth=24, branch=20,
                 tt=None, lmr=True, node_limit=0, depth_only=False):
        self.node_limit = int(node_limit or 0)
        self.depth_only = bool(depth_only)
        # node_limit>0 时改为「固定节点数」模式（deadline 设为无穷）：用于确定性
        # A/B 对拍——同一局面每次访问的节点数一致，搜索结果可复现。
        # depth_only=True 则完全按 max_depth 搜到底，同样可复现，且不受单节点
        # 成本波动影响（quiesce 内的 VCF 在密集局面可能极贵）。
        if self.depth_only or self.node_limit:
            self.deadline = float("inf")
        else:
            self.deadline = time.time() + max(budget_ms, 1) / 1000.0
        self.forbid = forbid
        self.max_depth = max_depth
        self.branch = branch
        self.lmr = lmr
        self.ext_limit = 3                   # 单条路径最多延伸 3 次（实测 2/4/6 同分，取小区间防爆）
        self.tt = tt if tt is not None else {}   # 可跨手复用
        self.killer = {}                     # ply -> [(r,c),(r,c)]
        self.history = [[0] * SIZE for _ in range(SIZE)]
        self.nodes = 0
        self.leaf_nodes = 0
        self.solver = Solver(self.deadline,
                             vcf_node_cap=(5000 if self.depth_only else 0))
        self.st = None               # EvalState，search() 时按棋盘建立
        # 统计（调优用，整数自增开销可忽略）：截断发生在第几个候选、TT 命中、迭代失败
        self.stat_tt_hit = 0
        self.stat_cut = 0
        self.stat_cut_first = 0
        self.stat_cut_idx = 0
        self.stat_moves = 0
        self.stat_nodes_inner = 0
        self.stat_ply = [0] * 40     # 每个 ply 的内层节点数（看树是宽还是深）
        self.asp_fail = [0, 0]        # [fail-low, fail-high]

    # -- 时间 / 节点预算 --
    def _check_time(self):
        if self.depth_only:
            return
        if self.node_limit:
            if self.nodes >= self.node_limit:
                raise SearchTimeout()
            return
        if time.time() > self.deadline:
            raise SearchTimeout()

    def _time_left_ms(self):
        return (self.deadline - time.time()) * 1000.0

    def _width(self, ply):
        """动态分支宽度：深层的长尾候选砍掉，换搜索深度。"""
        br = self.branch
        if ply == 0:
            return br
        if ply == 1:
            return max(14, br - 4)
        if ply == 2:
            return max(12, br - 6)
        return max(8, br - 2 * ply)

    def _order(self, b, moves, ply, tt_move, color):
        """TT move -> killer -> 浅层按「落子后最大连子数 + history」排序。

        旧版只把 TT/killer 置顶，其余保持 _collect 的邻域启发分顺序；实测这种排序
        在五子棋里太弱（邻域分高的点往往只是"周围子多"，不构成威胁），alpha-beta
        退化成近似全宽搜索。这里对 ply<=3 的节点补一层廉价威胁排序：落子后 4 方向
        最长连子 >=3 的手优先（三段扫描，不做完整 threat_of）。排序只影响速度与
        剪枝效率，不改变搜索结果的可采纳性（alpha-beta 对任意排序都正确）。
        """
        if tt_move is not None and tt_move in moves:
            moves.remove(tt_move)
            moves.insert(0, tt_move)
        kl = self.killer.get(ply)
        if kl:
            for k in reversed(kl):
                if k and k in moves:
                    moves.remove(k)
                    moves.insert(0, k)

        if ply <= 3 and len(moves) > 4:
            head = moves[:2]                 # PV / killer 已经足够可靠，保持置顶
            rest = moves[2:]
            scored = []
            for (r, c) in rest:
                b[r][c] = color
                _w, run = win_run(b, r, c, color)
                b[r][c] = 0
                scored.append((run, self.history[r][c], r, c))
            scored.sort(reverse=True)
            return head + [(r, c) for (_run, _h, r, c) in scored]
        return moves

    def _to_tt(self, val, ply):
        """杀棋分入表前按 ply 归一化：MATE-ply 之类的分数只在同一层可比，
        原样存进跨层复用的置换表会被别处当成「己方 N 步必胜」的幽灵杀。"""
        if val >= FORCED_WIN:
            return val + ply
        if val <= -FORCED_WIN:
            return val - ply
        return val

    def _from_tt(self, val, ply):
        if val >= FORCED_WIN:
            return val - ply
        if val <= -FORCED_WIN:
            return val + ply
        return val

    def _tt_store(self, h, depth, flag, val, move):
        old = self.tt.get(h)
        if old is None or old[0] <= depth:
            if len(self.tt) > TT_LIMIT:
                self.tt.clear()
            self.tt[h] = (depth, flag, val, move)

    def quiesce(self, b, color, force, h, ply):
        """叶节点：局面处于战术状态（上一手造出 >=3 连）时才做强制杀延伸。

        旧版每个叶子都跑 leaf_has_four（内含一次全盘候选扫描）+ 浅层 VCF，实测占
        叶节点开销的一半以上；绝大多数安静叶子根本不存在四，直接静态评估即可。

        本轮新增**地平线终局修正**（用增量评估维护的已成型威胁计数，O(1)）：
        - 盘上已有己方四（活四/冲四）且轮到我走 → 下一步必成五，返回必胜；
        - 否则盘上已有对方活四 011110（两端开放、无法同时封堵）→ 必败。
        没有这两条时，深度尽头会把「对方已经活四」当成普通局面，静态分再高也是输。
        """
        self.leaf_nodes += 1
        self.nodes += 1
        if (self.nodes & 511) == 0:
            self._check_time()
        sh = self.st.shsum
        my_sh = sh[color - 1]
        if my_sh[1] or my_sh[2]:             # 轮到我走且盘上有四 → 直接成五
            return MATE - ply - 1
        if sh[2 - color][1]:                 # 对方活四，堵不住 → 必败
            return -MATE + ply + 1
        if (force and self._time_left_ms() > 60.0 and leaf_has_four(
                b, color, 4, self.st.flat, self.st.stones)):
            try:
                if self.solver.vcf(b, color, 3):
                    return FORCED_WIN
            except SolverTimeout:
                # 确定性模式下 VCF 由节点上限封顶（不是墙钟），超限只说明
                # 这条支路的杀棋未证实，退回静态分即可，不能中断整次搜索。
                if self.depth_only:
                    return self.st.score(color)
                raise SearchTimeout()
        return self.st.score(color)

    def negamax(self, b, h, depth, alpha, beta, color, ply, force=False, ext_left=6):
        tt_move = None
        slot = self.tt.get(h)
        if slot is not None:
            tdepth, flag, val, tmv = slot
            val = self._from_tt(val, ply)
            if tdepth >= depth:
                if flag == TT_EXACT:
                    self.stat_tt_hit += 1
                    return val
                if flag == TT_LOWER and val >= beta:
                    self.stat_tt_hit += 1
                    return val
                if flag == TT_UPPER and val <= alpha:
                    self.stat_tt_hit += 1
                    return val
            tt_move = tmv

        if depth <= 0:
            return self.quiesce(b, color, force, h, ply)

        # mate distance pruning：已经不可能优于已知杀棋时直接返回
        lo = -MATE + ply
        hi = MATE - ply - 1
        if alpha < lo:
            alpha = lo
        if beta > hi:
            beta = hi
        if alpha >= beta:
            return alpha

        self.nodes += 1
        self.stat_nodes_inner += 1
        if ply < 40:
            self.stat_ply[ply] += 1
        if (self.nodes & 511) == 0:
            self._check_time()

        moves = candidate_moves(b, self._width(ply), color, self.forbid,
                                flat=self.st.flat, stones=self.st.stones)
        if not moves:
            return self.st.score(color)
        moves = self._order(b, moves, ply, tt_move, color)
        self.stat_moves += len(moves)

        alpha0 = alpha
        best = -INF
        best_move = moves[0]
        st = self.st
        for i, (r, c) in enumerate(moves):
            b[r][c] = color
            st.place(r, c, color)
            win, run = win_run(b, r, c, color)
            if win:
                b[r][c] = 0
                st.undo()
                best = MATE - ply
                best_move = (r, c)
                break
            nh = h ^ zob_at(r, c, color)
            ext = 1 if (run >= 4 and ext_left > 0) else 0
            nd = depth - 1 + ext
            child_force = run >= 3
            if i == 0:
                v = -self.negamax(b, nh, nd, -beta, -alpha, 3 - color, ply + 1,
                                  child_force, ext_left - ext)
            else:
                red = 0
                if self.lmr and depth >= 3 and i >= 3 and run < 3:
                    red = 1
                # LMP（late move pruning）：浅层节点的静着法（没造出三连）排在后面时
                # 直接丢弃。depth=1 时子节点就是叶子，第 7 个之后基本不可能更优；
                # 保留前 6 个 + 任何造出三连的手，实测节点数明显下降而结果稳定。
                if (depth == 1 and i >= 6 and run < 3):
                    b[r][c] = 0
                    st.undo()
                    continue
                if (depth == 2 and i >= 12 and run < 3):
                    b[r][c] = 0
                    st.undo()
                    continue
                v = -self.negamax(b, nh, nd - red, -alpha - 1, -alpha, 3 - color,
                                  ply + 1, child_force, ext_left - ext)
                if v > alpha:
                    if v >= beta:
                        b[r][c] = 0
                        st.undo()
                        best = v
                        best_move = (r, c)
                        break
                    v = -self.negamax(b, nh, nd, -beta, -alpha, 3 - color, ply + 1,
                                      child_force, ext_left - ext)
            b[r][c] = 0
            st.undo()
            if v > best:
                best = v
                best_move = (r, c)
            if best > alpha:
                alpha = best
            if alpha >= beta:
                self.stat_cut += 1
                self.stat_cut_idx += i
                if i == 0:
                    self.stat_cut_first += 1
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
        self._tt_store(h, depth, flag, self._to_tt(best, ply), best_move)
        return best

    def _root(self, b, h, me, moves, depth, alpha, beta, ext_left):
        """固定深度根层搜索，返回 (best, best_move)。"""
        best = -INF
        bm = moves[0]
        st = self.st
        for i, (r, c) in enumerate(moves):
            if time.time() > self.deadline:      # 根层候选少，逐个查墙钟
                raise SearchTimeout()
            b[r][c] = me
            st.place(r, c, me)
            win, run = win_run(b, r, c, me)
            if win:
                b[r][c] = 0
                st.undo()
                return MATE - 1, (r, c)
            nh = h ^ zob_at(r, c, me)
            ext = 1 if (run >= 4 and ext_left > 0) else 0
            nd = depth - 1 + ext
            child_force = run >= 3
            if i == 0:
                v = -self.negamax(b, nh, nd, -beta, -alpha, 3 - me, 1,
                                  child_force, ext_left - ext)
            else:
                v = -self.negamax(b, nh, nd, -alpha - 1, -alpha, 3 - me, 1,
                                  child_force, ext_left - ext)
                if alpha < v < beta:
                    v = -self.negamax(b, nh, nd, -beta, -alpha, 3 - me, 1,
                                      child_force, ext_left - ext)
            b[r][c] = 0
            st.undo()
            if v > best:
                best = v
                bm = (r, c)
            if best > alpha:
                alpha = best
            if alpha >= beta:
                self.history[r][c] += 2
                break
        return best, bm

    def search(self, b, me, root_moves=None):
        """迭代加深 + aspiration 入口：入口拍快照，任何异常/超时都回滚棋盘与增量状态。

        root_moves 非空时只在这些点里挑（用于「必须堵、但堵点有多个」的窄根搜索）。
        """
        snapshot = [row[:] for row in b]
        try:
            return self._search_impl(b, me, root_moves)
        finally:
            self._rollback(b, snapshot)

    def _rollback(self, b, snapshot):
        dirty = False
        for r in range(SIZE):
            row = b[r]
            snap = snapshot[r]
            if row != snap:
                row[:] = snap
                dirty = True
        if dirty or (self.st is not None and self.st.stack):
            self.st = EvalState(b)

    def _search_impl(self, b, me, root_moves=None):
        """迭代加深 + aspiration，返回 (move, score, reached_depth, nodes)。"""
        self.st = EvalState(b)
        if root_moves:
            moves = [m for m in root_moves if b[m[0]][m[1]] == EMPTY]
        else:
            moves = candidate_moves(b, self.branch, me, self.forbid,
                                    flat=self.st.flat, stones=self.st.stones)
        if not moves:
            # 极端情况下邻域为空（空盘由 engine 直接给天元），退中心邻域
            moves = [(7, 7)] if b[7][7] == EMPTY else [
                (r, c) for r in range(SIZE) for c in range(SIZE) if b[r][c] == EMPTY][:1]
        h = compute_hash(b)
        best_move = moves[0]
        prev = self.st.score(me)
        reached = 0

        for d in range(1, self.max_depth + 1):
            ordered = list(moves)
            if best_move in ordered:
                ordered.remove(best_move)
                ordered.insert(0, best_move)

            if d <= 2:
                alpha, beta = -INF, INF
            else:
                delta = max(150.0, abs(prev) * 0.08)
                alpha, beta = prev - delta, prev + delta
            fails = 0
            timed_out = False
            while True:
                try:
                    v, bm = self._root(b, h, me, ordered, d, alpha, beta, self.ext_limit)
                except SearchTimeout:
                    timed_out = True
                    break
                if v <= alpha and fails < 2:
                    self.asp_fail[0] += 1
                    alpha = -INF
                    fails += 1
                    continue
                if v >= beta and fails < 2:
                    self.asp_fail[1] += 1
                    beta = INF
                    fails += 1
                    continue
                break
            if timed_out or time.time() > self.deadline:
                break
            prev = v
            best_move = bm
            reached = d
            if abs(v) > FORCED_WIN:
                break

        return best_move, prev, reached, self.nodes
