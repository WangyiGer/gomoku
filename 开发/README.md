# Gomoku AI · 五子棋（Web）

> 单文件 Web 五子棋：内置本地 AI 算法（迭代加深 αβ + VCF/VCT 算杀），可选大模型对弈（大师档），可调用 5 款 Gomocup 冠军级离线引擎（地狱/终极档），并附带 AI 对战实验室、实时胜率、AI 复盘与交互式研习课。
>
> A single-file web Gomoku (Five-in-a-Row) featuring a built-in local AI engine (iterative-deepening alpha-beta + VCF/VCT threat search), optional LLM play, integration with five top-tier Gomocup engines, plus an AI battle lab, live win-rate, AI review, and interactive lessons.

> 界面为星空主题、响应式布局，桌面与移动端均已实测；下图来自正式构建产物的无头截图。
>
> <p align="center">
>   <img src="screenshots/index_desktop.png" alt="桌面端对局界面" width="720">
>   <img src="screenshots/index_mobile.png" alt="移动端对局界面" width="220">
> </p>

---

## ✨ 功能特性 / Features

- **四档难度**：入门（浅搜）/ 进阶（深搜）（纯前端 Worker 算法）→ 大师（大模型）→ 终极（离线引擎全力推演）
- **本地 AI 算法**（Web Worker，不阻塞界面）：迭代加深 αβ + Zobrist 置换表 + 杀手着法/历史启发 + VCF(24层)/VCT(12层) 算杀 + 威胁延伸 + 黑棋禁手 + 职业开局库
- **离线引擎**（Gomocup 协议，无需联网）：弈心 Rapfi（NNUE）、Rapfi 2025（Gomocup 冠军）、弈心 2018（孙锴原创六连冠）、图格里德 FIGRID、自研融合引擎 FusionEngine（实验性,对弈负于冠军引擎,定位教学/后备）
- **大模型对弈**（大师档）：经本地代理转发玩家自配的 OpenAI 兼容服务，浏览器不持有 Key
- **AI 对战实验室**：机机对弈、批量 100 局、SQLite 落库去重、引擎胜率排行
- **实时胜率**：每手后棋型分差 → sigmoid 胜率，含胜率曲线图
- **提示**：玩家回合一键请求本地 AI 建议落子点（金色光晕标记，不自动落子）
- **AI 复盘**：本地威胁分析（亮点/可优化手）+ 大模型教练点评
- **交互研习课**：连五/活四/冲四/活三/双三/四三 等棋形逐步演示
- **禁手规则**：黑棋三三 / 四四 / 长连（Renju）可切换
- **单文件交付**：`index.html` 由 `build.py` 合并 `src/` 生成，`file://` 双击即用，零安装、无外链（字体用系统本地字体）
- **平台说明**：前端 `index.html` 跨平台（任意浏览器）；离线引擎与大模型代理为 Windows `.exe` + Python，非 Windows 仅可用本地 AI 与大模型档

## 🚀 快速开始 / Quick Start

### 方式零：绿色版（最终用户）
解压发布包 `正式版.zip`（与 `开发/` 同级），双击 **`启动五子棋.vbs`** 即可，无需安装 Python。
首次使用可双击 **`安装到桌面.vbs`** 创建带棋盘的桌面图标；之后双击桌面「五子棋」直接进入独立应用窗口。
关闭窗口后，本地服务与引擎会按宽限期自动退出。

### 方式一：源码版启动
先双击 `五子棋.bat`：自动检测代理 → 静默拉起本地服务（有 `gomoku_server.exe` 用 exe，否则用 Python，端口 8766）；再双击 `index.html` 打开页面。
想要无地址栏的独立应用窗口，双击 `启动五子棋.vbs`（Edge `--app`）。
> 自动探测 Python（`pyw` → `pythonw` → `python` → 常见安装路径），无需手动配置。

