# 死代码盘点报告（P2i，只读盘点）

- 盘点日期：2026-12-02
- 盘点范围：`开发\src\`（core/ai/features/ui/app/api 五层）、`开发\tests\`、`开发\scripts\`、`开发\src\template.html`、`开发\gomoku_llm_server.py`、根目录脚本/配置/文档引用。
- **本次盘点未修改/删除/移动任何源文件，未 commit/push，未操作桌面或截图。**
- **2026-12-03 结构整理注**：`规划文档/` 已迁至 `docs/planning/`，`collect_human_games.py` 与 `tune_output.txt` / `tune_v2.txt` 已迁至 `scripts/archive/`；下表路径保留盘点时原貌，仅作历史对照。
- 检索口径：除特别说明外，符号检索命令在 `开发\` 目录下执行，搜索范围 `src tests scripts src/template.html`；`index.html` / `index.min.html` 是构建产物，不计入引用统计。
- 静态检索的已知边界：
  - 顶层声明以行首 `function / const / let / var` 为准；逗号并列声明的第二个变量未逐一展开（均为文件内部 worker 状态变量）。
  - 动态调用已人工复核：`template.html` 无内联 `onclick`；事件绑定全部走 JS `addEventListener`；`typeof xxx === "function"` 防护式调用清单见 §B.8；Worker `onmessage` 按 `type` 字符串分发（`move / winprob / analyze / puzzlekill`），已逐条核对处理器可达。
  - 数据兼容相关（旧 localStorage 键迁移、旧残局/备份格式）默认保留，未列入删除候选。

## 1. 概览表

| 分类 | 条数 | 说明 |
|---|---:|---|
| 表 A 建议删除（零引用 + 无运行时路径 + 无兼容职责） | **15** | 15 个孤立顶层函数（残局 / 音效 / 收藏 / SRS / What-if / 编辑器残留） |
| 表 B 保留待定 | **9 组** | 含 3 个 ROADMAP 未拍板脚手架（`store.js` 状态层、`api.js` 契约层、`AI/ENGINE_REGISTRY` 注册表）、1 个 Worker 离线辅助、1 个兼容空壳、1 组 42 个零使用 CSS 类、1 个 legacy 引擎脚本、1 组根目录一次性排查脚本、1 组存活动态调用复核清单、1 组文档失效引用 |
| 表 C 重复/冗余文件对比 | **3 组 + 2 项说明** | `consts.js` vs `constants.js`；`check_syntax` 三份；`.bak` 三份及根目录两份备份 |
| 表 D 可再生杂物 | 见 §D | 日志 / 构建缓存 / 截图 / 打包产物 / `__pycache__` / 本地数据与离线生成物（只统计，不删除） |

> 结论先行：当前运行时不可达、且全仓零引用的整文件候选有 3 个——`core/store.js`（ROADMAP 1.2 状态层脚手架）、`api/api.js`（ROADMAP 1.3 契约层脚手架）、`core/ai_registry.js` 内两张未被读取的注册表（ROADMAP 1.5），均因「路线未拍板」列入表 B；`core/constants.js` **并非** `consts.js` 的重复死文件——两者都被 `build.py` 加载，符号不重名、职责不同（详见 §C.1）。

---

## 2. 表 A — 建议删除（零引用 + 无运行时路径 + 无兼容职责）

> 每条均可按「证据命令」在 `开发\` 目录复现；命中数为除定义处以外的检索结果。风险评级：低 = 删除不影响对弈/复盘/学习/对战/残局/续盘/定式/SRS/模型配置任何现有路径。

### A.1 孤立函数（15 个）

| # | 对象（文件:行） | 类型 | 证据命令（在 `开发\` 下执行） | 命中摘要 | 影响面 / 风险 |
|---:|---|---|---|---|---|
| 1 | `getAIOption(id)` — `src/core/ai_registry.js:66` | 顶层函数 | `rg -n "\bgetAIOption\b" src tests scripts src/template.html` | 仅定义处 1 处；src 其他文件 / tests / scripts / template 0 命中 | 低。注册表查询辅助，无调用方 |
| 2 | `getEngineLabel(engineId)` — `src/core/ai_registry.js:70` | 顶层函数 | `rg -n "\bgetEngineLabel\b" src tests scripts src/template.html` | 仅定义处 1 处；其余范围 0 命中 | 低。同上 |
| 3 | `playWinSound()` — `src/ui/sound.js:37` | 顶层函数 | `rg -n "\bplayWinSound\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方。同文件 `playStoneSound()` 在 `features/game.js:328` 被调用，属于活路径 | 低。胜利音效未接线；如恢复胜利/失败/提示音效需重新挂接 |
| 4 | `playLoseSound()` — `src/ui/sound.js:58` | 顶层函数 | `rg -n "\bplayLoseSound\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方 | 低 |
| 5 | `playHintSound()` — `src/ui/sound.js:79` | 顶层函数 | `rg -n "\bplayHintSound\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方 | 低 |
| 6 | `_pzGetCurrentLevel()` — `src/features/puzzle.js:73` | 顶层函数 | `rg -n "\b_pzGetCurrentLevel\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方 | 低。闯关进度读取辅助 |
| 7 | `toggleWrongOnly()` — `src/features/puzzle.js:90` | 顶层函数 | `rg -n "\btoggleWrongOnly\b" src tests scripts src/template.html` | 仅定义处 1 处；对应按钮 `#pzWrongOnlyBtn` 在 `bindPuzzleUI()`（puzzle.js:639–649）未绑定 click，`template.html:467` 按钮为静态残留 | 低。错题过滤开关当前无入口 |
| 8 | `_pzIsWrong(p)` — `src/features/puzzle.js:109` | 顶层函数 | `rg -n "\b_pzIsWrong\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方（错题读取走 `_pzLoadWrong()`，另有他用路径） | 低 |
| 9 | `_animateStonePlace(canvas,r,c,color)` — `src/features/puzzle.js:358` | 顶层函数 | `rg -n "\b_animateStonePlace\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方。配套 CSS `.pz-stone-anim`（styles.css:1066）也仅被本函数引用，随函数一并成为残留（见 §B.7） | 低。旧题面落子弹跳动画 |
| 10 | `_animateWinFlash(canvas)` — `src/features/puzzle.js:377` | 顶层函数 | `rg -n "\b_animateWinFlash\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方。配套 CSS `.pz-win-flash`（styles.css:1078）同上 | 低。旧获胜闪光动画 |
| 11 | `showSolution()` — `src/features/puzzle.js:582` | 顶层函数 | `rg -n "\bshowSolution\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方（提示按钮 `#pzHintBtn` 只置 `Puzzle.hinted`，不走本函数） | 低。旧「显示参考答案」流程 |
| 12 | `_saveCustomPuzzles(list)` — `src/features/editor.js:37` | 顶层函数 | `rg -n "\b_saveCustomPuzzles\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方。配对的 `_loadCustomPuzzles()`（editor.js:31）仍被 `features/puzzle.js:156` 以 `typeof` 防护调用，属活路径，**不要误删** | 低。自定义残局题的写盘函数无入口 |
| 13 | `exportFavorites()` — `src/features/game.js:540` | 顶层函数 | `rg -n "\bexportFavorites\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方。`toggleFavorite()`（game.js:528）另有收藏开关路径，未被本函数引用 | 低。旧「导出收藏棋谱」按钮流程 |
| 14 | `srsLabelOf(id)` — `src/features/srs.js:280` | 顶层函数 | `rg -n "\bsrsLabelOf\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方 | 低。SRS 题目标题辅助 |
| 15 | `whatifActive()` — `src/features/whatif.js:27` | 顶层函数 | `rg -n "\bwhatifActive\b" src tests scripts src/template.html` | 仅定义处 1 处；0 调用方（外部判定直接读 `WhatIf.active`） | 低。What-if 状态查询辅助 |

### A.3 复核注意

- 以上函数在 `tests/unit/*`、`tests/e2e/e2e.js`、`scripts/verify_*.js` 中均未以 mock 名或字符串名出现；不存在 `window.<name>` 暴露（已全局检索 `window.` 赋值，存活清单见 §B.8）。
- 删除前建议先跑 `node scripts/check_syntax.js` 与 `node tests/run_all.js` 基线；删除后回归一遍残局 / 对局 / 学习三页。

---

## 3. 表 B — 保留待定（证据不足或存在运行时/兼容/预留歧义）

### B.1 `src/core/store.js`（整文件：`Store` + `AppStore`，ROADMAP 1.2 未拍板脚手架）

| 项 | 内容 |
|---|---|
| 对象 | `src/core/store.js`（119 行 / 3,459B）：`const Store = {...}`（订阅式状态管理，line 4）、`const AppStore = {...}`（line 89） |
| 类型 | 未被构建加载的整文件模块；ROADMAP 阶段 1.2 脚手架 |
| 证据命令 | `rg -n "\bStore\b|\bAppStore\b" src tests scripts src/template.html` |
| 命中摘要 | `Store` / `AppStore` 仅在 `store.js` 内部出现；`src` 其他文件、`tests`、`scripts`、`template.html` **0 命中**；`build.py` 的 `MAIN_PARTS` / `WORKER_PARTS` 均未列入 `core/store.js`（已逐行核对 build.py 第 24–63 行） |
| 不确定点 | `docs/ROADMAP.md:107`（1.2 状态层）与 `docs/ROADMAP.md:272` 明确记载：Store 状态层属「阶段 1 余项，**未做**，等 D1 确认是否继续」。它不是历史功能残留，而是未完工的预留脚手架；D1 拍板放弃前不宜删除 |
| 建议 | 保留待定；若 D1 确认不再做统一状态层，可整文件移除 |

### B.2 `src/api/api.js`（整文件：`API` 契约层对象，ROADMAP 1.3 未拍板脚手架）

| 项 | 内容 |
|---|---|
| 类型 | 未被任何模块调用的整文件抽象层；ROADMAP 阶段 1.3 脚手架 |
| 证据命令 | `rg -n "\bAPI\b" src tests scripts src/template.html`；`rg -n "API\.(askMove\|askEngine\|review\|saveGame\|listGames\|verifyGame\|stats)" src` |
| 命中摘要 | `const API = {...}`（api.js:11）方法：`askMove / askEngine / review / saveGame / listGames / verifyGame / stats / health / _fetch`；src 内无 `API.xxx` 调用，tests / scripts / template 0 命中。当前后端调用走 `ai/remote_move.js`、`ai/proxy_health.js`、`features/game.js` 的 `saveGameRemote/verifyGameRemote` 等独立 fetch 路径 |
| 不确定点 | `docs/ROADMAP.md:272` 把 `src/api/` 契约层列为 1.3 未做项；该层内部引用 `ProxyHealth`、`Game`、`toast`，是为主线程设计的统一契约层。整文件移除属架构决策，需人工确认 `remote_move.js` / `battle.js` 不计划回迁到该层 |
| 建议 | 保留待定；确认后可整文件从 `build.py:36` 的 `MAIN_PARTS` 移除 |

### B.3 `AI_REGISTRY` / `ENGINE_REGISTRY` 注册表常量（`src/core/ai_registry.js:7 / :55`，ROADMAP 1.5 未拍板脚手架）

| 项 | 内容 |
|---|---|
| 类型 | 顶层常量数组（配置表）；ROADMAP 阶段 1.5 脚手架 |
| 证据命令 | `rg -n "\bAI_REGISTRY\b|\bENGINE_REGISTRY\b" src tests scripts src/template.html` |
| 命中摘要 | 除 `ai_registry.js` 内部定义与 `scripts/check_syntax.js:34` 注释提及 `AI_REGISTRY` 外，src 其他文件 / tests / scripts 运行路径 **0 读取**；`build.py:28` 注释把该文件标注为「AI_REGISTRY + ENGINE_REGISTRY」单点化产物 |
| 不确定点 | `docs/ROADMAP.md:272` 把 AI_REGISTRY 列为 1.5 未做项；表内档位 / 引擎信息可能是为后续 UI 动态渲染预留，当前实际档位来源是 `rules.js` 的 `DIFF_CFG`。删除前需确认没有计划中的「注册表驱动渲染」改动 |
| 建议 | 暂留；若确认后续不再从注册表派生 UI，可连同 §A.1 表第 1/2 项的两个查询函数一并清理 |

### B.4 `puzzleSolutions(board, side, budgetMs)` — `src/ai/worker.js:1431`

| 项 | 内容 |
|---|---|
| 类型 | Worker 内离线辅助函数 |
| 证据命令 | `rg -n "\bpuzzleSolutions\b" src tests scripts src/template.html` |
| 命中摘要 | 仅定义处 1 处；`onmessage` 分发（worker.js:1448–1474）未调用它；`scripts/gen_puzzles.js` 等生成器加载 worker 源码到 vm 但调用的是各自内部函数，未引用本函数 |
| 不确定点 | 注释明示「题库生成用，离线 Node 也可调」，属离线工具性质；虽当前脚本未用，但可能被人工离线调试时直接求值 |
| 建议 | 保留待定；若确认题库生成已完全改用 `gen_puzzles*.js` 自身逻辑，可清理 |

### B.5 `_startContinueGame(r, c)` — `src/features/puzzle.js:452`

| 项 | 内容 |
|---|---|
| 类型 | 兼容空壳函数（函数体为空） |
| 证据命令 | `rg -n "\b_startContinueGame\b" src tests scripts src/template.html` |
| 命中摘要 | 仅定义处 1 处；源码注释写明「此函数不再使用，保留向后兼容；现在默认就是继续下棋模式」 |
| 不确定点 | 属显式保留的兼容占位；按「兼容职责默认保留」口径不进表 A |
| 建议 | 保留；下一轮重构残局模块时可与旧动画函数一并评估 |

### B.6 根目录一次性排查脚本：`check_index.js` / `check_syntax.js` / `check_syntax2.js`

| 项 | 内容 |
|---|---|
| 位置 | `开发\check_index.js`（779B）、`开发\check_syntax.js`（237B）、`开发\check_syntax2.js`（590B） |
| 引用核对 | `build.py`、`run_tests.bat`、`package.json`、`release.bat` 均未引用；全仓 grep 仅命中 `.gitignore:53–55` 的排除规则与历史注释。正式门禁是 `scripts/check_syntax.js`（被 `package.json:13`、`AGENTS.md:42`、`README.md:137,173`、`release.bat:37`、`INIT.md:109` 引用） |
| 不确定点 | 三者均为一次性语法排查脚本，`.gitignore` 已显式排除入库；删除不影响产物与测试链路，但属磁盘杂物而非源码死代码 |
| 建议 | 可删（低风险）；归入 §D 杂物处理，不进表 A |

### B.7 零使用 CSS 类（42 个，`src/styles.css`）

| 项 | 内容 |
|---|---|
| 方法 | 解析 `styles.css` 全部 `.class` 选择器（去重 329 个），逐个在 `src/**/*.js` 与 `template.html` 检索；零命中列入下表。动态拼接已排查：JS 中仅发现 `cat-${g}` / `cat-${lesson.cat}` 前缀拼接（`features/learn.js:23,72`），下表类名均不匹配该前缀；其余 `classList.add/toggle/remove` 与 `className=` 均为字面量 |
| 检索命令（示例） | `rg -n "\bblind-card\b" src src/template.html` |
| 不确定点 | 这些类对应被移除的旧 UI（旧盲棋面板、旧 A/B 进度条、旧名局列表、旧战绩页区块、旧残局按钮等）；字面零引用，但若旧 UI 计划回归则会复用。删除前建议按分组确认 |

**零使用类清单（42 个）：**

| 分组 | 类名 |
|---|---|
| 旧 A/B 测试进度/统计 | `ab-bar`、`ab-bar-a`、`ab-bar-b`、`ab-progress`、`ab-result`、`ab-stats` |
| 旧盲棋面板 | `blind-card`、`blind-feedback`、`blind-hint`、`blind-on`、`blind-row` |
| 通用/其它旧布局 | `box-narrow-500`、`daily-canvas`、`has-wrong`、`hl`、`info-row`、`info-rows`、`lab-code`、`lab-input`、`lv-desc`、`lv-num`、`pz-btn-wrong`、`pz-stats`、`stats-sep`、`stats-summary`、`tz-info`、`tz-level`、`tz-levels` |
| DSP 配置旧状态样式 | `dsp-err`、`dsp-ok`、`dsp-warn` |
| 旧名局回放列表 | `famous-author`、`famous-desc`、`famous-item`、`famous-title` |
| 旧战绩/段位页区块 | `pr-ach`、`pr-ach-item`、`pr-empty`、`pr-rank`、`pr-stats`、`pr-top`、`pr-winrate` |

> 备注：`.pz-stone-anim`、`.pz-win-flash` **不在**上表——它们被 §A.1 表第 9/10 项的孤立函数引用；若那两个函数删除，这两个类随之成为残留，可二次清理。

### B.8 已复核的动态/防护式调用入口（避免误判为死代码，存活清单）

下列符号在源码中通过 `typeof xxx === "function"` 防护、`window.` 暴露或事件委托调用，已确认存在调用方，**不得列入删除**：

- `window.openSettings` / `window.closeSettings`（`ui/settings.js:214–215`），在 `ui/play_ui.js:285–290` 经 `typeof` 防护调用。
- `window.BOARD_THEME`、`window.Lab`（`ui/play_ui.js:233,241`）。
- 防护式函数：`whatifStart`、`whatifRefresh`、`renderGameCanvas`、`renderBattle`、`renderLesson`、`Lab.render`、`showToast`、`openDaily`、`submitDaily`、`Review`、`toast`、`callAI`、`playStoneSound`、`_loadCustomPuzzles`、`srsReview`、`srsAllPuzzles`、`srsPuzzleTags`、`openSettings`、`closeSettings`。
- Worker 分发类型：`move`、`winprob`、`analyze`、`puzzlekill`（`ai/worker.js:1448–1474`），对应处理器 `aiMove`、`wrHandleWinProb`、`analyzeGame`、`puzzleProbe` 均可达。

### B.9 其他保留待定项

| 对象 | 说明 |
|---|---|
| `scripts/fusion_engine_v1.py`（18,985B，2026-09-21） | 文档（`docs/ARCHITECTURE.md:41`、`docs/ENGINE_NATIVE.md:14`、`docs/CHANGELOG.md:772`）明确记载：旧自研引擎，仅留作棋力回归对照，运行时不再使用。被 `gomoku_llm_server.py` 导入的是 `fusion_engine.py`（薄 shim → `fusionlib/`）。是否删除取决于是否还需要 v1 对照基线 |
| `scripts/test2.py` / `scripts/test_puzzle_gen.py` | 两个一次性探针脚本，硬编码旧路径 `<repo-root>\gomoku\scripts`（仓库已迁到 `开发\`），无任何脚本/测试导入；属开发杂物，不进源码删除清单 |

---

## 4. 表 C — 重复 / 冗余文件对比

### C.1 `core/consts.js` vs `core/constants.js`（重点核实项）

| 维度 | `src/core/consts.js` | `src/core/constants.js` |
|---|---|---|
| 行数 / 体积 | 13 行 / 717B | 14 行 / 889B |
| 加载方 | `build.py` `MAIN_PARTS[0]` **且** `WORKER_PARTS[0]`（主线程与 Worker 同源注入） | `build.py` `MAIN_PARTS[1]`（仅主线程段） |
| 导出符号 | `SIZE`、`EMPTY`、`BLACK`、`WHITE`、`DIRS`、`inBoard`、`oppOf`、`LABELS` | `$`（getElementById）、`colorName`、`UIC`（Canvas 通用绘制色） |
| 符号重名冲突 | 无（两侧符号集合不相交） | 同左 |
| 引用核对 | `rules.js` / `worker.js` / 各主线程模块大量使用其常量 | `$` 全仓高频使用；`colorName` 在 `ui/play_ui.js:16,23,33,35,470` 调用；`UIC` 在 `ui/ui_core.js`、`features/editor.js`、`features/learn.js` 等模块使用 |
| 结论 | **不是重复死文件**。历史上纯常量确实从 `constants.js` 抽到了 `consts.js`（constants.js 头注释有记载），现存 `constants.js` 只保留 UI 工具，两者职责分离、均被构建加载。`constants.js` 无需删除 |

补充：`src/core/store.js`（119 行 / 3,459B）未列入上表——它是第三个 core 文件，**不在任何加载清单**，属 ROADMAP 1.2 未拍板脚手架，详见 §B.1。

### C.2 `check_syntax` 三份（根目录两份 + `scripts/` 一份）

| 文件 | 体积 | 内容 | 被谁引用 | 结论 |
|---|---:|---|---|---|
| `scripts/check_syntax.js` | 2,560B | 正式门禁：遍历 `src/**/*.js` 跑 `node --check`，再按 `build.py` 注入顺序把主线程 / Worker 模块各自拼接做 `vm.Script` 同作用域编译，抓跨文件重复声明 | `package.json:13` `check`；`AGENTS.md:42`；`README.md:137,173`；`release.bat:37`；`INIT.md:109`；`docs/DEVELOPMENT.md:24` 等 | **保留（活门禁）** |
| `check_syntax.js`（根目录） | 237B | 一次性：仅 `new Function` 编译 `src/features/puzzle.js` 单文件 | 无；`.gitignore:54` 已排除 | 一次性杂物，见 §B.6 |
| `check_syntax2.js`（根目录） | 590B | 一次性：从 `index.html` 提取主线程 `<script>` 做 `new Function` 编译 | 无；`.gitignore:55` 已排除 | 一次性杂物，见 §B.6 |
| `check_index.js`（根目录，附带） | 779B | 一次性：与 `check_syntax2.js` 几乎同源，从 `index.html` 提取脚本编译并打印错误行上下文 | 无；`.gitignore:53` 已排除 | 一次性杂物，见 §B.6 |

### C.3 `.bak` 备份文件 diff 摘要

检索核对：`build.py` 只读 `MAIN_PARTS/WORKER_PARTS/template.html/styles.css`；`scripts/check_syntax.js` 遍历条件为 `e.name.endsWith(".js")`，`.js.20261105.bak` 不匹配；`check_docs.js` 按固定文件名读取；全仓 grep `.bak` 无任何脚本/构建/配置读取它们。`.bak` 在父级 `.gitignore` 的 `*.bak` 规则下被忽略，未纳入 git 跟踪。

| 备份文件 | 体积 / 修改时间 | 与现行文件对比 | 结论 |
|---|---|---|---|
| `src/ai/worker.js.20261105.bak` | 64,852B / 2026-10-07 13:16 | 现行 `worker.js` 68,347B / 1,456 行；bak 1,402 行；SHA256 不一致，bak 为旧快照（缺后续胜率稳定性 / 定式 / VCF·VCT 调整） | 旧备份，可再生；非源码 |
| `src/core/rules.js.20261105.bak` | 11,147B / 2026-10-10 21:34 | 现行 `rules.js` 11,147B / 254 行；**SHA256 完全一致**（字节级重复） | 冗余备份，可安全清理 |
| `src/ui/play_ui.js.20261105.bak` | 20,462B / 2026-10-14 18:25 | 现行 `play_ui.js` 24,467B / 474 行；bak 397 行；SHA256 不一致，bak 为旧快照 | 旧备份，可再生；非源码 |
| `styles.css.bak`（根目录） | 59,625B / 2026-11-04 11:28 | 现行 `styles.css` 68,408B / 1,214 行；旧快照 | 旧备份，可再生 |
| `五子棋.bat.bak`（根目录） | 2,414B / 2026-10-02 21:25 | 现行 `五子棋.bat` 3,059B / 2026-11-02；旧快照 | 旧备份，可再生 |

### C.4 Python 侧重复情况

- `gomoku_llm_server.py` 顶层 `def / class / 常量` 逐一在文件内回检：**未发现定义后零引用的顶层符号**；HTTP 路由按字符串分发（`/ask`、`/ask_engine`、`/review`、`/save_game`、`/list_games`、`/verify_game`、`/game_stats`、`/health`、`/config`、`/config_test`、`/hello`、`/verify_game` 等），线程 / `atexit` / 单实例注册均属运行时路径，已计入存活。
- 被外部导入核对：`tests/test_llm_server.py:11` `import gomoku_llm_server as server`；`scripts/fusion_engine_v1.py:29` 从代理导入常量；`scripts/fusion_engine.py` 被代理 `from fusion_engine import fusion_move` 延迟导入。
- 明显重复/近重复脚本：`fusion_engine.py`（shim，活）vs `fusion_engine_v1.py`（legacy，见 §B.9）；`test2.py` 与 `test_puzzle_gen.py` 为近重复一次性探针（见 §B.9）。其余 `scripts/*.py` 为独立工具，未发现与主脚本重复的死代码。

---

## 5. 表 D — 可再生杂物统计（只统计，不删除）

> 体积为磁盘占用；「gitignore」列指父级仓库根 `.gitignore`（`<repo-root>\.gitignore`）与 `开发\.gitignore` 的覆盖情况。删除前确认无未保存的手工改动。

### D.1 目录类杂物

| 路径（相对 `开发\`） | 文件数 | 体积（字节 / 约） | 最近修改时间 | gitignore | 说明 |
|---|---:|---:|---|---|---|
| `logs/` | 14 | 2,501,953 / 2.39 MiB | 2026-12-02 20:12:02 | 是（`logs/`、`*.log`） | 代理 / 引擎 / 出题日志，可再生 |
| `build/` | 27 | 13,460,131 / 12.84 MiB | 2026-12-02 19:36:27 | 是（`build/`） | 分批构建/测试提交记录与日志缓存 |
| `_shots/` | 118 | 19,733,708 / 18.82 MiB | 2026-12-02 20:11:10 | 是（`_shots/`） | 无头验收截图（p0b/p1c/p1d/p1e 等），可由 verify 脚本重建 |
| `dist/` | 3 | 10,094,003 / 9.63 MiB | 2026-11-05 20:46:46 | 是（`dist/`、`*.exe`） | 打包产物：`gomoku_server.exe` + 旧 db；由 `make_dist.py` 重建 |
| `__pycache__/`（根） | 2 | 186,115 | 2026-11-05 20:42:27 | 是（`__pycache__/`、`*.pyc`） | Python 字节码缓存 |
| `scripts/__pycache__/` | 7 | 90,336 | 2026-11-05 20:42:27 | 是 | Python 字节码缓存 |
| `scripts/fusionlib/__pycache__/` | 9 | 46,100 | 2026-10-06 13:59:48 | 是 | Python 字节码缓存 |
| `backups/` | 230 | 1,132,402 / 1.08 MiB | 2026-11-05 20:04:42 | 是（`backups/`，父级 gitignore） | 成长数据导出备份 + 配置预分发备份；属用户数据，**删除前必须人工确认** |
| `data/` | 3 | 340,712 | 2026-10-03 21:02:37 | 否（未被忽略） | 开局蒸馏对局/定式 JSON，训练数据；是否保留按项目需要判断 |

### D.2 单文件 / 离线生成物

| 路径（相对 `开发\`） | 体积 | 最近修改时间 | gitignore | 说明 |
|---|---:|---|---|---|
| `styles.css.bak` | 59,625B | 2026-11-04 11:28:22 | 是（`*.bak`） | CSS 旧快照，见 §C.3 |
| `五子棋.bat.bak` | 2,414B | 2026-10-02 21:25:35 | 是（`*.bak`） | 启动脚本旧快照，见 §C.3 |
| `server.log` | 558B | 2026-10-08 14:48:02 | 是（`*.log`） | 早期代理日志 |
| `tune_output.txt` | 1,089B | 2026-10-06 13:57:53 | 否 | 参数调优一次性输出 |
| `tune_v2.txt` | 1,134B | 2026-10-06 14:01:57 | 否 | 参数调优一次性输出 |
| `scripts/real_answers/`（15 个 `c0*.html` / `d0*.html`） | 合计 424,360B | 2026-10-10 13:48 | 否 | 真局题源 HTML 快照，离线出题生成物 |
| `scripts/real_puzzles_source.html` | 102,887B | 2026-10-10 13:12:49 | 否 | 真局题源快照 |
| `scripts/*.json`（6 个：`_puzzles_generated.json`、`_puzzles_real.json`、`selfplay_data.json`、`selfplay_v2.json`、`selfplay_v3.json`、`tune_report.json`） | 合计 200,498B | 2026-10-11 10:47 | 部分（`_puzzles_generated.json` 已忽略） | 自对弈 / 出题中间数据，可再生 |
| `scripts/` 下 16 个 `*.pyc`（含子目录） | 136,436B | 2026-11-05 20:42 | 是（`*.pyc`） | Python 字节码缓存 |
| `src/**/*.bak`（3 个，见 §C.3） | 合计 96,461B | 2026-10-14 18:25 | 是（`*.bak`） | 源码旧快照 |

### D.3 文档 / 配置失效引用（10 个路径 / 9 行，属文档漂移，不改代码）

> 检索方法：扫描 `开发\` 下全部 `.md` 中的 `src|scripts|tests|docs|core|ai|features|ui|app|api/...` 文件路径，回查相对 `开发\` 与 `开发\src\` 两个前缀是否存在。下列路径在磁盘上不存在；多为规划文档 / CHANGELOG 记录的未落地或已废弃脚本。

| 失效引用 | 出现位置（节选） | 性质 |
|---|---|---|
| `scripts/_ai_variants/worker_S2_threat_ordering.js` | `docs/CHANGELOG.md` | 历史对照变体，未入库 |
| `scripts/_ai_variants/worker_baseline_pre_strengthen.js` | `docs/CHANGELOG.md` | 历史对照变体，未入库 |
| `scripts/gen_puzzles.py` | `docs/DESIGN_PUZZLE.md`、`docs/ROADMAP.md`、`docs/待完成/03-阶段2-三件套.md` | 规划中的 Python 反挖题源；现存出题脚本是 `gen_puzzles.js` / `gen_puzzles_hard.js` 等 JS 版本 |
| `docs/e2e_results_20261003.js` | `docs/MIGRATION_NEW_PC.md`、`docs/SCORING.md`、`docs/TEST_REPORT_FULL_20261003.md` | 实际落盘为 `docs/e2e_results_20261003.json`，扩展名记载有误 |
| `src/features/training.js` / `features/training.js` | `规划文档/功能1-7设计计划.md` | 规划中的训练流水线模块，未落地 |
| `scripts/elo_rate.py` | `规划文档/功能1-7设计计划.md` | 规划脚本，未落地 |
| `scripts/gen_openings_train.py` | `规划文档/功能1-7设计计划.md` | 规划脚本，未落地 |
| `scripts/mine_real_puzzles.js/.py` | `规划文档/残局模式重做计划.md` | 记载为可重建工具，未入库（正则含 `.js/.py` 占位） |
| `src/features/puzzle_progress.js` | `规划文档/残局模式重做计划.md` | 规划中的进度模块，未落地；现存进度逻辑在 `features/puzzle.js` / `features/srs.js` |

### D.4 构建/测试链路引用存在性核对（无失效）

- `build.py` 引用：`src/template.html`、`src/styles.css`、`MAIN_PARTS` 35 个模块、`WORKER_PARTS` 3 个模块、`scripts/minify.js` —— 均存在。
- `run_tests.bat` → `tests/run_all.js` —— 存在；`run_all.js` 注册的 18 个单测文件、`test_consistency.js`、`test_llm_server.py`、`scripts/selfplay_regression.js`、`scripts/check_docs.js` —— 均存在。
- `release.bat` 引用：`scripts/check_syntax.js`、`build.py`、`tests/run_all.js`、`scripts/check_docs.js`、`scripts/make_dist.py` —— 均存在。
- `make_dist.py` 引用：`gomoku_llm_server.py`（ENTRY）、`gomoku.ico`、`llm_config.example.json` —— 均存在；分发包目录 `../正式版/`、`../正式版.zip` 在发版时由脚本生成，当前不存在属正常，非失效引用。

---

## 6. 复核命令速查

在 `开发\` 目录下执行（PowerShell 7 / ripgrep 15）：

```powershell
# 符号零引用复核（把 <SYM> 换成表 A/B 中的符号名）
rg -n "\b<SYM>\b" src tests scripts src/template.html

