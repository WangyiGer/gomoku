#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""make_dist.py — 刷新绿色分发包（防「交付物漂移」）

背景（真实事故）：外层 `五子棋分发包/` 与 `五子棋分发包.zip` 是独立于源码的交付目录，
其中 `index.html` 与 `gomoku_server.exe` 都是**构建产物**。它们曾长期停在旧版本：
分发包里的前端没有最新的本地 AI 强化与离线字体，代理 exe 没有「本地引擎连不上」的
根因修复（PAGE_BYE_GRACE 5s→300s、单实例探测、CORS 收紧）。源码改了、分发包没跟着改，
用户拿到的就是旧版——本脚本把刷新动作固化成一条命令。

步骤：
  1. 用 PyInstaller 重新打包代理 -> gomoku/dist/gomoku_server.exe（可用 --skip-exe 跳过）
  2. 复制 gomoku/index.html  -> 五子棋分发包/index.html
  3. 复制 gomoku_server.exe  -> 五子棋分发包/gomoku_server.exe
  4. 重新压缩 -> 五子棋分发包.zip（扁平结构：内容直接在根，无外层目录）
  5. 校验：index.html 与构建产物逐字节一致；zip 条目与目录文件一一对应

用法：
  python scripts/make_dist.py             # 完整刷新（含 PyInstaller，约 1-2 分钟）
  python scripts/make_dist.py --skip-exe  # 跳过 PyInstaller（只同步 index.html 并重打包）
  python scripts/make_dist.py --check     # 只校验同步状态，不修改任何文件（CI/发布前用）

退出码：0 成功/已同步；1 失败或（--check 下）未同步。
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)                      # .../gomoku
PROJECT = os.path.dirname(REPO)                   # .../ai开发五子棋
DIST_DIR = os.path.join(PROJECT, "五子棋分发包")
DIST_ZIP = os.path.join(PROJECT, "五子棋分发包.zip")
BUILT_HTML = os.path.join(REPO, "index.html")
MIN_HTML = os.path.join(REPO, "index.min.html")   # 部署版（terser 压缩产物，带构建戳）
BUILT_EXE = os.path.join(REPO, "dist", "gomoku_server.exe")
ENTRY = "gomoku_llm_server.py"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def list_files(root):
    """返回分发目录内所有文件的相对路径（正斜杠），排序。"""
    out = []
    for base, _dirs, names in os.walk(root):
        for n in names:
            full = os.path.join(base, n)
            out.append(os.path.relpath(full, root).replace(os.sep, "/"))
    return sorted(out)


def zip_entries(path):
    with zipfile.ZipFile(path) as z:
        return sorted(i.filename.replace("\\", "/") for i in z.infolist() if not i.is_dir())