### 方式二：手动
```bat
:: 1. 构建（改了 src/ 后必跑）
python build.py
:: 2. （可选）产出压缩部署版 index.min.html（terser，约 -30%）
python build.py --minify        :: 或 npm run build:min
:: 3. 启动大模型/引擎代理（后台常驻，端口 8766）
pythonw gomoku_llm_server.py
:: 4. 双击 index.html
```

### 大模型配置（P2i：全部由玩家自行填写，无内置服务商、无环境变量覆盖）
本程序**不预设**大模型服务商，也不带任何 Key。首次打开大师档会提示「未配置」，按下面任一种方式填自己的 OpenAI 兼容服务即可：

1. **页面里填（推荐，保存即生效、无需重启）**：打开游戏 → 设置 → 大模型（DSP）：
   - Base URL：你的服务地址，填到 `.../v1`（例如 `https://你的服务商/v1`；粘贴完整 `.../v1/chat/completions` 也会自动归一化）
   - 模型名：服务商文档里的模型标识
   - API Key：保存后写入本机 `llm_config.local.json`（`.gitignore` 排除），热更新立即生效；留空 = 不修改
   
   点「测试连接」可先验证（8 秒超时），401/404/超时/不可达会给出对应中文提示。

2. **改配置文件**：复制 `llm_config.example.json` → `llm_config.json`，填入自己的 `base_url` / `model` / `api_key`：
```json
{ "api_key": "你的Key", "base_url": "https://你的服务商/v1",
  "model": "服务商文档里的模型名", "port": 8766, "timeout": 90 }
```
> 配置来源只有两个：`llm_config.local.json`（面板保存，优先）> `llm_config.json`（初始配置）。
> 运行时不读环境变量、不读外层目录、不拿 example 当配置；`llm_config.example.json` 仅作模板/文档示例。
> 未配置 Key 时大师档自动兜底本地算法；入门/进阶/本地大师/地狱/终极档完全离线，无需 Key。

## 🎚 难度体系 / Difficulty

| 档位 | 引擎 | 说明 |
|---|---|---|
| 入门 easy | 本地算法（Worker） | 浅层 αβ + 算杀，教学陪练 |
| 进阶 hard | 本地算法（Worker） | 深度 4 αβ + VCF/VCT |
| 大师 dsp | 玩家自配的大模型 | OpenAI 兼容接口，经本地代理转发 |
| 终极 ultra | Rapfi 2025 | 不限时长全力推演 |

## 🏗 架构 / Architecture

```
┌──────────────────────── 浏览器 index.html（单文件）────────────────────────┐
│  主线程 <script>          │   AI Worker <script type="text/worker">         │
│  ├ core/consts.js ────────┼──────────────┐  （同源注入，行为一致）           │
│  ├ core/constants.js      │  ├ core/consts.js                                │
│  ├ core/rules.js ─────────┼──┐  ├ core/rules.js                             │
│  ├ ui/*  features/*       │  └─ ai/worker.js（算杀/αβ/胜率/复盘）          │
│  └ app/main.js            │       ↑ postMessage（异步，不阻塞界面）         │
└───────────────────────────┼────────────────────────────────────────────────┘
                            │ fetch http://127.0.0.1:8766
┌──────── 本地代理 gomoku_llm_server.py（Python 标准库，无第三方依赖）─────────┐
│  /ask        大模型走子   /review  复盘点评   /health 连通探测              │
│  /ask_engine 离线引擎     /save_game /list_games /get_game  SQLite 对局库  │
│  引擎进程管理（Rapfi/Yixin/FIGRID）· 页面全关 5min 自清理 · 单实例检测 · 日志轮转          │
└─────────────────────────────────────────────────────────────────────────────┘
        │ 子进程                      │ HTTPS
   engine_*/  (Gomocup)         玩家自配服务 (OpenAI 兼容)
```

**同源注入**：`core/consts.js` 与 `core/rules.js` 由 `build.py` 同时注入主线程段与 Worker 段，胜负检测/禁手/棋型评估/胜率映射在两边来自同一份代码，杜绝历史镜像漂移（曾因此出过 ReferenceError）。

## 📁 目录结构 / Directory

