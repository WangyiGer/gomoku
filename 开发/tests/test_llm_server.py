# -*- coding: utf-8 -*-
"""gomoku_llm_server.py 的纯逻辑与探测单元测试（不访问真实网络）。"""

import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import gomoku_llm_server as server


_ORIGINAL_KEY = server.API_KEY
_ORIGINAL_LLM_CHAT = server.llm_chat


class BoardTest(unittest.TestCase):
    def test_board_from_moves_alternates_colors(self):
        b = server.board_from_moves([[7, 7], [7, 8], [8, 7]])
        self.assertEqual(b[7][7], server.BLACK)
        self.assertEqual(b[7][8], server.WHITE)
        self.assertEqual(b[8][7], server.BLACK)

    def test_board_from_moves_accepts_dicts(self):
        b = server.board_from_moves([{"r": 7, "c": 7}])
        self.assertEqual(b[7][7], server.BLACK)

    def test_move_text_has_expected_shape(self):
        lines = server.move_text([[7, 7]]).splitlines()
        self.assertEqual(len(lines), server.SIZE + 1)   # 标题行 + 15 棋盘行
        self.assertIn("X", lines[7 + 1])                # 黑子在第 7 行(0-based)，落在 lines[8]


class ParseMoveTest(unittest.TestCase):
    def test_json_array(self):
        self.assertEqual(server.parse_move('{"think":"x","move":[7,7]}'), (7, 7))

    def test_json_object(self):
        self.assertEqual(server.parse_move('{"move":{"r":7,"c":7}}'), (7, 7))

    def test_letter_coord(self):
        self.assertEqual(server.parse_move("H8"), (7, 7))

    def test_reject_out_of_range(self):
        self.assertIsNone(server.parse_move("15,15"))

    def test_coord_label(self):
        self.assertEqual(server.coord_label(7, 7), "H8")


class PromptTest(unittest.TestCase):
    def test_ask_prompt_requests_json(self):
        sys_prompt, user_prompt = server.build_ask_prompt([[7, 7]])
        self.assertIn("JSON", sys_prompt)
        self.assertIn("最新棋盘", user_prompt)


class HealthTest(unittest.TestCase):
    def tearDown(self):
        server.API_KEY = _ORIGINAL_KEY
        server.llm_chat = _ORIGINAL_LLM_CHAT
        server.PROBE_CACHE.update(time=0.0, ok=False, err="")

    def _handler(self, path):
        handler = server.Handler.__new__(server.Handler)
        handler.path = path
        sent = {}
        handler._send = lambda obj, code=200: sent.update(obj=obj, code=code)
        return handler, sent

    def test_health_basic(self):
        handler, sent = self._handler("/health")
        handler.do_GET()
        self.assertEqual(sent["code"], 200)
        self.assertIn("key_ready", sent["obj"])
        self.assertIsNone(sent["obj"]["api_ok"])

    def test_health_probe(self):
        server.API_KEY = "test-key"
        server.llm_chat = lambda *args, **kwargs: "ok"
        handler, sent = self._handler("/health?probe=1")
        handler.do_GET()
        self.assertEqual(sent["code"], 200)
        self.assertTrue(sent["obj"]["api_ok"])


class ProbeTest(unittest.TestCase):
    def tearDown(self):
        server.API_KEY = _ORIGINAL_KEY
        server.llm_chat = _ORIGINAL_LLM_CHAT
        server.PROBE_CACHE.update(time=0.0, ok=False, err="")

    def test_probe_without_key(self):
        server.API_KEY = ""
        ok, err = server.api_probe(force=True)
        self.assertFalse(ok)
        self.assertIn("API Key", err)

    def test_probe_success(self):
        server.API_KEY = "test-key"
        server.llm_chat = lambda *args, **kwargs: "ok"
        ok, err = server.api_probe(force=True)
        self.assertTrue(ok)
        self.assertEqual(err, "")

    def test_probe_failure(self):
        server.API_KEY = "test-key"

        def fail_llm(*args, **kwargs):
            raise server.LLMError("服务不可用")

        server.llm_chat = fail_llm
        ok, err = server.api_probe(force=True)
        self.assertFalse(ok)
        self.assertIn("服务不可用", err)


