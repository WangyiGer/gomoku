# -*- coding: utf-8 -*-
"""VCF（连续冲四取胜）/ VCT（连续威胁取胜）强制杀搜索。

采用浏览器残局模块的严谨版本（worker._pzVcf / _pzMating / _pzReplies / _pzVct）：
- VCF：我方每手制造冲四，**显式枚举该冲四的全部成五端点作为对方必堵点集**，
  任一端点对方能先成五即判此冲四不成立，所有应手都防不住才为杀；
- VCT：候选为活三/四点，一手杀（活四/双四/四三/双三）且对方无法一手解净即胜，
  否则枚举对方"直接堵点 + 反先点"中真正能解净的应手，要求对每个应手都能续杀。

修复旧 fusion v1 的两处硬伤：VCT 应手只取一个点（退化成类 VCF）、VCF 不判对方
多成五端点反杀。

所有搜索在传入棋盘的**副本**上进行，超时 / 返回都不会污染调用方棋盘。
"""

import time

from .board import clone_board, check_win_at
from .patterns import threat_of
from .candidates import win_moves, vcf_moves, vct_moves, candidate_moves


class SolverTimeout(Exception):
    pass


class Solver:
    def __init__(self, deadline, vct_node_cap=40000, vcf_node_cap=0):
        self.deadline = deadline              # time.time() 截止时刻
        self.vct_node_cap = vct_node_cap
        self.vcf_node_cap = vcf_node_cap      # 单次 vcf() 调用的节点上限，0=不限
        self.vcf_base = 0
        self.vcf_nodes = 0
        self.vct_nodes = 0

    def _tick_vcf(self):
        self.vcf_nodes += 1
        # 叶节点 quiesce 会高频调用浅层 VCF：只按墙钟约束在 deadline=inf 的
        # 确定性模式下会退化成指数爆炸，因此支持按「单次调用节点数」封顶。
        if self.vcf_node_cap and self.vcf_nodes - self.vcf_base >= self.vcf_node_cap:
            raise SolverTimeout()
        # VCF 单节点本身就重（多次全盘威胁扫描），必须每节点查墙钟，否则浅层
        # 延伸（节点数 <256）会完全绕过 deadline，被叶延伸高频调用时累计超时数倍。
        if time.time() > self.deadline:
            raise SolverTimeout()

    def _tick_vct(self):
        self.vct_nodes += 1
        if self.vct_nodes > self.vct_node_cap:
            raise SolverTimeout()
        if (self.vct_nodes & 1023) == 0 and time.time() > self.deadline:
            raise SolverTimeout()

    def _alive(self):
        # 内层（mating/replies/can_resolve_all）单次迭代本身很重（含全盘威胁扫描），
        # 必须在候选循环里也查墙钟，否则一个外层节点就能越过整个预算。
        if time.time() > self.deadline:
            raise SolverTimeout()

    # -- 对方能否一手解除 side 当前全部活三/四威胁（_wrCanResolveAll） --
    def can_resolve_all(self, b, side, opp):
        snaps = candidate_moves(b, 24, opp)
        for (r, c) in snaps:
            self._alive()
            b[r][c] = opp
            still = vct_moves(b, side)
            b[r][c] = 0
            if not still:
                return True
        return False

    # -- side 是否存在一步必杀（_pzMating） --
    def mating(self, b, side):
        opp = 3 - side
        if win_moves(b, side):
            return True
        for (r, c) in vct_moves(b, side):
            self._alive()
            b[r][c] = side
            th = threat_of(b, r, c, side)
            is_kill = (th["fourOpen"] >= 1 or th["fourRush"] >= 2 or
                       (th["fourRush"] >= 1 and th["threeLive"] >= 1) or
                       th["threeLive"] >= 2)
            can_stop = False
            if is_kill:
                # 对方虽能成五，但 side 成五手在先（side 胜），视为挡不住
                if not win_moves(b, opp):
                    can_stop = self.can_resolve_all(b, side, opp)
            b[r][c] = 0
            if is_kill and not can_stop:
                return True
        return False

    # -- VCT 防守应手枚举：威胁手四线前后 4 格直接堵点 + 对方反先点，
    #    只保留落子后 side 不再一步必杀的应手（_pzReplies） --
    def replies(self, b, side, opp, mr, mc):
        cand = {}
        for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
            for k in range(1, 5):
                for (r, c) in ((mr + dr * k, mc + dc * k), (mr - dr * k, mc - dc * k)):
                    if 0 <= r < 15 and 0 <= c < 15 and b[r][c] == 0:
                        cand[(r, c)] = 1
        for (r, c) in vct_moves(b, opp):       # 反先点
            cand[(r, c)] = 1
        out = []
        for (r, c) in cand:
            self._alive()
            b[r][c] = opp
            still_mating = self.mating(b, side)
            b[r][c] = 0
            if not still_mating:
                out.append((r, c))
        return out

    # -- VCF（_pzVcf），返回 (r, c, 攻击手数) 或 None --
    def vcf(self, b, side, depth, fixed=None):
        self.vcf_base = self.vcf_nodes        # 单次顶层调用的节点预算起点
        return self._vcf(b, side, depth, fixed)

    def _vcf(self, b, side, depth, fixed=None):
        if depth <= 0:
            return None
        self._tick_vcf()
        opp = 3 - side
        moves = vcf_moves(b, side)
        if fixed is not None:
            moves = [m for m in moves if m == fixed]
        for (r, c) in moves:
            b[r][c] = side
            if check_win_at(b, r, c):
                b[r][c] = 0
                return (r, c, 1)
            th = threat_of(b, r, c, side)
            if th["fourOpen"] >= 1:            # 活四：堵一端则另一端成五
                b[r][c] = 0
                return (r, c, 1)
            if win_moves(b, opp):              # 对方可先成五，此路不通
                b[r][c] = 0
                continue
            reps = win_moves(b, side)          # 我方冲四成五端点 = 对方必堵点集
            if not reps:
                b[r][c] = 0
                continue
            all_win = True
            worst = 1
            for (rr, cc) in reps:
                b[rr][cc] = opp
                sub = self._vcf(b, side, depth - 1)
                b[rr][cc] = 0
                if not sub:
                    all_win = False
                    break
                if sub[2] + 1 > worst:
                    worst = sub[2] + 1
            b[r][c] = 0
            if all_win:
                return (r, c, worst)
        return None

    # -- VCT（_pzVct），返回 (r, c, 攻击手数) 或 None --
    def vct(self, b, side, depth, fixed=None):
        if depth <= 0:
            return None
        self._tick_vct()
        opp = 3 - side
        moves = vct_moves(b, side)
        if fixed is not None:
            moves = [m for m in moves if m == fixed]
        for (r, c) in moves:
            b[r][c] = side
            if check_win_at(b, r, c):
                b[r][c] = 0
                return (r, c, 1)
            if win_moves(b, opp):              # 对方可先成五反杀
                b[r][c] = 0
                continue
            th = threat_of(b, r, c, side)
            is_kill = (th["fourOpen"] >= 1 or th["fourRush"] >= 2 or
                       (th["fourRush"] >= 1 and th["threeLive"] >= 1) or
                       th["threeLive"] >= 2)
            reps = self.replies(b, side, opp, r, c)
            if is_kill and not reps:           # 一步必杀，无解
                b[r][c] = 0
                return (r, c, 1)
            if not reps:
                b[r][c] = 0
                continue
            all_win = True
            worst = 1
            for (rr, cc) in reps:
                b[rr][cc] = opp
                sub = None
                if not win_moves(b, opp):      # 对方反造成五则攻击节奏被破
                    sub = self.vct(b, side, depth - 1)
                b[rr][cc] = 0
                if not sub:
                    all_win = False
                    break
                if sub[2] + 1 > worst:
                    worst = sub[2] + 1
            b[r][c] = 0
            if all_win:
                return (r, c, worst)
        return None