```
开发/
├── index.html            # 唯一交付物（构建产物，禁止手改）
├── index.min.html        # 独立压缩产物
├── build.py              # 构建：src/ 合并 → index.html（含自检）
├── gomoku_llm_server.py  # Python 代理（http.server + sqlite3）
├── 五子棋.bat            # 只拉起并健康检查本地代理，不打开界面
├── 启动五子棋.vbs        # 等健康检查后打开 Edge 独立窗口
├── release.bat           # 快速发版
├── release_full.bat      # 最终发版（含 E2E + 移动端门禁）
├── run_tests.bat         # 一键测试
├── package.json          # npm 脚本（build/check/test）
├── README.md  LICENSE  .gitignore
├── src/                  # 源码（唯一修改入口）
│   ├── template.html     # 页面骨架 + CSS/WORKER/MAIN 三占位符
│   ├── styles.css
│   ├── core/             # consts(常量) constants(UI) rules(规则/评估，共用)
│   ├── ai/               # worker(算杀/αβ/胜率) worker_client winprob remote_move fallback
│   ├── features/         # game battle review learn
│   ├── ui/               # board_render play_ui ui_core sound llm_status wait_panel
│   └── app/main.js
├── tests/                # 单测（node:test）+ 一致性 + 代理逻辑 + e2e/（全量按钮级 CDP 回归）
├── scripts/              # 构建/发版/门禁入口；索引见 scripts/README.md，历史工具在 scripts/archive/
├── docs/                 # 正式文档；docs/planning/ 规划，docs/design/ 界面预览
├── engine_*/             # 离线引擎（rapfi / rapfi25 / yixin / figrid）
├── dist/                 # PyInstaller 产物（gomoku_server.exe）
└── backups/              # 历史备份（只读，禁止改删）
```

## 🧠 AI 实现要点 / AI Internals

- **算杀优先**：VCF（连续冲四，24 层）→ VCT（连续威胁，12 层）命中即短路，毫秒级精确判胜/判败
- **迭代加深 αβ**：逐层加深，预算内取最深结果；置换表（2²⁰ Zobrist）跨层复用
- **剪枝增强**：杀手着法（killer）+ 历史启发（history）+ PV move ordering，等效多搜 1–2 层
- **威胁延伸**：叶节点存在活三/冲四时不静态截断，继续延伸强制算杀（抑制地平线效应）
- **节点预算**：VCF/VCT/αβ 均有节点计数 + 时间 deadline，超时回退上一层结果，防止指数爆炸卡死
- **禁手**：黑棋三三 / 四四 / 长连检测，禁手点在候选层过滤
- **开局库**：基础 5 职业开局 × 天元四向旋转 = **20 个变体**，黑5 应手禁手过滤，按对方应手选点

> 决策原则（来自实战）：算杀（VCF）必须优先于防守启发；活三必堵要"真堵"（枚举落子后对方无威胁的点）；改 AI 每轮必做自对弈回归，结论来自对局不靠感觉。

## 🧪 测试 / Tests

```bat
run_tests.bat
:: 或
node scripts/check_syntax.js   :: src/ 全模块语法门禁
python build.py                 :: 构建 + 自检（关键符号同源注入）
python scripts/make_dist.py --check  :: 正式版是否与构建产物同步（发布前跑）
node tests/run_all.js           :: 构建产物自检 + 前端单测 + Worker/主线程一致性 + 代理逻辑 + 自对弈冒烟
release.bat                     :: 快速发版：语法 → 构建 → 全量测试 → 文档门禁 → PyInstaller → 正式版校验
release_full.bat                :: 最终发版：release.bat + 23 组 236 条 headless 页面 E2E + 移动端门禁
```

