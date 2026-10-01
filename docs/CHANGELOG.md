# 迭代变更记录（CHANGELOG）

> 按时间倒序记录功能、算法、架构的每次变更与踩坑。架构现状见 [ARCHITECTURE.md](ARCHITECTURE.md)，开发流程见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 2026-09-29 · 代码去重 + 工程化收尾（评分优化轮）

- **消除三处镜像代码（根因：历史 ReferenceError 漂移）**：新增 `core/consts.js`（纯常量）+ `core/rules.js`（胜负检测/禁手/棋型评估/胜率映射/DIFF_CFG/totalStones 单点维护），由 `build.py` 同时注入主线程段与 Worker 段（`WORKER_PARTS = [consts, rules, worker]`）。`worker.js` 删除重复的常量/胜负/禁手/评估/DIFF_CFG（1278→1153 行）；`winprob.js`/`wincheck.js`/`forbidden.js`/`constants.js` 瘦身为空壳/职责单一；`ui_core.js` 删除与 consts.js 冲突的重复 `const LABELS`。
- **构建自检**：`build.py` 构建后断言关键符号（checkWinAt/isForbidden/evaluateFor/winProbRaw/PATTERNS/DIFF_CFG/LABELS）在主线程与 Worker 段各出现 1 次（同源注入，防漂移回归）。
- **测试加固**：新增 `tests/unit/rules.test.js`（11 项：胜负/禁手三三·四四·长连/活四评估/胜率/难度档）；`tests/helper.js` 的 `CORE_PARTS` 与 `ai_decision.test.js` 加载列表更新为新布局（consts+rules+worker）；`run_all.js` 纳入 rules.test.js。回归：前端 45/45、一致性 1230/0、代理 14/14 全过。
- **可移植性**：`五子棋.bat`/`run_tests.bat` 去掉硬编码 `C:\Users\lenovo\anaconda3\pythonw.exe`，改为 `pyw→pythonw→python→where /r 常见路径` 自动探测。
- **工程化**：新增 `README.md`（中英双语，架构图/AI 实现/测试/引擎致谢）、`LICENSE`(MIT)、`package.json`（build/check/test 脚本）；重写 `.gitignore`（引擎二进制/db/logs/密钥/临时目录）。
- **清理**：删 `build_tmp/`、`spec_tmp/`、`__pycache__/`；`_shots/`→`screenshots/`（README 引用）；父级 `jev-chat-windows/` 归档入 `_archive/`。`_backup/` 按 AGENTS.md 规则保留不动。

## 2026-09-28 · 对称数据增强工具（借鉴 AlphaZero get_equi_data）

- **新增 `scripts/enhance_games.py`**：读取 `gomoku_games.db` 有效对局（deleted=0），对每局应用 D4 对称群 8 种变换（恒等 / 旋转90°180°270° / 水平·垂直·主对角·副对角翻转），将样本量扩充约 8 倍，为「自我增强 AI」的训练 / 分析提供数据地基。纯标准库（sqlite3/json/argparse），零第三方依赖。
- **五连等价校验**：每局变换后用重建棋盘判五连，与库中 winner 必须一致，不一致即报错（保证变换实现正确）。
- **去重**：按变换后落子序列去重，同变换完全相同的局只留一份。
- **输出**：写 `games_enhanced` 表（src_id/transform/winner/forbid/moves/win_probs…）并可选导出 JSON。
- **验证**：188 有效局 × 8 → 去重后 **1500 唯一样本**，五连等价校验失败 **0**（变换实现正确）。
- 用法：`python scripts/enhance_games.py [--db path] [--out table|json|both]`

## 2026-09-28 · 修复等待面板逻辑 + 猜点描边增强