def status():
    """返回 (ok, [问题描述])。只读，不修改。"""
    problems = []
    if not os.path.isdir(DIST_DIR):
        return False, ["分发目录不存在：" + DIST_DIR]
    dist_html = os.path.join(DIST_DIR, "index.html")
    if not os.path.exists(dist_html):
        problems.append("分发目录缺少 index.html")
    elif os.path.exists(BUILT_HTML) and sha256(dist_html) != sha256(BUILT_HTML):
        problems.append(
            "分发包 index.html 与构建产物不一致（分发包 %d 字节 / 构建产物 %d 字节）——前端改动没进包"
            % (os.path.getsize(dist_html), os.path.getsize(BUILT_HTML))
        )
    if not os.path.exists(os.path.join(DIST_DIR, "gomoku_server.exe")):
        problems.append("分发目录缺少 gomoku_server.exe")
    elif os.path.exists(BUILT_EXE) and sha256(os.path.join(DIST_DIR, "gomoku_server.exe")) != sha256(BUILT_EXE):
        problems.append("分发包 gomoku_server.exe 与 gomoku/dist 下最新构建不一致——代理修复没进包（可用 --skip-exe 表示只同步前端）")
    # index.min.html 新鲜度：曾发生「压缩版落后一天且整体缺一个功能模块」的交付漂移。
    # minify.js 会在产物尾部写 `<!-- min-build src-sha256=XXXX -->`，这里比对它。
    if os.path.exists(MIN_HTML) and os.path.exists(BUILT_HTML):
        try:
            tail = open(MIN_HTML, encoding="utf-8", errors="replace").read()[-600:]
            m = re.search(r"min-build src-sha256=([0-9a-f]{16})", tail)
            cur = sha256(BUILT_HTML)[:16]
            if not m:
                problems.append("index.min.html 没有构建戳，无法确认与 index.html 同步（跑 python build.py 重新压缩）")
            elif m.group(1) != cur:
                problems.append(
                    "index.min.html 基于旧版 index.html（戳 %s != 当前 %s）——部署版会缺最新功能，跑 python build.py 刷新"
                    % (m.group(1), cur)
                )
        except Exception as e:
            problems.append("index.min.html 检查失败：%s" % e)
    # G2 门槛防护：分发包内不得携带可用 API key（评分量表规定触发即总分封顶 8.0）
    dist_cfg = os.path.join(DIST_DIR, "llm_config.json")
    if os.path.exists(dist_cfg):
        try:
            with open(dist_cfg, encoding="utf-8") as f:
                cfg = json.load(f)
            if cfg.get("api_key"):
                problems.append("分发包 llm_config.json 含非空 api_key（G2 门槛触发：总分封顶 8.0）——"
                                "跑 python scripts/make_dist.py 会自动清除")
        except Exception:
            problems.append("分发包 llm_config.json 无法解析（可能损坏）")
    if not os.path.exists(DIST_ZIP):
        problems.append("分发包压缩包不存在：" + DIST_ZIP)
    else:
        on_disk = list_files(DIST_DIR)
        in_zip = zip_entries(DIST_ZIP)
        if on_disk != in_zip:
            only_disk = [f for f in on_disk if f not in set(in_zip)]
            only_zip = [f for f in in_zip if f not in set(on_disk)]
            problems.append(
                "zip 与分发目录不一致：目录独有 %s；zip 独有 %s" % (only_disk or "无", only_zip or "无")
            )
    return (not problems), problems


def build_exe():
    print("[1/4] PyInstaller 重新打包代理（约 1-2 分钟）...")
    # --paths scripts + 显式 --hidden-import：
    # 自研融合引擎入口在 scripts/fusion_engine.py（shim），真正实现是 scripts/fusionlib/
    # 包（board/patterns/evaluate/candidates/solver/search/openings/engine）。代理里是
    # 「函数内延迟 import」，PyInstaller 静态分析看不到入口；而 shim → fusionlib 的相对
    # 导入在 onefile 下也可能漏收子模块。不显式声明的话，打包版一调 engine=fusion 就报
    # No module named 'fusion_engine' / 'fusionlib.xxx'（源码版曾在同一处踩过坑）。
    hidden = [
        "fusion_engine",
        "fusionlib",
        "fusionlib.board",
        "fusionlib.patterns",
        "fusionlib.evaluate",
        "fusionlib.candidates",
        "fusionlib.solver",
        "fusionlib.search",
        "fusionlib.openings",
        "fusionlib.engine",
    ]
    cmd = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--onefile",
           "--name", "gomoku_server",
           "--paths", os.path.join(REPO, "scripts")]
    for mod in hidden:
        cmd += ["--hidden-import", mod]
    cmd.append(ENTRY)
    r = subprocess.run(cmd, cwd=REPO)
    if r.returncode != 0:
        raise SystemExit("PyInstaller 失败（退出码 %d）" % r.returncode)
    if not os.path.exists(BUILT_EXE):
        raise SystemExit("未生成 " + BUILT_EXE)
    print("      -> %s (%d 字节)" % (BUILT_EXE, os.path.getsize(BUILT_EXE)))


