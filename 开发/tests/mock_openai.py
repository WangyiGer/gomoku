# -*- coding: utf-8 -*-
"""mock_openai.py — 本地假 OpenAI 兼容服务，仅用于 P2h 验收（不参与游戏运行）。

用途：验证「设置 → 大模型（DSP）」的自定义 Base URL / 模型名 / Key 是否真正生效，
以及代理对 401 / 404 / 超时 / 不可达 的错误分类。

启动：python tests/mock_openai.py [port]   （默认 8899）
路由：
  POST /v1/chat/completions   → 200 {"choices":[{"message":{"content":"H8"}}]}（H8 = 7 行 7 列）
  路径含 /k401/               → 401（模拟 Key 无效）
  路径含 /v404/               → 404（模拟路径或模型不存在）
  路径含 /slow/               → 睡 30s 再回 200（模拟超时）
  GET  /_last                 → 最近一次请求 {path, model, auth_masked, ts}（供断言透传）
  GET  /_reset                → 清空记录
"""
import json
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LAST = {}


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/_last"):
            self._json(200, {"ok": True, "last": LAST})
        elif self.path.startswith("/_reset"):
            LAST.clear()
            self._json(200, {"ok": True})
        else:
            self._json(200, {"ok": True, "service": "mock-openai"})

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(n) if n else b"{}"
        try:
            req = json.loads(raw.decode("utf-8"))
        except Exception:
            req = {}
        auth = self.headers.get("Authorization", "")
        LAST.clear()
        LAST.update({
            "path": self.path,
            "model": req.get("model"),
            "auth_masked": (auth[:11] + "****" + auth[-4:]) if len(auth) > 15 else auth,
            "ts": time.time(),
        })
        if "/k401/" in self.path:
            self._json(401, {"error": {"message": "invalid api key"}})
            return
        if "/v404/" in self.path:
            self._json(404, {"error": {"message": "model not found"}})
            return
        if "/slow/" in self.path:
            time.sleep(30)
        if not re.search(r"/chat/completions$", self.path):
            self._json(404, {"error": {"message": "unknown path " + self.path}})
            return
        self._json(200, {
            "id": "mock-1",
            "object": "chat.completion",
            "model": req.get("model") or "mock",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "H8"},
                         "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        })

    def log_message(self, fmt, *args):
        pass


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("[mock-openai] listening on http://127.0.0.1:%d" % port, flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