- **核心逻辑修复（show() 幂等）**：`WaitUI.show` 原先非幂等——`renderGameUI` 在 AI 思考期间一旦被重复触发（胜率刷新等），每次都会重置计时（`t0=Date.now()`）、重开棋谚轮播、并 `exitGuess(true)` 误清玩家已选的「猜下一手」。修法：`show()` 开头 `if(mask.classList.contains("on")) return`，仅首次进入初始化；`hide()` 补清 `Game._guess` 防残留。实测：AI 思考中反复 `renderGameUI` 后计时单调递增（0:02→0:06 不归零）、猜点 G9 保留、AI 落子后正常揭晓清空。
- **界面增强**：猜点模式（guessing）给棋盘四周加金色呼吸描边（`wbreath` 动画），明确提示「当前可点选猜点」。
- **验证**：浏览器实测幂等 + 描边 + 放弃等待全过；`node --check` OK；`python build.py` 重建 index.html（186062 bytes）。

## 2026-09-27 · 新增「终极」第四档 + 趣味化等待面板

- **终极档 ultra（data-diff=ultra）**：第四档难度，语义=不限时长、最大难度，**固定调用本地最强引擎 Rapfi 2025（rapfi25，0.43.01，Gomocup 2024/25/26 三连冠）**全力深度推演；不显示引擎子面板（引擎固定不可换）、不显示大模型状态行（非 LLM）；禁手仍随全局开关（rapfi25 支持 `INFO rule 4/0`）。
- **代理时间控制三处放开（终极档此前被悄悄截断的根因）**：
  1. `handle_ask_engine` 原把 timeout 硬 clamp 到 15000ms → 新增前端 `ultra` 标志，终极档放开（下限 60s），其余档保持 15s 安全上限；
  2. `_start` 原硬编码 `INFO timeout_match 180000`，Rapfi 时间管理按 match_space(≈21 手)分摊每手预算，导致大 timeout_turn 也提前停 → 改为 `timeout_turn*30+60000` 动态下发；
  3. `move` 原 `_read_until(90)` 固定 90s 上限 → 改为 `turn_time_ms/1000+30` 动态等待。
  另：大思考档（turn≥60s）发 `INFO threads 4` 吃满多核，其余档单线程降占用；INFO 后统一排空引擎即时回应（防 FIGRID 的 ERROR/UNKNOWN 污染着法读取）。
- **趣味等待面板 wait-mask（src/ui/wait_panel.js）**：AI 思考时覆盖棋盘——推演雷达 CSS 动画、16 条棋谚/冷知识每 4s 轮播、已等待 mm:ss 计时、点击空白星尘涟漪、「猜下一手」（露出棋盘点选，AI 落子后揭晓命中/偏差）、「放弃等待」（confirm 后 resetGame，旧 await 经 session 校验丢弃）。显隐由 renderGameUI 按 Game.thinking 统一驱动。
- **兜底修复**：ultra 引擎异常走本地 callAI 时，diff 映射 `(dsp|ultra)→hard`，避免 root:0/depth:0 空配置致 getCandidates limit=0、`scored[0]` 抛 TypeError。
- **实测**：终极档玩家天元后引擎长考 **110s** 返回 G9（多线程深度推演）；猜点命中、放弃等待正常重置；干净 reload console 零错误；回归前端 25/25、一致性 1230、代理 14 全过。

## 2026-09-26 · 系统性优化：架构 / 工程化 / 文档 / UI 四维收尾

