# 五子棋 AI · Gomoku

> 一个从零实现的本地优先五子棋 AI 项目：原生 JavaScript 前端、Python 标准库后端、自研融合引擎、Gomocup 离线引擎接入，以及可选的大模型对弈。
>
> **作者：WangyiGer** ｜ 单文件交付 ｜ 本地运行 ｜ 离线可玩 ｜ 零运行时框架依赖

<p align="center">
  <img src="screenshots/index_desktop.png" alt="桌面端对局界面" width="720">
  <img src="screenshots/index_mobile.png" alt="移动端对局界面" width="220">
</p>

---

## 📌 项目简介

这是一个面向本地对弈与学习的 15×15 五子棋（连珠）项目。它不依赖运营服务器，前端构建为单个 `index.html`，双击即可运行；Python 后端只监听本机回环地址，负责大模型转发、离线引擎进程托管和 SQLite 对局库。

除随包分发的第三方 Gomocup 引擎外，项目的前端、Python 后端、构建链、测试体系与 FusionEngine 自研引擎均由作者从零设计与实现。

设计目标很明确：

- **本地优先**：陪练、对手与极限档全部离线可用，不需要账号，不上传棋谱。
- **交付简单**：前端最终产物是一个 `index.html`，没有运行时框架、没有外链资源。
- **后端克制**：Python 3.8+ 标准库即可运行，不安装任何 pip 依赖。
- **可验证**：构建自检、单元测试、Worker/主线程一致性测试、代理测试、自对弈回归和 244 项页面 E2E 全部纳入发版门禁。

## ✨ 功能特性

- **四档对手强度**：陪练（会留机会）/ 对手（会抓漏）→ 大模型（需配置）→ 极限（离线长考，每手最多 300 秒）。
- **思考透明**：AI 思考时显示当前阶段、搜索上限/模型推理与已思考秒数；点「取消并兜底」会中止远程请求，本手立即改由本地算法完成。
- **移动端对局**：≤760px 时对局设置收进底部抽屉，开始/新开局、悔棋、提示、收藏、认输、设置固定在拇指区；桌面右栏与卡片内工具栏不变。
- **本地 AI**：Web Worker 内运行迭代加深 αβ、Zobrist 置换表、杀手着法/历史启发、VCF/VCT 算杀、威胁延伸与黑棋禁手判定，界面不卡顿。
- **自研 FusionEngine**：纯 Python 标准库实现，包含棋型评估、候选点生成、VCF/VCT、迭代加深搜索与开局库，作为本地后备与教学引擎。
- **离线引擎**：通过 Gomocup 文本协议接入 Rapfi、Rapfi 2025、Yixin 2018、FIGRID，支持引擎选择、思考预算与进程回收。
- **大模型对弈**：大模型档经本地代理转发玩家自配的 OpenAI 兼容服务，浏览器不持有 API Key。
- **AI 对战实验室**：机机对弈、批量对局、SQLite 落库去重、引擎胜率排行与战报刷新。
- **复盘与学习**：实时胜率曲线、AI 提示、终局复盘、14 节交互研习课、残局题库、每日挑战与成就系统。
- **四条主路径**：一级导航收敛为「对局 / 训练 / 棋谱 / 成长」；残局、研究室和 AI 实验室保留二级入口及 `#puzzle` / `#lab` / `#battle` 深链。
- **赛后训练闭环**：复盘可一键「练这一手」，训练中心用「今日训练」队列串起 1 节短课、到期复习与每日挑战，完成一项自动推进下一项；成长报告给出样本量受控的下一步建议。
- **触控优化**：手机棋盘支持按下预览、拖动微调、抬起确认，并阻止合成 click 造成重复落子。
- **单文件交付**：`build.py` 将 `src/` 分层源码合并为 `index.html`，`file://` 双击即用；压缩版 `index.min.html` 带构建戳，防止产物漂移。

## 🚀 快速开始

### 方式一：绿色版（最终用户）

解压 `正式版.zip`（与 `开发/` 同级），双击 **`启动五子棋.vbs`** 即可，无需安装 Python。

首次使用可双击 **`安装到桌面.vbs`** 创建带棋盘的桌面图标；之后双击桌面「五子棋」直接进入独立应用窗口。关闭窗口后，本地服务与引擎会按宽限期自动退出。

### 方式二：源码版

```bat
:: 1. 构建前端（改了 src/ 后必跑）
python build.py

:: 2. 启动本地代理（后台常驻，端口 8766）
pythonw gomoku_llm_server.py

:: 3. 双击 index.html，或运行 启动五子棋.vbs 打开独立窗口
```

