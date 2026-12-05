# -*- coding: utf-8 -*-
"""gomoku_llm_server.py 的纯逻辑与探测单元测试（不访问真实网络）。"""

import json
import os
import sqlite3
import sys
import tempfile
import unittest
import csv
import io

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
    def setUp(self):
        self._base = server.BASE_URL
        server.BASE_URL = "https://health.example/v1"   # P2i：probe 需要 base_url

    def tearDown(self):
        server.BASE_URL = self._base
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


class AskHandlerTest(unittest.TestCase):
    """C2：/ask 成功路径（mock LLM，不访问真实网络）。

    之前只覆盖了无 Key 兜底；这里验证「模型返回合法 JSON → 服务端解析
    move/think → 直接返回」，以及首次非法、第二次合法的重试路径。
    """

    def setUp(self):
        self._orig_chat = server.llm_chat
        self.handler = server.Handler.__new__(server.Handler)
        self.sent = {}
        self.handler._send = lambda obj, code=200: self.sent.update(obj=obj, code=code)

    def tearDown(self):
        server.llm_chat = self._orig_chat

    def test_ask_success_returns_move_and_think(self):
        calls = []

        def fake_chat(messages, **kwargs):
            calls.append({"messages": messages, "kwargs": kwargs})
            return '{"move":{"r":7,"c":8},"think":"控制中路"}'

        server.llm_chat = fake_chat
        self.handler.handle_ask({"moves": [[7, 7], [0, 0]], "with_think": 1, "forbid": 0})
        self.assertEqual(self.sent["code"], 200)
        self.assertTrue(self.sent["obj"]["ok"])
        self.assertEqual(self.sent["obj"]["move"], {"r": 7, "c": 8})
        self.assertEqual(self.sent["obj"]["think"], "控制中路")
        self.assertEqual(len(calls), 1, "合法响应不应重试")
        self.assertIn("棋盘", calls[0]["messages"][1]["content"])

    def test_ask_retries_invalid_then_accepts_valid(self):
        replies = iter(["不是坐标", '{"move":[7,8],"think":"第二次命中"}'])

        def fake_chat(messages, **kwargs):
            return next(replies)

        server.llm_chat = fake_chat
        self.handler.handle_ask({"moves": [[7, 7], [0, 0]], "with_think": 1, "forbid": 0})
        self.assertTrue(self.sent["obj"]["ok"])
        self.assertEqual(self.sent["obj"]["move"], {"r": 7, "c": 8})
        self.assertEqual(self.sent["obj"]["think"], "第二次命中")