- **架构**：`src/` 由扁平 15 模块重组为 `core / ai / features / ui / app` 五层（21 文件）；拆开五职责合一的 ai_callers、胜率/走子混杂的 winprob_light；修正文件命名错位（rules.js→ui/board_render.js 渲染、rules_utils.js→core/wincheck.js 胜负）；重写 build.py 分层加载。
- **工程化**：新增 tests/（helper + 25 个 node:test 单测 + Worker/主线程一致性 1230 项 + 代理 14 测试 + run_all 一键回归）、scripts/check_syntax.js、run_tests.bat；根目录脚本/备份/归档归位。
- **文档**：新增 docs/ARCHITECTURE.md、DEVELOPMENT.md；研究稿入 docs/research/；重写外层 INIT.md；同步 AGENTS.md。
- **UI/交互**：统一 `:focus-visible` 金色描边、`:active` 按下反馈、`prefers-reduced-motion` 降级；星位点由"亮白发光球"改为淡蓝微光小点（不再像白棋子）。
- **关键根因（反复出现的「检测大模型服务残留」）**：`.llm-status{display:flex}` 等组件自定义 display 压过浏览器对 `[hidden]` 属性默认的 `display:none`，导致 JS 已正确设置 `hidden=true`、属性读出来也是 true，但元素在视觉上仍显示。`.eng-sub[hidden]` 早前已单独补、`.llm-status` 漏掉。**根治**：全局加 `[hidden]{display:none!important}`。教训——核对显隐必须看 `getComputedStyle().display`（视觉真相），不能只信 `.hidden` 属性值。
- **回归**：前端 25/25、一致性 1230、代理 14 全过；浏览器三档（入门/大师/地狱）状态行与引擎子面板显隐正确、console 零错误。

## 2026-09-21 · 方案A完成：自研融合引擎 FusionEngine v1（代理已接入）

- **产物**：gomoku/fusion_engine.py（约500行，纯Python，无第三方依赖）
- **取其精华**：rapfi25（迭代加深αβ+置换表TT+算杀后加深+时间管理）｜Embryo（威胁延伸+ killer/history 启发+深VCF/VCT算杀）｜弈心2018（开局天元）｜本地（完整棋型检测+规则盾决策编排+禁手）
- **代理接入**：/ask_engine engine=fusion（延迟import避免循环引用；分支在ENGINE_SPECS检查之前）
- **前端接入**：AI对战实验室新增「融合·自研」（battle.js AI_OPTIONS.fus → engine=fusion）
- **实测**：vs rapfi25（2000ms/手，各执黑白2局）0:4，但白方抵抗从39手→67手（优化αβ深度5-6后）；融合引擎能长局对抗世界冠军级引擎，属本地Python搜索上限附近
- **踩坑修复**：①循环import（双向import→延迟import）②fusion分支在未知引擎检查后不可达→前移 ③_evaluate误调写盘函数清子→只读段扫描 ④VCF/VCT预算挤占αβ→kill_deadline 400ms受限 ⑤威胁延伸无界→限depth<=4且只延伸冲四 ⑥rapfi25 square4+avxvnni在2000ms内超时→回退square3+avx2 ⑦pythonw路径失效（E:\heima\python被清）→anaconda3 pythonw+修正bat绝对路径

## 2026-09-21 运行关闭自动清理（已完成 ✅）

> 需求：关闭五子棋运行后自动关闭所有程序（包括引擎、代理等），不留残留后台进程。

### 机制（代理生命周期自清理）
- 页面计数：页面打开 POST /hello（+1），关闭 pagehide/beforeunload POST /bye（-1，keepalive 保证发出）。
- 守护线程：页面全关后宽限 5s（刷新页面时新页 /hello 补上）→ 清理全部引擎进程 + 代理退出。
- 心跳兜底：页面定时 15s ping /health；有页面但 90s 无任何请求（页面崩溃/强制关闭）→ 同样自清理。
- 引擎清理：遍历 _engine_singletons 全部 _drop_engine（_kill = terminate → wait → taskkill 进程树）。
- 兜底：atexit + SIGTERM/SIGINT handler 清引擎。

### 验证（最小验证，2026-09-21）
- /hello pages=1、/bye pages=0；非空盘 /ask_engine 引擎真实启动返回应手 (6,7)。
- 页面全关 8s 后：代理进程退出、rapfi 引擎进程无残留（Get-Process 全查为空）。
- 代理恢复：pythonw 静默启动，/health OK（deepseek-v4-pro, key_ready）。

## 2026-09-21 架构重构 + 算杀升级（已完成）

> 目标：8.5 -> 9.5 分。用户拍板 A 方案（源码模块化 + 构建合并，交付物仍是单文件 index.html）。

