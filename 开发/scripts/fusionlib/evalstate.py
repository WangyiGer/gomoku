# -*- coding: utf-8 -*-
"""增量评估：搜索内维护每条线的字符 / 线分 / 位置分 / 机动性，落子只重算 4 条线。

背景：evaluate_for 每次评估都要重建 58 条线、跑 116 次 line_score 与一次全盘机动性
扫描（实测 ~120µs）。而搜索里每个节点只落一子——横竖斜四条线变化，其余 54 条线的
分数完全不变。这里把评估拆成「增量状态」：place/undo 各 O(4 条线)，叶节点取分 O(1)。

口径与 evaluate_for **逐项一致**（tests 里有随机走子对拍）：
    score(color) = Σ线分(color) - Σ线分(对方)
                 + Σ位置权(color) - Σ位置权(对方)
                 + (己方空邻数 - 对方空邻数) * 20
"""

from .board import SIZE, NEIGH2, NEIGH2F
from .evaluate import _LINE_COORDS, POS_WEIGHTS, combo_bonus
from .patterns import line_score, line_shapes

_CH = ("0", "1", "2")

# evaluate_for 里位置权是 POS_WEIGHTS * 50（中心 500、边缘约 50），这里预先乘好
_PW = [p * 50.0 for p in POS_WEIGHTS]

N_LINES = len(_LINE_COORDS)

# 格子扁平下标 -> [(线号, 线内位置), ...]（每格恰好属于 4 条线）
_CELL_LINES = [[] for _ in range(SIZE * SIZE)]
for _li, _coords in enumerate(_LINE_COORDS):
    for _pos, (_r, _c) in enumerate(_coords):
        _CELL_LINES[_r * SIZE + _c].append((_li, _pos))


class EvalState:
    """与棋盘同步的增量评估状态。一次 search 建一次，贯穿整棵搜索树。"""

    __slots__ = ("board", "ch", "sc", "scsum", "sh", "shsum", "pos", "mob",
                 "stack", "flat", "stones")

    def __init__(self, board):
        self.board = board
        flat = [0] * (SIZE * SIZE)
        stones = []
        for r in range(SIZE):
            row = board[r]
            for c in range(SIZE):
                v = row[c]
                if v:
                    flat[r * SIZE + c] = v
                    stones.append(r * SIZE + c)
        self.flat = flat
        self.stones = stones
        ch = [["0"] * len(coords) for coords in _LINE_COORDS]
        for r in range(SIZE):
            row = board[r]
            for c in range(SIZE):
                v = row[c]
                if v:
                    for (li, pos) in _CELL_LINES[r * SIZE + c]:
                        ch[li][pos] = _CH[v]
        self.ch = ch

        sc = [[0] * N_LINES, [0] * N_LINES]
        scsum = [0, 0]
        sh = [[None] * N_LINES, [None] * N_LINES]
        shsum = [[0, 0, 0, 0], [0, 0, 0, 0]]
        for li in range(N_LINES):
            s = "".join(ch[li])
            a = line_score(s, 1)
            b = line_score(s, 2)
            sc[0][li] = a
            sc[1][li] = b
            scsum[0] += a
            scsum[1] += b
            pa = line_shapes(s, 1)
            pb = line_shapes(s, 2)
            sh[0][li] = pa
            sh[1][li] = pb
            for k in range(4):
                shsum[0][k] += pa[k]
                shsum[1][k] += pb[k]
        self.sh = sh
        self.shsum = shsum
        self.sc = sc
        self.scsum = scsum

        pos = [0.0, 0.0]
        mob = [0, 0]
        for r in range(SIZE):
            row = board[r]
            for c in range(SIZE):
                v = row[c]
                if not v:
                    continue
                pos[v - 1] += _PW[r * SIZE + c]
                ci = v - 1
                for (_nr, _nc, _idx, _near) in NEIGH2[r * SIZE + c]:
                    if not board[_nr][_nc]:
                        mob[ci] += 1
        self.pos = pos
        self.mob = mob
        self.stack = []

    # -- 落子 / 撤销（调用方负责同步 board[r][c]） --
    def place(self, r, c, color):
        b = self.board
        ch = self.ch
        sc = self.sc
        scsum = self.scsum
        sh = self.sh
        shsum = self.shsum
        changes = []
        for (li, pos) in _CELL_LINES[r * SIZE + c]:
            row = ch[li]
            old_ch = row[pos]
            old0 = sc[0][li]
            old1 = sc[1][li]
            olda = sh[0][li]
            oldb = sh[1][li]
            row[pos] = _CH[color]
            s = "".join(row)
            n0 = line_score(s, 1)
            n1 = line_score(s, 2)
            sc[0][li] = n0
            sc[1][li] = n1
            scsum[0] += n0 - old0
            scsum[1] += n1 - old1
            na = line_shapes(s, 1)
            nb = line_shapes(s, 2)
            sh[0][li] = na
            sh[1][li] = nb
            for k in range(4):
                shsum[0][k] += na[k] - olda[k]
                shsum[1][k] += nb[k] - oldb[k]
            changes.append((li, pos, old_ch, old0, old1, olda, oldb))

        ci = color - 1
        pos0 = self.pos[0]
        pos1 = self.pos[1]
        self.pos[ci] += _PW[r * SIZE + c]

        mob0 = self.mob[0]
        mob1 = self.mob[1]
        mob = self.mob
        nb = NEIGH2F[r * SIZE + c]
        # 该点由空变实：(邻近棋子, 此点) 这一批「空邻对」消失
        for (j, _near) in nb:
            v = self.flat[j]
            if v:
                mob[v - 1] -= 1
        # 新落下的子贡献：周围每个空点算一个空邻
        for (j, _near) in nb:
            if not self.flat[j]:
                mob[ci] += 1
        self.flat[r * SIZE + c] = color
        self.stones.append(r * SIZE + c)

        self.stack.append((changes, pos0, pos1, mob0, mob1, r * SIZE + c))

    def undo(self):
        changes, pos0, pos1, mob0, mob1, idx = self.stack.pop()
        self.flat[idx] = 0
        self.stones.pop()
        sc = self.sc
        scsum = self.scsum
        ch = self.ch
        sh = self.sh
        shsum = self.shsum
        for (li, pos, old_ch, old0, old1, olda, oldb) in changes:
            ch[li][pos] = old_ch
            scsum[0] += old0 - sc[0][li]
            scsum[1] += old1 - sc[1][li]
            sc[0][li] = old0
            sc[1][li] = old1
            na = sh[0][li]
            nb = sh[1][li]
            for k in range(4):
                shsum[0][k] += olda[k] - na[k]
                shsum[1][k] += oldb[k] - nb[k]
            sh[0][li] = olda
            sh[1][li] = oldb
        self.pos[0] = pos0
        self.pos[1] = pos1
        self.mob[0] = mob0
        self.mob[1] = mob1

    def score(self, color):
        """color 视角局面分（与 evaluate_for 同口径，含组合威胁加成）。"""
        ci = color - 1
        oi = 1 - ci
        return int((self.scsum[ci] + self.pos[ci])
                   - (self.scsum[oi] + self.pos[oi])
                   + (self.mob[ci] - self.mob[oi]) * 20
                   + combo_bonus(self.shsum[ci]) - combo_bonus(self.shsum[oi]))
