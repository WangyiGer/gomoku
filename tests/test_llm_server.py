# -*- coding: utf-8 -*-
"""gomoku_llm_server.py 的纯逻辑与探测单元测试（不访问真实网络）。"""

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
        self.assertEqual(len(lines), server.SIZE + 1)
        self.assertIn("X", lines[7 + 1])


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


if __name__ == "__main__":
    unittest.main()