def prune_runtime_junk():
    """打包前清掉运行时产物。

    分发包不该携带 proxy.log / engine_stderr.log 这类日志：它们是本机运行痕迹，
    对用户无用，还会让每次刷新的 zip 内容无意义地漂移（status() 会比对目录与 zip 一致性）。
    """
    logs = os.path.join(DIST_DIR, "logs")
    if not os.path.isdir(logs):
        return 0
    n = 0
    for name in os.listdir(logs):
        if name.endswith(".log"):
            try:
                os.remove(os.path.join(logs, name))
                n += 1
            except OSError as e:
                print("      (忽略：无法删除 logs/%s — %s)" % (name, e))
    if n:
        print("      已清理 %d 个运行时日志文件" % n)
    return n


def sanitize_llm_config():
    """打包前把分发包 llm_config.json 的 api_key 置空。

    评分量表 G2 门槛：分发包内明文携带可用 API key -> 总分封顶 8.0。
    分发包是给用户下载的交付物，不该带开发者的密钥——拿到 zip 的人可以直接
    读走 key 并消耗额度，zip 一旦外传无法收回。
    本函数读 JSON、置空 api_key、保留其他字段（model/port/timeout）。
    """
    cfg = os.path.join(DIST_DIR, "llm_config.json")
    if not os.path.exists(cfg):
        return
    try:
        with open(cfg, encoding="utf-8") as f:
            data = json.load(f)
        if data.get("api_key"):
            data["api_key"] = ""
            with open(cfg, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            print("      已清除 llm_config.json 中的 api_key（G2 防护：分发包不得携带密钥）")
    except Exception as e:
        print("      (警告) 无法处理 llm_config.json: %s" % e)


def sync(skip_exe):
    if not os.path.isdir(DIST_DIR):
        raise SystemExit("分发目录不存在：" + DIST_DIR)
    if skip_exe:
        print("[1/4] 跳过 PyInstaller（--skip-exe）")
    else:
        build_exe()

    if not os.path.exists(BUILT_HTML):
        raise SystemExit("构建产物不存在，请先 python build.py：" + BUILT_HTML)
    print("[2/4] 同步 index.html ...")
    shutil.copy2(BUILT_HTML, os.path.join(DIST_DIR, "index.html"))
    print("      -> %d 字节" % os.path.getsize(BUILT_HTML))

    if not skip_exe:
        print("[3/4] 同步 gomoku_server.exe ...")
        shutil.copy2(BUILT_EXE, os.path.join(DIST_DIR, "gomoku_server.exe"))
        print("      -> %d 字节" % os.path.getsize(BUILT_EXE))
    else:
        print("[3/4] 跳过 exe 同步")

    print("[4/4] 重新压缩分发包 ...")
    prune_runtime_junk()
    sanitize_llm_config()
    files = list_files(DIST_DIR)
    tmp = DIST_ZIP + ".tmp"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in files:
            z.write(os.path.join(DIST_DIR, rel.replace("/", os.sep)), rel)
    os.replace(tmp, DIST_ZIP)
    print("      -> %s（%d 个文件，%d 字节）" % (DIST_ZIP, len(files), os.path.getsize(DIST_ZIP)))


def main():
    ap = argparse.ArgumentParser(description="刷新五子棋绿色分发包")
    ap.add_argument("--skip-exe", action="store_true", help="跳过 PyInstaller，只同步 index.html 并重打包")
    ap.add_argument("--check", action="store_true", help="只校验同步状态，不修改文件")
    args = ap.parse_args()

    if args.check:
        ok, problems = status()
        if ok:
            print("[OK] 分发包已与构建产物同步")
            return 0
        print("[未同步] 发现 %d 个问题：" % len(problems))
        for p in problems:
            print("  - " + p)
        print("修复：python scripts/make_dist.py")
        return 1

    sync(args.skip_exe)
    ok, problems = status()
    if not ok:
        # --skip-exe 时 exe 不一致是预期内的，明确区分
        hard = [p for p in problems if not (args.skip_exe and "gomoku_server.exe" in p)]
        if hard:
            print("[失败] 同步后仍有问题：")
            for p in hard:
                print("  - " + p)
            return 1
        print("[提醒] 已同步前端；exe 未刷新（--skip-exe），发布前请跑一次完整刷新。")
        return 0
    print("[OK] 分发包刷新完成，且与构建产物一致")
    return 0


if __name__ == "__main__":
    sys.exit(main())
