#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""启动本地代理（如需）并运行 tests/e2e 全量页面回归。

用法：
    python scripts/run_e2e.py

行为：
- 8766 已有健康代理：复用，不结束别人的进程；
- 没有代理：用当前 Python 启动 gomoku_llm_server.py，跑完 taskkill /T 清理整棵进程树；
- 产物：docs/TEST_REPORT_FULL_<DATE>.md、docs/e2e_results_<DATE>.json、_shots/e2e_<DATE>/。
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 8766
LOG_DIR = ROOT / "logs"
SERVER_LOG = LOG_DIR / "release_e2e_server.log"
E2E_LOG = LOG_DIR / "release_e2e.log"
MOBILE_LOG = LOG_DIR / "release_mobile.log"


def log(message):
    print("[E2E] " + message, flush=True)


def health(timeout=2.0):
    """返回代理是否健康；连接失败/超时一律 False。"""
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:%d/health?fast=1&_=%d" % (PORT, int(time.time() * 1000)),
            headers={"Cache-Control": "no-store"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
            return data.get("ok") is True
    except Exception:
        return False


def port_open():
    """只判断端口是否被占用，不读取业务内容。"""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(0.5)
    try:
        return sock.connect_ex(("127.0.0.1", PORT)) == 0
    finally:
        sock.close()


def stop_process_tree(proc):
    """结束代理及其引擎子进程；Windows 用 taskkill /T 防止孤儿进程。"""
    if proc is None or proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=3)


def start_server():
    """启动项目自带代理，返回 (进程, 日志句柄)。"""
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log_handle = open(SERVER_LOG, "wb")
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "gomoku_llm_server.py")],
        cwd=str(ROOT),
        stdout=log_handle,
        stderr=subprocess.STDOUT,
        creationflags=creationflags,
    )
    deadline = time.time() + 30
    while time.time() < deadline:
        if proc.poll() is not None:
            log_handle.close()
            raise RuntimeError(
                "代理启动失败（退出码 %s），日志：%s" % (proc.returncode, SERVER_LOG)
            )
        if health(0.5):
            log_handle.flush()
            return proc, log_handle
        time.sleep(0.5)
    stop_process_tree(proc)
    log_handle.close()
    raise RuntimeError("代理 30 秒内未通过 /health，日志：%s" % SERVER_LOG)


def run_e2e():
    """运行 node e2e.js，实时输出并保存日志。"""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("未找到 node，请先安装 Node.js 18+ 并加入 PATH")

    now = time.localtime()
    date = os.environ.get("E2E_DATE") or time.strftime("%Y%m%d", now)
    env = os.environ.copy()
    env["E2E_DATE"] = date
    env["PYTHONIOENCODING"] = "utf-8"

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    log("运行 23 组 236 条全量 E2E（headless，不抢占屏幕）...")
    with open(E2E_LOG, "w", encoding="utf-8", errors="replace") as log_handle:
        proc = subprocess.Popen(
            [node, "e2e.js"],
            cwd=str(ROOT / "tests" / "e2e"),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            print(line, end="", flush=True)
            log_handle.write(line)
        rc = proc.wait()
        log_handle.write("\n[exit] %s\n" % rc)

    report = ROOT / "docs" / ("TEST_REPORT_FULL_%s.md" % date)
    raw = ROOT / "docs" / ("e2e_results_%s.json" % date)
    if rc != 0:
        raise RuntimeError("E2E 失败（退出码 %s），日志：%s" % (rc, E2E_LOG))
    if not report.exists():
        raise RuntimeError("E2E 进程退出 0，但报告不存在：%s" % report)
    log("E2E 通过")
    log("报告：%s" % report)
    log("原始：%s" % raw)
    log("日志：%s" % E2E_LOG)


def run_mobile():
    """运行移动端关键交互门禁（390/360/768、六视图、设置面板）。"""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("未找到 node，请先安装 Node.js 18+ 并加入 PATH")

    log("运行移动端门禁（390/360/768，headless，不抢占屏幕）...")
    with open(MOBILE_LOG, "w", encoding="utf-8", errors="replace") as log_handle:
        proc = subprocess.Popen(
            [node, str(ROOT / "scripts" / "verify_mobile.js")],
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            print(line, end="", flush=True)
            log_handle.write(line)
        rc = proc.wait()
        log_handle.write("\n[exit] %s\n" % rc)
    if rc != 0:
        raise RuntimeError("移动端门禁失败（退出码 %s），日志：%s" % (rc, MOBILE_LOG))
    log("移动端门禁通过")


def main():
    own_proc = None
    server_log = None
    try:
        if health():
            log("复用已运行的代理 127.0.0.1:%d" % PORT)
        else:
            if port_open():
                raise RuntimeError(
                    "端口 %d 被占用但 /health 不通；请先检查或结束占用进程" % PORT
                )
            log("启动项目代理 127.0.0.1:%d ..." % PORT)
            own_proc, server_log = start_server()
            log("代理已就绪")
        run_e2e()
        time.sleep(1.5)
        run_mobile()
        return 0
    except Exception as exc:
        log("失败：" + str(exc))
        return 1
    finally:
        if own_proc is not None:
            log("清理本次启动的代理进程树...")
            stop_process_tree(own_proc)
            if server_log is not None:
                server_log.close()


if __name__ == "__main__":
    sys.exit(main())
