#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""verify_release.py — 正式版隔离冒烟

只验证「正式版」交付物本身，不碰源码运行：
  1. 先跑 make_dist.py --check，确认目录/zip/exe/前端已同步；
  2. 把正式版.zip 直接解压到带中文和空格的临时目录（验证真实交付包，不复制目录）；
  3. 校验解压文件数、index.html、空 Key 配置；
  4. 启动 gomoku_server.exe，检查 /health、6 种引擎真实落子、/winprob 固定轨迹、/selfplay 任务（save_games=1），
     并用 /export_games 验证 trace_source 过滤、每条记录来源字段与 weights 加权导出。
  5. 杀掉进程树并清理临时目录。

用法：python scripts/verify_release.py
退出码：0 通过；1 失败。
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
DIST_DIR = os.path.join(os.path.dirname(REPO), "正式版")
DIST_ZIP = os.path.join(os.path.dirname(REPO), "正式版.zip")
BASE_URL = "http://127.0.0.1:8766"
ENGINE_REQUESTS = [
    ("rapfi", 2500),
    ("figrid", 2500),
    ("yixin", 2500),
    ("rapfi25", 4000),
    ("fusion", 2000),
    ("vote", 8000),
]


def request_json(path, payload=None, timeout=20):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE_URL + path, data=data, headers=headers,
                                 method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def wait_health(proc, seconds=25):
    deadline = time.time() + seconds
    last_err = None
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("gomoku_server.exe 提前退出，退出码 %s" % proc.returncode)
        try:
            status, body = request_json("/health", timeout=2)
            if status == 200 and body.get("ok"):
                return body
        except Exception as e:
            last_err = e
        time.sleep(0.5)
    raise RuntimeError("等待 /health 超时：%s" % last_err)


def stop_tree(proc):
    try:
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    except Exception:
        try:
            proc.terminate()
        except Exception:
            pass
    try:
        proc.wait(timeout=5)
    except Exception:
        pass


