# 架构总览（ARCHITECTURE）

> 本文描述五子棋项目的**实际**架构：技术栈、分层模块地图、数据流与 AI 体系。
> 维护者改代码前先读本文；构建/测试/排错步骤见 [DEVELOPMENT.md](DEVELOPMENT.md)；
> **下一步要做什么、哪些不能动、验收门禁是什么**见 [ROADMAP.md](ROADMAP.md)。

## 1. 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | 原生 HTML + CSS + JavaScript（无框架、无第三方依赖） | 源码在 `src/` 分层，经 `build.py` 拼接成单文件 `index.html`，`file://` 双击即用 |
| 本地 AI | Web Worker（Blob 内联） | 独立线程跑棋型评估、αβ 搜索、VCF/VCT 算杀，不卡 UI |
| 代理 | Python 3 标准库（`http.server` + `subprocess` + `sqlite3`） | `gomoku_llm_server.py`，端口 8766，无第三方依赖 |
| 存储 | SQLite（`gomoku_games.db`） | 对局落子、胜率轨迹、AI 身份、禁手、思考时间 |
| 离线引擎 | Gomocup/Piskvork 协议子进程 | Rapfi / Rapfi2025 / 弈心2018 / FIGRID |
| 大模型 | 玩家自配（兼容 OpenAI 接口，`llm_config.local.json` 优先） | 经本地代理转发，API Key 只存本地、不暴露给浏览器 |

**设计原则**：前端零依赖、单文件交付；重计算全部移出主线程（Worker / 代理子进程）；
AI 走子来源明确（陪练 / 对手 / 大模型 / 极限四档），代理只做转发与封装，不实现搜索算法。

## 2. 目录结构

