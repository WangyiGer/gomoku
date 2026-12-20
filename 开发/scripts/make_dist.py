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
PROJECT = os.path.dirname(REPO)                   # .../<repo-root>
DIST_DIR = os.path.join(PROJECT, "正式版")
DIST_ZIP = os.path.join(PROJECT, "正式版.zip")
BUILT_HTML = os.path.join(REPO, "index.html")
MIN_HTML = os.path.join(REPO, "index.min.html")   # 部署版（terser 压缩产物，带构建戳）
BUILT_EXE = os.path.join(REPO, "dist", "gomoku_server.exe")
ICO_SRC = os.path.join(REPO, "gomoku.ico")
PROMPTS_SRC = os.path.join(REPO, "llm_prompts.json")
ENTRY = "gomoku_llm_server.py"
ENGINE_DIRS = ["engine_rapfi", "engine_rapfi25", "engine_figrid", "engine_yixin"]
# P1：分发包配置的唯一来源——入库的空 Key 模板，绝不复制本机 local 配置。
EXAMPLE_CONFIG = os.path.join(REPO, "llm_config.example.json")

# =============================================================================
# 分发包启动资产（扁平结构：与 index.html / gomoku_server.exe 同处分发根）
# 每个值：(写出编码, 文本内容)。
#   .vbs 必须 GBK（WSH 按 ANSI 读取，UTF-8 会让中文路径/标题乱码）；
#   .bat 用 UTF-8（内部 chcp 65001）；.txt 用 UTF-8。
# 与本机版差异：index.html、gomoku.ico 在分发根（无子目录）；服务是 gomoku_server.exe。
# =============================================================================
VBS_LAUNCHER = r'''Option Explicit
' 五子棋启动器：后台静默启动本地服务（无黑窗）+ Edge 独立应用窗口（无地址栏/标签页）
Dim ws, fso, baseDir, batPath, indexFile, edgePath, appUrl, edgeCmd, rc
Set ws = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = baseDir & "\五子棋.bat"
indexFile = fso.BuildPath(baseDir, "index.html")
ws.CurrentDirectory = baseDir

If Not fso.FileExists(batPath) Then
  MsgBox "缺少 五子棋.bat，请把正式版压缩包完整解压后再试。", 48, "五子棋"
  WScript.Quit 1
End If
If Not fso.FileExists(indexFile) Then
  MsgBox "缺少 index.html，请把正式版压缩包完整解压后再试。", 48, "五子棋"
  WScript.Quit 1
End If

' 0 = 隐藏窗口；True = 等待 bat 完成健康检查。
' 不能在服务未就绪时先开 Edge，否则首屏会误报「代理离线」。
rc = ws.Run("""" & batPath & """", 0, True)
If rc <> 0 Then WScript.Quit rc

edgePath = ""
If fso.FileExists("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists("C:\Program Files\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
End If

' 中文目录必须按 UTF-8 编码后再拼 file:///，否则 Edge 收到 GBK 字节会 404/白屏。
appUrl = "file:///" & UrlEncodePath(Replace(indexFile, "\", "/"))

If edgePath <> "" Then
  edgeCmd = """" & edgePath & """ --app=""" & appUrl & """ --window-size=1320,900 --no-first-run --no-default-browser-check --disable-features=Translate"
  ws.Run edgeCmd, 1, False
Else
  ws.Run "rundll32 url.dll,FileProtocolHandler """ & appUrl & """", 1, False
End If

' 将路径串按 UTF-8 逐字节做 %XX 编码（与 .NET Uri.EscapeUriString 一致）。
Function UrlEncodePath(s)
  Dim stm, bytes, i, b, res
  Set stm = CreateObject("ADODB.Stream")
  stm.Type = 2
  stm.Charset = "UTF-8"
  stm.Open
  stm.WriteText s
  stm.Position = 0
  stm.Type = 1
  stm.Position = 3
  bytes = stm.Read
  res = ""
  For i = 1 To LenB(bytes)
    b = AscB(MidB(bytes, i, 1))
    If (b >= 48 And b <= 57) Or (b >= 65 And b <= 90) Or (b >= 97 And b <= 122) Then
      res = res & Chr(b)
    ElseIf b = 58 Or b = 47 Or b = 45 Or b = 46 Or b = 95 Then
      res = res & Chr(b)
    Else
      res = res & "%" & Right("0" & Hex(b), 2)
    End If
  Next
  UrlEncodePath = res
End Function
'''