class ProbeTest(unittest.TestCase):
    def setUp(self):
        self._base = server.BASE_URL
        server.BASE_URL = "https://probe.example/v1"    # P2i：probe 需要 base_url

    def tearDown(self):
        server.BASE_URL = self._base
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
    """P2i：运行配置只有单一来源——面板写的 local 优先，其次分发包初始 llm_config.json；
    **不再**读外层配置、不再拿 example 当运行配置、不再读环境变量。"""

    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = self.tmp.name
        self.local = os.path.join(base, "llm_config.local.json")
        self.main = os.path.join(base, "llm_config.json")
        self.outer = os.path.join(base, "llm_config.json")   # 外层同名的干扰文件
        self.example = os.path.join(base, "llm_config.example.json")
        orig = (server.LOCAL_CONFIG, server.CONFIG_FILE, server.EXAMPLE_CONFIG)
        server.LOCAL_CONFIG, server.CONFIG_FILE = self.local, self.main
        server.EXAMPLE_CONFIG = self.example

        def restore():
            (server.LOCAL_CONFIG, server.CONFIG_FILE, server.EXAMPLE_CONFIG) = orig
        self.addCleanup(restore)

        self._env_saved = {}
        for name in ("SENSENOVA_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "LLM_TIMEOUT", "LLM_PORT"):
            if name in os.environ:
                self._env_saved[name] = os.environ.pop(name)

        def restore_env():
            for name, val in self._env_saved.items():
                os.environ[name] = val
        self.addCleanup(restore_env)

    @staticmethod
    def _write(path, obj):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(obj, f)

    def test_local_wins_over_initial_config(self):
        self._write(self.local, {"api_key": "LOCAL", "model": "local-model"})
        self._write(self.main, {"api_key": "MAIN"})
        cfg = server.load_config()
        self.assertEqual(cfg["api_key"], "LOCAL")
        self.assertEqual(cfg["model"], "local-model")

    def test_falls_back_to_initial_config_when_no_local(self):
        self._write(self.main, {"api_key": "MAIN"})
        self.assertEqual(server.load_config()["api_key"], "MAIN")

    def test_example_is_never_a_runtime_config(self):
        # 只有 example 时运行配置必须为空（example 仅作模板/文档）
        self._write(self.example, {"api_key": "SHOULD-NOT-LOAD", "model": "x"})
        self.assertEqual(server.load_config(), {})

    def test_env_vars_do_not_affect_config(self):
        os.environ["SENSENOVA_API_KEY"] = "ENV-KEY"
        os.environ["LLM_MODEL"] = "env-model"
        os.environ["LLM_BASE_URL"] = "https://env.example/v1"
        saved_cfg = server.CONFIG
        server.CONFIG = {}              # 模拟「没有任何配置文件」的干净环境
        try:
            self.assertEqual(server.load_config(), {})
            self.assertEqual(server.config_str("api_key", ""), "")
            self.assertEqual(server.config_str("model", ""), "")
            self.assertEqual(server.config_int("timeout", 90), 90)
        finally:
            server.CONFIG = saved_cfg
            os.environ.pop("SENSENOVA_API_KEY", None)
            os.environ.pop("LLM_MODEL", None)
            os.environ.pop("LLM_BASE_URL", None)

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


class BaseUrlTest(unittest.TestCase):
    """P2h：Base URL 归一化（兼容带/不带 /chat/completions、去尾斜杠、只允许 http/https）。"""

    def test_plain_v1(self):
        self.assertEqual(server.normalize_base_url("https://host/v1"),
                         "https://host/v1")

    def test_trailing_slash(self):
        self.assertEqual(server.normalize_base_url("https://host/v1/"),
                         "https://host/v1")
        self.assertEqual(server.normalize_base_url("  https://host/v1// \n"),
                         "https://host/v1")

    def test_full_endpoint_is_trimmed(self):
        self.assertEqual(server.normalize_base_url(
            "https://token.sensenova.cn/v1/chat/completions"),
            "https://token.sensenova.cn/v1")

    def test_host_only_gets_v1(self):
        self.assertEqual(server.normalize_base_url("http://127.0.0.1:8899"),
                         "http://127.0.0.1:8899/v1")

    def test_http_scheme_allowed(self):
        self.assertEqual(server.normalize_base_url("http://host:8080/api/v1"),
                         "http://host:8080/api/v1")

    def test_rejects_bad_input(self):
        for bad in ("", "   ", "ftp://host/v1", "host/v1", "https://",
                    "https://host/v1?x=1", "https://host/v1#a", "https://ho st/v1"):
            with self.assertRaises(ValueError, msg=repr(bad)):
                server.normalize_base_url(bad)

    def test_chat_url(self):
        self.assertEqual(server.chat_url("https://host/v1/"),
                         "https://host/v1/chat/completions")


class MaskKeyTest(unittest.TestCase):
    """P2h：Key 只以掩码形式出现在 /config、日志与报错里。"""

    def test_normal_key(self):
        self.assertEqual(server.mask_key("sk-abcdefgh12345678"), "sk-a****5678")

    def test_short_key_fully_masked(self):
        self.assertEqual(server.mask_key("12345678"), "****")
        self.assertEqual(server.mask_key("abc"), "****")

    def test_empty(self):
        self.assertEqual(server.mask_key(""), "")
        self.assertEqual(server.mask_key(None), "")


class ConfigHotUpdateTest(unittest.TestCase):
    """P2h：POST /config 的校验、落盘与内存热更新（无需重启）。"""

    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.local = os.path.join(self.tmp.name, "llm_config.local.json")
        saved = (server.LOCAL_CONFIG, server.BASE_URL, server.MODEL,
                 server.TIMEOUT, server.API_KEY)
        server.LOCAL_CONFIG = self.local
        server.BASE_URL = "https://api.example.com/v1"
        server.MODEL = "model-a"
        server.TIMEOUT = 90
        server.API_KEY = "sk-oldkey-000000"

        def restore():
            (server.LOCAL_CONFIG, server.BASE_URL, server.MODEL,
             server.TIMEOUT, server.API_KEY) = saved
        self.addCleanup(restore)

        # P2i：环境变量已不再参与配置，用例无需剥离；保留一条反向断言防止回归
        self._env_backup = {k: os.environ.get(k) for k in
                            ("SENSENOVA_API_KEY", "LLM_MODEL", "LLM_BASE_URL")}

    def _read_local(self):
        with open(self.local, encoding="utf-8") as f:
            return json.load(f)

    def test_save_updates_memory_and_file(self):
        out = server.apply_config({
            "base_url": "https://api.example.com/v1/chat/completions",
            "model": "gpt-4o-mini",
            "timeout": 30,
            "api_key": "sk-newkey-abcdef123456",
        })
        self.assertEqual(server.BASE_URL, "https://api.example.com/v1")
        self.assertEqual(server.MODEL, "gpt-4o-mini")
        self.assertEqual(server.TIMEOUT, 30)
        self.assertEqual(server.API_KEY, "sk-newkey-abcdef123456")
        disk = self._read_local()
        self.assertEqual(disk["base_url"], "https://api.example.com/v1")
        self.assertEqual(disk["model"], "gpt-4o-mini")
        self.assertEqual(disk["timeout"], 30)
        self.assertEqual(disk["api_key"], "sk-newkey-abcdef123456")
        self.assertEqual(out["base_url"], "https://api.example.com/v1")
        self.assertFalse(out["restarted"])
        self.assertNotIn("sk-newkey-abcdef123456", json.dumps(out))

    def test_blank_key_keeps_existing(self):
        server.apply_config({"model": "m1", "api_key": "sk-first-1234567890"})
        server.apply_config({"model": "m2", "api_key": ""})
        self.assertEqual(server.API_KEY, "sk-first-1234567890")
        self.assertEqual(self._read_local()["api_key"], "sk-first-1234567890")
        self.assertEqual(self._read_local()["model"], "m2")

    def test_missing_key_field_keeps_existing_file_key(self):
        server.apply_config({"model": "m1", "api_key": "sk-first-1234567890"})
        before = self._read_local()["api_key"]
        server.apply_config({"base_url": "http://127.0.0.1:8899/v1"})
        self.assertEqual(self._read_local()["api_key"], before)
        self.assertEqual(server.API_KEY, "sk-first-1234567890")

    def test_snapshot_never_leaks_key(self):
        snap = server.get_config_snapshot()
        self.assertEqual(snap["key_masked"], "sk-o****0000")
        self.assertNotIn("sk-oldkey-000000", json.dumps(snap))
        self.assertTrue(snap["key_ready"])

    def test_rejects_invalid_values(self):
        bad_cases = [
            {"base_url": "ftp://host/v1"},
            {"base_url": ""},
            {"model": ""},
            {"model": "bad model"},
            {"model": "x" * 65},
            {"timeout": 1},
            {"timeout": 301},
            {"timeout": "abc"},
            {"api_key": "sk-has space"},
        ]
        for case in bad_cases:
            with self.assertRaises(ValueError, msg=repr(case)):
                server.apply_config(case)
        # 全部校验失败 → 内存与磁盘都不应被改动
        self.assertEqual(server.MODEL, "model-a")
        self.assertFalse(os.path.exists(self.local))

    def test_write_failure_does_not_change_memory(self):
        os.makedirs(self.local)      # 目录占位 → os.replace 必然失败
        with self.assertRaises(Exception):
            server.apply_config({"model": "should-not-apply"})
        self.assertEqual(server.MODEL, "model-a")

    def test_env_key_does_not_block_panel_save(self):
        """P2i 核心：即使环境变量里还有 SENSENOVA_API_KEY/LLM_*，面板保存也必须真正生效。"""
        old = {k: os.environ.get(k) for k in
               ("SENSENOVA_API_KEY", "LLM_BASE_URL", "LLM_MODEL")}
        os.environ["SENSENOVA_API_KEY"] = "sk-env-should-be-ignored"
        os.environ["LLM_MODEL"] = "env-model-should-be-ignored"
        os.environ["LLM_BASE_URL"] = "https://env.example/v1"
        try:
            server.apply_config({"base_url": "http://127.0.0.1:8899/v1",
                                 "model": "panel-model", "api_key": "sk-panel-1234567890"})
        finally:
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        self.assertEqual(server.API_KEY, "sk-panel-1234567890")
        self.assertEqual(server.MODEL, "panel-model")
        self.assertEqual(server.BASE_URL, "http://127.0.0.1:8899/v1")


class LlmErrorClassificationTest(unittest.TestCase):
    """P2h：401/404/超时/不可达 应归类为可读中文提示（不打印完整 Key）。"""

    def setUp(self):
        saved = (server.BASE_URL, server.MODEL, server.API_KEY, server.TIMEOUT)
        server.BASE_URL = "http://no-such-host.invalid/v1"
        server.MODEL = "m"
        server.API_KEY = "sk-secret-1234567890"
        server.TIMEOUT = 2

        def restore():
            (server.BASE_URL, server.MODEL, server.API_KEY, server.TIMEOUT) = saved
        self.addCleanup(restore)

    def test_unreachable_is_classified(self):
        with self.assertRaises(server.LLMError) as ctx:
            server.llm_chat([{"role": "user", "content": "hi"}], timeout=1)
        self.assertIn("网络不可达", ctx.exception.message)
        self.assertEqual(getattr(ctx.exception, "code", None), "unreachable")
        self.assertNotIn("sk-secret-1234567890", ctx.exception.message)

    def test_missing_key_message_points_to_settings(self):
        server.API_KEY = ""
        with self.assertRaises(server.ConfigError) as ctx:
            server.llm_chat([{"role": "user", "content": "hi"}])
        self.assertIn("设置", ctx.exception.message)


class GameStatsPromptABTest(unittest.TestCase):
    """P2-7：按 prompt_version 聚合 dsp 视角 A/B；排除玩家局、镜像 dsp 局和非 dsp 局。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        server.db_init()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def _add(self, black_ai, white_ai, winner, prompt_version, total=20, forbid=0):
        conn = sqlite3.connect(self.db_path)
        try:
            conn.execute(
                "INSERT INTO games(ts, black_ai, white_ai, timeout_ms, prompt_version,"
                " result, winner, total, forbid, moves, win_probs, meta, moves_hash, deleted, user_id)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0,'local')",
                (1, black_ai, white_ai, 2000, prompt_version,
                 "win" if winner else "draw", winner, total, forbid,
                 "[]", "[]", "{}", None),
            )
            conn.commit()
        finally:
            conn.close()

    def test_groups_by_prompt_and_uses_dsp_perspective(self):
        # v1：dsp 执黑胜、执白负；v2：dsp 执白胜。
        self._add("dsp", "eng", 1, "v1", total=31, forbid=1)
        self._add("eng", "dsp", 1, "v1", total=29)
        self._add("eng", "dsp", 2, "v2", total=40)
        # 不应计入 A/B 的样本：引擎内战、玩家局、双方都是 dsp 的镜像局。
        self._add("eng", "local", 1, "v1")
        self._add("player", "dsp", 2, "v3")
        self._add("dsp", "dsp", 1, "v3")

        stats = server.db_game_stats()
        self.assertEqual(stats["total"], 5)   # 玩家局不计入 AI 对战总数
        rows = stats["by_prompt"]
        self.assertEqual([r["version"] for r in rows], ["v1", "v2"])

        v1 = rows[0]
        self.assertEqual((v1["n"], v1["wins"], v1["losses"], v1["draws"]), (2, 1, 1, 0))
        self.assertEqual(v1["score_rate"], 0.5)
        self.assertEqual(v1["avg_total"], 30.0)
        self.assertEqual(v1["forbid"], 1)

        v2 = rows[1]
        self.assertEqual((v2["n"], v2["wins"], v2["losses"], v2["draws"]), (1, 1, 0, 0))
        self.assertEqual(v2["score_rate"], 1.0)
        self.assertEqual(v2["avg_total"], 40.0)

    def test_draw_counts_half_point(self):
        self._add("dsp", "eng", 0, "v-draw", total=50)
        row = server.db_game_stats()["by_prompt"][0]
        self.assertEqual((row["wins"], row["losses"], row["draws"]), (0, 0, 1))
        self.assertEqual(row["score_rate"], 0.5)
        self.assertEqual(row["win_rate"], 0.0)


class DatasetExportTest(unittest.TestCase):
    """P2g：训练实验室的数据概览与 JSONL/CSV 导出。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        server.db_init()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def _add(self, black_ai, white_ai, winner, total, moves, probs, meta=None, prompt="v1"):
        conn = sqlite3.connect(self.db_path)
        try:
            conn.execute(
                "INSERT INTO games(ts, black_ai, white_ai, timeout_ms, prompt_version,"
                " result, winner, total, forbid, moves, win_probs, meta, moves_hash, deleted, user_id)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0,'local')",
                (1, black_ai, white_ai, 2000, prompt,
                 "win" if winner else "draw", winner, total, 0,
                 json.dumps(moves), json.dumps(probs), json.dumps(meta or {}), None),
            )
            conn.commit()
        finally:
            conn.close()

    def _seed(self):
        self._add("dsp", "eng", 1, 3, [[7, 7, 1], [7, 8, 2], [8, 8, 1]],
                  [0.5, 0.6], {"opening": [7, 7]})
        self._add("local", "local", 2, 2, [[3, 3, 1], [3, 4, 2]], [0.4])
        self._add("eng", "eng", 0, 4, [[7, 7, 1], [8, 8, 2], [9, 9, 1], [7, 8, 2]],
                  [0.5, 0.5, 0.5], {"opening": [7, 7]})
        # 玩家局：不计入 AI 样本，但 source=player 的导出应能单独拿到。
        self._add("player", "dsp", 2, 2, [[5, 5, 1], [5, 6, 2]], [0.3])

    def test_dataset_stats_excludes_player_and_covers_openings(self):
        self._seed()
        stats = server.db_dataset_stats()
        self.assertEqual(stats["total"], 3)
        self.assertEqual(stats["by_source"], {"dsp": 1, "engine": 1, "local": 1, "player": 1})
        self.assertEqual(stats["avg_moves"], 3.0)
        self.assertEqual(stats["win_probs_complete"], 3)
        self.assertEqual(stats["opening"]["covered"], 2)
        self.assertEqual(stats["opening"]["total"], 81)
        worker = stats["by_trace_detail"]["worker"]
        self.assertEqual(worker["n"], 3)
        self.assertEqual(worker["avg_moves"], 3.0)
        self.assertEqual(worker["complete"], 3)
        self.assertEqual(worker["complete_rate"], 1.0)
        self.assertEqual(worker["openings"], 2)
        self.assertEqual(worker["black_wins"], 1)
        self.assertEqual(worker["white_wins"], 1)
        self.assertEqual(worker["draws"], 1)
        self.assertEqual(stats["by_trace_detail"]["line-eval"]["n"], 0)
        self.assertEqual(stats["by_trace_detail"]["none"]["n"], 0)
        self.assertEqual(stats["by_prompt"][0]["version"], "v1")
        self.assertEqual(stats["by_prompt"][0]["score_rate"], 1.0)

    def test_export_ai_samples_keeps_moves_and_trace(self):
        self._seed()
        rows = server.db_export_games(limit=10, source="ai")
        self.assertEqual(len(rows), 3)
        dsp = [r for r in rows if r["source"] == "dsp"][0]
        self.assertEqual(dsp["moves"][0], [7, 7, 1])
        self.assertEqual(dsp["win_probs"], [0.5, 0.6])
        self.assertEqual(dsp["prompt_version"], "v1")
        self.assertNotIn("player", [r["source"] for r in rows])

        self.assertEqual(len(server.db_export_games(limit=10, source="dsp")), 1)
        self.assertEqual(len(server.db_export_games(limit=10, source="player")), 1)

    def test_export_jsonl_and_csv_are_parseable(self):
        self._seed()
        rows = server.db_export_games(limit=10, source="ai")
        jsonl = server.export_games_content(rows, "jsonl")
        lines = [ln for ln in jsonl.splitlines() if ln.strip()]
        self.assertEqual(len(lines), 3)
        self.assertIn("dsp", [json.loads(ln)["source"] for ln in lines])

        csv_text = server.export_games_content(rows, "csv")
        parsed = list(csv.reader(io.StringIO(csv_text)))
        self.assertEqual(parsed[0][0], "id")
        self.assertEqual(parsed[0][-1], "trace_source")
        self.assertEqual(len(parsed), 4)
        self.assertEqual(json.loads(parsed[1][11])[0], [7, 7, 1])
        self.assertEqual(parsed[1][-1], "worker")

    def test_export_filters_by_trace_source(self):
        self._add("eng", "eng", 1, 2, [[7, 7, 1], [7, 8, 2]], [0.5, 0.6],
                  {"win_probs_source": "line-eval"})
        self._add("eng", "eng", 2, 2, [[8, 8, 1], [8, 9, 2]], [0.4],
                  {"win_probs_source": "none"})
        self._add("eng", "eng", 0, 2, [[9, 9, 1], [9, 10, 2]], [0.3],
                  {"opening": [9, 9]})
        self.assertEqual(len(server.db_export_games(10, "ai", "any")), 3)
        line = server.db_export_games(10, "ai", "line-eval")
        self.assertEqual(len(line), 1)
        self.assertEqual(line[0]["trace_source"], "line-eval")
        self.assertEqual(line[0]["meta"]["win_probs_source"], "line-eval")
        self.assertEqual(server.db_export_games(10, "ai", "none")[0]["trace_source"], "none")
        worker = server.db_export_games(10, "ai", "worker")
        self.assertEqual(len(worker), 1)
        self.assertEqual(worker[0]["meta"], {"opening": [9, 9]})
        detail = server.db_dataset_stats()["by_trace_detail"]
        self.assertEqual(detail["line-eval"]["n"], 1)
        self.assertEqual(detail["line-eval"]["avg_moves"], 2.0)
        self.assertEqual(detail["line-eval"]["complete_rate"], 1.0)
        self.assertEqual(detail["line-eval"]["black_wins"], 1)
        self.assertEqual(detail["none"]["n"], 1)
        self.assertEqual(detail["none"]["white_wins"], 1)
        self.assertEqual(detail["worker"]["n"], 1)
        self.assertEqual(detail["worker"]["draws"], 1)

    def test_export_weighted_sampling_respects_source_ratio(self):
        # 三种来源各 8 局，权重 3:2:1，limit=6 应精确得到 3/2/1。
        for i in range(8):
            self._add("dsp", "eng", 1, 2, [[7, 7, 1], [7, 8, 2]], [0.5], prompt="v%d" % i)
            self._add("eng", "eng", 1, 2, [[8, 8, 1], [8, 9, 2]], [0.5], prompt="v%d" % i)
            self._add("local", "local", 1, 2, [[9, 9, 1], [9, 10, 2]], [0.5], prompt="v%d" % i)
        weights = {"dsp": 3, "engine": 2, "local": 1, "player": 0}
        rows = server.db_export_games(limit=6, source="ai", weights=weights)
        counts = {}
        for row in rows:
            counts[row["source"]] = counts.get(row["source"], 0) + 1
        self.assertEqual(counts, {"dsp": 3, "engine": 2, "local": 1})
        # 确定性：同一数据库、同一权重重复导出，id 序列一致。
        again = server.db_export_games(limit=6, source="ai", weights=weights)
        self.assertEqual([r["id"] for r in rows], [r["id"] for r in again])
        # 0 权重来源不会被用来凑数。
        only_dsp = server.db_export_games(
            limit=6, source="ai", weights={"dsp": 1, "engine": 0, "local": 0})
        self.assertEqual({r["source"] for r in only_dsp}, {"dsp"})
        self.assertEqual(len(only_dsp), 6)

    def test_parse_export_weights_validates_and_normalizes(self):
        weights = server.parse_export_weights({"dsp": "3", "engine": 2, "local": 1})
        self.assertEqual(weights["dsp"], 3.0)
        self.assertEqual(weights["engine"], 2.0)
        self.assertEqual(weights["local"], 1.0)
        self.assertEqual(weights["player"], 0.0)
        self.assertIsNone(server.parse_export_weights(None))
        bad_values = [
            {"dsp": 0, "engine": 0, "local": 0},
            {"dsp": -1},
            {"dsp": "x"},
            {"dsp": True},
            {"unknown": 1},
            [1, 2],
        ]
        for bad in bad_values:
            with self.assertRaises(server.InputError):
                server.parse_export_weights(bad)
        with self.assertRaises(server.InputError):
            server.parse_export_weights({"dsp": 1}, source="dsp")


class EngineWarmTest(unittest.TestCase):
    """引擎预热端点：合法引擎排队、进程内引擎跳过、非法参数 400、真实走子逻辑不变。"""

    def setUp(self):
        self._old_warm = server.warm_engine_async
        self.calls = []
        server.warm_engine_async = lambda *a, **kw: self.calls.append((a, kw)) or True

    def tearDown(self):
        server.warm_engine_async = self._old_warm

    def _handler(self):
        handler = server.Handler.__new__(server.Handler)
        sent = {}
        handler._send = lambda obj, code=200: sent.update(obj=obj, code=code)
        return handler, sent

    def test_warm_known_engine_queues_async(self):
        handler, sent = self._handler()
        handler.handle_warm_engine({"engine": "rapfi25", "timeout": 300000, "forbid": 1})
        self.assertEqual(sent["code"], 200)
        self.assertTrue(sent["obj"]["warming"])
        self.assertEqual(sent["obj"]["engine"], "rapfi25")
        self.assertEqual(self.calls[0][0], ("rapfi25", 300000, "renju"))

    def test_fusion_skips_process_warmup(self):
        handler, sent = self._handler()
        handler.handle_warm_engine({"engine": "fusion"})
        self.assertEqual(sent["code"], 200)
        self.assertFalse(sent["obj"]["warming"])
        self.assertEqual(self.calls, [])

    def test_unknown_engine_returns_400(self):
        handler, sent = self._handler()
        handler.handle_warm_engine({"engine": "not-an-engine"})
        self.assertEqual(sent["code"], 400)
        self.assertEqual(sent["obj"]["code"], "bad_engine")

    def test_bad_timeout_returns_400(self):
        handler, sent = self._handler()
        handler.handle_warm_engine({"engine": "rapfi", "timeout": 999999})
        self.assertEqual(sent["code"], 400)
        self.assertEqual(sent["obj"]["code"], "bad_timeout")
        self.assertEqual(self.calls, [])


class DatabaseIndexTest(unittest.TestCase):
    """SQLite 优化：去重/列表索引必须存在，WAL 生效，且保存/列表行为不变。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        server.db_init()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        for suffix in ("", "-wal", "-shm"):
            try:
                os.unlink(self.db_path + suffix)
            except OSError:
                pass

    def test_indexes_exist_and_cover_queries(self):
        conn = sqlite3.connect(self.db_path)
        try:
            names = {r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='index'").fetchall()}
            self.assertIn("idx_games_moves_hash", names)
            self.assertIn("idx_games_deleted_id", names)
            plan_hash = " ".join(r[3] for r in conn.execute(
                "EXPLAIN QUERY PLAN SELECT id FROM games"
                " WHERE moves_hash=? AND deleted=0 ORDER BY id LIMIT 1", ("x",)).fetchall())
            plan_list = " ".join(r[3] for r in conn.execute(
                "EXPLAIN QUERY PLAN SELECT id FROM games"
                " WHERE deleted=0 ORDER BY id DESC LIMIT 20").fetchall())
            self.assertIn("idx_games_moves_hash", plan_hash)
            self.assertIn("idx_games_deleted_id", plan_list)
        finally:
            conn.close()

    def test_wal_and_roundtrip(self):
        conn = sqlite3.connect(self.db_path)
        try:
            self.assertEqual(conn.execute("PRAGMA journal_mode").fetchone()[0], "wal")
        finally:
            conn.close()
        rec = {
            "black_ai": "local", "white_ai": "local", "timeout_ms": 500,
            "result": "win", "winner": 1, "total": 2,
            "moves": [[7, 7, 1], [7, 8, 2]], "win_probs": [0.5],
        }
        gid, dup, is_dup = server.db_save_game(rec)
        self.assertFalse(is_dup)
        self.assertIsInstance(gid, int)
        gid2, dup2, is_dup2 = server.db_save_game(rec)
        self.assertTrue(is_dup2)
        self.assertEqual(dup2, gid)
        listed = server.db_list_games(limit=10)
        self.assertEqual(len(listed), 1)
        self.assertEqual(listed[0]["id"], gid)


class SelfPlayValidationTest(unittest.TestCase):
    """后台自对弈入参：只允许离线引擎，局数与思考时间有上限。"""

    def test_accepts_engine_pair(self):
        cfg = server.normalize_selfplay_config({
            "black_ai": "rapfi", "white_ai": "yixin18",
            "games": 3, "timeout_ms": 500, "forbid": True,
        })
        self.assertEqual(cfg["black_ai"], "rapfi")
        self.assertEqual(cfg["white_ai"], "yixin18")
        self.assertEqual(cfg["games"], 3)
        self.assertEqual(cfg["forbid"], 1)

    def test_openings_are_eighty_one_unique_center_points(self):
        ops = server.SELFPLAY_OPENINGS
        self.assertEqual(len(ops), 81)
        self.assertEqual(len(set(ops)), 81)
        self.assertEqual(ops[0], (7, 7))
        self.assertTrue(all(3 <= r <= 11 and 3 <= c <= 11 for r, c in ops))

    def test_rejects_dsp_and_local(self):
        for name in ("dsp", "local", "vote"):
            with self.assertRaises(server.InputError) as ctx:
                server.normalize_selfplay_config({"black_ai": name, "white_ai": "rapfi"})
            self.assertEqual(ctx.exception.code, "unsupported_ai")

    def test_rejects_out_of_range_games(self):
        for n in (0, 82):
            with self.assertRaises(server.InputError) as ctx:
                server.normalize_selfplay_config({"black_ai": "rapfi", "white_ai": "rapfi", "games": n})
            self.assertEqual(ctx.exception.code, "bad_games")

    def test_rejects_bool_games_and_short_timeout(self):
        with self.assertRaises(server.InputError):
            server.normalize_selfplay_config({"black_ai": "rapfi", "white_ai": "rapfi", "games": True})
        with self.assertRaises(server.InputError) as ctx:
            server.normalize_selfplay_config({
                "black_ai": "rapfi", "white_ai": "rapfi", "games": 1, "timeout_ms": 50,
            })
        self.assertEqual(ctx.exception.code, "bad_timeout_ms")


class SelfPlayDbTest(unittest.TestCase):
    """任务表持久化：queued → running → done，取消与重启残留清理。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        server.db_init()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        for suffix in ("", "-wal", "-shm"):
            try:
                os.unlink(self.db_path + suffix)
            except OSError:
                pass

    def test_create_list_update_and_cancel(self):
        job = server.db_create_selfplay_job({
            "black_ai": "rapfi", "white_ai": "figrid",
            "games": 2, "timeout_ms": 800, "forbid": 0,
        })
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["total"], 2)
        self.assertEqual(server.db_selfplay_active_count(), 1)
        self.assertEqual(len(server.db_list_selfplay_jobs(10)), 1)

        server.db_update_selfplay_job(job["id"], status="running", done=1,
                                      result_json=json.dumps({"stats": {"black_wins": 1}}))
        got = server.db_get_selfplay_job(job["id"])
        self.assertEqual(got["status"], "running")
        self.assertEqual(got["progress"], {"done": 1, "total": 2})
        self.assertEqual(got["result"]["stats"]["black_wins"], 1)

        cancelled = server.selfplay_cancel(job["id"])
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(server.db_selfplay_active_count(), 0)
        with server._SELFPLAY_CANCEL_LOCK:
            server._SELFPLAY_CANCELLED.discard(job["id"])

    def test_stale_jobs_fail_on_restart(self):
        job = server.db_create_selfplay_job({
            "black_ai": "rapfi", "white_ai": "rapfi",
            "games": 1, "timeout_ms": 800, "forbid": 0,
        })
        server.db_update_selfplay_job(job["id"], status="running")
        server.db_init()
        got = server.db_get_selfplay_job(job["id"])
        self.assertEqual(got["status"], "failed")
        self.assertIn("server restarted", got["error"])