### 架构重构（src/ 模块化 + build.py）
- index.html（单文件交付物）-> 源码拆到 src/（template.html + styles.css + ai_worker.js + 12 个主线程模块），build.py 一键合并回 index.html。
- template.html 只保留 @@CSS@@ / @@WORKER@@ / @@MAIN@@ 三个占位符（源码不得残留模板——历史事故：Worker 代码残留在模板导致构建产物重复两份）。
- 新增 AGENTS.md（开发纪律：改 src 再 build、禁改 _backup、验证姿势）。

### 算杀升级（棋力）
- 决策路径算杀：简版 vcfSearch(depth 8) -> 复用胜率模块成熟算杀 _wrVcfSearch（VCF 深度 24）+ _wrVctSearch（VCT 深度 12，活三+冲四组合杀，预算 8000），deadline 150ms，禁手过滤。
- 教训：自写简版 VCT（应手未查成五）自对弈 1:3 倒退，回滚后复用已验证 _wr 家族（12 局 9:3 无倒退）——算杀优先复用成熟实现。
- SGF 导出（exportSGF/buildSGF，按钮「导出SGF」）。

### 验证记录（2026-09-21）
- Worker/主线程 node --check 0；页面自检 shot.py consoleErrors=0；禁手 9/9；方案4 冒烟 22/22；12 局自对弈 9:3。

## AI 对战实验室（大模型 vs 弈心）+ SQLite 对局库 + 禁手开关（已完成 ✅）

> 功能：新增「AI 对战」视图——点击界面「开始对战」按钮后，黑方（大模型/弈心/本地）与白方自动对弈；每局双方落子序列 + 黑方胜率轨迹自动存入 SQLite 数据库（`gomoku_games.db`），战报侧栏实时列出最近对局，供后期分析/自我增强（含大模型提示词调优）。
> 2026-09-17 完成并验证：代理接口测试全过、e2e 完整对弈、浏览器真实点击「开始对战」跑满对局并自动存档、页面自检零错误。
> 2026-09-17 晚：新增**禁手开关**（人机 + AI 对战通用），三端（Worker/主线程/代理）镜像实现，数据库 games 表加 forbid 字段，AI 对战战报按黑白方区分胜负。

### 禁手功能（2026-09-17 晚，已完成 ✅）

#### 交付内容
1. **前端 index.html**：
   - 设置区新增「禁手规则」seg（`#forbidSeg`：无禁手/禁手·黑棋三三/四四/长连）→ `Game.forbid`
   - 主线程 `isForbidden(board,r,c)`（镜像 Worker）——onBoardClick 玩家执黑禁手校验、fallbackMove 黑棋禁手点过滤
   - Worker 新增 `isForbidden`/`hasFour`/`hasLiveThree` + `getCandidates(board,limit,me,forbid)`/`killerMove(...,forbid)` 黑棋禁手点过滤；`move` 消息带 `forbid`；开局库黑第 3/5 手若成禁手跳过
   - `aiMoveDeepSeek(moves,opts)`/`aiMoveEngine(moves,timeoutMs,opts)` 加 `opts.forbid`（默认取 `Game.forbid`）；`callAI("move",{...,forbid})` 本地兜底传禁手
   - `saveGameRecord` 加 forbid 字段；gameHint 文案禁手/自由规则动态