class InputValidationTest(unittest.TestCase):
    """入参校验（T2/T3/T4）：非法输入必须给明确的 code，且不得静默丢弃。"""

    def test_norm_move_accepts_all_four_forms(self):
        self.assertEqual(server.norm_move([7, 7]), (7, 7, None))
        self.assertEqual(server.norm_move([7, 7, 1]), (7, 7, 1))
        self.assertEqual(server.norm_move({"r": 7, "c": 7}), (7, 7, None))
        self.assertEqual(server.norm_move({"r": 7, "c": 7, "color": 2}), (7, 7, 2))

    def test_norm_move_rejects_out_of_range(self):
        # 回归守门：历史行为是把越界坐标悄悄丢掉，[[25,25]] 被当成空盘 → 返回天元，排查时看不出问题
        for bad in ([[25, 25]], [[-1, 7]], [[15, 0]], [[0, 15]]):
            with self.assertRaises(server.InputError) as cm:
                server.norm_move(bad[0])
            self.assertEqual(cm.exception.code, "bad_moves")

    def test_norm_move_rejects_non_integer_and_bool(self):
        for bad in ([[1.5, 7]], [["a", "b"]], [[True, False]], [None], [123], [[7]]):
            with self.assertRaises(server.InputError) as cm:
                server.norm_move(bad[0])
            self.assertEqual(cm.exception.code, "bad_moves")

    def test_check_moves_accepts_empty_and_valid(self):
        self.assertIsNone(server.check_moves(None))
        self.assertIsNone(server.check_moves([]))
        self.assertIsNone(server.check_moves([[7, 7], [7, 8], {"r": 8, "c": 7}]))

    def test_check_moves_rejects_non_list(self):
        with self.assertRaises(server.InputError) as cm:
            server.check_moves("not-an-array")
        self.assertEqual(cm.exception.code, "bad_moves")

    def test_check_moves_error_message_has_index(self):
        with self.assertRaises(server.InputError) as cm:
            server.check_moves([[7, 7], [25, 25]])
        self.assertIn("第 2 手", cm.exception.message)


class ReviewInputTest(unittest.TestCase):
    """复盘入参（T2）：历史实现只认 {r,c,color}，传数组形态会抛 TypeError 并把异常原文回传。"""

    def test_build_review_prompt_accepts_dict_form(self):
        sys_p, user_p = server.build_review_prompt(
            {"history": [{"r": 7, "c": 7, "color": 1}]})
        self.assertTrue(sys_p and user_p)

    def test_build_review_prompt_accepts_array_form(self):
        sys_p, user_p = server.build_review_prompt({"history": [[7, 7, 1], [7, 8, 2]]})
        self.assertIn("2.", user_p)

    def test_build_review_prompt_empty_returns_none(self):
        self.assertIsNone(server.build_review_prompt({"history": []}))

    def test_build_review_prompt_rejects_bad_item(self):
        for bad in ([123], [{"r": 99, "c": 0}], ["x"]):
            with self.assertRaises(server.InputError) as cm:
                server.build_review_prompt({"history": bad})
            self.assertEqual(cm.exception.code, "bad_history")

    def test_build_review_prompt_rejects_non_list(self):
        with self.assertRaises(server.InputError) as cm:
            server.build_review_prompt({"history": "nope"})
        self.assertEqual(cm.exception.code, "bad_history")


class ConfigErrorTest(unittest.TestCase):
    """T4：配置缺失必须与「服务侧故障」区分开，否则会被包装成 internal error 误导排查。"""

    def tearDown(self):
        server.API_KEY = _ORIGINAL_KEY
        server.llm_chat = _ORIGINAL_LLM_CHAT

    def test_missing_key_raises_config_error(self):
        server.API_KEY = ""
        with self.assertRaises(server.ConfigError):
            server.llm_chat([{"role": "user", "content": "x"}])

    def test_config_error_is_llm_error_subclass(self):
        self.assertTrue(issubclass(server.ConfigError, server.LLMError))

    def test_input_error_carries_code(self):
        e = server.InputError("x", "bad_moves")
        self.assertEqual(e.code, "bad_moves")
        self.assertEqual(str(e), "x")


