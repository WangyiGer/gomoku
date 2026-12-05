# -*- coding: utf-8 -*-
"""构建：src/ 分层模块合并 -> index.html（单文件，file:// 双击即用）

Author: WangyiGer
Project: 五子棋 AI（从零实现）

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
MIN_OUT = os.path.join(HERE, "index.min.html")   # 部署版（terser 压缩产物）

# 主线程模块：按依赖顺序（被依赖者在前），拼接进同一个 <script>
MAIN_PARTS = [
    "core/consts.js",        # 纯常量与棋盘工具（主线程/Worker 共用）
    "core/constants.js",     # UI 工具：$ / colorName（全局严格模式在此开启）
    "core/rules.js",         # 胜负检测 + 禁手 + 棋型评估 + 胜率映射 + DIFF_CFG（单点维护）
    "core/ai_registry.js",   # AI 注册表单点化（AI_REGISTRY + ENGINE_REGISTRY）
    "ui/board_render.js",    # Canvas 星空棋盘渲染（含 STAR_POINTS）
    "ai/worker_client.js",   # 本地 Worker 生命周期 + callAI
    "ui/sound.js",           # 落子音效
    "ai/fallback.js",        # Worker 故障兜底
    "ai/winprob.js",         # 实时胜率封装 winProb（评估栈已在 core/rules.js）
    "ai/proxy_health.js",    # 本地代理在线状态统一管理（探测/冷启动等待/离线复检恢复）
    "ai/remote_move.js",     # 大模型 /ask、引擎 /ask_engine（走子前查 ProxyHealth）
    "api/api.js",            # API 契约层：统一所有后端接口调用
    "ui/llm_status.js",      # 大模型状态灯/自动重连/难度同步
    "ui/settings.js",        # 设置面板动态渲染（从 template.html 移到 JS）
    "ui/overlays.js",        # 合规 + 每日挑战弹窗动态渲染（从 template.html 移到 JS）
    "ui/more.js",            # 擂台赛 + 战绩 + 新手引导弹窗动态渲染（从 template.html 移到 JS）
    "features/game.js",      # 对局状态与落子流程
    "features/resume.js",    # 中途续盘 / 自动暂存（gomoku_draft，不进备份；依赖 game.loadPosition）
    "ui/play_ui.js",         # 对局界面事件绑定
    "features/review.js",    # 复盘点评
    "features/learn.js",     # 学习界面
    "ui/ui_core.js",         # 界面渲染核心 + 胜率曲线图
    "features/battle_openings.js", # AI 对战开局采样池（81 个中心首手，固定洗牌供 A/B 配对）
    "features/battle.js",    # AI 对战实验室
    "features/training.js",  # P2g 训练实验室：样本概览 / JSONL·CSV 导出 / 本地采集
    "features/selfplay_queue.js", # P2-9 v3 后台自对弈队列：启动/进度/取消/最近任务
    "features/progress.js",  # 战绩统计 + 成就 + 每日挑战
    "features/game_library.js", # 我的棋谱库：列表 / 逐手回放 / 收藏 / 载入复盘
    "features/elo.js",       # P2f 等级分（Elo/RD）+ 自适应对手选档（依赖 progress.computeSkill）
    "features/srs.js",       # SRS 间隔重复调度（残局/开局/每日共用；须在 puzzle/opening 之前）
    "features/backup.js",    # 成长数据备份导出/导入（换机/清缓存不丢战绩）
    "features/puzzle_data.js", # 残局题库（107 题九等难度，含真题与生成题，须在 puzzle.js 前）
    "features/puzzle.js",    # 残局杀题
    "features/whatif.js",    # 复盘 What-if 分支推演（依赖 game.loadPosition + 复盘快照）
    "features/opening_data.js", # 开局定式题库（须在 opening.js 之前）
    "features/opening.js",   # 开局定式训练（列表 + 动态模态演练，进度走 SRS）（判定走 rules.shapesThroughPoint + 题库 solPts，不加新搜索）
    "features/editor.js",    # 局面编辑器/研究室（摆局/判胜/求最佳/续弈/存题/FEN·SGF，依赖 game.loadPosition）
    "ui/compliance.js",      # 合规底子：隐私/协议/采集开关/防沉迷 + 埋点 + 崩溃上报
    "app/views.js",          # 视图注册表 + hash 路由（阶段 1.1）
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

def minify():
    """用 node + terser 压缩 index.html -> index.min.html（部署用）。
    terser 未安装时提示 npm i -D terser 并跳过，不影响 index.html 本身。"""
    import subprocess
    import shutil
    mjs = os.path.join(HERE, "scripts", "minify.js")
    node_path = shutil.which("node")
    if not node_path:
        print("minify 跳过（未找到 node，安装 Node.js 后 `npm i -D terser` 可用）")
        return False
    try:
        r = subprocess.run([node_path, mjs, OUT, MIN_OUT],
                           capture_output=True, encoding="utf-8", errors="replace", timeout=180)
        if r.returncode == 0:
            print("minify:", (r.stdout or "").strip())
            return True
        print("minify 失败：", (r.stderr or r.stdout or "").strip()[:400])
        return False
    except Exception as e:
        print("minify 跳过（需要 node + terser，`npm i -D terser` 后可用）：", e)
        return False


# index.min.html 的构建戳：minify.js 把所依据的 index.html 内容哈希写进产物尾部
MIN_STAMP_RE = re.compile(r"min-build src-sha256=([0-9a-f]{16})")


def src_hash(text):
    import hashlib
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def min_status(built_text):
    """返回 (fresh, 说明)。fresh=False 表示 index.min.html 缺失/过旧，必须重新压缩。

    历史事故：index.min.html 因为「--minify 是可选项、又没人检查」而落后一整天，
    压缩版里整体缺少「残局杀题」模块，用压缩版交付的用户看不到该页。"""
    if not os.path.exists(MIN_OUT):
        return False, "index.min.html 不存在（部署版尚未生成）"
    try:
        tail = io.open(MIN_OUT, encoding="utf-8").read()[-600:]
    except Exception as e:
        return False, "index.min.html 读取失败：%s" % e
    m = MIN_STAMP_RE.search(tail)
    cur = src_hash(built_text)
    if not m:
        return False, "index.min.html 没有构建戳（旧版产物，无法判断新鲜度）"
    if m.group(1) != cur:
        return False, "index.min.html 基于旧版 index.html（戳 %s != 当前 %s）" % (m.group(1), cur)
    return True, "戳 %s 与当前 index.html 一致" % cur


if __name__ == "__main__":
    # 默认压缩：让 index.min.html 跟着 index.html 一起刷新，避免部署版悄悄落后。
    # 只想要开发版时用 --no-minify（此时仍做新鲜度检查并告警）。
    do_min = "--no-minify" not in sys.argv
    s = build()
    print("built index.html", len(s), "bytes ->", OUT)
    errs = check(s)
    if errs:
        print("构建自检失败：")
        for e in errs:
            print("  -", e)
        sys.exit(1)
    print("构建自检通过：主线程/Worker 关键符号各 1 处（同源注入）")
    if do_min:
        minify()
    else:
        print("minify 已按 --no-minify 跳过")
    fresh, why = min_status(s)
    if fresh:
        print("index.min.html 新鲜度检查通过：" + why)
    else:
        print("")
        print("!! 警告：index.min.html 与 index.html 不同步 —— " + why)
        print("!!       部署/分发前请执行：python build.py （去掉 --no-minify 即可重新压缩）")
