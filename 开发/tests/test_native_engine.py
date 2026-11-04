# -*- coding: utf-8 -*-
"""fusionlib 自研原生引擎单元测试（纯标准库 unittest，Python 3.7+）。

覆盖：棋型分类（含跳型）、空点临时落子威胁、禁手、确定性 Zobrist、
立即成五 / 堵成五、VCF 命中、自对弈合法性。运行：
    python tests/test_native_engine.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))

from fusionlib.board import (new_board, clone_board, BLACK, WHITE, EMPTY,
                             compute_hash, check_win_at)
from fusionlib.patterns import threat_of, place_threat, is_forbidden
from fusionlib.evaluate import count_shapes
from fusionlib.solver import find_kill
from fusion_engine import fusion_move, ENGINE_VERSION


def put(b, pts, color):
    for (r, c) in pts:
        b[r][c] = color


class TestPatterns(unittest.TestCase):
    def test_line_shapes(self):
        b = new_board()
        put(b, [(7, 6), (7, 7), (7, 8)], BLACK)
        self.assertGreaterEqual(count_shapes(b, BLACK)["threeLive"], 1)

        b = new_board()
        put(b, [(7, 6), (7, 7), (7, 8), (7, 9)], BLACK)
        self.assertGreaterEqual(count_shapes(b, BLACK)["fourOpen"], 1)

        b = new_board()
        b[7][5] = WHITE
        put(b, [(7, 6), (7, 7), (7, 8), (7, 9)], BLACK)   # 左端被堵 = 冲四
        self.assertGreaterEqual(count_shapes(b, BLACK)["fourRush"], 1)
        self.assertEqual(count_shapes(b, BLACK)["fourOpen"], 0)

        b = new_board()
        put(b, [(7, 5), (7, 6), (7, 7), (7, 8), (7, 9)], BLACK)
        self.assertGreaterEqual(count_shapes(b, BLACK)["five"], 1)

        b = new_board()
        put(b, [(7, 7), (7, 9), (7, 10)], BLACK)          # 跳活三 010110
        self.assertGreaterEqual(count_shapes(b, BLACK)["threeLive"], 1)

    def test_count_shapes_does_not_mutate_board(self):
        b = new_board()
        put(b, [(7, 6), (7, 7), (7, 8)], BLACK)
        count_shapes(b, BLACK)
        count_shapes(b, WHITE)
        self.assertEqual(sum(1 for r in b for v in r if v), 3)

    def test_threat_of_empty_point(self):
        b = new_board()
        put(b, [(7, 6), (7, 7), (7, 8)], BLACK)
        t = place_threat(b, 7, 9, BLACK)                   # 落子成活四
        self.assertTrue(t["fourOpen"] >= 1 or t["five"] >= 1)
        self.assertEqual(b[7][9], EMPTY)                   # 已还原

        b = new_board()
        put(b, [(7, 5), (7, 6), (7, 7), (7, 8)], BLACK)
        t = place_threat(b, 7, 9, BLACK)                   # 落子成五
        self.assertGreaterEqual(t["five"], 1)
        self.assertEqual(b[7][9], EMPTY)


class TestForbidden(unittest.TestCase):
    def test_long_connect(self):
        b = new_board()
        put(b, [(7, 3), (7, 4), (7, 5), (7, 6), (7, 7)], BLACK)
        self.assertTrue(is_forbidden(b, 7, 8))            # 落子成六连 = 长连禁手

    def test_double_three(self):
        b = new_board()
        put(b, [(7, 6), (7, 8), (6, 7), (8, 7)], BLACK)   # 横、竖各一组活二交于天元
        self.assertTrue(is_forbidden(b, 7, 7))            # 落子双活三 = 三三禁手

    def test_normal_open_three_not_forbidden(self):
        b = new_board()
        put(b, [(7, 6), (7, 8)], BLACK)
        self.assertFalse(is_forbidden(b, 7, 7))           # 仅单个活三方向，不判禁


class TestZobrist(unittest.TestCase):
    def test_deterministic_and_incremental(self):
        b1 = new_board()
        put(b1, [(7, 7), (6, 6), (7, 8)], BLACK)
        put(b1, [(6, 7), (8, 8)], WHITE)
        b2 = clone_board(b1)
        self.assertEqual(compute_hash(b1), compute_hash(b2))   # 同局面同哈希
        empty_h = compute_hash(new_board())
        b = new_board()
        b[7][7] = BLACK
        h1 = compute_hash(b)
        self.assertNotEqual(h1, empty_h)
        b[7][7] = EMPTY
        self.assertEqual(compute_hash(b), empty_h)            # 撤子回到空盘哈希


class TestEngineDecisions(unittest.TestCase):
    def test_immediate_win(self):
        # 黑四连（活四），轮到黑 -> 必须成五
        moves = [[7, 6], [0, 0], [7, 7], [0, 1], [7, 8], [0, 2], [7, 9]]
        m = fusion_move(moves, forbid=0, budget_ms=300)
        self.assertIn((m["r"], m["c"]), [(7, 5), (7, 10)])

    def test_block_opponent_five(self):
        # 白四连，轮到黑 -> 必须堵成五端点
        moves = [[0, 0], [7, 6], [0, 1], [7, 7], [0, 2], [7, 8], [1, 0], [7, 9]]
        m = fusion_move(moves, forbid=0, budget_ms=300)
        self.assertIn((m["r"], m["c"]), [(7, 5), (7, 10)])

    def test_vcf_on_open_four(self):
        b = new_board()
        put(b, [(7, 6), (7, 7), (7, 8), (7, 9)], BLACK)    # 黑活四
        put(b, [(0, 0), (0, 1)], WHITE)
        k = find_kill(b, BLACK, budget_ms=2000, vcf_depth=24, vct_depth=12)
        self.assertGreaterEqual(k["kind"], 1)
        self.assertIn((k["r"], k["c"]), [(7, 5), (7, 10)])

    def test_selfplay_legal(self):
        moves = []
        occ = set()
        for i in range(60):
            who = BLACK if i % 2 == 0 else WHITE
            m = fusion_move([list(x) for x in moves], forbid=0, budget_ms=120)
            pt = (m["r"], m["c"])
            self.assertTrue(0 <= pt[0] <= 14 and 0 <= pt[1] <= 14)
            self.assertNotIn(pt, occ)                        # 不重复落子
            occ.add(pt)
            moves.append([pt[0], pt[1]])
            b = new_board()
            for j, (r, c) in enumerate(moves):
                b[r][c] = BLACK if j % 2 == 0 else WHITE
            if check_win_at(b, pt[0], pt[1]):
                return                                       # 正常终局即通过
        # 走到手数上限也视为合法（未卡死、未异常）


if __name__ == "__main__":
    print("ENGINE_VERSION =", ENGINE_VERSION)
    unittest.main(verbosity=2)