2. **AI 对战视图**：新增 `#battleForbidSeg` → `Battle.forbid`；`battleMoveAI` 三路（dsp/eng/local）传 forbid；**胜负统计改为按黑白方**：`Battle.stats={blackWin,whiteWin,draw}`，战报「黑方·{AI} N 胜 / 白方·{AI} N 胜」，列表项「黑胜/白胜/和棋 + ·禁」——两个都用弈心也能分清哪个赢
3. **代理 gomoku_llm_server.py**：
   - Python `is_forbidden`（镜像 JS，8 场景单测全过）+ `_has_four_pat`/`_has_live_three_pat`
   - `shield_move(moves, forbid)`：黑棋候选禁手点过滤（成五点除外——成五即胜不判禁）
   - `build_ask_prompt(moves, forbid)`：system 提示词追加禁手规则段
   - `handle_ask`：`forbid` 入参；黑棋禁手点拒绝重试；候选精算 picked 也校验
   - `GomokuEngine.__init__(..., rule)` + `_start` 发 `RULE RENJU` / `RULE FREESTYLE`（引擎不确认则降级为后端校验）；`get_engine(turn_time_ms, engine_name, rule)` 缓存键含 rule（禁手切换自动重启引擎）
   - `handle_ask_engine`：forbid → rule；引擎返回黑棋禁手点 → EngineError 拒绝
   - 数据库：games 表加 `forbid INTEGER DEFAULT 0`（旧库 ALTER 自动补列），save/list/get 全链路带 forbid
4. **两个 `五子棋.bat`**：无需改动（代理端口 8766 已同步）

### 验证记录
- Python 禁手单测 8/8（空盘/单子/三三/双四/四三合法/长连/补足成五合法）
- JS Worker 禁手单测 7/7（node vm，同一批场景）
- 代理 API 级：rapfi forbid=0/1（RULE renju/freestyle 正确传递、落点合法）、figrid forbid=1、dsp forbid=0/1（规则盾+禁手点重试）、存档 forbid=1 + winner 保留 + list 含 forbid 字段
- **浏览器 e2e**：黑·本地 vs 白·弈心，禁手开启 → 26 手弈心(白)胜，存档 id=10（forbid=1, winner=2），黑棋 13 手逐手零禁手违规；无禁手对照局 id=11（forbid=0, winner=2）；战报「黑方·本地0 胜 / 白方·弈心1 胜」
- 同 AI 黑白方区分：id=8（eng vs eng, forbid=0, winner=1 黑胜）
- 前端 node --check 0；shot.py 自检 consoleErrors=0

### 关键坑（已修复）
- **Worker isForbidden 误用 `Game.board`**：Worker 无 Game 对象，运行时报 ReferenceError（单测抓出）→ 改为 `board[r][c]`。教训：Worker 段代码不能引用主线程全局，提取单测必须真跑
- **RULE 协议**：Gomocup 标准 `RULE RENJU`/`RULE FREESTYLE`；Rapfi 支持（响应 OK），FIGRID 不确认 RULE（日志降级，后端 is_forbidden 兜底拒绝禁手点）
- **引擎单例缓存**：`get_engine` 缓存键必须含 rule，否则禁手/自由切换不重启引擎、RULE 不重发
- **`CREATE TABLE IF NOT EXISTS` 不补列**：旧库加 forbid 需 `PRAGMA table_info` 检查 + `ALTER TABLE ADD COLUMN`

## 修复：rapfi 返回非正确落点被底层判负（根因：规则命令发错）
- **现象**：禁手模式下 rapfi25 偶发返回黑棋禁手点 -> 代理拒绝 -> 前端重试 1 次后仍判负（一次失误=整局输）。
- **根因（实测确认）**：代理启动时发的是 RULE RENJU/FREESTYLE 命令，但 Gomocup 协议规则通过 INFO rule <bitmask> 传递（4=renju、0=freestyle）。rapfi25 对 RULE 回 Unknown command，引擎实际一直按自由规则思考，黑棋禁手下会走出禁手点。
- **证据**：三三禁手局面（黑下(7,7)成双活三=禁手）实测：修复前 rapfi25 返回 (7,7)；INFO rule 4 后引擎加载 renju_bs15_black/white.bin.lz4 专用权重并返回 (6,6) 避开禁手。
- **修复**：
  1. gomoku_llm_server.py _start：RULE 命令改为 INFO rule 4/0（Gomocup 标准），INFO 不期待响应，短读防污染后续；
  2. move() 增加已占位校验：引擎返回落在已有棋子的点视为非法落点（重建重试）；
  3. 保留后端 is_forbidden 兜底作最后防线（对协议层拒绝 renju 的 FIGRID 仍会拒绝并提示降级）。