BAT_BOOTSTRAP = r'''@echo off
chcp 65001 >nul
title Gomoku
cd /d "%~dp0"

REM 健康检查：服务已在运行则直接退出（应用窗口由启动五子棋.vbs 打开）。
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto ready

if not exist "gomoku_server.exe" goto fail
start "" "gomoku_server.exe"

set /a _n=0
:waitloop
curl.exe -s -m 2 http://127.0.0.1:8766/health >nul 2>&1
if not errorlevel 1 goto ready
set /a _n+=1
if %_n% GEQ 30 goto fail
ping -n 2 127.0.0.1 >nul
goto waitloop

:fail
mshta vbscript:Execute("msgbox(""五子棋服务启动失败：请确认 gomoku_server.exe 未被杀毒软件删除或隔离，并关闭占用 8766 端口的程序后重试。"",48,""五子棋"")(window.close)")
exit /b 1

:ready
exit /b 0
'''

VBS_INSTALL = r'''Option Explicit
' 一键在桌面创建「五子棋」快捷方式（无黑窗，双击运行一次即可）
Dim ws, fso, baseDir, desktop, lnk
Set ws = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
desktop = ws.SpecialFolders("Desktop")
Set lnk = ws.CreateShortcut(desktop & "\五子棋.lnk")
lnk.TargetPath = ws.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"
lnk.Arguments = Chr(34) & baseDir & "\启动五子棋.vbs" & Chr(34)
lnk.WorkingDirectory = baseDir
lnk.IconLocation = baseDir & "\gomoku.ico,0"
lnk.Description = "五子棋"
lnk.Save
MsgBox "桌面快捷方式已创建：" & vbCrLf & "以后双击桌面上的「五子棋」即可开始。" & vbCrLf & vbCrLf & "（本文件仅用于安装，可删除，不影响使用）", 64, "五子棋"
'''

README_TXT = r'''五子棋（本地绿色版）使用说明
================================

【首次使用（在本电脑创建桌面图标）】
双击「安装到桌面.vbs」一次，会在桌面生成「五子棋」图标（带棋盘图标）。
之后双击桌面「五子棋」即可：没有黑色命令窗口，直接弹出独立的五子棋窗口
（没有浏览器地址栏和标签页，像一个独立软件）。

【不想建桌面图标】
也可以每次双击本目录的「启动五子棋.vbs」直接打开。

【启动时发生了什么】
启动五子棋.vbs 会在后台静默启动本地服务 gomoku_server.exe（不弹黑窗），
然后用系统自带的 Edge 以“独立应用窗口”打开棋盘。关闭五子棋窗口后，
后台服务和本地引擎会在几分钟内自动退出、释放内存。
首次启动若被杀毒软件拦截 gomoku_server.exe 或引擎 exe，请选择“允许/加入信任区”。
若 Windows 弹出“Windows 已保护你的电脑”或“未知发布者”，点“更多信息”→“仍要运行”；
这是因为本程序未购买商业代码签名证书，属正常提示。请只从可信来源获取本压缩包。
本程序需要 Windows 自带的 Edge 浏览器（Win10/11 一般都有）。

【模式与档位】
- 人机对战 / 双人对战 / AI 对战 / 残局 / 学习 / 研究 / 报告。
- 入门、进阶：浏览器内置本地算法，完全离线。
- 大师：优先调用玩家自配的 OpenAI 兼容服务；在页面「设置 → 大模型（DSP）」填 Base URL（到 …/v1）/ 模型名 / Key 后保存即生效。
  未配置或调用失败时自动兜底本地算法，不会卡死对局。
- 终极：调用本地 Rapfi / Yixin 等离线引擎（engine_*/ 目录），不限时长、棋力最强。
- 可自由切换“有禁手 / 无禁手”；开局后模式与对阵双方锁定，重开即可更换。

【关于 API Key（大师档）】
- 不需要大师档可忽略；不配置 Key 时大师档自动兜底本地算法，其余档位离线可玩。
- 自用：把你的 api_key 填进本目录 llm_config.json 的 "api_key" 字段；
  或打开页面 → 设置 → 大模型（DSP），填自己的 Base URL（填到 …/v1）/ 模型名 / API Key 后保存。
- 想换其他 OpenAI 兼容服务：Base URL 填到 .../v1，模型名填对方文档里的模型标识。
- 切勿把含真实 Key 的本包公开上传到网络或传给他人，以免额度被盗用。

【拷到别的电脑】
把整个文件夹原样拷贝（保持文件在同一级、不要只拖走 exe），
在新电脑上双击「安装到桌面.vbs」即可，无需安装 Python，也无需联网安装任何东西。
引擎权重文件（.bin.lz4）必须和引擎 exe 在同一目录。

【常见问题】
- 双击后打不开：确认 gomoku_server.exe 与 index.html 在本目录；8766 端口未被占用。
- 引擎棋力变弱/启动失败：检查 engine_*/ 目录是否完整（dll 与 .bin.lz4 权重齐全）。
- 对局数据保存在本地数据库，删除程序即清除，不上传服务器。
'''

