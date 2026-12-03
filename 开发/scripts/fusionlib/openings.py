# -*- coding: utf-8 -*-
"""开局库：专业开局（花月 / 浦月 / 恒星 / 寒星 / 残月 / 疏星 / 角田月 等）+
90/180/270 度旋转对称展开。与 Worker 的 _BASE_OPENINGS / OPENINGS 保持同一套开局数据口径。

坐标围绕棋盘中心 (7,7) 做 90 度旋转；只依赖对称等价，旋转方向命名不影响棋力。
查询函数接收一个 random.Random 实例（engine 用局面哈希做种子），保证同局面可
复现、不同局面有多样性。
"""

from .board import BLACK, EMPTY
from .patterns import is_forbidden

_BASE_OPENINGS = [
    {"name": "花月", "third": [6, 8],
     "b5": {"7,8": [[8, 6], [8, 8], [8, 9]], "8,9": [[8, 6], [8, 8], [7, 8]], "9,7": [[8, 8], [8, 9]]}},
    {"name": "浦月", "third": [8, 8],
     "b5": {"7,8": [[9, 9], [9, 8]], "6,6": [[9, 9], [8, 7]], "9,8": [[8, 6], [8, 7]]}},
    {"name": "恒星", "third": [7, 9],
     "b5": {"7,8": [[8, 8]], "8,7": [[8, 8]], "8,8": [[7, 8]], "9,7": [[7, 8], [6, 9]]}},
    {"name": "寒星", "third": [5, 7],
     "b5": {"5,8": [[7, 6], [6, 6], [6, 8]], "5,9": [[7, 5], [6, 6]],
            "4,7": [[8, 6], [6, 8]], "6,9": [[7, 5], [6, 6], [6, 8]]}},
    {"name": "残月", "third": [6, 9],
     "b5": {"7,9": [[8, 8]], "7,6": [[5, 6]], "8,10": [[8, 8], [9, 9]]}},
    {"name": "疏星", "third": [4, 7],
     "b5": {"5,7": [[6, 6], [6, 8]], "3,7": [[5, 6], [5, 8]],
            "4,6": [[5, 7], [6, 7]], "4,8": [[5, 7], [6, 7]]}},
    {"name": "角田月", "third": [6, 6],
     "b5": {"7,6": [[8, 6], [8, 7]], "6,7": [[8, 6], [8, 7]],
            "5,5": [[6, 7], [7, 6]], "6,8": [[5, 6], [7, 6]]}},
    {"name": "花月强", "third": [6, 8],
     "b5": {"7,8": [[8, 6], [8, 8], [7, 9]], "8,9": [[8, 6], [7, 8]], "9,7": [[8, 8], [7, 9], [9, 9]]}},
    {"name": "浦月强", "third": [8, 8],
     "b5": {"7,8": [[9, 9], [8, 9], [9, 7]], "6,6": [[9, 9], [8, 7]],
            "9,8": [[8, 6], [8, 7], [9, 7]]}},
    {"name": "禁手攻", "third": [5, 9],
     "b5": {"6,9": [[8, 8], [7, 9]], "4,9": [[6, 8], [6, 10]],
            "5,8": [[7, 8], [6, 9]], "5,10": [[7, 10], [6, 9]]}},
]
_ROT_SUF = ["", "·旋90", "·旋180", "·旋270"]


def _rot(r, c, k):
    if k == 0:
        return (r, c)
    if k == 1:
        return (c, 14 - r)      # 顺时针 90
    if k == 2:
        return (14 - r, 14 - c)  # 180
    return (14 - c, r)          # 顺时针 270


def _build():
    black_third = []
    black5 = {}
    white4 = {}
    for base in _BASE_OPENINGS:
        for k in range(4):
            name = base["name"] + _ROT_SUF[k]
            r3, c3 = _rot(base["third"][0], base["third"][1], k)
            black_third.append({"name": name, "pos": (r3, c3)})
            b5m = {}
            w4c = []
            for wk in base["b5"]:
                wr, wc = (int(x) for x in wk.split(","))
                nw4r, nw4c = _rot(wr, wc, k)
                w4c.append((nw4r, nw4c))
                b5m["%d,%d" % (nw4r, nw4c)] = [_rot(r, c, k) for (r, c) in base["b5"][wk]]
            black5[name] = b5m
            key = "%d,%d" % (r3, c3)
            white4.setdefault(key, [])
            white4[key].extend(w4c)
    for key in white4:       # 同黑 3 坐标下白 4 候选去重
        seen = set()
        uniq = []
        for p in white4[key]:
            if p not in seen:
                seen.add(p)
                uniq.append(p)
        white4[key] = uniq
    return black_third, black5, white4


BLACK_THIRD, BLACK5, WHITE4 = _build()


def opening_third(rng):
    """黑第 3 手：返回 (r, c, opening_name)。"""
    o = BLACK_THIRD[rng.randrange(len(BLACK_THIRD))]
    return o["pos"][0], o["pos"][1], o["name"]


def opening_white4(b3, rng):
    """白第 4 手：b3 为黑第 3 手 (r,c)，返回 (r,c) 或 None。"""
    picks = WHITE4.get("%d,%d" % (b3[0], b3[1]))
    if not picks:
        return None
    r, c = picks[rng.randrange(len(picks))]
    return (r, c)


def opening_black5(name, w4, board, rng, forbid=0):
    """黑第 5 手：按开局名与白第 4 手坐标查表，随机挑合法（非禁手）点。"""
    picks = BLACK5.get(name, {}).get("%d,%d" % (w4[0], w4[1]))
    if not picks:
        return None
    ps = list(picks)
    rng.shuffle(ps)
    for (r, c) in ps:
        if board[r][c] == EMPTY and not (forbid and is_forbidden(board, r, c)):
            return (r, c)
    return None