也可以先双击 `五子棋.bat`：自动检测代理，优先使用 `gomoku_server.exe`，否则自动查找 `pyw` / `pythonw` / `python` 拉起服务。

### 大模型配置

项目不预设大模型服务商，也不带任何 Key。首次打开大模型档会提示「未配置」，任选一种方式填写自己的 OpenAI 兼容服务：

1. **页面填写（推荐）**：设置 → 大模型（DSP），填写 Base URL（到 `.../v1`）、模型名与 API Key，保存后热更新，无需重启。
2. **配置文件**：复制 `llm_config.example.json` 为 `llm_config.json`，填入 `base_url` / `model` / `api_key`。

配置读取顺序为 `llm_config.local.json`（面板保存，优先）> `llm_config.json`（初始配置）。未配置 Key 时大模型档自动回退本地算法；陪练、对手、极限档完全离线。

## 🎚 难度体系

| 档位 | 引擎 | 说明 |
|---|---|---|
| 陪练 `easy` | 本地算法（Worker） | 浅层 αβ + 算杀，会留机会，适合熟悉规则 |
| 对手 `hard` | 本地算法（Worker） | 深度 4 αβ + VCF/VCT，会抓漏 |
| 大模型 `dsp` | 玩家自配大模型 | OpenAI 兼容接口，经本地代理转发；失败回退本地算法 |
| 极限 `ultra` | 本地离线引擎 | 离线长考，每手最多 300 秒；具体引擎只在高级设置选择 |

## 🏗 架构

```text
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
│  引擎进程管理 · 页面全关 5min 自清理 · 单实例检测 · 日志轮转                │
└─────────────────────────────────────────────────────────────────────────────┘
        │ 子进程                      │ HTTPS
   engine_*/  (Gomocup)         玩家自配服务 (OpenAI 兼容)
```

`core/consts.js` 与 `core/rules.js` 由 `build.py` 同时注入主线程段与 Worker 段，胜负检测、禁手、棋型评估和胜率映射在两边共用同一份代码，避免镜像实现漂移。

## 📁 目录结构

```text
开发/
├── index.html              # 唯一前端交付物（构建产物，禁止手改）
├── index.min.html          # 独立压缩产物，带 src-sha256 构建戳
├── build.py                # 构建：src/ 合并 → index.html
├── gomoku_llm_server.py    # Python 本地代理（http.server + sqlite3）
├── 五子棋.bat              # 只拉起并健康检查本地代理
├── 启动五子棋.vbs          # 等健康检查后打开 Edge 独立窗口
├── 安装到桌面.vbs          # 创建桌面快捷方式
├── release.bat             # 快速发版：构建/打包/启动器/引擎冒烟
├── release_full.bat        # 最终发版：release.bat + E2E + 移动端门禁
├── run_tests.bat           # 一键测试
├── package.json            # npm 脚本（build/check/test）
├── README.md
├── LICENSE
├── THIRD_PARTY_NOTICES.md  # 第三方引擎与算法思想归属
├── src/                    # 源码（唯一修改入口）
│   ├── template.html       # 页面骨架 + CSS/WORKER/MAIN 三个占位符
│   ├── styles.css
│   ├── core/               # consts / constants / rules / ai_registry / store
│   ├── ai/                 # worker / worker_client / winprob / remote_move / fallback / proxy_health
│   ├── features/           # game / battle / review / learn / puzzle / opening / training 等
│   ├── ui/                 # board_render / play_ui / settings / overlays / sound 等
│   ├── api/                # 前端 API 封装
│   └── app/                # main / views
├── tests/                  # 单测 + 一致性 + 代理逻辑 + e2e/
├── scripts/                # 构建/发版/门禁入口；索引见 scripts/README.md
├── docs/                   # 正式文档；planning/ 规划，design/ 界面预览
├── engine_*/               # 离线引擎（rapfi / rapfi25 / yixin / figrid）
├── dist/                   # PyInstaller 产物（gomoku_server.exe）
└── backups/                # 历史备份（只读，禁止改删）
```

## 🧠 AI 实现要点

