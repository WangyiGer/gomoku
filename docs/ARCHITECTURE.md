# 架构总览（ARCHITECTURE）

> 本文描述五子棋项目的**实际**架构：技术栈、分层模块地图、数据流与 AI 体系。
> 维护者改代码前先读本文；构建/测试/排错步骤见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 1. 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | 原生 HTML + CSS + JavaScript（无框架、无第三方依赖） | 源码在 `src/` 分层，经 `build.py` 拼接成单文件 `index.html`，`file://` 双击即用 |
| 本地 AI | Web Worker（Blob 内联） | 独立线程跑棋型评估、αβ 搜索、VCF/VCT 算杀，不卡 UI |
| 代理 | Python 3 标准库（`http.server` + `subprocess` + `sqlite3`） | `gomoku_llm_server.py`，端口 8766，无第三方依赖 |
| 存储 | SQLite（`gomoku_games.db`） | 对局落子、胜率轨迹、AI 身份、禁手、思考时间 |
| 离线引擎 | Gomocup/Piskvork 协议子进程 | Rapfi / Rapfi2025 / 弈心2018 / FIGRID |
| 大模型 | 商汤 SenseNova（deepseek-v4-pro） | 经本地代理转发，API Key 只存本地、不暴露给浏览器 |

**设计原则**：前端零依赖、单文件交付；重计算全部移出主线程（Worker / 代理子进程）；
AI 走子来源明确（本地算法 / 大模型 / 离线引擎 / 终极引擎四档），代理只做转发与封装，不实现搜索算法。

## 2. 目录结构

```
E:\ai开发五子棋\
├── INIT.md                 项目入口（30 秒全貌 + 文档指针）
├── 五子棋.bat              一键启动（最外层：检查代理→pythonw 静默启动→开 index.html）
├── llm_config.json         大模型配置（API Key / 模型 / 端口）
├── llm_prompts.json        大模型提示词（含 version，供 A/B 调优）
├── gomoku\                 主项目
│   ├── index.html          前端交付物（构建产物，禁止手改）
│   ├── build.py            构建：src/ 分层模块 → index.html
│   ├── gomoku_llm_server.py 本地代理（端口 8766）
│   ├── gomoku_games.db     SQLite 对局库
│   ├── run_tests.bat       一键测试（Windows）
│   ├── AGENTS.md           AI 编码纪律
│   ├── src\                前端源码（唯一修改入口，分层见 §3）
│   ├── scripts\            工具脚本（语法门禁、提示词分析、融合引擎实验）
│   ├── tests\              测试（unit 单测 + 一致性 + 代理逻辑）
│   ├── docs\               文档（ARCHITECTURE / DEVELOPMENT / CHANGELOG / LLM / research）
│   ├── assets\             图片素材
│   ├── engine_rapfi\       离线引擎① Rapfi 0.41.x
│   ├── engine_rapfi25\     离线引擎② Rapfi 2025（Gomocup 冠军，最强）
│   ├── engine_yixin\       离线引擎③ 弈心 2018（真本尊）
│   ├── engine_figrid\      离线引擎④ FIGRID
│   ├── logs\ _backup\      日志 / 历史基准备份
│   └── 五子棋.bat          gomoku 内层启动（与最外层等价）
├── yixin\                  「弈心六连冠」（Rapfi 0.41.x 内核 + YixinBoard 界面）
└── _archive\               已归档废弃项
```

## 3. 前端分层模块地图（src/）

构建时所有主线程模块**按依赖顺序拼接进同一个 `<script>`**（共享作用域，函数声明提升）；
Worker 段 = `core/consts.js` + `core/rules.js` + `ai/worker.js`（`build.py` 的 `WORKER_PARTS`），独立注入 `<script type="text/worker">`。
`consts.js` 与 `rules.js` **同时注入主线程段与 Worker 段**——两边胜负/禁手/评估来自同一份代码，杜绝历史镜像漂移（构建自检 + 一致性单测双重守门）。

