#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""assemble_dist.py —— 从零组装「五子棋分发包」绿色免安装目录并压缩 zip。

make_dist.py 只负责把**已存在**的分发目录与最新构建产物同步；当分发目录被删除/在新
机器上重建时，用本脚本一次性生成完整扁平结构（exe + 前端 + 四个本地引擎 + 启动脚本 +
配置 + 使用说明），再压成可拷贝的 zip。

结构（扁平：所有文件直接在根，无外层目录）：
  五子棋分发包/
    五子棋.bat / gomoku_server.exe / index.html
    llm_config.json / llm_prompts.json / 使用说明.txt
    engine_rapfi/ engine_rapfi25/ engine_figrid/ engine_yixin/

用法（在 gomoku/ 目录）：
  python scripts/assemble_dist.py             # 自用：把根目录 llm_config.json 的 Key 一起带入
  python scripts/assemble_dist.py --public    # 公开发布：清空 api_key（G2 门槛，防泄露额度）
  python scripts/assemble_dist.py --force     # 分发目录已存在时先清空重建（会删掉目录内旧文件）

注意：分发包内含真实 API Key 时仅限本人/换机自用，严禁上传 GitHub 或外传。
"""
import argparse
import json
import os
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)                       # .../gomoku
PROJECT = os.path.dirname(REPO)                    # .../ai开发五子棋
DIST = os.path.join(PROJECT, "五子棋分发包")
ZIP = os.path.join(PROJECT, "五子棋分发包.zip")
ENGINE_DIRS = ["engine_rapfi", "engine_rapfi25", "engine_figrid", "engine_yixin"]

BAT = """@echo off
chcp 65001 >nul
title 五子棋
cd /d "%~dp0"

REM 已在运行则直接打开页面
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open

if not exist "gomoku_server.exe" goto fail
start "" "gomoku_server.exe"

set /a _n=0
:waitloop
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto open
set /a _n+=1
if %_n% GEQ 20 goto fail
ping -n 2 127.0.0.1 >nul
goto waitloop

:fail
mshta vbscript:Execute("msgbox(""五子棋服务启动失败：请确认 gomoku_server.exe 未被杀毒软件删除或隔离，并关闭占用 8766 端口的程序后重试。"",48,""五子棋"")(window.close)")
exit /b 1

:open
start "" "index.html"
exit /b 0
"""

README = """五子棋（本地绿色版）使用说明
================================

【启动】
双击「五子棋.bat」即可：自动启动本地服务 gomoku_server.exe 并打开棋盘页面。
首次启动如被杀毒软件拦截 gomoku_server.exe 或引擎 exe，请选择“允许/加入信任区”。

【模式与档位】
- 人机对战 / 双人对战 / AI 对战 / 残局 / 学习。
- 入门、普通、困难：浏览器内置本地算法，完全离线。
- 大师：商汤 deepseek 大模型，需要在 llm_config.json 填 api_key（联网）。
- 离线引擎档 / 地狱 / 终极：调用本地 Rapfi 等引擎（engine_*/ 目录），完全离线、棋力最强。
- 可自由切换“有禁手 / 无禁手”；开局后模式与对阵双方锁定，重开即可更换。

【关于 API Key（大师档）】
- 不需要大师档可忽略，其余档位离线可玩。
- 自用：把你的 api_key 填进本目录 llm_config.json 的 "api_key" 字段。
- 切勿把含真实 Key 的本包公开发布或传给他人，以免额度被盗用。

【拷到别的电脑】
把整个文件夹原样拷贝（保持文件在同一级、不要只拖走 exe），双击 五子棋.bat 即可，
目标电脑无需安装 Python。引擎权重文件（.bin.lz4）必须和引擎 exe 在同一目录。