```
E:\ai开发五子棋\
├── 开发\                        Git 工作区（源码 / 测试 / 构建 / 发版脚本）
│   ├── index.html               前端交付物（构建产物，禁止手改）
│   ├── index.min.html           压缩产物（独立生成，不跑压缩脚本不会更新）
│   ├── build.py                 构建：src/ 分层模块 → index.html
│   ├── gomoku_llm_server.py     本地代理（端口 8766）
│   ├── gomoku_games.db          SQLite 对局库
│   ├── 五子棋.bat               只拉起并健康检查本地代理，不打开界面
│   ├── 启动五子棋.vbs           等健康检查后打开 Edge 独立应用窗口
│   ├── release.bat              快速发版（构建 / 打包 / 启动器 / 引擎冒烟）
│   ├── release_full.bat         最终发版（release.bat + 244 E2E + 移动端门禁）
│   ├── AGENTS.md                AI 编码纪律
│   ├── src\                     前端源码（唯一修改入口，分层见 §3）
│   ├── tests\                   测试（unit + 一致性 + 代理 + e2e）
│   ├── scripts\                 工具脚本、发版校验、自研引擎 fusionlib
│   ├── docs\                    文档（ARCHITECTURE / DEVELOPMENT / ROADMAP / CHANGELOG）
│   ├── engine_rapfi\            离线引擎① Rapfi 0.41.x
│   ├── engine_rapfi25\          离线引擎② Rapfi 2025（Gomocup 冠军）
│   ├── engine_yixin\            离线引擎③ 弈心 2018
│   ├── engine_figrid\           离线引擎④ FIGRID
│   ├── logs\                    运行日志
│   ├── dist\                    PyInstaller 产物（gomoku_server.exe）
│   └── backups\                 历史备份，禁止改删
├── 正式版\                      由 scripts/make_dist.py 生成，禁止手改
└── 正式版.zip                   对外绿色分发包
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
| `proxy_health.js` | 代理健康**唯一入口** `ProxyHealth`：`get()` 带 TTL 缓存（在线 20s/离线 4s）与并发去重、`ping()`、`waitReady()` 冷启动短轮询（带轮次上限）、`markOffline()/onRestore()`、离线每 10s 后台复检、恢复回调；远程走子与状态灯统一经此判定，避免多处重复探测与 toast 刷屏 |
| `remote_move.js` | `aiMoveDeepSeek`（经代理 `/ask`）、`aiMoveEngine`（经代理 `/ask_engine`）、`LLM_PROXY`、`ENGINE_LABELS`；**分级连接**：走子前先 `ProxyHealth.get`，离线先 `waitReady`（引擎 7s/极限 12s/大模型 6s）仍败则立即返回 `null` 交本地兜底、不做长重试；`_linkAbort` 合并请求自身超时与玩家取消信号，取消后不重试；思考超时（AbortError）不重试；识别 429 额度耗尽/无 Key 立即失败；机机对战按传入 `moves` 校验占位 |
| `fallback.js` | Worker/远程故障时的简单威胁启发兜底 `fallbackMove` |

### features/ — 功能层
| 文件 | 职责 |
|---|---|
| `game.js` | 对局核心：`Game` 状态机、`resetGame/placeStone/endGame/undo`、存档/导出/导出 SGF、`onBoardClick`、`scheduleAI`（按难度分发 AI）、`doWinFlow` |
| `battle_openings.js` | AI 对战开局采样池：中心 9×9 共 81 个首手，固定种子洗牌；`battleOpeningFor(index)` 按局序取点，批量对局可复现且 A/B 同序配对 |
| `battle.js` | AI 对战实验室：`Battle`、`battleMoveAI`（按 AI 身份分发）、批量 1–100 局、自动存档、战报统计与提示词 A/B 卡（按 `prompt_version` 汇总 dsp 得分率）；`battleNeedsProxy()` 判定后开局 `waitReady(9000)` 预检，代理离线直接拦下不开局（本地 vs 本地不预检），杜绝非法废局 |
| `training.js` | 训练实验室：`refreshTrainPanel/renderTrainPanel` 读 `/dataset_stats`，展示样本来源、轨迹来源 chips（Worker / line-eval / 无轨迹）、按来源三行明细表（样本/均手/完整/开局）、81 开局覆盖与分栏完整率；`trainExport` 按 `trace_source` 导出 JSONL/CSV，`trainCollectLocal` 复用 `Battle` 跑 3 局 local vs local；旧代理缺字段时自动隐藏明细/筛选并保留导出 |
| `review.js` | 复盘点评的教学内容数据（`LESSONS`） |
| `learn.js` | 学习界面：课程列表、课程棋盘、分步回放、自动演示 |
| `progress.js` | 棋力报告：`ProgressCompute`、四维综合段位 `computeSkill`（Elo 对战胜负 + 对手强度 + 走子质量）、`renderReport`、五维雷达（确定性，无随机分）、复盘练习卡 `_renderDrills`（到期 drill，独立于统计） |
| `game_library.js` | 我的棋谱库：`GameLib` 状态（列表/胜负/难度/执色筛选/选中/当前手/播放计时器/管理模式与勾选）；`renderGameLibrary` 读 `localStorage["gomoku_games"]` 最近 100 局（倒序），`glBoardAt` 只重放前 n 手，`glPlay/glSetStep` 驱动逐手回放；`glSgfForGame/glSgfCollection` 生成 SGF；`glDeleteChecked` 确认后批量写回本地记录；收藏回写原记录；`glReviewSelected` 经 `loadPosition` 重建局面后复用 `openReview` |
| `srs.js` | SRS 间隔复习（`gomoku_srs`）：`srsReview`（1→3→7 天）、`srsDueList`、`srsAdaptiveQueue`、`srsPuzzleDueCount`（今日复习按钮口径）；复盘练习 `srsUpsertDrill/srsDrills`（重放局面 + 推荐点） |
| `puzzle.js` / `puzzle_data.js` | 残局模式：東海連珠会「詰連珠」真题 100+ 道、九等难度、官方首手提示/杀点；首手对照 `solPts` 校验（走偏即拒绝并记错题），正确后纯前端 AI 续走，成五过关 |
| `editor.js` / `backup.js` | 研究室摆子复盘（禁手规则下黑棋三三 / 四四 / 长连点拦截、仅恰好五连判胜，复用 rules.forbiddenKind）；`labLoadFromReview/startSrsDrill` 重放复盘练习，命中推荐点写 SRS / 成长数据导出导入备份 |

### ui/ — UI 层
| 文件 | 职责 |
|---|---|
| `board_render.js` | Canvas 棋盘渲染（对局/复盘/学习共用）：`renderCanvas/drawStone/drawMark`、星空星点 `STAR_POINTS`、`bindResize` |
| `play_ui.js` | 对局界面：`renderGameUI/renderGameCanvas`、实时胜率刷新与渲染、星空背景初始化、`toast`、`bindGameUI`；AI 思考条 `#aiThinkBar` 的计时/阶段/搜索上限，取消按钮显隐由 `thinking` 驱动；移动端 `#mobileActionBar` 与 `#gamePanel` 底部抽屉（`openGamePanel/closeGamePanel`，复用桌面按钮处理器与设置节点，不复制表单） |
| `ui_core.js` | 复盘界面：`Review`、`openReview/renderReviewWith/loadAIReview/closeReview`、快照栏、胜率曲线图 `drawReviewChart` |
| `llm_status.js` | 状态灯（按难度分流：极限档经 `ProxyHealth` 显示代理就绪状态、5s 轮询；大模型档显示 Key/额度）、自动重连、难度分段同步 `updateDiffSeg`、`switchEngine`；本地档隐藏状态灯。主路径不展示引擎型号，具体引擎只在高级设置。 |
| `sound.js` | Web Audio 合成落子音效 `playStoneSound` |