### core/ — 基础层（被所有模块依赖，最先加载）
| 文件 | 职责 |
|---|---|
| `consts.js` | 纯常量与棋盘工具：`SIZE/EMPTY/BLACK/WHITE/DIRS`、`inBoard`、`oppOf`、`LABELS`（主线程与 Worker 同源注入） |
| `constants.js` | UI 工具：`$`（getElementById）、`colorName`；文件首行全局 `"use strict"` |
| `rules.js` | 核心规则与评估**共享模块**：`checkWinAt/hasWin/boardFull`、禁手 `isForbidden/hasFourPat/hasLiveThreePat`、棋型评估 `getLines/PATTERNS/lineScore/evaluateFor`、胜率 `winProbRaw`、`totalStones`、`DIFF_CFG`（主线程与 Worker 同源注入，单点维护，由一致性单测 1230 项守门） |

### ai/ — AI 层
| 文件 | 职责 |
|---|---|
| `worker.js` | **独立 Worker**：本地 AI 全套——棋型评分、威胁检测、`killerMove`、候选生成、`minimax` αβ、`aiMove` 决策编排、VCF/VCT 算杀、`analyzeGame` 复盘分析、实时胜率 αβ 搜索（`wr*`，含置换表/Zobrist/杀手历史启发/威胁延伸） |
| `worker_client.js` | Worker 生命周期（Blob 内联）、`_workerPending`、`callAI(type,payload)` |
| `winprob.js` | 主线程实时胜率封装 `winProb`（依赖 Game 状态；评估栈 `getLines/PATTERNS/lineScore/evaluateFor/winProbRaw` 与 `DIFF_CFG` 已并入 `core/rules.js`） |
| `remote_move.js` | `aiMoveDeepSeek`（经代理 `/ask`）、`aiMoveEngine`（经代理 `/ask_engine`）、`LLM_PROXY`、`ENGINE_LABELS` |
| `fallback.js` | Worker/远程故障时的简单威胁启发兜底 `fallbackMove` |

### features/ — 功能层
| 文件 | 职责 |
|---|---|
| `game.js` | 对局核心：`Game` 状态机、`resetGame/placeStone/endGame/undo`、存档/导出/导出 SGF、`onBoardClick`、`scheduleAI`（按难度分发 AI）、`doWinFlow` |
| `battle.js` | AI 对战实验室：`Battle`、`battleMoveAI`（按 AI 身份分发）、批量 1–100 局、自动存档、战报统计 |
| `review.js` | 复盘点评的教学内容数据（`LESSONS`） |
| `learn.js` | 学习界面：课程列表、课程棋盘、分步回放、自动演示 |

### ui/ — UI 层
| 文件 | 职责 |
|---|---|
| `board_render.js` | Canvas 棋盘渲染（对局/复盘/学习共用）：`renderCanvas/drawStone/drawMark`、星空星点 `STAR_POINTS`、`bindResize` |
| `play_ui.js` | 对局界面：`renderGameUI/renderGameCanvas`、实时胜率刷新与渲染、星空背景初始化、`toast`、`bindGameUI` |
| `ui_core.js` | 复盘界面：`Review`、`openReview/renderReviewWith/loadAIReview/closeReview`、快照栏、胜率曲线图 `drawReviewChart` |
| `llm_status.js` | 大模型状态灯、自动重连、难度分段同步 `updateDiffSeg`、`switchEngine` |
| `sound.js` | Web Audio 合成落子音效 `playStoneSound` |
| `wait_panel.js` | AI 思考等待面板 `WaitUI`：推演雷达、棋谚/冷知识轮播、计时、星尘涟漪、「猜下一手」「放弃等待」；显隐由 renderGameUI 按 thinking 驱动 |

### app/ — 入口
| 文件 | 职责 |
|---|---|
| `main.js` | 生命周期：http 环境注册心跳、`DOMContentLoaded` 后初始化各视图与代理探测 |

`template.html`（页面骨架 + `@@CSS@@/@@WORKER@@/@@MAIN@@` 三占位符）与 `styles.css` 位于 `src/` 根。

## 4. 四档 AI 与对局数据流