class ShieldTest(unittest.TestCase):
    """规则盾（shield_move）的优先级契约，按「先必胜、再必死、后取舍」排列：
    己方成五 → 堵对方成五 → 己方活四 → 堵对方活四/冲四 → 真堵对方活三。

    末档依据 AGENTS.md「活三必堵要真堵（枚举落子后对方无威胁的点）」：
    枚举堵点、选出堵后对方不再有任何威胁的「真堵」点；双活三等无真堵点时
    妥协选价值最高的威胁点。散子无威胁局面返回 None，交给引擎（或大模型）
    做全局取舍。
    """

    def test_own_five_wins(self):
        # 黑四连 (7,7)-(7,10) 两端开 → 成五取胜（优先于一切）
        m = [[7, 7], [6, 6], [7, 8], [6, 7], [7, 9], [6, 8], [7, 10], [6, 9]]
        self.assertEqual(server.shield_move(m)[1], "成五取胜")

    def test_block_opponent_five(self):
        # 白四连 (6,6)-(6,9)，一端已被黑 (6,5) 占死 → 只能堵 (6,10)
        m = [[6, 5], [6, 6], [0, 0], [6, 7], [0, 3], [6, 8], [3, 0], [6, 9]]
        r = server.shield_move(m)
        self.assertEqual(r[1], "堵对方成五")
        self.assertEqual(r[0], (6, 10))

    def test_own_open_four(self):
        # 黑活三 (7,7)-(7,9) → 下 (7,6) 成活四（必胜前奏）
        m = [[7, 7], [0, 0], [7, 8], [0, 3], [7, 9], [3, 0]]
        r = server.shield_move(m)
        self.assertEqual(r[1], "形成活四")
        self.assertIn(r[0], [(7, 6), (7, 10)])

    def test_block_opponent_four_forming(self):
        # 白活三 (6,6)-(6,8) → 必须堵住其成活四点 (6,5) 或 (6,9)
        m = [[0, 0], [6, 6], [0, 3], [6, 7], [3, 0], [6, 8]]
        r = server.shield_move(m)
        self.assertEqual(r[1], "堵对方冲四/活四")
        self.assertIn(r[0], [(6, 5), (6, 9)])


    def test_quiet_position_returns_none(self):
        # 散子无威胁 → 返回 None，走真实引擎
        m = [[7, 7], [6, 6], [8, 8], [5, 9], [9, 5], [4, 11]]
        self.assertIsNone(server.shield_move(m))


class LoadConfigPriorityTest(unittest.TestCase):
    """P1 Key 管理根治：读取优先级 local > llm_config.json > 外层 > 空模板。"""

    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = self.tmp.name
        self.local = os.path.join(base, "llm_config.local.json")
        self.main = os.path.join(base, "llm_config.json")
        self.outer = os.path.join(base, "outer_llm_config.json")
        self.example = os.path.join(base, "llm_config.example.json")
        orig = (server.LOCAL_CONFIG, server.CONFIG_FILE,
                server.OUTER_CONFIG, server.EXAMPLE_CONFIG)
        server.LOCAL_CONFIG, server.CONFIG_FILE = self.local, self.main
        server.OUTER_CONFIG, server.EXAMPLE_CONFIG = self.outer, self.example

        def restore():
            (server.LOCAL_CONFIG, server.CONFIG_FILE,
             server.OUTER_CONFIG, server.EXAMPLE_CONFIG) = orig
        self.addCleanup(restore)

    @staticmethod
    def _write(path, obj):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(obj, f)

    def test_local_wins_over_main_and_template(self):
        self._write(self.local, {"api_key": "LOCAL", "model": "local-model"})
        self._write(self.main, {"api_key": "MAIN"})
        self._write(self.example, {"api_key": ""})
        cfg = server.load_config()
        self.assertEqual(cfg["api_key"], "LOCAL")
        self.assertEqual(cfg["model"], "local-model")

    def test_falls_back_to_main_when_no_local(self):
        self._write(self.main, {"api_key": "MAIN"})
        self._write(self.example, {"api_key": ""})
        self.assertEqual(server.load_config()["api_key"], "MAIN")

    def test_falls_back_to_outer_then_template(self):
        self._write(self.outer, {"api_key": "OUTER"})
        self._write(self.example, {"api_key": ""})
        self.assertEqual(server.load_config()["api_key"], "OUTER")
        os.remove(self.outer)
        self.assertEqual(server.load_config()["api_key"], "")

    def test_all_missing_returns_empty_dict(self):
        self.assertEqual(server.load_config(), {})

    def test_repo_template_has_no_key(self):
        # 反向对照：若有人把真实 Key 写进入库模板，此断言立即失败
        tpl = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                           "llm_config.example.json")
        with open(tpl, encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(data.get("api_key", ""), "")

    def test_gitignore_excludes_local(self):
        gi = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          ".gitignore")
        with open(gi, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("llm_config.local.json", text)


if __name__ == "__main__":
    unittest.main()