# 整文件死模块复核
rg -n "\bStore\b|\bAppStore\b" src tests scripts src/template.html

# CSS 零使用类复核（示例）
rg -n "\bblind-card\b" src src/template.html

# 备份文件是否被代码读取复核（应无命中）
rg -n "\.bak" src scripts tests build.py run_tests.bat package.json

# 三份 check_syntax 引用方复核
rg -n "check_syntax" . -g '!node_modules'
```

## 7. 盘点局限与后续建议

1. 本报告基于静态文本检索 + 人工路径复核；未运行对弈回归。表 A 条目删除后，应依次跑 `node scripts/check_syntax.js` → `python build.py` → `node tests/run_all.js`，再无头抽查对局 / 残局 / 学习三页控制台无报错。
2. Worker 内部 `_wr*` / `_mm*` / `_pz*` 状态变量与内部辅助函数数量较多，本次只确认跨文件零引用项；文件内部自递归 / 自调用未逐一定性，建议下一轮结合 `worker.js` 冻结约定单独复核。
3. `scripts/` 下 40 个 JS 多为一次性诊断 / 验收脚本（`debug_*`、`diag_*`、`measure_*`、`verify_*`、`gen_*`），不在本次源码死代码口径内；如需要可另做一轮「开发杂物清理」盘点。