- `tests/unit/build_artifact.test.js`：构建产物结构守门——**无外链（保证 file:// 离线可用）**、占位符已替换、脚本段数量、id 无重复、`$()` 引用的元素存在、Worker Blob 内联启动
- `tests/unit/core.test.js` `winprob.test.js` `rules.test.js` `ai_decision.test.js` `openings.test.js` `daily.test.js`：node:test 单测
- `tests/test_consistency.js`：从构建产物提取 Worker/主线程镜像函数，断言行为一致（防漂移回归）
- `tests/test_llm_server.py`：代理纯逻辑测试
- `tests/e2e/e2e.js`：**全量按钮级端到端回归**（零依赖 Chrome CDP，23 组 236 用例，逐按钮点击 + 真实鼠标事件落子）。
  起代理后 `cd tests/e2e && node e2e.js`，产出 `docs/TEST_REPORT_FULL_<日期>.md` + 逐项 JSON + 截屏；用法见 `tests/e2e/README.md`
- 本机实测报告：
  - `docs/TEST_REPORT_FULL_20261203.md`（236 项按钮级 E2E，含性能/体积/端点矩阵/缺陷与回归门禁）
  - `docs/TEST_REPORT_FULL_20261003.md`（215 项按钮级 E2E，历史基准）
  - `docs/research/TEST_REPORT_20260918.md`（Playwright 无头 47 项 UI + 25×3 组合矩阵）

## 🙏 引擎致谢 / Engine Credits

| 引擎 | 作者 | 说明 |
|---|---|---|
| Rapfi / Rapfi 2025 | Haobin Duan (dbloo) | NNUE 评估，Gomocup 冠军，搜索框架致谢 Stockfish/Pikafish |
| 弈心 Yixin 2018 | 孙锴 (Kai Sun) | 2012–2017 Gomocup 六连冠，首个战胜人类顶尖棋手的五子棋程序 |
| FIGRID | — | NNUE α-β |
| FusionEngine | 本项目自研（实验性） | 本地 αβ+TT+VCF/VCT+规则盾实现，对弈负于冠军引擎，定位教学/后备 |

## 🛠 技术栈 / Tech Stack

- 前端：原生 JS + Canvas（无框架/无构建工具，Web Worker 跑 AI）
- 后端：Python 3.8+ 标准库（`http.server` + `sqlite3` + `urllib`），无 pip 依赖
- 引擎：Gomocup 协议（`pbrain-*.exe`，stdin/stdout 文本协议）
- 构建：`build.py` 文本拼接（同源注入 consts/rules 到主线程与 Worker）

## 📖 开发指南 / Developer Guide

```bat
:: 改源码后四步：语法检查 → 构建 → 测试 → 页面回归
node scripts/check_syntax.js
python build.py                 :: 构建 index.html，并**顺带刷新 index.min.html**（默认压缩）
node tests/run_all.js           :: 单测 + 一致性 + 代理逻辑 + 自对弈冒烟

:: 改过页面/交互时，再跑一遍全量按钮级回归
python scripts\run_e2e.py         :: 自动起代理 + 23 组 236 条 headless 页面回归 + 移动端门禁，跑完清理进程树

:: 确认产物包含改动
findstr "你的特征串" index.html
```

铁律：**只改 `src/`，`index.html` 是构建产物禁止手改**；`backups/` 为历史备份禁止改删；`build.py` 占位符 `<!--@@CSS@@/@@WORKER@@/@@MAIN@@-->` 严格对应。详见 `AGENTS.md` / `docs/DEVELOPMENT.md`。

> `python build.py` 默认会重新压缩 `index.min.html`（terser 缺失时跳过并告警）；只想出开发版用 `--no-minify`。
> 压缩产物尾部带 `<!-- min-build src-sha256=XXXX -->` 构建戳，`build.py` 与 `scripts/make_dist.py --check` 都会比对它，
> 防止出现「压缩版落后一整天、还整体缺一个功能模块」的交付漂移。

**下一步做什么**见 [docs/ROADMAP.md](docs/ROADMAP.md)（立界与硬约束、阶段 0–4 计划、验收门禁、待拍板决策）。

## 📄 许可证 / License

MIT（见 [LICENSE](LICENSE)）。内置离线引擎各自遵循其原始许可（见各 `engine_*/` 目录）。