- **验证（代理重启后）**：rapfi25/rapfi/yixin18 禁手模式同局面全部避开三三禁手点 ✓；无禁手模式正常下 (7,7) ✓；figrid 不支持 renju（引擎协议层限制，AI 对战选项无 figrid，不影响）。

## 修复：开局后仍可修改模式/引擎（engSub 锁定 CSS 缺失）
- **根因**：离线引擎选择容器 engSub 的 class 是 eng-sub，锁定 CSS 只写了 .seg.locked，引擎档在开局后从未真正禁用；其余 seg 虽受 pointer-events 保护，点击监听也无锁定检查（防 CSS 失效的兜底缺失）。
- **修复（index.html）**：
  1. CSS 补 .eng-sub.locked（与 .seg.locked 一致的 pointer-events:none+降透明）；
  2. 全部 10 处 seg 点击监听（forbidSeg/modeSeg/sideSeg/diffSeg + battleBlackSeg/battleWhiteSeg/battleForbidSeg/battleTimeSeg/battleNumSeg + engSub 事件委托）加 locked 检查，双保险。
- **验证**：node --check 主线程 JS 段通过；CSS 选择器与监听器静态核对通过。浏览器 Ctrl+F5 生效。

## 2026-09-18 全量测试完成
- Phase1 47/47 PASS；Phase2 无禁手 25 组合、禁手 6 组合、大模型 3 组合全部 PASS
- 修复确认：rapfi 禁手 INFO rule 4/0、engSub 锁定、对局中设置锁定
- 观察项：yixin18 引擎慢（快档不生效，每手 2-4s）、大模型标准档偶发超时判负（建议 5s/15s 档）、无禁手黑先手大优、本地算法弱于引擎
- 详细报告见 TEST_REPORT.md

## 2026-09-21 方案4改造（设置切换放开 + 开局需点开始）
- 玩家对弈新增「开始对局」按钮：未开始落子被拦截并提示，点开始后才可落子/触发AI
- 取消全部锁定机制（删 setGameSegLocked/setBattleSegLocked/锁定防御）
- 进行中切换设置（模式/执色/难度/禁手/引擎）→ confirm 弹窗「作废当前对局」→ 确认后应用并重开
- AI 对战运行中切换（黑白AI/禁手/时间/局数）→ confirm 弹窗「停止当前对战」→ 确认后停止并应用，已完局保留
- 冒烟测试：主流程 22/22 PASS + AI先手补充 3/3 PASS，0 JS 错误

## 2026-09-21 由易到难升级 L1-L5
- L1 大模型降级：aiMoveDeepSeek 失败重试1次；AI对战 dsp 异常→本地算法兜底不再判负
- L2 慢引擎提示：yixin18 思考中提示「每手约2-4秒」；大模型提示「约5-30秒」
- L3 思考提示并入 L2
- L4 架构决策：保持单文件（Blob 内联 Worker 是 file:// 唯一稳妥方案），不拆文件
- L5 本地算法增强：minimax 加杀手着法+历史启发（β剪枝记录），本地大师 depth 3→4
- 自对弈验证：新版3:1旧版（新版后手首次赢旧版先手）；全量回归 22/22 PASS

## 2026-09-21 功能+算法升级（搜索学习驱动）
- 禁手bug修复：Worker 主搜索路径(aiMove+minimax)黑棋排除三三/四四/长连点（此前只有主线程 fallbackMove 兜底，本地AI执黑会下禁手点）
- VCF算杀：连续冲四深搜8层（Gomocup算杀思路），禁手下黑棋VCF点同步滤禁手；自对弈新版4:0旧版（升级前3:1）
- 引擎胜率排行：AI对战战报区新增全部组合聚合排行（局数/黑胜率/禁手局数），修复当前组合无对局时排行不渲染的bug
- 回归：禁手合法性9/9、自对弈4:0、方案4冒烟22/22 PASS