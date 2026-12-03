#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""verify_launchers.py — 正式版启动器门禁（不打开窗口）

验证:
  1. 启动器必须等待 `五子棋.bat` 的健康检查（0, True），失败时退出，不能先开 Edge；
  2. 启动器必须检查 index.html / 五子棋.bat 是否存在；
  3. 用 cscript //B 实测 UrlEncodePath 对中文路径的 UTF-8 %XX 编码；
  4. 用 cscript //B 在临时目录执行安装器逻辑，确认能创建 .lnk。

用法：python scripts/verify_launchers.py
退出码：0 通过；1 失败。
"""
import importlib.util
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
PROJECT = os.path.dirname(REPO)
PACKAGE_LAUNCHER = os.path.join(PROJECT, "正式版", "启动五子棋.vbs")


def load_make_dist():
    spec = importlib.util.spec_from_file_location("gomoku_make_dist", os.path.join(HERE, "make_dist.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def run_cscript(path, timeout=20):
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return subprocess.run(["cscript", "//B", "//Nologo", str(path)],
                          capture_output=True, timeout=timeout,
                          creationflags=flags)


def write_vbs(path, text):
    # WSH 按 ANSI/GBK 读脚本；项目路径为中文，必须用 GBK 写。
    path.write_bytes(text.encode("gbk"))


def check_static(launcher, installer):
    checks = []
    checks.append(("启动器等待健康检查", 'rc = ws.Run("""" & batPath & """", 0, True)' in launcher))
    checks.append(("启动器失败退出", 'If rc <> 0 Then WScript.Quit rc' in launcher))
    checks.append(("启动器检查 index.html", 'If Not fso.FileExists(indexFile)' in launcher))
    checks.append(("启动器检查 五子棋.bat", 'If Not fso.FileExists(batPath)' in launcher))
    checks.append(("安装器创建快捷方式", all(x in installer for x in
                                               ("CreateShortcut", "wscript.exe", "gomoku.ico"))))
    if os.path.exists(PACKAGE_LAUNCHER):
        data = pathlib.Path(PACKAGE_LAUNCHER).read_bytes()
        checks.append(("正式版启动器已同步等待逻辑", b"0, True" in data and b"rc <> 0" in data))
    else:
        checks.append(("正式版启动器存在", False))
    return checks


def test_url_encode(launcher):
    start = launcher.index("Function UrlEncodePath")
    end = launcher.index("End Function", start) + len("End Function")
    fn = launcher[start:end]
    sample = os.path.join(REPO, "index.html").replace("\\", "/")
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="gomoku_vbs_enc_"))
    vbs = tmp / "test.vbs"
    out = tmp / "out.txt"
    source = (
        "Option Explicit\n"
        "Dim fso, ts\n"
        'Set fso = CreateObject("Scripting.FileSystemObject")\n'
        'Set ts = fso.CreateTextFile("' + str(out) + '", True)\n'
        + fn + "\n"
        'ts.Write UrlEncodePath("' + sample + '")\n'
        "ts.Close\n"
    )
    try:
        write_vbs(vbs, source)
        r = run_cscript(vbs)
        if r.returncode != 0 or not out.exists():
            raise RuntimeError("cscript 失败: %s" % r.stderr.decode("gbk", "replace")[:300])
        actual = out.read_text(encoding="ascii")
        expected = urllib.parse.quote(sample, safe=":/-._")
        if actual != expected:
            raise RuntimeError("URL 编码不一致\n实际: %s\n期望: %s" % (actual, expected))
        return actual
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def test_installer(installer):
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="gomoku_vbs_lnk_"))
    vbs = tmp / "install.vbs"
    text = installer.replace('desktop = ws.SpecialFolders("Desktop")',
                             'desktop = "' + str(tmp) + '"', 1)
    text = text.replace("MsgBox ", "WScript.Echo ", 1)
    try:
        write_vbs(vbs, text)
        r = run_cscript(vbs)
        lnk = tmp / "五子棋.lnk"
        if r.returncode != 0:
            raise RuntimeError("安装器 cscript 失败: %s" % r.stderr.decode("gbk", "replace")[:300])
        if not lnk.exists() or lnk.stat().st_size <= 0:
            raise RuntimeError("安装器未生成有效 .lnk")
        return str(lnk)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def test_wait_semantics(launcher):
    """用临时假 bat 验证：成功时等满健康检查再开窗，失败时退出且不开窗。"""
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="gomoku_vbs_wait_"))
    vbs = tmp / "launch.vbs"
    batch = tmp / "五子棋.bat"
    marker = tmp / "edge-ready.txt"
    (tmp / "index.html").write_bytes(b"")
    write_marker = 'fso.CreateTextFile("' + str(marker) + '", True).Write "EDGE_READY"'
    text = launcher.replace("ws.Run edgeCmd, 1, False", write_marker)
    text = text.replace('ws.Run "rundll32 url.dll,FileProtocolHandler """ & appUrl & """", 1, False',
                        write_marker)
    try:
        write_vbs(vbs, text)
        batch.write_bytes(b"@echo off\r\nping -n 2 127.0.0.1 >nul\r\nexit /b 0\r\n")
        t0 = time.monotonic()
        r = run_cscript(vbs)
        elapsed = time.monotonic() - t0
        if r.returncode != 0 or not marker.exists() or "EDGE_READY" not in marker.read_text(encoding="ascii"):
            raise RuntimeError("等待成功路径未开窗: rc=%s marker=%s" %
                               (r.returncode, marker.exists()))
        if elapsed < 0.8:
            raise RuntimeError("启动器没有等待 bat 完成（%.2fs < 0.8s）" % elapsed)

        marker.unlink()
        batch.write_bytes(b"@echo off\r\nexit /b 7\r\n")
        r2 = run_cscript(vbs)
        if r2.returncode != 7 or marker.exists():
            raise RuntimeError("失败路径仍开窗: rc=%s marker=%s" %
                               (r2.returncode, marker.exists()))
        return elapsed
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    mod = load_make_dist()
    launcher = mod.VBS_LAUNCHER
    installer = mod.VBS_INSTALL
    checks = check_static(launcher, installer)
    failed = [name for name, ok in checks if not ok]
    for name, ok in checks:
        print(("  OK   " if ok else "  FAIL ") + name)
    if failed:
        print("[失败] 启动器静态门禁未通过：" + " / ".join(failed))
        return 1
    try:
        url = test_url_encode(launcher)
        print("  OK   URL 编码: " + url)
        lnk = test_installer(installer)
        print("  OK   安装器生成快捷方式: " + os.path.basename(lnk))
        elapsed = test_wait_semantics(launcher)
        print("  OK   启动器等待语义: 成功等待 %.2fs，失败退出且不开窗" % elapsed)
    except Exception as e:
        print("[失败] " + str(e))
        return 1
    print("[OK] 启动器门禁通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