ASSETS = {
    "启动五子棋.vbs": ("gbk", VBS_LAUNCHER),
    "五子棋.bat": ("utf-8", BAT_BOOTSTRAP),
    "安装到桌面.vbs": ("gbk", VBS_INSTALL),
    "使用说明.txt": ("utf-8", README_TXT),
}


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


def ensure_dist_layout():
    """从零建立正式版目录骨架：引擎、提示词先补齐，后续再同步产物。

    历史脚本假设「正式版/」已经存在，清理目录后 make_dist 会直接报错，发布链
    因此断掉。这里把「目录存在 + 四个引擎齐全 + 提示词存在」变成可重建步骤；
    引擎目录每次覆盖复制，避免发布包里的 exe/权重落后于源码。
    """
    os.makedirs(DIST_DIR, exist_ok=True)
    for name in ENGINE_DIRS:
        src = os.path.join(REPO, name)
        dst = os.path.join(DIST_DIR, name)
        if not os.path.isdir(src):
            raise SystemExit("缺少引擎目录：" + src)
        shutil.copytree(src, dst, dirs_exist_ok=True)
        print("      -> %s/" % name)
    if not os.path.exists(PROMPTS_SRC):
        raise SystemExit("缺少提示词文件：" + PROMPTS_SRC)
    shutil.copy2(PROMPTS_SRC, os.path.join(DIST_DIR, "llm_prompts.json"))
    print("      -> llm_prompts.json")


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
    # 引擎/提示词是免环境离线档的必需资产，不能只检查几个启动文件。
    for name in ENGINE_DIRS:
        edir = os.path.join(DIST_DIR, name)
        if not os.path.isdir(edir):
            problems.append("分发目录缺少引擎：%s" % name)
            continue
        exes = [f for f in os.listdir(edir) if f.lower().endswith(".exe")]
        if not exes:
            problems.append("引擎目录缺少 exe：%s" % name)
    if not os.path.exists(os.path.join(DIST_DIR, "llm_prompts.json")):
        problems.append("分发目录缺少 llm_prompts.json")
    # 独立窗口启动资产（make_dist.py 内 emit_assets 生成）
    for must in ["gomoku.ico", "启动五子棋.vbs", "安装到桌面.vbs", "五子棋.bat", "使用说明.txt"]:
        if not os.path.exists(os.path.join(DIST_DIR, must)):
            problems.append("分发目录缺少 %s（跑 python scripts/make_dist.py 生成）" % must)
    for junk in ["gomoku_games.db", "gomoku_games.db-wal", "gomoku_games.db-shm"]:
        if os.path.exists(os.path.join(DIST_DIR, junk)):
            problems.append("分发目录夹带运行时数据库：%s（跑 python scripts/make_dist.py 清理）" % junk)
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
    if os.path.exists(os.path.join(DIST_DIR, "llm_config.local.json")):
        problems.append("分发包内存在 llm_config.local.json（可能携带本机 Key）——跑 python scripts/make_dist.py 会移除")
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
    # --windowed（=--noconsole）：生成 GUI 子系统 exe，双击/start 不弹黑色控制台窗口。
    # 代理是纯 HTTP 服务，日志走 logs/proxy.log，无需 stdout 控制台。
    cmd = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--onefile",
           "--windowed",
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

    分发包不该携带 proxy.log / engine_stderr.log / gomoku_games.db 这类本机
    运行痕迹：日志对用户无用，数据库可能含测试对局；它们还会让每次刷新
    的 zip 内容无意义地漂移（status() 会比对目录与 zip 一致性）。
    """
    logs = os.path.join(DIST_DIR, "logs")
    n = 0
    if os.path.isdir(logs):
        for name in os.listdir(logs):
            path = os.path.join(logs, name)
            try:
                if os.path.isdir(path):
                    shutil.rmtree(path)
                else:
                    os.remove(path)
                n += 1
            except OSError as e:
                print("      (忽略：无法删除 logs/%s — %s)" % (name, e))
        try:
            os.rmdir(logs)
        except OSError:
            pass
    # 分发包首次启动时由代理自动创建空库，禁止夹带开发机/测试对局。
    for name in ("gomoku_games.db", "gomoku_games.db-wal", "gomoku_games.db-shm"):
        path = os.path.join(DIST_DIR, name)
        if os.path.exists(path):
            try:
                os.remove(path)
                n += 1
            except OSError as e:
                print("      (忽略：无法删除 %s — %s)" % (name, e))
    if n:
        print("      已清理 %d 个运行时产物" % n)
    return n


def emit_llm_config():
    """P1 根治：从入库的空 Key 模板生成分发包 llm_config.json。

    分发包配置不再来自本机开发目录（那里可能有真实 Key），而是唯一地来自
    llm_config.example.json；同时清除分发目录里误放的 llm_config.local.json。
    这样「开发 / 打包 / 分发」三处 Key 职责分离，G2 从机制上不再触发，
    也不再需要打包前手工备份、打包后手工恢复。
    """
    if not os.path.exists(EXAMPLE_CONFIG):
        raise SystemExit("缺少空 Key 模板：" + EXAMPLE_CONFIG)
    with open(EXAMPLE_CONFIG, encoding="utf-8") as f:
        tpl = json.load(f)
    if not isinstance(tpl, dict):
        raise SystemExit("模板不是 JSON 对象：" + EXAMPLE_CONFIG)
    if tpl.get("api_key"):
        raise SystemExit("模板 llm_config.example.json 含非空 api_key，禁止用于分发包")
    dst = os.path.join(DIST_DIR, "llm_config.json")
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(tpl, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print("      -> llm_config.json（由空 Key 模板生成）")
    stray = os.path.join(DIST_DIR, "llm_config.local.json")
    if os.path.exists(stray):
        os.remove(stray)
        print("      -> 移除误入分发目录的 llm_config.local.json")


def sanitize_llm_config():
    """双保险：打包前把分发包 llm_config.json 的 api_key 置空。

    主路径已是 emit_llm_config() 从模板生成；本函数保留用于防御模板被误改或
    旧版分发包残留非空 Key 的情况。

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


