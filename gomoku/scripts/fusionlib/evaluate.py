# -*- coding: utf-8 -*-
"""局面静态评估。

采用 rules.evaluateFor 的**全盘线扫描**口径（PATTERNS 已含跳型分值），比浏览器
Worker 内部 _wrEvalBoard 的"只数连续段"更全（跳活三 / 跳冲四 / 断三 / 远跳活二都
入账）——这是本引擎相对 Worker 的静态评估超越点。评估为 color 视角：正值对 color
有利，供 negamax 直接使用。
"""

import re

from .board import SIZE, EMPTY, BLACK, WHITE, in_board
from .patterns import line_score

# 位置权重：中心 > 边缘（弈心开局哲学）。_POS_WEIGHTS[r*SIZE+c] = max(1, 10-d*1.2)
POS_WEIGHTS = [0.0] * (SIZE * SIZE)
for _r in range(SIZE):
    for _c in range(SIZE):
        _d = max(abs(_r - 7), abs(_c - 7))
        POS_WEIGHTS[_r * SIZE + _c] = max(1.0, 12.0 - _d * 1.3)


def get_lines(board):
    """生成所有横 / 竖 / 两条对角方向、长度 >=5 的线（数字字符 '0'/'1'/'2'）。

    与 rules.getLines 索引方式保持一致。
    """
    lines = []
    s = ""
    for r in range(SIZE):
        s = "".join(str(board[r][c]) for c in range(SIZE))
        lines.append(s)
    for c in range(SIZE):
        s = "".join(str(board[r][c]) for r in range(SIZE))
        lines.append(s)
    # 主对角 r - c = d
    for d in range(-(SIZE - 1), SIZE):
        s = ""
        for r in range(SIZE):
            c = r - d
            if 0 <= c < SIZE:
                s += str(board[r][c])
        if len(s) >= 5:
            lines.append(s)
    # 副对角 r + c = d
    for d in range(0, 2 * (SIZE - 1) + 1):
        s = ""
        for r in range(SIZE):
            c = d - r
            if 0 <= c < SIZE:
                s += str(board[r][c])
        if len(s) >= 5:
            lines.append(s)
    return lines


def mobility(board, me):
    """机动性：己方与对方棋子 2 格邻域内空点数量之差 × 15（rules._mobility）。"""
    opp = 3 - me
    my_empty = 0
    opp_empty = 0
    for r in range(SIZE):
        for c in range(SIZE):
            v = board[r][c]
            if not v:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    rr, cc = r + dr, c + dc
                    if in_board(rr, cc) and board[rr][cc] == EMPTY:
                        if v == me:
                            my_empty += 1
                        else:
                            opp_empty += 1
    return (my_empty - opp_empty) * 20


def evaluate_for(board, me):
    """color=me 视角的局面分：双方棋型线分差 + 位置权重差 + 机动性差。"""
    opp = 3 - me
    me_sc = 0
    opp_sc = 0
    for r in range(SIZE):
        for c in range(SIZE):
            v = board[r][c]
            if not v:
                continue
            pw = POS_WEIGHTS[r * SIZE + c] * 50.0   # 中心 500，边缘约 50
            if v == me:
                me_sc += pw
            else:
                opp_sc += pw
    for line in get_lines(board):
        me_sc += line_score(line, me)
        opp_sc += line_score(line, opp)
    return me_sc - opp_sc + mobility(board, me)


# 已成型威胁分类（只看盘上现有棋子，不临时落子、绝不修改棋盘）。按强度从高到低
# 匹配，命中段 mark 成 '#'，避免活四 011110 被重复数成活三 01110 等模式重叠。
_SHAPE_GROUPS = [
    ("five", [r"11111"]),
    ("fourOpen", [r"011110"]),
    ("fourRush", [r"011112", r"211110", r"011101", r"10111", r"11011", r"11101"]),
    ("threeLive", [r"01110", r"010110", r"011010"]),
]


def _line_shape_counts(raw, color):
    """一条原始数字串相对 color 的已成型威胁计数（纯字符串，不改棋盘）。"""
    opp = 3 - color
    s = "".join("1" if ch == str(color) else ("2" if ch == str(opp) else "0")
                for ch in raw)
    if s.count("1") < 2:
        return None
    counts = {}
    for cat, pats in _SHAPE_GROUPS:
        n = 0
        for p in pats:
            ms = list(re.finditer(p, s))
            n += len(ms)
            for m in reversed(ms):
                s = s[:m.start()] + "#" * (m.end() - m.start()) + s[m.end():]
        counts[cat] = n
    return counts


def count_shapes(board, color):
    """全盘统计 color **已在盘上成型**的威胁数量：
    {five, fourOpen, fourRush, threeLive}。纯线扫描、不修改棋盘。

    用于防守触发判定（只应对对方已造出的活三/活四/成五，不把"潜力点"当威胁）。
    """
    tot = {"five": 0, "fourOpen": 0, "fourRush": 0, "threeLive": 0}
    for line in get_lines(board):
        c = _line_shape_counts(line, color)
        if c:
            for k in tot:
                tot[k] += c[k]
    return tot