def main():
    check = subprocess.run([sys.executable, os.path.join(HERE, "make_dist.py"), "--check"],
                           cwd=REPO)
    if check.returncode != 0:
        print("[失败] 正式版未同步，先跑 python scripts/make_dist.py")
        return 1
    if not os.path.isdir(DIST_DIR):
        print("[失败] 找不到正式版目录：" + DIST_DIR)
        return 1

    # 启动器不打开窗口，只做静态 + cscript 动态门禁（等待健康检查、URL 编码、快捷方式）。
    launcher = subprocess.run([sys.executable, os.path.join(HERE, "verify_launchers.py")],
                              cwd=REPO)
    if launcher.returncode != 0:
        print("[失败] 启动器门禁未通过")
        return 1

    tmp = tempfile.mkdtemp(prefix="gomoku_release_smoke_")
    dist_tmp = os.path.join(tmp, "正式版 解压")
    proc = None
    result = {"ok": False, "source": "zip", "zip": DIST_ZIP, "health": None, "engines": {}}
    try:
        if not os.path.isfile(DIST_ZIP):
            raise RuntimeError("找不到交付包：" + DIST_ZIP)
        with zipfile.ZipFile(DIST_ZIP) as z:
            bad = z.testzip()
            if bad:
                raise RuntimeError("zip CRC 校验失败：" + bad)
            entries = [n for n in z.namelist() if not n.endswith("/")]
            z.extractall(dist_tmp)
        result["files"] = len(entries)
        if len(entries) != 33:
            raise RuntimeError("zip 文件数异常：%d（预期 33）" % len(entries))
        if any(n.endswith("gomoku_games.db") or n.endswith("gomoku_games.db-wal") or n.endswith("gomoku_games.db-shm") for n in entries):
            raise RuntimeError("zip 夹带运行时数据库 gomoku_games.db")
        for must in ("index.html", "gomoku_server.exe", "llm_config.json",
                     "llm_prompts.json", "gomoku.ico", "五子棋.bat",
                     "启动五子棋.vbs", "安装到桌面.vbs", "使用说明.txt"):
            if not os.path.isfile(os.path.join(dist_tmp, must)):
                raise RuntimeError("zip 缺少必需文件：" + must)
        with open(os.path.join(dist_tmp, "llm_config.json"), encoding="utf-8") as f:
            cfg = json.load(f)
        if cfg.get("api_key"):
            raise RuntimeError("zip 内 llm_config.json 含非空 api_key（密钥泄露）")
        print("[zip] 解压 %d 个文件到中文/空格路径，文件清单与空 Key 校验通过" % len(entries))

        env = os.environ.copy()
        env["GOMOKU_KEEP_ALIVE"] = "1"
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        exe = os.path.join(dist_tmp, "gomoku_server.exe")
        proc = subprocess.Popen([exe], cwd=dist_tmp, env=env,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                creationflags=creationflags)
        health = wait_health(proc)
        result["health"] = health
        print("[1/5] /health ok；engines=%s" % json.dumps(health.get("engines", {}),
                                                           ensure_ascii=False, sort_keys=True))
        for name in ("rapfi", "figrid", "yixin", "rapfi25", "yixin18"):
            if not health.get("engines", {}).get(name):
                raise RuntimeError("健康检查显示引擎不可用：%s" % name)

        moves = [[7, 7], [7, 8]]
        for engine, timeout_ms in ENGINE_REQUESTS:
            body = {"moves": moves, "timeout": timeout_ms, "engine": engine}
            data = None
            last_err = None
            for attempt in range(2):
                try:
                    _, data = request_json("/ask_engine", body, timeout=35)
                    break
                except Exception as e:
                    last_err = e
                    if attempt == 0:
                        print("[retry] %s 首次请求失败，1s 后重试：%s" % (engine, e))
                        time.sleep(1)
            if data is None:
                raise RuntimeError("%s 请求失败：%s" % (engine, last_err))
            if not data.get("ok"):
                raise RuntimeError("%s 失败：%s" % (engine, data.get("err") or data))
            mv = data.get("move") or {}
            r, c = mv.get("r"), mv.get("c")
            if not isinstance(r, int) or not isinstance(c, int) or not (0 <= r < 15 and 0 <= c < 15):
                raise RuntimeError("%s 返回非法坐标：%r" % (engine, mv))
            if [r, c] in moves:
                raise RuntimeError("%s 返回已占位坐标：%r" % (engine, mv))
            result["engines"][engine] = {"move": mv, "ms": data.get("ms"), "reason": data.get("reason")}
            print("[2/5] %-8s -> (%d,%d)  %sms" % (engine, r, c, data.get("ms", "?")))
        # 服务端 line-eval 胜率：固定样例，验证发行 exe 包含 /winprob 且公式未漂移。
        _, wp = request_json("/winprob", {
            "moves": [[7, 7], [7, 8], [8, 8], [6, 6]], "me": 1,
        }, timeout=10)
        if not wp.get("ok") or wp.get("source") != "line-eval":
            raise RuntimeError("winprob 失败：%r" % (wp,))
        expected = [0.505119, 0.500357, 0.509701, 0.500952]
        if wp.get("probs") != expected:
            raise RuntimeError("winprob 固定值漂移：%r != %r" % (wp.get("probs"), expected))
        print("[3/5] /winprob ok；source=%s count=%s" % (wp.get("source"), wp.get("count")))
        # 后台自对弈队列：验证发行 exe 真的包含新接口、能在临时目录建表、生成 line-eval 轨迹并落库。
        _, started = request_json("/selfplay/start", {
            "black_ai": "rapfi", "white_ai": "rapfi",
            "games": 1, "timeout_ms": 100, "save_games": 1,
        }, timeout=20)
        if not started.get("ok"):
            raise RuntimeError("selfplay 启动失败：%s" % (started.get("err") or started))
        job_id = (started.get("job") or {}).get("id")
        if not job_id:
            raise RuntimeError("selfplay 未返回任务 id：%r" % started)
        job = None
        for _ in range(40):
            time.sleep(1)
            _, data = request_json("/selfplay/job", {"id": job_id}, timeout=10)
            job = data.get("job") or {}
            if job.get("status") in ("done", "failed", "cancelled"):
                break
        if not job or job.get("status") != "done" or job.get("done", 0) < 1:
            raise RuntimeError("selfplay 未完成：%r" % (job or {}))
        stats = (job.get("result") or {}).get("stats") or {}
        if stats.get("saved", 0) < 1 or stats.get("save_errors", 0) != 0:
            raise RuntimeError("selfplay 落库失败：%r" % (stats,))
        result["selfplay"] = {"id": job_id, "status": job.get("status"),
                              "done": job.get("done"), "stats": stats,
                              "result": job.get("result")}
        print("[4/5] /selfplay/start+job ok；id=%s done=%s saved=%s" %
              (job_id, job.get("done"), stats.get("saved")))
        # 训练导出按轨迹来源过滤：验证 exe 含 trace_source 参数、每条记录带来源字段。
        _, exp = request_json("/export_games", {
            "format": "jsonl", "source": "ai", "trace_source": "line-eval", "limit": 20,
        }, timeout=20)
        if not exp.get("ok") or exp.get("count", 0) < 1:
            raise RuntimeError("export_games 未返回 line-eval 样本：%r" % (exp,))
        if exp.get("by_trace_source", {}).get("line-eval", 0) < 1:
            raise RuntimeError("export_games 来源计数异常：%r" % (exp.get("by_trace_source"),))
        lines = [json.loads(x) for x in exp.get("content", "").splitlines() if x.strip()]
        if not lines or any(x.get("trace_source") != "line-eval" for x in lines):
            raise RuntimeError("export_games 记录缺少/错配 trace_source")
        result["export"] = {"count": exp.get("count"),
                            "by_trace_source": exp.get("by_trace_source")}
        # 加权导出：确认打包 exe 也含 weights 路径，且 0 权重来源不参与。
        _, wexp = request_json("/export_games", {
            "format": "jsonl", "source": "ai", "limit": 5,
            "weights": {"dsp": 0, "engine": 1, "local": 0, "player": 0},
        }, timeout=20)
        if not wexp.get("ok") or not wexp.get("weighted"):
            raise RuntimeError("export_games 加权导出失败：%r" % (wexp,))
        if (wexp.get("by_source") or {}).get("engine", 0) != wexp.get("count", 0):
            raise RuntimeError("export_games 加权来源计数异常：%r" % (wexp.get("by_source"),))
        wlines = [json.loads(x) for x in wexp.get("content", "").splitlines() if x.strip()]
        if not wlines or any(x.get("source") != "engine" for x in wlines):
            raise RuntimeError("export_games 加权结果混入其他来源")
        result["export"]["weighted"] = {
            "count": wexp.get("count"), "by_source": wexp.get("by_source")}
        print("[5/5] /export_games ok；count=%s by_trace_source=%s weighted=%s" %
              (exp.get("count"), json.dumps(exp.get("by_trace_source"), ensure_ascii=False),
               json.dumps(wexp.get("by_source"), ensure_ascii=False)))
        result["ok"] = True
        print("[OK] 正式版隔离冒烟通过")
        return 0
    except Exception as e:
        print("[失败] " + str(e))
        return 1
    finally:
        if proc is not None:
            stop_tree(proc)
        shutil.rmtree(tmp, ignore_errors=True)
        try:
            os.makedirs(os.path.join(REPO, "logs"), exist_ok=True)
            with open(os.path.join(REPO, "logs", "release_smoke.json"), "w",
                      encoding="utf-8") as f:
                json.dump(result, f, ensure_ascii=False, indent=2)
                f.write("\n")
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