def find_kill(board, side, budget_ms=600, vcf_depth=24, vct_depth=14,
              vct_node_cap=40000, fixed=None):
    """在 board 副本上先查 VCF 再查 VCT。

    返回 dict：{kind:0 无 / 1 VCF / 2 VCT, r, c, moves}。超时 / 节点超限按未命中处理
    （交给主搜索），绝不向调用方抛异常、绝不修改原棋盘。
    """
    start = time.time()
    work = clone_board(board)
    # VCF 快而准，先给它一部分预算
    vcf_deadline = start + min(max(budget_ms * 0.45, 120), 700) / 1000.0
    full_deadline = start + budget_ms / 1000.0
    try:
        s = Solver(vcf_deadline, vct_node_cap=vct_node_cap)
        v = s.vcf(work, side, vcf_depth, fixed=fixed)
        if v:
            return {"kind": 1, "r": v[0], "c": v[1], "moves": v[2]}
    except SolverTimeout:
        pass
    try:
        s = Solver(full_deadline, vct_node_cap=vct_node_cap)
        t = s.vct(work, side, vct_depth, fixed=fixed)
        if t:
            return {"kind": 2, "r": t[0], "c": t[1], "moves": t[2]}
    except SolverTimeout:
        pass
    return {"kind": 0, "r": -1, "c": -1, "moves": 0}
