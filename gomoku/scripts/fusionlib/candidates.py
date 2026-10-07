# -*- coding: utf-8 -*-
"""候选点生成与威胁点枚举（移植 Worker _wrCandidates / _wrWinMoves /
_wrVcfMoves / _wrVctMoves / _wrScanThreats / _countLiveFour）。

候选只取已有棋子 2 格邻域内空点（保住跳型关键点，不收敛到 1 格）；基础启发分
不调用 threat_of（廉价），威胁点枚举（VCF/VCT）才做落子棋型判定。
"""

from .board import SIZE, EMPTY, BLACK, WHITE, DIRS4, in_board, check_win_at
from .patterns import threat_of, is_forbidden

WR_MIN_HEUR = 3.0


def _collect(board, me):
    """收集 2 格邻域空点并打基础启发分，返回按分降序的 [(r, c, h)]（不 cap、不滤禁手）。"""
    opp = 3 - me
    h_arr = [[0.0] * SIZE for _ in range(SIZE)]
    pos = [[-1] * SIZE for _ in range(SIZE)]
    items = []
    for r in range(SIZE):
        for c in range(SIZE):
            v = board[r][c]
            if not v:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    nr, nc = r + dr, c + dc
                    if not in_board(nr, nc) or board[nr][nc]:
                        continue
                    if pos[nr][nc] < 0:
                        pos[nr][nc] = len(items)
                        items.append((nr, nc))
                    d = max(abs(dr), abs(dc))
                    h_arr[nr][nc] += (3 if v == me else 2) * (4 if d <= 1 else 1)

    scored = []
    for (r, c) in items:
        h = h_arr[r][c] + 6.0 - max(abs(r - 7), abs(c - 7)) * 0.3
        # 对方 >=3 连延长线 = 活三/冲四必堵点，高权防止被己方邻域高分挤出候选
        for dr, dc in DIRS4:
            op = 0
            nr, nc = r + dr, c + dc
            while in_board(nr, nc) and board[nr][nc] == opp:
                op += 1
                nr += dr
                nc += dc
            nr, nc = r - dr, c - dc
            while in_board(nr, nc) and board[nr][nc] == opp:
                op += 1
                nr -= dr
                nc -= dc
            if op >= 3:
                h += 200000.0
                break
        # 注：成五 / 堵五不在此对每点落子判定（那是搜索热点、且与 win_moves 重复）；
        # 成五由 engine/win_moves 显式处理，搜索树内由落子后的 check_win_at 单点判定。
        scored.append((r, c, h))

    scored.sort(key=lambda x: x[2], reverse=True)
    return scored


def candidate_moves(board, limit, me, forbid=0):
    """排序 + 弱阈丢弃 + cap 后的候选坐标列表；renju 下黑棋过滤禁手点。"""
    scored = _collect(board, me)
    out = []
    for (r, c, h) in scored:
        if h < WR_MIN_HEUR:
            break
        if forbid and me == BLACK and is_forbidden(board, r, c):
            continue
        out.append((r, c))
        if len(out) >= limit:
            break
    return out


def win_moves(board, color):
    """color 一步成五的全部空点（去重，成五点在 renju 下对黑也合法，不过滤禁手）。"""
    out = []
    for (r, c, _h) in _collect(board, color):
        board[r][c] = color
        win = check_win_at(board, r, c)
        board[r][c] = EMPTY
        if win:
            out.append((r, c))
    return out


def vcf_moves(board, color):
    """VCF 候选：落子后成五 / 活四 / 冲四（含断四）的点，按威胁强度降序。"""
    out = []
    for (r, c, _h) in _collect(board, color):
        board[r][c] = color
        win = check_win_at(board, r, c)
        th = None if win else threat_of(board, r, c, color)
        board[r][c] = EMPTY
        if win:
            out.append((r, c, 1e9))
        elif th["fourOpen"] >= 1:
            out.append((r, c, 1e8 + th["fourOpen"] * 1e7))
        elif th["fourRush"] >= 1:
            out.append((r, c, 1e7 + th["fourRush"] * 1e6))
    out.sort(key=lambda x: x[2], reverse=True)
    return [(r, c) for (r, c, _sc) in out]


def vct_moves(board, color, cap=8):
    """VCT 候选：落子后成五 / 活四 / 冲四 / 活三的点，按强度降序并 cap。"""
    out = []
    for (r, c, _h) in _collect(board, color):
        board[r][c] = color
        win = check_win_at(board, r, c)
        th = None if win else threat_of(board, r, c, color)
        board[r][c] = EMPTY
        if win:
            out.append((r, c, 1e9))
        elif th["fourOpen"] >= 1:
            out.append((r, c, 1e8))
        elif th["fourRush"] >= 1:
            out.append((r, c, 1e7 + th["threeLive"] * 1e6))
        elif th["threeLive"] >= 1:
            out.append((r, c, 1e6))
    out.sort(key=lambda x: x[2], reverse=True)
    return [(r, c) for (r, c, _sc) in out[:cap]]


def scan_threats(board, color):
    """快判一手是否能成四三 / 双冲四（候选点落子后统计）。"""
    t = {"fourThree": 0, "doubleFour": 0}
    for (r, c, _h) in _collect(board, color):
        board[r][c] = color
        th = threat_of(board, r, c, color)
        board[r][c] = EMPTY
        if th["fourRush"] >= 2:
            t["doubleFour"] = 1
        if th["fourRush"] >= 1 and th["threeLive"] >= 1:
            t["fourThree"] = 1
    return t


def count_live_four(board, color):
    """全盘已成型活四（011110）的数量（线扫描，命中段 mark 防重复）。"""
    cnt = 0
    from .evaluate import get_lines
    for line in get_lines(board):
        s = []
        for ch in line:
            v = ord(ch) - 48
            s.append("1" if v == color else ("2" if v == (3 - color) else "0"))
        s = "".join(s)
        while "011110" in s:
            i = s.index("011110")
            cnt += 1
            s = s[:i] + "######" + s[i + 6:]
    return cnt