class SelfPlayRunnerTest(unittest.TestCase):
    """任务执行编排：逐局 done、汇总胜率、取消不继续跑。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        server.db_init()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        for suffix in ("", "-wal", "-shm"):
            try:
                os.unlink(self.db_path + suffix)
            except OSError:
                pass

    def test_run_job_aggregates_and_finishes(self):
        old = server._selfplay_run_one
        seq = [
            {"game": 1, "winner": server.BLACK, "total": 9, "opening": [7, 7],
             "illegal": False, "error": ""},
            {"game": 2, "winner": server.WHITE, "total": 12, "opening": [7, 8],
             "illegal": False, "error": ""},
        ]
        server._selfplay_run_one = lambda job, i: seq[i]
        try:
            job = server.db_create_selfplay_job({
                "black_ai": "rapfi", "white_ai": "rapfi",
                "games": 2, "timeout_ms": 800, "forbid": 0,
            })
            done = server.selfplay_run_job(job["id"])
        finally:
            server._selfplay_run_one = old
        self.assertEqual(done["status"], "done")
        self.assertEqual(done["done"], 2)
        self.assertEqual(done["result"]["stats"]["black_wins"], 1)
        self.assertEqual(done["result"]["stats"]["white_wins"], 1)
        self.assertEqual(len(done["result"]["games"]), 2)

    def test_cancel_stops_before_next_game(self):
        job = server.db_create_selfplay_job({
            "black_ai": "rapfi", "white_ai": "rapfi",
            "games": 2, "timeout_ms": 800, "forbid": 0,
        })
        server.selfplay_cancel(job["id"])
        done = server.selfplay_run_job(job["id"])
        self.assertEqual(done["status"], "cancelled")
        self.assertEqual(done["done"], 0)
        with server._SELFPLAY_CANCEL_LOCK:
            server._SELFPLAY_CANCELLED.discard(job["id"])

    def test_check_win_uses_four_directions(self):
        b = [[server.EMPTY] * server.SIZE for _ in range(server.SIZE)]
        for c in range(3, 8):
            b[7][c] = server.BLACK
        self.assertTrue(server._selfplay_check_win(b, 7, 7, server.BLACK))
        self.assertFalse(server._selfplay_check_win(b, 7, 7, server.WHITE))


class LineEvalTest(unittest.TestCase):
    """服务端轻量胜率：与 rules.js winProbRaw 同口径，且不冒充 Worker 深搜。"""

    def test_trace_matches_rules_js_reference(self):
        moves = [[7, 7], [7, 8], [8, 8], [6, 6]]
        self.assertEqual(server.win_prob_trace(moves),
                         [0.505119, 0.500357, 0.509701, 0.500952])

    def test_trace_black_and_white_are_complements(self):
        moves = [[7, 7], [7, 8], [8, 8], [6, 6], [8, 7]]
        black = server.win_prob_trace(moves, server.BLACK)
        white = server.win_prob_trace(moves, server.WHITE)
        self.assertEqual(len(black), len(moves))
        self.assertEqual(len(white), len(moves))
        for b, w in zip(black, white):
            self.assertAlmostEqual(b + w, 1.0, places=6)

    def test_trace_rejects_duplicate_and_wrong_turn(self):
        with self.assertRaises(server.InputError) as ctx:
            server.win_prob_trace([[7, 7], [7, 7]])
        self.assertEqual(ctx.exception.code, "bad_moves")
        with self.assertRaises(server.InputError):
            server.win_prob_trace([[7, 7, server.WHITE]])
        with self.assertRaises(server.InputError):
            server.win_prob_trace([[15, 7]])

    def test_winprob_endpoint_contract(self):
        handler = server.Handler.__new__(server.Handler)
        sent = {}
        handler._send = lambda obj, code=200: sent.update(obj=obj, code=code)
        handler.handle_winprob({"moves": [[7, 7], [7, 8]], "me": 2})
        self.assertEqual(sent["code"], 200)
        self.assertTrue(sent["obj"]["ok"])
        self.assertEqual(sent["obj"]["source"], "line-eval")
        self.assertEqual(sent["obj"]["count"], 2)
        self.assertEqual(len(sent["obj"]["probs"]), 2)

    def test_winprob_endpoint_rejects_bad_me(self):
        handler = server.Handler.__new__(server.Handler)
        with self.assertRaises(server.InputError) as ctx:
            handler.handle_winprob({"moves": [[7, 7]], "me": 3})
        self.assertEqual(ctx.exception.code, "bad_me")

    def test_selfplay_save_options_validation(self):
        base = {"black_ai": "rapfi", "white_ai": "rapfi",
                "games": 1, "timeout_ms": 300}
        cfg = server.normalize_selfplay_config(dict(base, save_games=1))
        self.assertEqual(cfg["save_games"], 1)
        self.assertEqual(cfg["trace"], "line")

        cfg = server.normalize_selfplay_config(dict(base, save_games=0, trace="line"))
        self.assertEqual(cfg["save_games"], 0)
        self.assertEqual(cfg["trace"], "none")

        with self.assertRaises(server.InputError) as ctx:
            server.normalize_selfplay_config(dict(base, save_games=1, trace="none"))
        self.assertEqual(ctx.exception.code, "bad_trace")
        with self.assertRaises(server.InputError):
            server.normalize_selfplay_config(dict(base, trace="deep"))


class SelfPlaySavingTest(unittest.TestCase):
    """save_games=1 时自对弈落库并附 line-eval 轨迹；默认不写库。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        server.db_init()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        for suffix in ("", "-wal", "-shm"):
            try:
                os.unlink(self.db_path + suffix)
            except OSError:
                pass

    def _run_one(self, save_games, game_index=0):
        job = server.db_create_selfplay_job({
            "black_ai": "rapfi", "white_ai": "figrid",
            "games": 1, "timeout_ms": 300, "forbid": 0,
            "save_games": save_games, "trace": "line" if save_games else "none",
        })
        seq = [(0, 0), (7, 8), (0, 1), (7, 9), (0, 2), (7, 10), (0, 3), (7, 11)]
        old = server.selfplay_engine_move
        server.selfplay_engine_move = lambda *args, **kwargs: seq.pop(0)
        try:
            return job, server._selfplay_run_one(job, game_index)
        finally:
            server.selfplay_engine_move = old

    def _games(self):
        conn = sqlite3.connect(self.db_path)
        try:
            return conn.execute(
                "SELECT moves, win_probs, meta FROM games ORDER BY id").fetchall()
        finally:
            conn.close()

    def test_save_games_writes_line_eval_trace(self):
        job, summary = self._run_one(True)
        self.assertEqual(summary["winner"], server.BLACK)
        self.assertEqual(summary["total"], 9)
        self.assertFalse(summary["duplicate"])
        self.assertIsInstance(summary["game_id"], int)

        rows = self._games()
        self.assertEqual(len(rows), 1)
        moves, probs, meta_raw = rows[0]
        self.assertEqual(len(json.loads(moves)), 9)
        self.assertEqual(len(json.loads(probs)), 9)
        meta = json.loads(meta_raw)
        self.assertEqual(meta["source"], "selfplay_job")
        self.assertEqual(meta["job_id"], job["id"])
        self.assertEqual(meta["win_probs_source"], "line-eval")
        self.assertEqual(meta["opening"], [7, 7])

    def test_default_does_not_write(self):
        _, summary = self._run_one(False)
        self.assertIsNone(summary["game_id"])
        self.assertEqual(self._games(), [])

    def test_stats_separate_line_eval_from_worker_trace(self):
        self._run_one(True)
        stats = server.db_dataset_stats()
        self.assertEqual(stats["by_trace_source"]["line-eval"], 1)
        self.assertEqual(stats["win_probs_complete"], 0)
        self.assertEqual(stats["line_eval_complete"], 1)
        self.assertEqual(stats["line_eval_rate"], 1.0)