【常见问题】
- 双击后打不开：确认 gomoku_server.exe 与 index.html 在本目录；8766 端口未被占用。
- 引擎棋力变弱/启动失败：检查 engine_*/ 目录是否完整（dll 与 .bin.lz4 权重齐全）。
- 对局数据保存在本地数据库，删除程序即清除，不上传服务器。
"""


def copy_file(src, dst, allow_missing=False):
    if not os.path.exists(src):
        if allow_missing:
            print("  (跳过，缺失：%s)" % os.path.basename(src))
            return False
        raise SystemExit("缺少必需文件：" + src)
    shutil.copy2(src, dst)
    print("  <- %s (%d 字节)" % (os.path.relpath(src, PROJECT), os.path.getsize(src)))
    return True


def main():
    ap = argparse.ArgumentParser(description="从零组装五子棋绿色分发包")
    ap.add_argument("--public", action="store_true", help="公开发布：清空 api_key")
    ap.add_argument("--force", action="store_true", help="分发目录已存在时清空重建")
    args = ap.parse_args()

    if os.path.exists(DIST):
        if not args.force:
            raise SystemExit("分发目录已存在：%s\n如需清空重建请加 --force（将删除目录内现有文件）" % DIST)
        shutil.rmtree(DIST)
    os.makedirs(DIST)
    print("[1] 组装分发目录：%s" % DIST)

    print("[2] 前端与代理：")
    copy_file(os.path.join(REPO, "index.html"), os.path.join(DIST, "index.html"))
    exe = os.path.join(REPO, "dist", "gomoku_server.exe")
    if not os.path.exists(exe):
        raise SystemExit("缺少 gomoku/dist/gomoku_server.exe，请先在 gomoku/ 跑 PyInstaller（或 make_dist）")
    copy_file(exe, os.path.join(DIST, "gomoku_server.exe"))

    print("[3] 本地引擎目录：")
    for d in ENGINE_DIRS:
        src = os.path.join(REPO, d)
        if os.path.isdir(src):
            shutil.copytree(src, os.path.join(DIST, d))
            print("  <- %s/" % d)
        else:
            print("  (缺失引擎目录：%s，对应离线档将不可用)" % d)

    print("[4] 配置与提示词：")
    cfg_src = os.path.join(PROJECT, "llm_config.json")
    cfg_dst = os.path.join(DIST, "llm_config.json")
    if copy_file(cfg_src, cfg_dst, allow_missing=True):
        if args.public:
            with open(cfg_dst, encoding="utf-8") as f:
                cfg = json.load(f)
            cfg["api_key"] = ""
            with open(cfg_dst, "w", encoding="utf-8") as f:
                json.dump(cfg, f, indent=2, ensure_ascii=False)
            print("     --public：已清空 api_key")
    else:
        tpl = os.path.join(REPO, "llm_config.example.json")
        copy_file(tpl, cfg_dst, allow_missing=True)
    copy_file(os.path.join(PROJECT, "llm_prompts.json"),
              os.path.join(DIST, "llm_prompts.json"), allow_missing=True)

    print("[5] 启动脚本与使用说明：")
    with open(os.path.join(DIST, "五子棋.bat"), "w", encoding="utf-8", newline="\r\n") as f:
        f.write(BAT)
    with open(os.path.join(DIST, "使用说明.txt"), "w", encoding="utf-8", newline="\r\n") as f:
        f.write(README)
    print("  <- 五子棋.bat / 使用说明.txt")

    print("[6] 压缩 zip（扁平结构）...")
    if os.path.exists(ZIP):
        os.remove(ZIP)
    n = 0
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as z:
        for base, _dirs, names in os.walk(DIST):
            for name in names:
                full = os.path.join(base, name)
                rel = os.path.relpath(full, DIST).replace(os.sep, "/")
                z.write(full, rel)
                n += 1
    print("  -> %s（%d 个文件，%.1f MB）" % (ZIP, n, os.path.getsize(ZIP) / 1048576.0))
    print("[完成] 分发目录与 zip 已生成。")
    if not args.public:
        print("提醒：当前包含根目录 api_key，仅限自用；公开发布请用 --public 重新生成。")


if __name__ == "__main__":
    main()
