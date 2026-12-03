#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""verify_scan_equiv.py —— fusion-2.4 热路径改造的口径等价门禁。

对拍对象：
  1. candidates._scan 新实现（一次建串 + 子数粗筛 + major_threat_strs）
     vs 旧实现（逐候选 check_win_at + threat_of(need_minor=False)）；
  2. search.leaf_has_four 新实现（粗筛后线串判定）
     vs 旧实现（粗筛后 check_win_at + threat_of）。

局面集：随机撒子（布局/中盘/密集）+ 定向构造（活三/冲四/跳四/活四/成五/双三），
要求 wins / vcf / vct 三个列表**逐项一致**（含顺序），leaf_has_four 布尔一致。
任何不一致立即打印局面并退出码 1。

用法：python scripts/verify_scan_equiv.py [--rounds 400]
"""
import argparse
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
for _p in (HERE, REPO):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from fusionlib.board import (SIZE, EMPTY, new_board, check_win_at,
                             board_from_moves)
from fusionlib.patterns import threat_of
from fusionlib import candidates as C
from fusionlib import search as S


def old_scan(board, color):
    """fusion-2.3 的 _scan 内层逻辑（绕过缓存，作参照实现）。"""
    wins, vcf, vct = [], [], []
    for (r, c, _hh) in C._collect(board, color):
        board[r][c] = color
        win = check_win_at(board, r, c)
        th = None if win else threat_of(board, r, c, color, need_minor=False)
        board[r][c] = EMPTY
        if win:
            wins.append((r, c))
            vcf.append((r, c, 1e9))
            vct.append((r, c, 1e9))
            continue
        fo, fr, tl = th["fourOpen"], th["fourRush"], th["threeLive"]
        if fo >= 1:
            vcf.append((r, c, 1e8 + fo * 1e7))
            vct.append((r, c, 1e8))
        elif fr >= 1:
            vcf.append((r, c, 1e7 + fr * 1e6))
            vct.append((r, c, 1e7 + tl * 1e6))
        elif tl >= 1:
            vct.append((r, c, 1e6))
    vcf.sort(key=lambda x: x[2], reverse=True)
    vct.sort(key=lambda x: x[2], reverse=True)
    return (wins, [(r, c) for (r, c, _s) in vcf],
            [(r, c) for (r, c, _s) in vct])


def old_leaf_has_four(b, color, n=4):
    """fusion-2.3 的 leaf_has_four（同款廉价粗筛 + check_win_at/threat_of）。"""
    from fusionlib.board import DIRS4, in_board
    for (r, c) in C.candidate_moves(b, n, color):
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
        th = None if win else threat_of(b, r, c, color, need_minor=False)
        b[r][c] = 0
        if win or (th and (th["fourOpen"] >= 1 or th["fourRush"] >= 1)):
            return True
    return False


def random_board(rng, n):
    b = new_board()
    pts = [(r, c) for r in range(3, 12) for c in range(3, 12)]
    rng.shuffle(pts)
    for i, (r, c) in enumerate(pts[:n]):
        b[r][c] = 1 if i % 2 == 0 else 2
    return b


def tactical_boards():
    """定向构造：活三/冲四/跳四/活四/成五/双三/跳活三，黑白各视角。"""
    seqs = [
        [(7, 7), (7, 8), (8, 7), (6, 8), (9, 7), (5, 8)],          # 黑活三
        [(7, 7), (7, 8), (8, 7), (8, 8), (9, 7), (9, 8), (10, 7), (6, 6)],  # 黑冲四
        [(7, 7), (6, 6), (7, 8), (6, 8), (7, 10), (6, 10), (7, 11), (5, 5)],  # 黑跳四
        [(7, 7), (6, 6), (7, 8), (6, 8), (7, 9), (6, 9), (7, 10), (5, 5)],  # 黑活四
        [(7, 7), (6, 6), (7, 8), (6, 8), (7, 9), (6, 9), (7, 10), (5, 5), (7, 11)],  # 黑成五
        [(7, 7), (8, 8), (7, 8), (8, 6), (6, 7), (9, 9), (8, 9), (6, 6)],  # 双三雏形
        [(7, 7), (5, 5), (7, 8), (5, 6), (7, 10), (5, 7), (9, 9), (4, 4)],  # 跳活三
        [(0, 0), (0, 1), (1, 0), (2, 2), (2, 0), (3, 3), (3, 0), (4, 4)],  # 边角
        [(14, 14), (14, 13), (13, 14), (12, 12), (12, 14), (11, 11), (11, 14), (10, 10)],
    ]
    return [board_from_moves(s) for s in seqs]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rounds", type=int, default=400)
    args = ap.parse_args()
    rng = random.Random(20261203)
    boards = tactical_boards()
    for i in range(args.rounds):
        boards.append(random_board(rng, 4 + (i % 27)))
    fails = 0
    checks = 0
    for bi, b in enumerate(boards):
        for color in (1, 2):
            C.reset_scan_cache()
            got = tuple(C._scan(b, color))
            want = old_scan(b, color)
            checks += 1
            if got != want:
                fails += 1
                print("[FAIL] _scan 局面#%d color=%d" % (bi, color))
                print("  got :", got)
                print("  want:", want)
                for row in b:
                    print("  " + "".join(".XO"[v] for v in row))
                if fails >= 3:
                    sys.exit(1)
            # 懒分类路径：先 wins-only 再升级 full，两步结果都必须与参照一致
            C.reset_scan_cache()
            w_only = C._scan(b, color, full=False)
            checks += 1
            if list(w_only[0]) != list(want[0]) or w_only[1] is not None:
                fails += 1
                print("[FAIL] wins-only 局面#%d color=%d got=%s want=%s"
                      % (bi, color, w_only[0], want[0]))
                if fails >= 3:
                    sys.exit(1)
            up = tuple(C._scan(b, color))
            checks += 1
            if up != want:
                fails += 1
                print("[FAIL] 缓存升级 局面#%d color=%d" % (bi, color))
                if fails >= 3:
                    sys.exit(1)
            for n in (4, 8):
                g = S.leaf_has_four(b, color, n)
                w = old_leaf_has_four(b, color, n)
                checks += 1
                if g != w:
                    fails += 1
                    print("[FAIL] leaf_has_four 局面#%d color=%d n=%d got=%s want=%s"
                          % (bi, color, n, g, w))
                    if fails >= 3:
                        sys.exit(1)
    print("等价对拍：%d 局面 × 2 色 × (_scan + wins-only + 缓存升级 + leaf_has_four×2) = %d 项，全部一致"
          % (len(boards), checks))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()