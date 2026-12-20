# 五子棋 AI · Gomoku

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Python 3.8+](https://img.shields.io/badge/Python-3.8%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Runtime Dependencies: 0](https://img.shields.io/badge/runtime-zero%20dependencies-brightgreen)](./开发/gomoku_llm_server.py)
[![E2E](https://img.shields.io/badge/E2E-236%2F236-brightgreen)](./开发/docs/TEST_REPORT_FULL_20261203.md)

> 一个从零实现的本地优先五子棋 AI 项目：原生 JavaScript 前端、Python 标准库后端、自研融合引擎、Gomocup 离线引擎接入，以及可选的大模型对弈。
>
> **作者：WangyiGer** ｜ 单文件交付 ｜ 本地运行 ｜ 离线可玩 ｜ 零运行时框架依赖

<p align="center">
  <img src="开发/screenshots/index_desktop.png" alt="桌面端对局界面" width="720">
  <img src="开发/screenshots/index_mobile.png" alt="移动端对局界面" width="220">
</p>

---

## 项目简介

这是一个面向本地对弈与学习的 15×15 五子棋（连珠）项目。前端构建为单个 `index.html`，双击即可运行；Python 后端只监听本机回环地址，负责大模型转发、离线引擎进程托管和 SQLite 对局库。

除随包分发的第三方 Gomocup 引擎外，项目的前端、Python 后端、构建链、测试体系与 FusionEngine 自研引擎均由作者从零设计与实现。

- **本地优先**：入门、进阶与终极离线引擎档全部离线可用，不需要账号，不上传棋谱。
- **交付简单**：前端最终产物是一个 `index.html`，没有运行时框架、没有外链资源。
- **后端克制**：Python 3.8+ 标准库即可运行，不安装任何 pip 依赖。
- **可验证**：构建自检、单元测试、Worker/主线程一致性测试、代理测试、自对弈回归和 236 项页面 E2E 全部纳入发版门禁。

## 功能特性

- **四档难度**：入门（浅层搜索）/ 进阶（深层搜索）→ 大师（玩家自配大模型）→ 终极（本地离线引擎不限时推演）。
- **本地 AI**：Web Worker 内运行迭代加深 αβ、Zobrist 置换表、杀手着法/历史启发、VCF/VCT 算杀、威胁延伸与黑棋禁手判定，界面不卡顿。
- **自研 FusionEngine**：纯 Python 标准库实现，包含棋型评估、候选点生成、VCF/VCT、迭代加深搜索与开局库，作为本地后备与教学引擎。
- **离线引擎**：通过 Gomocup 文本协议接入 Rapfi、Rapfi 2025、Yixin 2018、FIGRID，支持引擎选择、思考预算与进程回收。
- **大模型对弈**：大师档经本地代理转发玩家自配的 OpenAI 兼容服务，浏览器不持有 API Key。
- **AI 对战实验室**：机机对弈、批量对局、SQLite 落库去重、引擎胜率排行与战报刷新。
- **复盘与学习**：实时胜率曲线、AI 提示、终局复盘、14 节交互研习课、残局题库、每日挑战与成就系统。
- **单文件交付**：`build.py` 将 `src/` 分层源码合并为 `index.html`，`file://` 双击即用；压缩版 `index.min.html` 带构建戳，防止产物漂移。

## 快速开始

仓库根目录是项目总目录，主程序、源码和详细说明都在 [`开发/`](开发/)。

### 绿色版（最终用户）

解压 `正式版.zip`，双击 **`启动五子棋.vbs`** 即可，无需安装 Python。首次使用可双击 **`安装到桌面.vbs`** 创建带棋盘的桌面图标；关闭窗口后，本地服务与引擎会按宽限期自动退出。

> `正式版.zip` 含离线引擎二进制，体积较大，不进入 Git 仓库；由 [`开发/release.bat`](开发/release.bat) 在本地生成。

### 源码版

```bat
cd 开发

:: 1. 构建前端（改了 src/ 后必跑）
python build.py

:: 2. 启动本地代理（后台常驻，端口 8766）
pythonw gomoku_llm_server.py

:: 3. 双击 index.html，或运行 启动五子棋.vbs 打开独立窗口
```

也可以先双击 `五子棋.bat`：自动检测代理，优先使用 `gomoku_server.exe`，否则自动查找 `pyw` / `pythonw` / `python` 拉起服务。

### 大模型配置

项目不预设大模型服务商，也不带任何 Key。首次打开大师档会提示「未配置」，任选一种方式填写自己的 OpenAI 兼容服务：

1. **页面填写（推荐）**：设置 → 大模型（DSP），填写 Base URL（到 `.../v1`）、模型名与 API Key，保存后热更新，无需重启。
2. **配置文件**：复制 `llm_config.example.json` 为 `llm_config.json`，填入 `base_url` / `model` / `api_key`。

配置读取顺序为 `llm_config.local.json`（面板保存，优先）> `llm_config.json`（初始配置）。未配置 Key 时大师档自动回退本地算法；入门、进阶、终极引擎档完全离线。

## 难度体系

| 档位 | 引擎 | 说明 |
|---|---|---|
| 入门 `easy` | 本地算法（Worker） | 浅层 αβ + 算杀，教学陪练 |
| 进阶 `hard` | 本地算法（Worker） | 深度 4 αβ + VCF/VCT |
| 大师 `dsp` | 玩家自配大模型 | OpenAI 兼容接口，经本地代理转发；失败回退本地算法 |
| 终极 `ultra` | 本地离线引擎 | 不限时全力推演，可在设置中选择引擎 |

## 架构

```text
浏览器 index.html（单文件）
├─ 主线程：core/ + ui/ + features/ + app/main.js
└─ AI Worker：core/consts.js + core/rules.js + ai/worker.js
                         │ fetch http://127.0.0.1:8766
本地代理 gomoku_llm_server.py（Python 标准库）
├─ /ask /review /health           大模型与健康检查
├─ /ask_engine                    离线引擎走子
├─ /save_game /list_games          SQLite 对局库
└─ 子进程 → engine_*/（Gomocup 协议）
```

`core/consts.js` 与 `core/rules.js` 由 `build.py` 同时注入主线程段与 Worker 段，胜负检测、禁手、棋型评估和胜率映射在两边共用同一份代码，避免镜像实现漂移。

## 目录结构

```text
.
├── README.md                  # 仓库首页（本文件）
├── LICENSE                    # MIT 许可证
└── 开发/                      # 主程序与源码
    ├── index.html             # 唯一前端交付物（构建产物，禁止手改）
    ├── build.py               # 构建：src/ 合并 → index.html
    ├── gomoku_llm_server.py   # Python 本地代理（http.server + sqlite3）
    ├── release.bat            # 快速发版
    ├── release_full.bat       # 最终发版（含 E2E 与移动端门禁）
    ├── src/                   # 源码（唯一修改入口）
    ├── tests/                 # 单测 + 一致性 + 代理逻辑 + e2e/
    ├── scripts/               # 构建/发版/门禁入口
    ├── docs/                  # 正式文档
    └── engine_*/              # 离线引擎
```

## 测试与质量门禁

```bat
cd 开发
run_tests.bat
:: 或
node scripts/check_syntax.js      :: src/ 全模块语法门禁
python build.py                   :: 构建 + 自检
node tests/run_all.js             :: 构建产物自检 + 前端单测 + 一致性 + 代理逻辑 + 自对弈冒烟
python scripts\run_e2e.py         :: 23 组 236 条 headless 页面回归 + 移动端门禁
release.bat                       :: 快速发版
release_full.bat                  :: 最终发版
```

最近一次全量报告见 [`开发/docs/TEST_REPORT_FULL_20261203.md`](开发/docs/TEST_REPORT_FULL_20261203.md)（236/236）。

## 文档

| 文档 | 说明 |
|---|---|
| [`开发/README.md`](开发/README.md) | 完整功能、架构、开发与发版说明 |
| [`开发/AGENTS.md`](开发/AGENTS.md) | 项目开发规则与验证门禁 |
| [`开发/docs/ROADMAP.md`](开发/docs/ROADMAP.md) | 路线图与进度追踪 |
| [`开发/docs/CHANGELOG.md`](开发/docs/CHANGELOG.md) | 版本更新记录 |
| [`开发/THIRD_PARTY_NOTICES.md`](开发/THIRD_PARTY_NOTICES.md) | 第三方引擎与算法思想归属 |

## 第三方组件

内置 Rapfi、Rapfi 2025、Yixin 2018、FIGRID 等 Gomocup 离线引擎。它们仅通过子进程协议被调用，版权与许可归各自作者/项目所有，不属于本项目原创代码。完整归属与许可提示见 [`开发/THIRD_PARTY_NOTICES.md`](开发/THIRD_PARTY_NOTICES.md)。

## 贡献

欢迎通过 Issue 反馈问题、提交对局样例或发起 Pull Request。提交前请先运行 `run_tests.bat`（或逐项执行上文的构建、单测与 E2E 命令），并在 PR 中说明改动范围与验证结果。

## 作者

**WangyiGer**

项目发起人、架构设计与开发者。从产品设计、前端、Python 后端、构建/发版链、测试体系到 FusionEngine 自研引擎，均由作者从零实现并持续迭代。

- GitHub: [WangyiGer](https://github.com/WangyiGer)
- Gitee: [Gitee 仓库](https://gitee.com/wangyige123)

## 许可证

本项目采用 [MIT License](./LICENSE)，Copyright (c) 2026 WangyiGer（同步保留 [`开发/LICENSE`](开发/LICENSE)）。

第三方离线引擎遵循其各自原始许可，详见 [`开发/THIRD_PARTY_NOTICES.md`](开发/THIRD_PARTY_NOTICES.md)。