### AI 档位
| 档位 | 身份代码 | 实现 | 联网 |
|---|---|---|---|
| 入门 | `local` | Worker 本地算法（VCF/VCT + αβ + 棋型评估） | 否 |
| 大师 | `dsp` | 大模型 deepseek-v4-pro，经代理 `/ask` | 是 |
| 地狱 | `eng`（+引擎名） | 离线 Gomocup 引擎，经代理 `/ask_engine` | 否 |
| 终极 | `ultra`（固定 rapfi25） | Rapfi 2025 冠军引擎**不限时长**全力深度推演，经代理 `/ask_engine`（ultra 标志放开时限、多线程） | 否 |

### 对局数据流
```
点击「开始对局」 → resetGame（锁定模式/执子/难度/禁手）
   │
   ├─ 玩家点击棋盘 → onBoardClick → placeStone
   │                     ├─ checkWinAt 判五连
   │                     ├─ refreshWinProb（Worker wr 搜索，异步）
   │                     └─ scheduleAI
   │
   ├─ scheduleAI 按难度分发：
   │     local → callAI("move")  → worker.aiMove
   │     dsp   → aiMoveDeepSeek  → 代理 /ask → 商汤
   │     eng   → aiMoveEngine    → 代理 /ask_engine → 引擎子进程
   │     ultra → aiMoveEngine    → 代理 /ask_engine(ultra) → Rapfi2025 长思考（多线程）
   │   （失败/超时 → 重试 → fallbackMove 兜底，不卡死）
   │
   ├─ AI placeStone → doWinFlow
   │
   └─ endGame（五连/认输/满盘）→ saveGameRecord → 代理 /save_game（SQLite）
                              → 可弹复盘 openReview
```

### 复盘数据流
`openReview` → 逐手重建棋盘：本地 `analyzeGame`（Worker）或大模型 `/review`；
产出亮点/可优化点评、每手快照（`renderReviewBoard`）、胜率曲线图（`drawReviewChart`）。

### AI 对战数据流
`battleRun` → 每手 `battleMoveAI` 按黑白 AI 身份分发（同 §scheduleAI 三路）→
记录胜率轨迹 → 终局 `battleSaveGame` 自动存档 → 刷新战报。批量模式跳过观看节奏以提速。

## 5. 代理架构（gomoku_llm_server.py）

单进程 `http.server`，主线程监听 8766；引擎用 `subprocess` 启动（`CREATE_NO_WINDOW`，无黑窗口）。

| 接口 | 方法 | 作用 |
|---|---|---|
| `/health`、`/health?probe=1` | GET | 服务/模型/Key 状态；probe 向商汤做真实探测（带缓存） |
| `/hello` | POST | 前端心跳（页面在线计数） |
| `/ask` | POST | 大模型走子（构建棋盘+提示词 → 商汤 → 解析落点，带重试） |
| `/review` | POST | 大模型复盘点评 |
| `/ask_engine` | POST | Gomocup 引擎走子（协议封装、坐标转换、禁手 `INFO rule`、崩溃/超时重建） |
| `/save_game` `/list_games` `/get_game` | POST | SQLite 存档（去重 moves_hash）/列表（过滤 deleted）/读取 |

**资源治理**：页面全部关闭 5 秒后，代理终止所有引擎子进程并自行退出（心跳 90s 兜底），
不留后台进程；日志文件句柄复用并在 2MB 自动轮转。

## 6. 数据库（games 表）

| 字段 | 含义 |
|---|---|
| id / ts / total | 对局号 / 时间戳 / 总手数 |
| black_ai / white_ai | 黑白 AI 身份（dsp/eng/yixin/yixin18/rapfi25/local/fus） |
| forbid | 0=无禁手 / 1=黑棋禁手 |
| timeout_ms | 每手思考毫秒 |
| prompt_version | 大模型提示词版本（改提示词 bump → 可 A/B 对比） |
| result / winner | 结果与胜者（1=黑 2=白 0=和） |
| moves | 完整落子 `[[r,c,color]…]` |
| win_probs | 每手黑方胜率轨迹（与 moves 等长） |
| meta / moves_hash / deleted | 附加信息 / 去重键 / 软标记（重复或污染） |