- **算杀优先**：VCF（连续冲四，24 层）→ VCT（连续威胁，12 层）命中即短路，毫秒级判胜/判败。
- **迭代加深 αβ**：逐层加深，预算内取最深结果；Zobrist 置换表 2¹⁶（65,536 条）跨层复用。
- **剪枝增强**：杀手着法（killer）+ 历史启发（history）+ PV move ordering，等效多搜 1–2 层。
- **威胁延伸**：叶节点存在活三/冲四时不静态截断，继续延伸强制算杀，抑制地平线效应。
- **节点预算**：VCF/VCT/αβ 均有节点计数与时间 deadline，超时回退上一层结果，防止指数爆炸卡死。
- **禁手**：黑棋三三 / 四四 / 长连检测，禁手点在候选层过滤。
- **开局库**：10 个基础开局 × 天元四向旋转 = 40 个变体，黑 5 应手禁手过滤，按对方应手选点。
- **FusionEngine**：独立的纯 Python 实现，复用同一套规则口径，用于本地后备、教学与引擎实验室。

## 🧪 测试与质量门禁

```bat
run_tests.bat
:: 或
node scripts/check_syntax.js      :: src/ 全模块语法门禁
python build.py                   :: 构建 + 自检（关键符号同源注入）
node tests/run_all.js             :: 构建产物自检 + 前端单测 + Worker/主线程一致性 + 代理逻辑 + 自对弈冒烟
python scripts\run_e2e.py         :: 23 组 244 条 headless 页面回归 + 移动端 26 项门禁
release.bat                       :: 快速发版：语法 → 构建 → 全量测试 → 文档门禁 → PyInstaller → 正式版校验
release_full.bat                  :: 最终发版：release.bat + E2E + 移动端门禁
```

- `tests/unit/build_artifact.test.js`：构建产物结构守门——无外链、占位符已替换、脚本段数量、id 无重复、`$()` 引用的元素存在、Worker Blob 内联启动。
- `tests/unit/*.test.js`：核心规则、胜率、AI 决策、开局、每日挑战等单元测试。
- `tests/test_consistency.js`：从构建产物提取 Worker/主线程镜像函数，断言行为一致。
- `tests/test_llm_server.py`：代理纯逻辑测试。
- `tests/e2e/e2e.js`：全量按钮级端到端回归（零依赖 Chrome CDP，23 组 244 用例，逐按钮点击 + 真实鼠标事件落子）。

最近一次全量报告见 [docs/TEST_REPORT_FULL_20261204.md](docs/TEST_REPORT_FULL_20261204.md)（244/244）；移动端门禁 26/26。

## 🧩 第三方组件

内置 Rapfi、Rapfi 2025、Yixin 2018、FIGRID 等 Gomocup 离线引擎。它们仅通过子进程协议被调用，版权与许可归各自作者/项目所有，不属于本项目原创代码。

完整的引擎归属、许可提示与算法思想参考见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。除这些可选引擎外，项目运行时不依赖任何第三方 Python 包或前端框架。

## 🛠 技术栈

- **前端**：原生 JavaScript + Canvas + Web Worker，无运行时框架、无构建工具依赖。
- **后端**：Python 3.8+ 标准库（`http.server` + `sqlite3` + `urllib`），无 pip 依赖。
- **引擎**：Gomocup / Piskvork 文本协议，通过 stdin/stdout 与子进程通信。
- **构建**：`build.py` 文本拼接与同源注入；`terser` 仅作为开发期可选的压缩依赖。
- **测试**：Node.js 内置 `node:test` + 自研一致性检查 + Chrome CDP E2E + Python 单元测试。

## 📖 开发指南

```bat
:: 改源码后四步：语法检查 → 构建 → 测试 → 页面回归
node scripts/check_syntax.js
python build.py
node tests/run_all.js
python scripts\run_e2e.py

:: 确认产物包含改动
findstr "你的特征串" index.html
```

铁律：**只改 `src/`，`index.html` 是构建产物禁止手改**；`backups/` 为历史备份禁止改删；`build.py` 占位符 `<!--@@CSS@@/@@WORKER@@/@@MAIN@@-->` 严格对应。更多说明见 [AGENTS.md](AGENTS.md)、[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) 与 [docs/ROADMAP.md](docs/ROADMAP.md)。

## 👤 作者

**WangyiGer**

项目发起人、架构设计与开发者。从产品设计、前端、Python 后端、构建/发版链、测试体系到 FusionEngine 自研引擎，均由作者从零实现并持续迭代。

- GitHub: [WangyiGer](https://github.com/WangyiGer)
- Gitee: [Gitee 仓库](https://gitee.com/wangyige123)

## 📄 许可证

MIT License，见 [LICENSE](LICENSE)。第三方离线引擎遵循其各自原始许可，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