### app/ — 入口
| 文件 | 职责 |
|---|---|
| `main.js` | 生命周期入口：**脚本末尾同步执行**（无 `DOMContentLoaded` 包裹，构建产物把 `<script>` 放在 `</body>` 前）；绑定各视图、`resetGame()`、合规初始化，并以 IIFE 注册代理心跳（`/hello` 失败每 5s 重试、15s `/health` 保活、`pagehide`/`beforeunload` 发一次 `/bye`） |

`template.html`（页面骨架 + `@@CSS@@/@@WORKER@@/@@MAIN@@` 三占位符）与 `styles.css` 位于 `src/` 根。

**响应式双形态**：>760px 对局页为棋盘 + 右栏设置，操作按钮在棋盘卡片底部；≤760px 棋盘独占一列，右栏 `#gamePanel` 固定在视口底部作为抽屉（`role=dialog`，打开时锁滚动、焦点陷阱、Esc/遮罩/完成关闭），`#mobileActionBar` 固定在拇指区提供主操作。两套形态共用同一批 DOM 与业务处理器，断点切换时 `matchMedia` 自动收起抽屉。

## 4. 四档 AI 与对局数据流

### AI 档位
| 档位 | 身份代码 | 实现 | 联网 |
|---|---|---|---|
| 陪练 | `easy` | Worker 本地浅搜（VCF/VCT + αβ + 棋型评估），会留机会 | 否 |
| 对手 | `hard` | Worker 本地深搜 4 层，会抓漏 | 否 |
| 大模型 | `dsp` | 玩家自配 OpenAI 兼容大模型，经代理 `/ask`；未配置时兜底本地算法 | 配置后是 |
| 极限 | `ultra` | 离线引擎长考（每手最多 300 秒，具体引擎在高级设置切换），经代理 `/ask_engine` | 否 |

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
   │     easy/hard → callAI("move")  → worker.aiMove
   │     dsp       → aiMoveDeepSeek  → 代理 /ask → 玩家配置的大模型服务
   │     ultra     → aiMoveEngine    → 代理 /ask_engine → 引擎子进程（每手最多 300 秒）
   │   （失败/超时 → 重试 → fallbackMove 兜底，不卡死）
   │   （玩家取消 → AbortSignal 中止 /ask 或 /ask_engine → 本手走 callAI("move") 本地兜底）
   │
   ├─ AI placeStone → doWinFlow
   │
   └─ endGame（五连/认输/满盘）→ saveGameRecord → 代理 /save_game（SQLite）
                              → 可弹复盘 openReview
