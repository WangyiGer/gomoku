# -*- coding: utf-8 -*-
"""构建：src/ 分层模块合并 -> index.html（单文件，file:// 双击即用）

用法：python build.py
目录约定（src/ 分层，同作用域拼接，加载顺序即依赖顺序）：
  core/     consts(纯常量) -> constants(UI 工具) -> rules(规则/评估，主线程与 Worker 共用)
  ai/       Worker、客户端封装、胜率、远程走子、兜底
  features/ 对局、对战、复盘、学习
  ui/       棋盘渲染、界面、音效、状态灯
  app/      生命周期入口

Worker 段（<script type="text/worker">）= core/consts.js + core/rules.js + ai/worker.js，
与主线程段共用同一份规则实现，杜绝"两处镜像必须一致"的漂移。
构建后自带自检：断言关键符号在两段各出现一次（同源注入）。
"""
import io, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")
OUT = os.path.join(HERE, "index.html")

# 主线程模块：按依赖顺序（被依赖者在前），拼接进同一个 <script>
MAIN_PARTS = [
    "core/consts.js",        # 纯常量与棋盘工具（主线程/Worker 共用）
    "core/constants.js",     # UI 工具：$ / colorName（全局严格模式在此开启）
    "core/rules.js",         # 胜负检测 + 禁手 + 棋型评估 + 胜率映射 + DIFF_CFG（单点维护）
    "ui/board_render.js",    # Canvas 星空棋盘渲染（含 STAR_POINTS）
    "ai/worker_client.js",   # 本地 Worker 生命周期 + callAI
    "ui/sound.js",           # 落子音效
    "ai/fallback.js",        # Worker 故障兜底
    "ai/winprob.js",         # 实时胜率封装 winProb（评估栈已在 core/rules.js）
    "ai/remote_move.js",     # 大模型 /ask、引擎 /ask_engine
    "ui/llm_status.js",      # 大模型状态灯/自动重连/难度同步
    "features/game.js",      # 对局状态与落子流程
    "ui/play_ui.js",         # 对局界面事件绑定
    "ui/wait_panel.js",      # 趣味等待面板
    "features/review.js",    # 复盘点评
    "features/learn.js",     # 学习界面
    "ui/ui_core.js",         # 界面渲染核心 + 胜率曲线图
    "features/battle.js",    # AI 对战实验室
    "app/main.js",           # 生命周期入口（最后）
]

# Worker 段：与主线程共用 consts + rules，再接 Worker 特有逻辑
WORKER_PARTS = ["core/consts.js", "core/rules.js", "ai/worker.js"]

NL = chr(10)

def rd(rel):
    return io.open(os.path.join(SRC, *rel.split("/")), encoding="utf-8").read()

def build():
    s = rd("template.html")
    s = s.replace("<!--@@CSS@@-->", "<style>" + NL + rd("styles.css") + NL + "</style>")
    s = s.replace("<!--@@WORKER@@-->",
                  '<script type="text/worker" id="ai-worker">' + NL +
                  NL.join(rd(n) for n in WORKER_PARTS) + NL + "</script>")
    s = s.replace("<!--@@MAIN@@-->",
                  "<script>" + NL + NL.join(rd(n) for n in MAIN_PARTS) + NL + "</script>")
    io.open(OUT, "w", encoding="utf-8", newline="").write(s)
    return s

def check(s):
    """构建后自检：关键符号在主线程段与 Worker 段各出现一次（同源注入，无漂移）。"""
    errors = []
    wm = re.search(r'<script type="text/worker"[^>]*>(.*?)</script>', s, re.S)
    mm = re.search(r'<script>(.*?)</script>', s, re.S)
    if not wm or not mm:
        return ["无法提取脚本段（Worker/主线程）"]
    worker, main = wm.group(1), mm.group(1)
    for sym in ["function checkWinAt", "function isForbidden", "function evaluateFor",
                "function winProbRaw", "const PATTERNS", "const DIFF_CFG", "const LABELS"]:
        mc = main.count(sym)
        wc = worker.count(sym)
        if mc != 1:
            errors.append("主线程 %s 出现 %d 次（应为 1）" % (sym, mc))
        if wc != 1:
            errors.append("Worker %s 出现 %d 次（应为 1）" % (sym, wc))
    for sym in ["function aiMove", "onmessage", "function analyzeGame", "function killerMove"]:
        if sym not in worker:
            errors.append("Worker 缺少 %s" % sym)
    return errors

if __name__ == "__main__":
    s = build()
    print("built index.html", len(s), "bytes ->", OUT)
    errs = check(s)
    if errs:
        print("构建自检失败：")
        for e in errs:
            print("  -", e)
        sys.exit(1)
    print("构建自检通过：主线程/Worker 关键符号各 1 处（同源注入）")