class SelfPlayOptionsMigrationTest(unittest.TestCase):
    """旧 v1 任务表没有 options_json，db_init 必须原地补列且保留旧行。"""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self._old_db = server.DB_PATH
        server.DB_PATH = self.db_path
        conn = sqlite3.connect(self.db_path)
        try:
            conn.execute(
                "CREATE TABLE selfplay_jobs ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL,"
                "started_at INTEGER, finished_at INTEGER, status TEXT NOT NULL,"
                "black_ai TEXT NOT NULL, white_ai TEXT NOT NULL, games INTEGER NOT NULL,"
                "timeout_ms INTEGER NOT NULL, forbid INTEGER NOT NULL DEFAULT 0,"
                "done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,"
                "result_json TEXT, error TEXT)")
            conn.execute(
                "INSERT INTO selfplay_jobs(created_at,status,black_ai,white_ai,games,"
                "timeout_ms,forbid,done,total) VALUES(1,'done','rapfi','rapfi',1,300,0,1,1)")
            conn.commit()
        finally:
            conn.close()
        self.addCleanup(self._restore)

    def _restore(self):
        server.DB_PATH = self._old_db
        for suffix in ("", "-wal", "-shm"):
            try:
                os.unlink(self.db_path + suffix)
            except OSError:
                pass

    def test_migration_adds_options_and_keeps_old_row(self):
        server.db_init()
        conn = sqlite3.connect(self.db_path)
        try:
            cols = [r[1] for r in conn.execute("PRAGMA table_info(selfplay_jobs)")]
            rows = conn.execute("SELECT id,status,options_json FROM selfplay_jobs").fetchall()
        finally:
            conn.close()
        self.assertIn("options_json", cols)
        self.assertEqual(rows, [(1, "done", None)])
        job = server.db_get_selfplay_job(1)
        self.assertEqual(job["options"], {"save_games": False, "trace": "none"})


if __name__ == "__main__":
    unittest.main()