```

### 复盘数据流
`openReview` → 逐手重建棋盘：本地 `analyzeGame`（Worker）或大模型 `/review`；
产出亮点/可优化点评、每手快照（`renderReviewBoard`）、胜率曲线图（`drawReviewChart`）。

### 我的棋谱数据流
`saveGameRecord` 终局写 `localStorage["gomoku_games"]`（最近 100 局）→
`renderReport` 末尾调 `renderGameLibrary` → 倒序列表 / 胜负 + 难度 + 执色组合筛选 →
`glSelect` 默认停末手，`glSetStep/glPlay` 用 `glBoardAt(moves, n)` 只重放前 n 手并 `renderCanvas`；
「导出 SGF」`glSgfForGame/glSgfCollection` 把筛选结果或勾选局写成 `GM[4]FF[4]SZ[15]` collection；
「管理」勾选后 `glDeleteChecked` 先 `confirm`，再按 id 写回本地记录（不碰 SQLite）；
「复盘本局」`loadPosition(history)` 重建 `Game` → `openReview` 复用现有 AI 分析；
收藏只改原记录的 `favorite`，回放与载入复盘均不写新战绩、不调度 AI。

### AI 对战数据流
`battleRun` → `battleRunOne` 批量时用 `battleOpeningFor(Battle.done)` 固定第 N 个中心首手（写入 `meta.opening`）→ 每手 `battleMoveAI` 按黑白 AI 身份分发（同 §scheduleAI 三路）→
记录胜率轨迹 → 终局 `battleSaveGame` 自动存档 → 刷新战报与 `/game_stats.by_prompt` A/B 卡。训练实验室再读 `/dataset_stats` 展示样本健康度、`by_trace_source` 分栏与 `by_trace_detail` 独立报表，按 `/export_games` 导出 JSONL/CSV，并可用 `trace_source=worker|line-eval|none` 只取一类样本；「本地自对弈 3 局」直接复用同一条批量通道，不新增搜索实现。批量模式跳过观看节奏以提速。

### 段位综合评级（progress.js）
报告页段位不再只按「累计局数 + 胜率」粗映射，而是逐局折算实力分（rating），由四个维度综合：
1. **对局数**：样本门控——不足 5 局只给「见习」，高段位有局数门槛（大师 ≥25、钻石 ≥15、铂金 ≥8）；
2. **胜负 / 胜率**：Elo 式更新，K 因子随局数下降（<20 局 K=32，<50 局 K=24，之后 16）；
3. **对手强度**：各档基准 Elo（陪练 800 / 对手 1400 / 大模型 2000 / 极限 2600），并按执子折算先手优势（执黑对手 −35、执白 +35，禁手减半）；
4. **走子质量**：用玩家每手前后的胜率变化衡量（成杀/进攻 Δ>0 加分，漏防/送杀大回撤扣分），作为 rating 的小幅微调（±120）。

段位阈值（rating 从高到低）：大师 ≥2050、钻石 ≥1800、铂金 ≥1550、黄金 ≥1350、白银 ≥1150、青铜 ≥950，其余黑铁。
五维雷达（开局/中盘/残局/防守/进攻）全部由真实对局聚合、确定性输出；样本不足时中性 50 并标「样本少」，不再使用随机分。

## 5. 代理架构（gomoku_llm_server.py）

单进程 `http.server`，主线程监听 8766；引擎用 `subprocess` 启动（`CREATE_NO_WINDOW`，无黑窗口）。

| 接口 | 方法 | 作用 |
|---|---|---|
| `/health?fast=1` | GET | 秒回服务/模型/Key 状态，含 `engines`（各引擎 exe 是否就位）与 `engine_warm`（默认引擎是否已完成握手+权重加载）；前端状态灯与 `ProxyHealth` 走此轻量探测 |
| `/health?probe=1` | GET | 向玩家配置的大模型服务做真实 API 探测（带缓存），返回 `api_ok` |
| `/hello` | POST | 前端心跳（页面在线计数）；首个页面接入时**后台懒预热默认引擎 rapfi**（只做 START/INFO 握手与 NNUE 权重加载、不走子），消除首手十几秒冷启动 |
| `/ask` | POST | 大模型走子（构建棋盘+提示词 → 玩家配置的 OpenAI 兼容服务 → 解析落点，带重试）；错误透传后端 `code`（429 额度耗尽=`quota_exhausted`、401=`invalid_key`），命中额度耗尽不退避、不白等 |
| `/review` | POST | 大模型复盘点评 |
| `/ask_engine` | POST | Gomocup 引擎走子（协议封装、坐标转换、禁手 `INFO rule`、崩溃/超时重建、单例缓存）；**规则盾 `shield_move` 只兜底「四/五」级必应局面**（己成五→堵五成→己活四→堵活四/冲四→己必杀对攻），对方仅能造活三的布局局面一律让位引擎，不短路强棋力 |
| `/save_game` `/list_games` `/get_game` | POST | SQLite 存档（去重 moves_hash）/列表（过滤 deleted）/读取 |
| `/verify_game` | POST | 空棋盘重放整局裁决（服务端二次判定胜负，防前端误判） |
| `/game_stats` | POST | 对局汇总统计 + 各黑白 AI 组合胜率排行 |
| `/dataset_stats` | POST | 训练样本概览：AI 样本总数/来源（dsp/engine/local/player）、平均手数、Worker 胜率轨迹完整率、line-eval 轨迹完整率、81 开局覆盖、按 `prompt_version` 分组；`by_trace_detail` 按 `worker/line-eval/none` 给出样本数、均手、完整率、去重开局数与黑白和棋分布 |
| `/export_games` | POST | 训练样本导出：`{format:"jsonl"\|"csv", source:"ai"\|"dsp"\|"engine"\|"local"\|"player", trace_source?:"any"\|"worker"\|"line-eval"\|"none", limit<=2000}` → `{count,by_trace_source,content,filename}`；JSONL 每行含 moves/win_probs/meta/trace_source，CSV 末列同名字段 |
| `/winprob` | POST | 服务端轻量胜率：`{moves:[[r,c]...], me?:1\|2}` → `{probs,count,source:"line-eval"}`；移植 `rules.js` 的 `evaluateFor/winProbRaw`，不是 Worker 深搜轨迹 |
| `/selfplay/start` | POST | 创建后台引擎自对弈任务：`{black_ai,white_ai,games<=81,timeout_ms,forbid,save_games?,trace?}`；只支持离线引擎，返回 `job` |
| `/selfplay/jobs` `/selfplay/job` `/selfplay/cancel` | POST | 任务列表 / 单任务进度 / 取消；任务持久化在 `selfplay_jobs`，页面关闭后继续跑，进程重启把残留 queued/running 标 failed |

后台自对弈的边界、数据流与验证见 [SELFPLAY_QUEUE.md](SELFPLAY_QUEUE.md)。`save_games=0`（默认）不写 `games`；`save_games=1` 时写库并附 line-eval 轨迹，`meta.win_probs_source="line-eval"` 与 Worker 轨迹区分，`/dataset_stats` 分栏统计，避免轻量轨迹抬高 Worker 轨迹完整率。

**资源治理**：页面接入即后台懒预热默认引擎（握手+权重，不走子），首手不再冷启动；页面全部关闭 **5 分钟**（`PAGE_BYE_GRACE=300`）后，代理终止所有引擎子进程并自行退出（心跳 90s 兜底），
但如果 `selfplay_jobs` 还有 queued/running 任务，本轮清理跳过，任务结束后再退出；
宽限期内重新打开页面秒连；启动时有**单实例检测**（端口已被健康代理占用则自动退出，避免重复进程）；
日志文件句柄复用并在 2MB 自动轮转。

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
| win_probs | 每手黑方胜率轨迹（与 moves 等长）；来源见 `meta.win_probs_source`（`line-eval` 为服务端轻量轨迹，缺省视为 Worker/历史） |
| meta / moves_hash / deleted | 附加信息 / 去重键 / 软标记（重复或污染） |

### 6.1 selfplay_jobs 表（P2-9）

| 字段 | 含义 |
|---|---|
| id / created_at / started_at / finished_at | 任务号与毫秒时间戳 |
| status | queued / running / done / failed / cancelled |
| black_ai / white_ai / games / timeout_ms / forbid | 任务参数 |
| done / total | 已完成局数 / 总局数 |
| result_json | 汇总统计 + 每局摘要（胜者/手数/开局/非法标记/game_id/duplicate/save_error） |
| error | 失败或取消原因 |
| options_json | `{"save_games":bool,"trace":"none"|"line"}`；旧 v1 表由 `db_init()` 自动 `ALTER TABLE` 补列 |

`db_init()` 启动时会把上一次进程遗留的 queued/running 任务标为 `failed`；`_guard` 检测到 active 任务时延迟代理自退出，任务结束后再走正常的页面关闭清理。默认不写 `games`；显式 `save_games=1` 时写库并附 line-eval 轨迹，详见 [SELFPLAY_QUEUE.md](SELFPLAY_QUEUE.md)。
