# -*- coding: utf-8 -*-
"""局面静态评估。

采用 rules.evaluateFor 的**全盘线扫描**口径（PATTERNS 已含跳型分值），比浏览器
Worker 内部 _wrEvalBoard 的"只数连续段"更全（跳活三 / 跳冲四 / 断三 / 远跳活二都
入账）——这是本引擎相对 Worker 的静态评估超越点。评估为 color 视角：正值对 color
有利，供 negamax 直接使用。

性能（fusion-2.1）：
- 线的坐标表在导入时算好，get_lines 只做取值 + join，不再每次跑坐标算术；
- 棋型串重映射改用 str.translate（C 实现），替代逐字符 Python 循环；
- 评估结果按 (Zobrist, 行棋方) 缓存：搜索里转置局面重复评估比例很高，这一项把
  叶节点评估成本压到接近一次字典查找。
"""

import os
import re

from .board import SIZE, EMPTY, BLACK, WHITE, NEIGH2, compute_hash
from .patterns import line_score, line_shapes

# 组合威胁加成开关（A/B 用：FUSION_COMBO=0 可关掉，便于隔离评估改动的影响）
COMBO_ON = os.environ.get("FUSION_COMBO", "1") != "0"

# 位置权重：中心 > 边缘（弈心开局哲学）。_POS_WEIGHTS[r*SIZE+c] = max(1, 10-d*1.2)
POS_WEIGHTS = [0.0] * (SIZE * SIZE)
for _r in range(SIZE):
    for _c in range(SIZE):
        _d = max(abs(_r - 7), abs(_c - 7))
        POS_WEIGHTS[_r * SIZE + _c] = max(1.0, 12.0 - _d * 1.3)

_CH = ("0", "1", "2")

# 全部横 / 竖 / 主对角 / 副对角线的坐标表（长度 >=5），导入时算一次
_LINE_COORDS = []
for _r in range(SIZE):
    _LINE_COORDS.append([(_r, _c) for _c in range(SIZE)])
for _c in range(SIZE):
    _LINE_COORDS.append([(_r, _c) for _r in range(SIZE)])
for _d in range(-(SIZE - 1), SIZE):
    _coords = [(_r, _r - _d) for _r in range(SIZE) if 0 <= _r - _d < SIZE]
    if len(_coords) >= 5:
        _LINE_COORDS.append(_coords)
for _d in range(0, 2 * (SIZE - 1) + 1):
    _coords = [(_r, _d - _r) for _r in range(SIZE) if 0 <= _d - _r < SIZE]
    if len(_coords) >= 5:
        _LINE_COORDS.append(_coords)


def get_lines(board):
    """生成所有横 / 竖 / 两条对角方向、长度 >=5 的线（数字字符 '0'/'1'/'2'）。

    与 rules.getLines 索引方式保持一致。
    """
    ch = _CH
    return ["".join([ch[board[r][c]] for (r, c) in coords]) for coords in _LINE_COORDS]


def mobility(board, me):
    """机动性：己方与对方棋子 2 格邻域内空点数量之差 × 20（rules._mobility）。"""
    opp = 3 - me
    my_empty = 0
    opp_empty = 0
    nb = NEIGH2
    for r in range(SIZE):
        row = board[r]
        for c in range(SIZE):
            v = row[c]
            if not v:
                continue
            cnt = 0
            for (nr, nc, _idx, _near) in nb[r * SIZE + c]:
                if not board[nr][nc]:
                    cnt += 1
            if v == me:
                my_empty += cnt
            else:
                opp_empty += cnt
    return (my_empty - opp_empty) * 20


# 评估缓存：key = (Zobrist, 行棋方)。搜索里转置局面重复率很高。
_EVAL_CACHE = {}
_EVAL_LIMIT = 200000
_EVAL_STATS = [0, 0]          # [命中, 未命中]


def reset_eval_cache():
    _EVAL_CACHE.clear()
    _EVAL_STATS[0] = 0
    _EVAL_STATS[1] = 0


def combo_bonus(counts):
    """组合威胁加成：同一方在**不同线**上同时存在四/活三时的额外价值。

    线分是逐线线性相加的，天生低估组合：双活三（30k）会被单冲四（65k）压住，
    但实战里双活三往往比一个可被堵的冲四更强。这里按已成型威胁的线数补一层：
    - 双四（两条线各有一个四）→ 近似必胜；
    - 四三（一条线有四、另一条线有活三）→ 强制胜（挡四则三成活四）；
    - 双活三 → 强攻。
    counts = (five, fourOpen, fourRush, threeLive)。
    """
    if not COMBO_ON:
        return 0.0
    five, four_open, four_rush, three_live = counts
    if five:
        return 0.0                      # 已成五，胜负已分，不叠加
    n4 = four_open + four_rush
    bonus = 0.0
    if n4 >= 2:
        bonus += 300000.0
    if n4 >= 1 and three_live >= 1:
        bonus += 250000.0
    elif three_live >= 2:
        bonus += 90000.0
    return bonus


def evaluate_for(board, me, h=None):
    """color=me 视角的局面分：双方棋型线分差 + 位置权重差 + 机动性差。

    h 为当前局面的 Zobrist（搜索里已有，传入即可命中缓存）；不传则现算。
    """
    if h is None:
        h = compute_hash(board)
    key = (h, me)
    cached = _EVAL_CACHE.get(key)
    if cached is not None:
        _EVAL_STATS[0] += 1
        return cached
    _EVAL_STATS[1] += 1

    opp = 3 - me
    me_sc = 0
    opp_sc = 0
    me_sh = [0, 0, 0, 0]
    opp_sh = [0, 0, 0, 0]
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
        a = line_shapes(line, me)
        b = line_shapes(line, opp)
        for k in range(4):
            me_sh[k] += a[k]
            opp_sh[k] += b[k]
    val = (me_sc - opp_sc + mobility(board, me)
           + combo_bonus(me_sh) - combo_bonus(opp_sh))

    if len(_EVAL_CACHE) > _EVAL_LIMIT:
        _EVAL_CACHE.clear()
    _EVAL_CACHE[key] = val
    return val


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
