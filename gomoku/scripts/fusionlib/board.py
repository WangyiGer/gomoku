# -*- coding: utf-8 -*-
"""棋盘、坐标、胜负判定与确定性 64 位 Zobrist 哈希。

全部为纯函数 / 显式落子撤销，评估与搜索函数**绝不修改入参棋盘**（复盘模块曾因
评估函数清空落子点而出现 bug，此处从地基上避免）。
"""

import random

SIZE = 15
EMPTY = 0
BLACK = 1
WHITE = 2
# 横、竖、主对角、副对角
DIRS4 = ((0, 1), (1, 0), (1, 1), (1, -1))

_MASK64 = (1 << 64) - 1


def in_board(r, c):
    return 0 <= r < SIZE and 0 <= c < SIZE


def opponent(color):
    """1(黑) <-> 2(白)。"""
    return 3 - color


def new_board():
    return [[EMPTY] * SIZE for _ in range(SIZE)]


def clone_board(board):
    return [row[:] for row in board]


def board_from_moves(moves):
    """历史着法 [[r, c], ...]（黑先，黑白交替）-> 15x15 棋盘（0/1/2）。"""
    board = new_board()
    for i, m in enumerate(moves):
        r, c = m[0], m[1]
        board[r][c] = BLACK if i % 2 == 0 else WHITE
    return board


def side_to_move(move_count):
    """黑先：偶数手时轮到黑。传入当前已落子数（=len(moves)）。"""
    return BLACK if move_count % 2 == 0 else WHITE


def stone_count(board):
    n = 0
    for row in board:
        for v in row:
            if v:
                n += 1
    return n


def check_win_at(board, r, c):
    """过 (r,c) 四方向统计同色连子，>=5 则返回胜方颜色，否则返回 0。

    与 rules.checkWinAt 一致：以落子点为中心向两端延伸。
    """
    color = board[r][c]
    if not color:
        return 0
    for dr, dc in DIRS4:
        cnt = 1
        rr, cc = r + dr, c + dc
        while in_board(rr, cc) and board[rr][cc] == color:
            cnt += 1
            rr += dr
            cc += dc
        rr, cc = r - dr, c - dc
        while in_board(rr, cc) and board[rr][cc] == color:
            cnt += 1
            rr -= dr
            cc -= dc
        if cnt >= 5:
            return color
    return 0


def has_five(board, color):
    """全盘是否已有 color 的五连（供终局/快判）。"""
    for r in range(SIZE):
        for c in range(SIZE):
            if board[r][c] == color and check_win_at(board, r, c):
                return True
    return False


def board_full(board):
    for row in board:
        for v in row:
            if not v:
                return False
    return True


# ---------------------------------------------------------------------------
# 确定性 64 位 Zobrist：固定种子，跨进程 / 跨机器可复现（旧版用每进程随机 32 位，
# 冲突率高且不可复现）。黑先规则下行棋方由棋子数奇偶唯一确定，故不再单独异或
# 行棋方 key（与 Worker _wrHash 口径一致）。
# ---------------------------------------------------------------------------
_ZOBRNG = random.Random(0x5EED5105F0510)   # 固定种子
_ZOB = [[[0, 0, 0] for _ in range(SIZE)] for _ in range(SIZE)]
for _r in range(SIZE):
    for _c in range(SIZE):
        _ZOB[_r][_c][BLACK] = _ZOBRNG.getrandbits(64)
        _ZOB[_r][_c][WHITE] = _ZOBRNG.getrandbits(64)


def zob_at(r, c, color):
    return _ZOB[r][c][color]


def compute_hash(board):
    h = 0
    for r in range(SIZE):
        row = board[r]
        for c in range(SIZE):
            v = row[c]
            if v:
                h ^= _ZOB[r][c][v]
    return h & _MASK64


def neighborhood_empty(board, radius=2):
    """返回所有已落子点 radius 格邻域内的空点列表（候选空间，含中心天元兜底）。

    候选必须保持 2 格邻域：跳型关键点（跳三/跳四）依赖更大邻域，收敛到 1 格会
    直接掉棋力（本地踩坑结论）。
    """
    seen = [[False] * SIZE for _ in range(SIZE)]
    pts = []
    any_stone = False
    for r in range(SIZE):
        for c in range(SIZE):
            if not board[r][c]:
                continue
            any_stone = True
            for dr in range(-radius, radius + 1):
                for dc in range(-radius, radius + 1):
                    rr, cc = r + dr, c + dc
                    if in_board(rr, cc) and board[rr][cc] == EMPTY and not seen[rr][cc]:
                        seen[rr][cc] = True
                        pts.append((rr, cc))
    if not any_stone:
        return [(7, 7)]
    return pts