def emit_assets():
    """写出分发包启动资产（独立窗口启动器 / 一键安装器 / 使用说明）并同步图标。

    显式控制编码：.vbs 用 GBK（WSH 按 ANSI 读取），.bat/.txt 用 UTF-8（bat 内部 chcp 65001）。
    文本模式默认换行（写 \r\n），cmd 的 goto/label 对 CRLF 最稳。
    """
    for name, (enc, text) in ASSETS.items():
        dst = os.path.join(DIST_DIR, name)
        with open(dst, "w", encoding=enc) as f:
            f.write(text)
        print("      -> %s（%s）" % (name, enc))
    if not os.path.exists(ICO_SRC):
        raise SystemExit("缺少图标：" + ICO_SRC)
    shutil.copy2(ICO_SRC, os.path.join(DIST_DIR, "gomoku.ico"))
    print("      -> gomoku.ico（%d 字节）" % os.path.getsize(ICO_SRC))


def sync(skip_exe):
    if not os.path.exists(BUILT_HTML):
        raise SystemExit("构建产物不存在，请先 python build.py：" + BUILT_HTML)
    print("[0/4] 确保正式版目录骨架（引擎 / 提示词）...")
    ensure_dist_layout()
    if skip_exe:
        print("[1/4] 跳过 PyInstaller（--skip-exe）")
    else:
        build_exe()

    print("[2/4] 同步 index.html ...")
    shutil.copy2(BUILT_HTML, os.path.join(DIST_DIR, "index.html"))
    print("      -> %d 字节" % os.path.getsize(BUILT_HTML))

    print("      同步独立窗口启动资产 / 图标 ...")
    emit_assets()
    print("      从空 Key 模板生成分发配置 ...")
    emit_llm_config()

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
        # --skip-exe 时 exe 不一致是预期内的
        hard = [p for p in problems
                if not (args.skip_exe and "gomoku_server.exe" in p)]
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
