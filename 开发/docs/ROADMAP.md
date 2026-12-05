# 路线图（ROADMAP）—— 补齐"成长闭环"

> 本文是功能演进的排序依据与验收标准。定位/边界见 §1，现状盘点见 §2，
> **对既有设想的修正见 §3（重要，先读）**，执行顺序见 §4–§8。
> **产品主路径与体验契约以 [PRODUCT_DIRECTION.md](PRODUCT_DIRECTION.md) 为准**：它定“为什么做、先做什么”，本文定“怎么排期、怎么验收”；冲突时先服从产品定型。
> 架构现状见 [ARCHITECTURE.md](ARCHITECTURE.md)，开发流程见 [DEVELOPMENT.md](DEVELOPMENT.md)。

---

## 1. 立界（哪些不动）

| 基线 | 内容 |
|---|---|
| 定位 | 本地单机 + 绿色分发包；不做联网对战 / 账号 / 内购 / 服务器排行榜 / 移动端专项适配 |
| 核心选择 | "我这一手 vs AI 那一手"的对弈决策 + "我变强了吗"的成长反馈 |
| 硬约束 | AI 走子必须来自离线引擎或大模型（**不自写新搜索**）；Python 标准库零依赖；单文件 HTML 交付 |
| 已有杠杆 | VCF(24)/VCT(12) 算杀、棋型评估、胜率映射、SQLite 对局库、多款 Gomocup 引擎、大模型提示词版本、S2 worker |

**`worker.js` 冻结约定（本次新增，源自"不自写搜索"）**

`src/ai/worker.js`（1121 行）进入**冻结模式**：只允许复用其**分析能力**（胜率评估、`analyzeGame`、VCF/VCT 求解、候选排序），
**不再新增任何搜索算法或棋力优化**。理由：本地算法是三档难度的既有产品能力，但继续投入它的边际收益已被历史 A/B 证明很低
（深度 4→6 得 4:4、LMR 2:6 均被否决），而引擎/大模型才是棋力上限。新增棋力一律走 `engine_*` 或提示词分支。

> 边界澄清：残局/杀题模式复用 `_wrVcfSearch`/`_wrVctSearch` 作为**求解器**属于"复用"，不违反本约定；
> 但"从局面反挖题目"的**生成器**是新代码，需要单独评估（见 §3-4）。

---

## 2. 现状盘点（代码级）

| 层 | 现状 | 对路线图的影响 |
|---|---|---|
| 视图 | `template.html` 硬编码 3 个 `<section class="view">`（对局/学习/AI 对战），`nav .tab[data-view]` 切换 | 新增"题集/报告/训练"视图需改 4 处；无 hash 深链 |
| 状态 | `Game`、`Battle` 为裸全局对象；`Game._session` 是全项目唯一的异步防串机制 | 新增领域状态无处安放；异步竞态防护不可复用 |
| 契约 | `ai/remote_move.js` 直接拼 `fetch` URL/body；重试策略在 `aiMoveDeepSeek`(2 次) 与 `aiMoveEngine`(3 次) 各写一遍 | 新增端点会继续散落；策略不一致无单一事实源 |
| 组件 | `.seg` 分段控件在 `template.html` 手写 10+ 处、事件逐个绑定 | 历史事故：给 10 处监听补 `locked` 检查需同步改 10 次 |
| 存档 | **人机对局 → `localStorage`（上限 100 局）**；**AI 对战 → SQLite**（`/save_game`，去重 + `prompt_version`） | ⚠️ 玩家自己的对局**不在数据库里**，直接影响 P0-2（见 §3-1） |
| 题目 | `DAILY_PUZZLES` 硬编码 12 题 + `dailyOverlay` 弹窗；有"答案有效"校验 | 杀题模式是**升级**而非新建；但唯一性有既存缺陷（见 §3-2） |
| 统计 | `features/progress.js`：8 成就 + 8 段位 + 每日挑战；`/game_stats` 聚合 AI 对战黑白组合排行 | P0-2 可复用段位/成就骨架 |
| 交付 | `index.html` 237.8 KB（`index.min.html` 155.5 KB）；`build.py` 文本拼接 + 符号自检；`make_dist.py --check` 保证分发包不漂移 | ⚠️ 12 个功能全塞进来会顶破单文件体积预算（见 §11-R1） |

---

## 3. 对你路线图的 6 处修正（先看这里）

> 这 6 条都是核对代码后确认的，直接改变成本估计与排序。

**1. P0-2「个人棋力报告从数据库统计」——数据源错位**
你的原话是"数据库已有完整 moves+winProbs"。核对结果：**玩家对局只写 `localStorage`**
（[features/game.js](../src/features/game.js) `saveGameRecord`，上限 100 局，受 `GA.collect()` 知情开关约束）；
SQLite 里只有 **AI 对战（机机）** 的对局（[features/battle.js](../src/features/battle.js) → `/save_game`）。
`/verify_game` 明确是"只读、不写库"的旁路校验。
→ 报告要么纯前端算 `localStorage`，要么新增玩家对局入库通道（涉及隐私语义，见 §9 决策 D2）。

**2. P0-1「残局/杀题」——"答案唯一性"是既存缺陷，必须先解决**
实测现有 12 题只有 **3 题是唯一解**，最差的题有 **217 个等价解**（`必须堵五`、`白冲四必堵` 等）。
现有测试只 `assert.ok(有效解 > 0)`，**只打印不失败**，所以这个缺陷一直被掩盖。
杀题模式如果按"标准答案坐标相等"判定，玩家下出等价好手会被判错。
→ 必须先定判定标准（建议：**用 VCF/VCT 求解器判"是否杀成功"**，而非比对坐标），见 §9 决策 D3。

**3. P1-7「经典名局回放」——"SGF 解析已有"不成立**
代码里只有 `buildSGF`（**写**，[features/game.js](../src/features/game.js) `buildSGF`/`exportSGF`），
**没有 SGF 解析器**。要导入职业名局必须新写 parser（含 `B[hh]` 坐标、属性解析、多分支容错）+ 单测。
→ 成本从"中"上调为"中+（需新增格式解析与容错层）"。

**4. P0-1「已有 VCF/VCT，可直接反向生成题目」——求解器 ≠ 生成器**
`_wrVcfSearch`/`_wrVctSearch` 是**求解器**（给定局面判是否有杀）；"从真实对局里挖出"杀题"再反向构造题干"是**新代码**：
需要遍历 `games` 表的 `moves`、在每一手局面跑求解器、筛选"唯一杀点 + 双方最优抵抗"、剔除已见于题库的局面。
→ 该子系统建议独立成 `scripts/gen_puzzles.py`（纯标准库 + 复用现成对局库），前端只消费产物。

**5. P2-9「后台自对弈 + 提示词 A/B」——成本被高估，但统计效力被低估**
成本侧：`battleNumSeg` 已支持批量 1–100 局、`/game_stats` 已聚合黑白组合胜率排行、`games` 表已有 `prompt_version`。
真正缺的只是**按 `prompt_version` 分组的对比报表**，所以"高"可下调为"中"。
风险侧：**确定性引擎会产生重复局面**——历史实测"42 局按落子序列 MD5 去重后仅 7 个唯一对局"，
当时"20:22 五五开"是假象（真实 黑4:白3）。A/B 统计**必须随机开局采样**（复用 `BATTLE_OPENINGS` 并扩容），
否则样本不独立，结论无效——这正是历史上踩过的坑。

**6. 两处陈旧引用（顺手修）**
- [app/main.js](../src/app/main.js) 注释写"与 `winprob_light.js` 的 `LLM_PROXY` 一致"——该文件在 09-29 重构中已不存在（本轮已改为 `ai/remote_move.js`）。
- [docs/ARCHITECTURE.md](ARCHITECTURE.md#L93) 说 `main.js` 是"`DOMContentLoaded` 后初始化各视图"——实际是脚本尾部**顶层立即执行**（无该监听器）。

---

## 4. 阶段 0：前置收口（0.5–1 天）

**为什么排第一**：阶段 1 要动前端的骨架，若没有业务逻辑层测试守门，重构等于裸奔。

| # | 任务 | 产出 |
|---|---|---|
| 0.1 | 修复 `tests/unit/logic_flow.test.js`（58 项中 14 项失败：11 项是测试自身缺陷，3 项转成明确断言或产品决策），并**注册进 `tests/run_all.js`** | 业务逻辑层进入门禁 |
| 0.2 | 修 `src/ai/fallback.js` 的死分支：`best` 初始 `null`/`bestS=-1` 使 `\|\| {r:7,c:7}` 永不可达，空盘返回 `(0,0)` | 明确"空盘回天元"或删除死代码并注释 |
| 0.3 | 文档同步：`DEVELOPMENT.md` 的"Git 当前未安装"与硬编码 `C:\Users\lenovo\anaconda3`；`AGENTS.md` 的"AI 三档"→六档；§3-6 两处陈旧引用；`.gitignore` 残留 GBK 乱码注释 | 文档与代码一致 |
| 0.4 | 新增 `scripts/check_docs.js`：校验档位数、端口、引擎数等关键事实在 README/AGENTS/ARCHITECTURE/`DIFF_CFG` 间一致，接入 CI | 把"文档漂移"变成自动失败 |

**验收**：`node tests/run_all.js` 全绿且**包含** `logic_flow`；`git status` 干净；`check_docs` 通过。

---

## 5. 阶段 1：前端架构升级（"骨架"）——3–4 天

**目标**：让后续 12 个功能都有统一落点，而不是继续往 `template.html` 里堆；
并落地你要的**"前端定契约、后端照着实现"**（§8 契约表即产物）。

| # | 任务 | 现在的痛 | 完成后 |
|---|---|---|---|
| 1.1 | **视图注册表**：`VIEWS=[{id,label,mount,unmount}]`，支持 `location.hash` 深链与统一激活/清理钩子 | 3 个 tab 硬编码，加视图要改 4 处 | 加视图 = 注册 1 条记录 |
| 1.2 | **状态层**：轻量订阅式 `Store`；把 `_session` 防串机制推广为通用 `runScoped()` | 新状态无家可归；竞态防护只有 `Game` 有 | 训练/报告/题集状态有统一容器与竞态保护 |
| 1.3 | **契约层 `src/api/`**：统一 `askMove / askEngine / review / saveGame / listGames / verifyGame / stats`；超时与重试策略**单点定义** | URL/body 拼装散落在 2 个函数；重试 2 次 vs 3 次不一致 | **前端契约成为后端的规格书**（§8） |
| 1.4 | **`.seg` 组件化**：`renderSeg(el, options, state)` 数据驱动 + 单点绑定 | 手写 10+ 处、逐个绑定事件 | 消除"补 10 处监听"这类维护成本 |
| 1.5 | **AI 注册表单点化**：`AI_REGISTRY`（id/label/kind/engine/timeout） | 同一份信息在 `template.html`、`ENGINE_LABELS`、`AI_OPTIONS`、battle 代码里各写一遍 | 加一个 AI = 加一条记录 |
| 1.6 | **模板瘦身**：`template.html` 保留骨架，设置面板改为 JS 渲染 | 396 行模板，改动易漏 | 模板< 200 行，降低"占位符/残留"类事故面 |
| 1.7 | **设计系统**：CSS 分 `tokens / components / views` 三层；`.btn/.card/.seg/.switch/.mask` 收敛 | 460 行单文件 CSS，局部样式难复用 | 新视图直接复用组件类 |
| 1.8 | **可访问性**：`role="dialog"` + 焦点陷阱 + Esc 关闭遮罩；`role="tablist"`；canvas 补 `aria-label` | `#gameCanvas` 无描述、遮罩不可键盘退出 | 键盘可用、读屏可读 |
| 1.9 | **门禁升级**：`build_artifact.test.js` 增"seg 唯一渲染 / id 无重复"断言；新增 `api` 契约单测（mock fetch 断言 body shape，形如现有 H7）；`logic_flow` 覆盖新路由与 Store | — | 骨架本身被测 |

**验收**：既有功能行为不变（`68+58` 单测 + `1230` 一致性 + `14` 代理 + 自对弈全绿）；
新增一个视图的成本降为"注册 1 条记录"；`index.min.html` 体积不增（见 §11-R1 预算）。

---

## 6. 阶段 2：P0 三件套（前端优先，映射后端）——4–6 天

### P0-1 残局 / 杀题模式（升级现有每日挑战）

- **前端**：新视图 `view-puzzle`；题集卡片、难度分级（连五 / 冲四 / 活四 / VCF / 双杀）、限时、答对/答错反馈、
  答错给**分支推演解析**、连续答题统计与错题重练。
- **判定标准**：用 VCF/VCT 求解器判"是否形成杀"（**不比对坐标**）——直接绕开 §3-2 的等价解问题。
- **题源**（见 §9 决策 D3）：`scripts/gen_puzzles.py` 从 `games` 表 `moves` 反挖，产出 `puzzles` 表 / JSON。
- **复用**：worker 的 VCF/VCT（求解，不新增搜索）+ `drawMark`（标记杀点）+ dailyOverlay 的判定骨架。

### P0-2 个人棋力报告

- **前端**：新视图 `view-report`；胜率曲线、开局分布、**失误类型分布**（漏活三 / 不堵冲四 / 禁手失误 / 漏杀）、
  分难度胜率、进步趋势（周/月度）。
- **数据源**（见 §9 决策 D2）：首选**纯前端**聚合 `localStorage` 的 100 局（含 `winProbs` 轨迹），零后端成本；
  长期再考虑玩家对局入库。
- **"失误"操作定义**（见 §9 决策 D4）：建议「该手为玩家所下，且此后黑方胜率一步下降 ≥ 15%」计为失误，
  再按该手附近棋型分类（漏活三 / 不堵冲四 / 漏杀 / 失禁手）。
- **复用**：`progress.js` 的段位/成就骨架 + `ui_core.js` 的 `drawReviewChart` 曲线绘制。

### P0-3 复盘"最佳着法 + 分支推演"

- **前端**：复盘列表每手补"当时最佳点"标记 + 对比条「若下这里胜率 X% / 实际 Y%（Δ）」；
  点击进入分支推演（复用 `learn.js` 的前后步回放控件）。
- **后端映射**：无需新端点（本地算法可算）；可选让 `/review` 附带最佳着法解释。

---

## 7. 阶段 3：P1（5–7 天）

| # | 功能 | 落点与依赖 |
|---|---|---|
| 4 | 让子棋 / AI 让时 | 棋盘预置子 + 引擎 `timeout` 参数；依赖 1.5 `AI_REGISTRY` |
| 5 | 限时 / 读秒 | 前端计时器 + 超时判负；依赖 1.2 `Store` |
| 6 | AI 风格（进攻/防守/均衡） | 映射到提示词分支 + 引擎参数；**依赖 1.3 契约层**（否则样式分支会散落） |
| 7 | 经典名局回放 | **需新写 SGF parser**（§3-3）+ 内容编排；复用 `learn.js` 回放 UI |
| 8 | 多引擎会诊 | 5 引擎各出一手 + 共识层；依赖 1.3，后端需 `/ask_engine_multi` |

---

## 8. 阶段 4：P2（长期）

| # | 功能 | 说明 |
|---|---|---|
| 9 | 后台自对弈 + 提示词 A/B 平台 | **P2-7（一）已完成**：`/game_stats.by_prompt` 按 `prompt_version` 聚合 dsp 得分率，AI 对战页 A/B 卡；首手池 81 个中心点固定洗牌、按局序配对（`meta.opening` 可审计）。**P2g（v1）已完成**：`/dataset_stats`、`/export_games`（JSONL/CSV，最多 2000 局）、训练实验室卡（样本来源/81 开局覆盖/轨迹完整率/本地采集 3 局）。**后台长任务队列（v1）已完成**：`/selfplay/start\|jobs\|job\|cancel` + `selfplay_jobs` 表，支持 81 局内引擎自对弈、页面关闭后继续、进度/取消/重启残留清理。**服务端 line-eval 胜率 + 可选落库（v2）已完成**：`/winprob`、`save_games/trace`、`options_json`、任务 `saved/duplicates`、`/dataset_stats` 分栏；默认不写库。**导出按来源过滤（v2.1）已完成**：`/export_games.trace_source=any|worker|line-eval|none`、JSONL/CSV 末列来源、`by_trace_source` 计数。**训练卡 line-eval 分栏与来源导出（v2.2）已完成**：来源 chips、分栏完整率、`#btTrainTrace` 下拉、导出 toast 来源标签。**训练来源独立报表（v2.3）已完成**：`by_trace_detail` 三栏（worker/line-eval/none）返回样本/均手/完整率/开局/黑白和，训练卡三行明细表。待做：把 Worker αβ/VCF 轨迹服务端化、蒸馏进 fusion、四步流水线、后台队列页面入口 |
| 10 | 成就 / 段位深化 + 主题解锁 | 复用 `progress.js`；星空皮肤变体 |
| 11 | 复盘导出 PNG / PDF | 复用 Canvas 棋谱 + 点评；可对接你已有的 md→html / ppt 生成链路（若可用） |
| 12 | 盲棋 / 坐标输入模式 | 前端渲染开关；依赖 1.1 视图注册 |
| 13 | 擂台赛 / 连胜挑战 | 难度递增；复用现有档位 |

---

## 9. 前端 → 后端契约表（"前端映射后端"的落点）

> 规则：**前端先定 JSON 契约 + mock 跑通 UI，后端照契约实现**。契约变更必须同步本表与 `src/api/` 单测。

| 前端需求 | 契约（响应形状摘要） | 现有能力 | 需要新增 | 优先级 |
|---|---|---|---|---|
| 残局题集 | `{id,title,diff,stones:[[r,c,color]],turn,answer:{r,c},solution:[[r,c]…],why}` + 判定 `{solved,reason}` | 12 题硬编码；VCF/VCT 求解器 | 题源生成器 + `puzzles` 表 + 判定接口（或前端求解） | P0-1 |
| 棋力报告 | `{games,wins,winRate,streak,byDiff:{},byOpening:[],mistakes:[],trend:[]}` | `progress.js` / `/game_stats` | **前端聚合 `localStorage`**（首选）；可选玩家对局入库 | P0-2 |
| 最佳着法 | `{ply,best:{r,c},bestProb,actualProb,delta,reason}` | worker 候选 + 胜率 | 复盘流程改造；无需新端点 | P0-3 |
| 让子 / 限时 / 风格 | 对局配置 `{handicap,timeControl,style}` | — | 状态字段 + 引擎参数 + 提示词分支 | P1 |
| A/B 报表 | `{prompt_version,black_ai,white_ai,games,winRate,forbidRate}` | `/game_stats`、`games.prompt_version` | 分组聚合 + 随机开局采样 | P2-9 |

**数据模型变更**：新增 `puzzles` 表（题源与难度）；`games` 表**无需改动**（已有 `moves / win_probs / forbid / prompt_version / black_ai / white_ai / moves_hash / deleted`）。

---

## 10. 门禁与验收（每个阶段都必须满足）

```bat
node scripts/check_syntax.js          :: 语法门禁（src/ 全模块）
node scripts/check_docs.js            :: 文档/代码事实一致性（视图结构/档位数/端口/引擎/数量/指针）
python build.py                       :: 构建 index.html + 同源注入自检 + 刷新/校验 index.min.html
node tests/run_all.js                 :: 上面三道 + 前端单测 + 1230 一致性 + 代理逻辑 + 自对弈冒烟
python scripts/make_dist.py --check   :: 分发包与构建产物逐字节一致 + index.min.html 构建戳新鲜
python scripts/run_e2e.py             :: 全量按钮级端到端回归（自动起代理/清理；改过页面时的必跑项）
```

新增硬性要求：
- 每个新功能**必须带单测**，且关键断言做**反向对照**（注入人造缺陷证明测试会失败）——沿用本项目既有做法。
- 涉及棋力的改动必须走 A/B 自对弈 + 显著性判断；**不达显著即回退**（沿用 LMR/深度 6 的既有先例）。
- 分发包刷新后必须跑 `make_dist.py --check`。

---

## 11. 风险与回滚

| # | 风险 | 应对 |
|---|---|---|
| R1 | **单文件体积顶破预算**：现 237.8 KB / min 155.5 KB，12 个功能会显著推高 | 设体积预算（建议 `index.html ≤ 320 KB`、`min ≤ 220 KB`）并在 `build.py` 自检里告警；超预算时把"名局回放/题集"内容外置为可选加载数据 |
| R2 | `worker.js` 冻结后陪练/对手棋力不再提升 | 符合硬约束；在难度说明中明确"陪练档会留机会，棋力提升走大模型/极限档" |
| R3 | 阶段 1 重构破坏既有行为 | 阶段 0 的门禁网络是本阶段的前提；重构与功能开发**不同 PR** |
| R4 | 杀题模式沿用坐标判定 → "答对被判错" | 改为求解器判定（§6 P0-1） |
| R5 | 文档漂移复发 | `scripts/check_docs.js`（§4-0.4）接入 CI |
| R6 | 玩家对局入库引发隐私问题 | 若选 D2 的入库方案，必须与 `GA.collect()` 知情开关语义打通，并在合规弹窗说明 |

---

## 12. 明确不做

联网对战、账号系统、内购、服务器排行榜、移动端专项适配。
（现有响应式基础保留，但不再投入；与"本地自用 + 绿色分发"定位冲突。）

---

## 13. 需要拍板的 5 个决策

> **D5 优先级最高**：它直接决定评分量表 G2 是否触发、总分上限是 8.0 还是 10.0。
> 在裁定前，其余所有改进的收益都体现不到总分上。明细见 [待完成/01-阻塞决策.md](待完成/01-阻塞决策.md)。

| # | 决策 | 选项 | 建议 |
|---|---|---|---|
| **D5** | **分发包是否内置 API key** | (a) 继续内置；(b) **分发包留空**；(c) 留空 + 首次启动向导 | **先 (b) 解封顶**（打包前置空 key + `--check` 加断言），(c) 的引导 UI 排到阶段 2 之后。实测：分发包与 zip 内的 `llm_config.json` 含 35 字符非空 key，打包版 `/health` 返回 `key_ready: true`，触发 G2 |
| **D1** | 阶段 1 的"优化前端"深度 | (a) 纯视觉/交互打磨，不动骨架；(b) **骨架重构 + 视觉打磨**；(c) 只加功能不重构 | **(b)**。你的路线图有 12 个功能，不先立骨架，`template.html` 与 `.seg` 会持续膨胀；且阶段 1 是三件套的前置 |
| **D2** | 棋力报告的数据源 | (a) **纯前端算 `localStorage`**（100 局，零后端）；(b) 玩家对局也入 SQLite；(c) 两者结合 | **(a) 先做**，验证价值后再评估 (b)。注意玩家对局**当前不在数据库**（§3-1） |
| **D3** | 杀题模式的题源 | (a) 手工扩充题库；(b) **从真实对局反挖**（`gen_puzzles.py`）；(c) 两者结合 | **(c)**，但 (b) 需先解决唯一性判定（§3-2） |
| **D4** | "失误"的判定标准 | (a) 胜率下降 ≥10%；(b) **≥15%**；(c) 按棋型硬规则（漏活三/不堵冲四） | **(b) 为主 + (c) 分类**，阈值做成常量便于调参 |

---

## 14. 里程碑总表

| 阶段 | 内容 | 工期 | 完成标志 |
|---|---|---|---|
| 0 | 前置收口（测试/死代码/文档/门禁） | 0.5–1 天 | 全部测试含 `logic_flow` 全绿；`check_docs` 通过 |
| 1 | 前端架构升级（视图/状态/契约/组件/设计系统） | 3–4 天 | 行为不变 + 加视图成本降为 1 条记录 + 体积不增 |
| 2 | P0 三件套（杀题 / 棋力报告 / 最佳着法） | 4–6 天 | 成长闭环成型：**发现弱点 → 针对性训练 → 再测 → 看到进步** |
| 3 | P1（让子 / 限时 / 风格 / 名局 / 会诊） | 5–7 天 | 对局模式多样化，脱离"只有标准对弈" |
| 4 | P2（A/B 平台 / 皮肤 / 导出 / 盲棋 / 擂台） | 按需 | 自我增强 UI 化 |

## 15. 进度追踪（每轮改动后更新）

| 日期 | 事项 | 状态 |
|---|---|---|
| 2026-12-05 | **v3.2.3 按来源加权采样**：`/export_games` 新增 `weights`（仅 `source=ai`，dsp/engine/local/player 相对权重），按来源确定性平滑轮询取样，响应回传 `weighted/weights/by_source`；训练卡新增“按来源加权”开关与 4:3:2 默认输入，全零权重前端拦截，旧代理自动禁用。新增 G20.6/G20.7 与训练权重单测。**验证**：build **761,481 字符（磁盘 867,720 B）/ min 482,430 字符（磁盘 532,860 B）/ 戳 `0b5e3cbcb37b8000`**；check_syntax 42 模块；前端 **268/268**、一致性 **1230/1230**、Python **95/95**、文档门禁 PASS；全量 E2E **258/258（100%）/216.7s**（发版内 206.6s）；无头 1440×1000 权重网格 264×44、无横向溢出；`release_full.bat` 通过，`check_dist` **17/17** / 隔离冒烟全过；`gomoku_server.exe` **10,225,308 B / SHA256 `2EBB8699…`**、`正式版.zip` **33 文件 / 92,984,744 B / SHA256 `5313585A…`**，包内 index 与工作区一致。 | 完成（P2 数据面关闭；C1 仍为可选慢速） |
| 2026-12-05 | **v3.2.2 队列完整棋谱预览**：完成态任务在队列行下按 `result.games[].game_id` 渲染“棋谱”按钮，点击后 `/get_game` + `loadPosition` + `openReview` 直接进入完整复盘；回放先按玩家轮次载入，避免最后一手黑棋触发 AI，再恢复真实轮次并置终局。新增 `spqSavedGames/spqGameLabel/spqPreviewGame`、G22.7 与 1 项单测。**验证**：build **757,649 字符（磁盘 863,769 B）/ min 479,193 字符（磁盘 529,504 B）/ 戳 `1c686071625b26c9`**；check_syntax 42 模块；前端 **266/266**、一致性 **1230/1230**、Python **93/93**、文档门禁 PASS；全量 E2E **256/256（100%）/211.6s**；无头 1440×1000 无横向溢出；`release_full.bat` 通过，`check_dist` **17/17** / 隔离冒烟全过；`gomoku_server.exe` **10,221,938 B**、`正式版.zip` **33 文件 / 92,980,432 B / SHA256 `28F0B15E…`**，包内 index 与工作区一致。 | 完成（队列棋谱闭环；P2 仅剩按来源加权采样） |
| 2026-12-05 | **v3.2.1 测试补强（C2）**：新增 `AskHandlerTest` 2 项，mock `/ask` 合法响应与“非法→合法”重试；E2E G6 新增 C2 用例，临时拦截 `/ask` 验证 dsp 成功落子 (6,8) 与思考文案，不依赖真实 Key。**验证**：check_syntax 42 模块；前端 **265/265**、一致性 **1230/1230**、Python **93/93**、文档门禁 PASS；全量 E2E **255/255（100%）/208.9s**；测试/文档改动，绿色包保持 v3.2 不重建。 | 完成（C2 关闭；C1 仍为可选慢速） |
| 2026-12-05 | **v3.2 复盘失误归因**：`computePivots` 将“对手逆转手”回移到玩家上一手（对手第 N+1 手 → 玩家第 N 手），新增 `impactDelta` 保留真实局面影响；`computeBestMoves` 仍补本地最佳点/候选，`_pickPrimaryDrill` 用影响值选主练习，避免对手制胜手被误当成玩家失误。复盘首屏文案改为“你的上一手给了对手机会”，`startReviewDrill` 回到犯错前局面。新增单测（归因/影响值/主练习选择）与 G24.2（不注入的完整链路）。**验证**：build **753,753 字符（磁盘 859,423 B）/ min 476,318 字符（磁盘 526,472 B）/ 戳 `6459f55fad86de15`**；check_syntax 42 模块；前端 **265/265**、一致性 **1230/1230**、Python **91/91**、文档门禁 PASS；全量 E2E **254/254（100%）/210.3s**；`release_full.bat` 通过，`make_dist --check` / `check_dist` **17/17** / 隔离冒烟 `[1/5]–[5/5]` 全过，发版内复跑 E2E **254/254 / 203.3s**；`gomoku_server.exe` **10,221,938 B**、`正式版.zip` **33 文件 / 92,979,185 B / SHA256 `946C09CF…`**。 | 完成（桌面单形态；复盘归因） |
| 2026-12-05 | **v3.1 桌面收口（A→B→C）**：A 将桌面单形态与队列 v3.0 提交推送（`8c7bb8a`、`ca53576`），`.workbuddy-ai/`、`ui-design-runs/` 仅 ignore 不删除；B 队列请求加 8s 超时/AbortController、轮询 1.6→8s 退避与恢复、错误态文案与失败任务原因，新增 G22.1–G22.6；C 训练 3/3 完成后 CTA 切「开一局」（G23）、复盘关键手→研究室/SRS（G24）、1440×900 右栏紧凑化不滚动（G25）。**验证**：build **751,555 字符（磁盘 856,596 B）/ min 474,993 字符（磁盘 525,031 B）/ 戳 `8aaf15ee9dbb0cb5`**；check_syntax 42 模块；前端 **264/264**、一致性 **1230/1230**、Python **91/91**、文档门禁 PASS；全量 E2E **253/253（100%）/241.7s**；`release_full.bat` 通过，`make_dist --check` / `check_dist` **17/17** / 隔离冒烟 `[1/5]–[5/5]` 全过；`gomoku_server.exe` **10,221,938 B**、`正式版.zip` **33 文件 / 92,978,278 B / SHA256 `F66CDF63…`**。 | 完成（桌面单形态；B/C 收口） |
| 2026-12-05 | **产品收敛为桌面 app + 后台队列界面**：按拍板移除手机端快捷栏/设置抽屉/触控预览与全部 ≤760/520/420 断点，删除 `verify_mobile.js` 与 `run_e2e.py` 移动端门禁，E2E 触控用例改为桌面点击（仍 244 条）；新增 `selfplay_queue.js` + `#btQueue` 卡，把 `/selfplay/start|jobs|cancel` 做成启动/进度/取消/最近任务界面，支持离线引擎、1–50 局、0.5–5s、禁手与保存 line-eval 样本，任务结束自动刷新训练卡。**验证**：build **746,780 字符（磁盘 851,229 B）/ min 471,377 字符（磁盘 521,174 B）/ 戳 `2e2789f37a739551`**；check_syntax **42 模块**；Python **91/91**、前端 **261/261**、一致性 **1230/1230**、文档门禁 PASS；全量 E2E **244/244（100%）/199.6s**；真实代理 `rapfi vs rapfi` 1 局 500ms 经页面启动、完成态与取消禁用均验证；1440×900 无横向溢出、无移动栏；`make_dist.py` 重打 exe **10,936,899 B**、`正式版.zip` **33 文件 / 93,840,504 B / SHA256 `2845275D…`**，`--check` / `check_dist` 17/17 / 隔离冒烟全通过。 | 完成（桌面单形态；队列 v3.0，已发版） |
| 2026-12-04 | **P2-9 v2.3 训练来源独立报表**：`/dataset_stats` 新增 `by_trace_detail`（worker / line-eval / none），每栏返回样本数、均手、完整数/完整率、去重开局数、黑白和棋数；训练卡 chips 下新增三行明细表（来源/样本/均手/完整/开局），空行淡显、行 title 显示黑白和分布；旧代理缺字段时整表隐藏。**验证**：build **748,692 字符（磁盘 852,882 B）/ min 474,538 字符（磁盘 524,186 B）/ 戳 `fdea2bc305eebd32`**；Python **91/91**、前端 **256/256**、一致性 **1230/1230**、文档门禁 PASS；全量 E2E **244/244（100%）**（独立 200.6s、发版 234.6s）；移动端门禁 **26/26**（明细 3 行/328px/无溢出）；无头 1440 明细表 264×96、390 320×96、页面横向溢出 0；`release_full.bat` 通过，`gomoku_server.exe` **10,222,314 B**、`正式版.zip` **33 文件 / 92,977,452 B / SHA256 `597E7CF3…`**。 | 完成（已发版；按来源加权采样待做） |
| 2026-12-04 | **P2-9 v2.2 训练实验室 line-eval 分栏与来源导出**：`#btTrain` 增加 `by_trace_source` chips（Worker / line-eval / 无轨迹）与分栏完整率，新增 `#btTrainTrace` 四选一下拉（any/worker/line-eval/none），`trainExport` 传 `trace_source` 并在 toast 标注来源；旧代理缺字段时隐藏 chips、禁用筛选；同时修正移动端只有 `#gamePanel` 走抽屉、AI 实验室右栏保持文档流。**验证**：build **746,850 字符（磁盘 850,991 B）/ min 472,927 字符（磁盘 522,559 B）/ 戳 `37e3c4a6972e58a6`**；check_syntax 41 模块；Python **91/91**、前端 **256/256**、一致性 **1230/1230**、文档门禁 PASS；全量 E2E **244/244（100%）**（新增 G20.1 筛选框/chips 断言、G20.5 来源过滤与非法值 400）；移动端门禁 **26/26**（新增训练卡入流可达）；`release_full.bat` 通过，`正式版.zip` **33 文件 / 92,979,163 B / SHA256 `4D6DA22A…`**。 | 完成（已发版；独立报表与加权采样待做） |
| 2026-12-04 | **P2-9 v2.1 训练导出按轨迹来源过滤**：`/export_games` 新增 `trace_source=any|worker|line-eval|none`，按 `meta.win_probs_source` 判定（缺失归 worker）；每条 JSONL 与 CSV 末列加 `trace_source`，响应返回 `by_trace_source` 计数；非法值 400 `bad_trace_source`；抽出 `_game_meta/_trace_source` 供统计与导出共用。**验证**：Python **91/91 PASS**；隔离 HTTP 临时库三种来源各 1 条，`any` 返回 3 条且计数 1/1/1，三种过滤各 1 条，非法值 400；`release.bat` 通过，exe **10,224,239 B**、zip **33 文件 / 92,978,468 B / SHA256 `1C85FEAD…`**，隔离冒烟 `[5/5] /export_games` 通过。 | 完成（按来源独立报表仍待做） |
| 2026-12-04 | **P2-9 v2 服务端 line-eval 胜率 + 可选训练落库**：新增 `POST /winprob`（逐手 line-eval，移植 `rules.js` 的 `getLines/PATTERNS/lineScore/evaluateFor/winProbRaw`，`source:"line-eval"`）；`/selfplay/start` 增加 `save_games/trace`，`selfplay_jobs` 增加 `options_json`（旧表自动补列）；终局按需生成轨迹并 `db_save_game()`，meta 记 `source=selfplay_job/job_id/game_index/opening/win_probs_source`；任务统计增加 `saved/duplicates/save_errors`，`/dataset_stats` 增加 line-eval 分栏。**验证**：Python **90/90 PASS**；隔离端口真实代理 `/winprob` 固定值对拍通过，`rapfi vs rapfi` 1 局 300ms + save 完成 19 手黑胜，库内 moves/win_probs 均 19 项、`saved=1`、`by_trace_source.line-eval=1`；默认 `save_games=0` 不写库；`release.bat` 通过，exe **10,222,830 B**、zip **33 文件 / 92,976,962 B / SHA256 `7FCBFE15…`**，隔离冒烟 `[3/4] /winprob`、`[4/4] /selfplay saved=1`。 | 完成（v2，已发版；Worker 深搜服务端化/按来源独立报表待做） |
| 2026-12-04 | **P2-9 后台自对弈任务队列 v1**：新增 `/selfplay/start|jobs|job|cancel` 与 `selfplay_jobs` 表；单 worker 经 `/ask_engine` 顺序跑离线引擎，支持 1–81 局、100–300000ms、黑棋禁手；页面关闭后 `_guard` 为 active 任务让路，进程重启把残留 queued/running 标 failed；取消用内存标记 + DB 双写；v1 不生成 `win_probs`、不自动写 `games`，避免污染训练统计。**验证**：Python **80/80 PASS**（新增 10 项）；真实集成 `rapfi vs rapfi` 1 局 8s done、`fusion vs rapfi` 2 局约 10s done 且开局不同、`figrid vs yixin18` 5 局创建后 2s 取消且不续跑、`forbid=true` 33 手完成；非法 `dsp/games=0/timeout=50` 均拒绝；顺带修复 `db_init` 未提交事务导致 WAL 不生效；`release.bat` 重打 exe **10,214,091 B**、zip **33 文件 / 92,968,285 B / SHA256 `F2D14F4D…`**，`verify_release.py` 队列闸门 `[3/3]` 通过 | 完成（v1；服务端胜率轨迹/训练落库待做） |
| 2026-12-04 | **P1-7 移动端设置抽屉与主操作固定栏**：≤760px 时 `#gamePanel` 从右栏改为底部抽屉（`role=dialog`、`aria-modal`、焦点陷阱、Esc/遮罩/完成关闭、切视图与回桌面断点自动收起）；隐藏卡片内 `.toolbar`，新增 `#mobileActionBar` 固定拇指区：开始/新开局/再来一局、悔棋、提示、收藏、认输、设置，主按钮按 `started/over` 自动切文案并复用原处理器；抽屉锁页面滚动，关闭归还焦点。**验证**：build index 744,362 字符（磁盘 848,365 B）/ min 470,849 字符（磁盘 520,310 B）/ 戳 `2df18738b0c0494d`；`node tests/run_all.js` 前端 **256/256**、一致性 **1230/1230**、Python **70/70**、文档门禁 PASS、自对弈 2 局 PASS；全量 E2E **243/243（100%）/197.0s**；移动端门禁 **25/25**（390 抽屉贴合/无溢出/焦点归还、360/768 无横向溢出）；`release_full.bat` 完整链路通过，`正式版.zip` **33 文件 / 92,959,983 B / SHA256 `B4111DD5…`**，隔离冒烟六引擎落子全过 | 完成（P1-7，已发版） |
| 2026-12-04 | **P1-6 AI 思考透明**：对局页新增 `#aiThinkBar`，显示阶段（本地搜索 / 等待大模型响应 / 深度推演）、搜索上限或模型推理状态、已思考秒数；取消按钮改为“取消并兜底”，`scheduleAI` 把 `AbortSignal` 传入 `/ask` 与 `/ask_engine`，`remote_move.js` 用 `_linkAbort` 合并超时/取消，取消后不再重试并立即用本地 Worker 完成本手；取消不计入大模型失败次数，重开/终局清理 interval 与请求，session 校验防止旧响应误落子。新增 1 条 E2E 用例验证计时、阶段、取消信号与兜底落子。**验证**：build index 732,982 字符（磁盘 836,279 B）/ min 460,911 字符（磁盘 510,046 B）/ 戳 `c56f044e35c9e7ac`；`node tests/run_all.js` 前端 **256/256**、一致性 **1230/1230**、Python **70/70**、文档门禁 PASS、自对弈 2 局 PASS；全量 E2E **243/243（100%）/203.0s**；移动端门禁 **16/16** | 完成（P1-6） |
| 2026-12-04 | **P1-5 对手人格化**：`DIFF_CFG` 与界面统一为「陪练 / 对手 / 大模型 / 极限」，四档按钮补行为副文案（会留机会 / 会抓漏 / 需配置 / 长考·每手≤300秒）；`#infoDiff`、棋谱筛选、报告、成就、快捷键与手册同步新命名；主路径状态灯、对局提示、切档/切引擎 toast 不再出现 Rapfi / FIGRID / 弈心等型号，引擎名只保留在默认折叠的高级设置；极限档明确“每手最多 300 秒”，大模型档写“需配置”。**验证**：build index 727,249 字符（磁盘 830,094 B）/ min 456,460 字符（磁盘 505,405 B）/ 戳 `7762fb41123ef377`；`node tests/run_all.js` 前端 **256/256**、一致性 **1230/1230**、Python **70/70**、文档门禁 PASS、自对弈 2 局 PASS；全量 E2E **242/242（100%）/199.4s**（原有用例内新增四档命名/engine 收口断言，不增项）；移动端门禁 **16/16** | 完成（P1-5） |
| 2026-12-04 | **P0-3 今日训练队列**：把训练中心三个并列按钮收成一条 3 项队列（1 节短课 → 到期复习 → 每日挑战），新增 `gomoku_training_queue` 记录当日 `lesson/review/daily` 完成态并按本地日期自动重置；队列只显示当前该做的一项，副标题给出「第 N / 3 步」，完成后按钮变绿勾、自动推进下一项；短课支持「学完这一课」显式完成，有逐手演示的课程播完最后一步也会自动完成；SRS 复习队列逐题记 `done`，到期题全部答完才把 review 标完成（队列上限 5 时分轮清理，不虚报完成）；每日挑战答对写 `gomoku_daily_done` 并推进。**验证**：build index 727,405 字符（磁盘 830,026 B）/ min 456,576 B / 戳 `a35781e3a8954adf`；`node tests/run_all.js` 前端 **256/256**、一致性 **1230/1230**、Python **70/70**、文档门禁 PASS、自对弈 2 局 PASS；全量 E2E **242/242（100%）/196.7s**；移动端门禁 **16/16** | 完成（P0-3；只做本地 localStorage，无账号/云同步） |
| 2026-12-04 | **产品定型 P0 收口（4 入口稳定 + 复盘三关键手 + 成长一句话）**：新增 `docs/PRODUCT_DIRECTION.md` 作为产品主路径与体验契约；顶部一级入口固定为“对局 / 训练 / 棋谱 / 成长”，棋谱别名落到成长页并高亮父级；复盘首屏新增“先看关键手”卡，按 `computeBestMoves` 的 Δ 与可重练性取最多 3 手，支持点卡看快照、直接“练这一手”，完整列表保留；成长页三问下新增“本周变化”一句话（本周局数/胜率与上周对比，样本不足只说明事实），详细分析仍默认折叠；移动端门禁从旧 6 tab 口径改为 4 个一级 tab + 6 个内容视图 + 棋谱别名/二级入口校验。**验证**：build index 720,483 字符（磁盘 822,484 B）/ min 450,849 B / 戳 `3dc54dd420b53728`；`node tests/run_all.js` 前端 **256/256**、一致性 **1230/1230**、Python **70/70**、文档门禁 PASS、自对弈 2 局 PASS；全量 E2E **240/240（100%）/195.6s**；移动端门禁 **16/16**（390/360/768 无横向溢出、4 一级 tab、6 内容视图、棋谱别名、设置面板、零异常/零 console.error） | 完成（P0-1/P0-2/P0-4；P0-3 见上一行） |
| 2026-12-03 | **后端查询/引擎预热优化**：`_db_connect()` 统一 busy_timeout/synchronous，`db_init()` 增 `idx_games_moves_hash`/`idx_games_deleted_id` 与 WAL；新增 `POST /warm_engine`，前端切「终极」或换引擎时后台预热，预热与真实走子共用引擎锁。**验证**：真实库副本查询计划由 `SCAN games` 改为 COVERING INDEX（去重/列表）；20k 行合成库去重 0.012→0.005ms；/warm_engine 61ms 返回且日志确认 rapfi25 预热完成；build index 795,675 B / min 476,653 B / 戳 `0fbef82449521c9d`；前端单测 **256/256**、一致性 **1230/1230**、Python **70/70**、全量 E2E **236/236（100%）/268.4s**、移动端 15/15 | 完成（首手总时长仍由搜索预算决定，预热只消除进程启动段） |
| 2026-12-03 | **文档与署名口径统一**：README 重写（作者、四档、架构、目录、AI 要点、测试、第三方归属、许可），修正「地狱档 / 5 款冠军 / 2²⁰ TT」等过时表述；LICENSE 版权人改 `WangyiGer`，package.json 补 author/repository；新增 `THIRD_PARTY_NOTICES.md` 承接 Rapfi / Yixin / FIGRID 归属；后端与构建脚本增加 Author 头并清理第三方来源与个人署名；AGENTS/INIT/REQUIREMENTS/INDEX 旧署名统一。**验证**：check_syntax 41 模块、build index 794,787 B / min 476,178 B / 戳 `bb29f32808c31ea4`、单测 252/252、一致性 1230/1230、Python 64/64、自对弈 2 局 PASS | 完成 |
| 2026-12-03 | **移动端门禁纳入发版**：新增 `scripts/verify_mobile.js`，在 390×844 / 360×800 / 768×1024 三档视口检查页面无横向溢出、6 个 tab 可见、六视图可切换、设置面板可开并关闭；`run_e2e.py` 在 236 条页面 E2E 后自动执行，`release_full.bat` 因此同时覆盖桌面与移动端。**验证**：390→390、360→360、768→768（无横向溢出）；390 nav 282/282，六视图均有布局尺寸，设置面板开/关通过；未捕获异常 0、`console.error` 0；截图 `logs/mobile_gate_390.png` | 完成 |
| 2026-12-03 | **上线发布链路 + 移动端收口**：修复 `make_dist.py` 不能从零建包、不会补引擎/提示词的问题；`check_dist.js` 改指 `正式版/` 并补图标/启动器/提示词/密钥隔离检查；`assemble_dist.py` 收敛为兼容入口；安装 PyInstaller 6.22.3（Python 3.13.18）重打 `gomoku_server.exe`（10,201,131 B，SHA256 `FFC3F534…`）。生成 `正式版/` 与 `正式版.zip`（33 文件 / 92,940,949 B），index 794,796 B 与构建产物 SHA 一致，分发包空 Key、无 `llm_config.local.json`。新增 `scripts/verify_release.py`：把交付的 `正式版.zip` 直接解压到带中文/空格的临时目录，校验 33 个文件与空 Key 后真实启动 exe，`/health` 四引擎全 true，`rapfi/figrid/yixin/rapfi25/fusion/vote` 六种落子全通过；`release.bat` 接入该冒烟。启动器修复：`启动五子棋.vbs` 改为等待 `五子棋.bat` 健康检查后再开 Edge，失败退出；新增 `verify_launchers.py` 做 URL 编码/快捷方式/等待逻辑门禁。移动端修复：≤760px 顶栏紧凑 + nav 横向滚动、≤520px 隐藏品牌文字、页面 `overflow-x:hidden`；实测 390→382、360→352、768→760、1440→1440，均无横向溢出。**验证**：build 694909 字符（磁盘 794796 B）/ min 429306 B / 戳 `039720b6d5bd2033`；check_syntax 41 模块；单测 **252/252**、一致性 **1230/1230**、Python **64/64**、自对弈 2 局 PASS；全量 E2E **236/236（100%）/ 197.0s**（`release_full.bat` 完整链路）；移动端门禁 **15/15**；`make_dist --check`、`check_dist.js` **17/17**、release 隔离冒烟全绿 | 完成（可上线；`.vbs` 未在桌面实点，遵守不抢占屏幕约束，已做 cscript URL/快捷方式 + 等待逻辑门禁） |
| 2026-12-03 | **我的棋谱库（v2）**：在 v1 列表/回放上增加难度（含双人）、执色、胜负三条件组合筛选；新增 SGF 导出（`GM[4] FF[4] SZ[15]`，`RU[Renju|Gomoku]`、`RE[B+/W+/0]`，支持当前筛选或勾选局导出多局 collection）；新增管理模式（复选框、全选/取消全选、确认后批量删除本地记录，不碰 SQLite）；空选禁用删除，删除后清空选中/勾选并刷新报告。**验证**：build 693827 字符（磁盘 793466 B）/ min 474916 B、构建戳 `beb0f9f6053da5ec`、check_syntax 41 模块、check_docs PASS（JS 426）、单测 **252/252**、全量 E2E **236/236（100%）**（221.2s）；无头 1440/1100、1100 无横向溢出 | 完成（v2；SGF 导入/跨设备未做） |
| 2026-12-03 | **我的棋谱库（报告页 v1）**：新增 `src/features/game_library.js` + `#rpGameLib` 卡，读取 `localStorage["gomoku_games"]` 最近 100 局，按时间倒序展示胜负和/难度/执色/手数；支持全部/胜/负/和筛选、逐手/滑杆回放、420ms 自动播放、收藏写回；「复盘本局」经 `loadPosition` 重建局面后复用 `openReview`。回放不写战绩、不调度 AI；有未终局对局时先 confirm 防覆盖；离开报告页自动停止播放。**验证**：build 683036 字符（磁盘 782294 B）/ min 465854 B、check_syntax 41 模块、check_docs PASS（JS 409）、单测 **249/249**、全量 E2E **235/235（100%）**（269.6s）；无头 1440/1100 截图、1100 无横向溢出、棋谱载入复盘链路实测通过 | 完成（v1；v2 已补 SGF/批量删除/难度执色筛选） |
| 2026-12-03 | **P2g（v1）训练实验室**：代理新增 `/dataset_stats`（样本来源、81 开局覆盖、胜率轨迹完整率、按提示词版本）与 `/export_games`（JSONL/CSV，完整 moves/win_probs/meta，最多 2000 局，source 白名单 + 400 守卫）；新增 `src/features/training.js` + `#btTrain` 卡（样本概览、导出、本地自对弈 3 局），battle 视图挂载自动刷新。**验证**：build 667391 B / min 407055 B、check_syntax 40 模块、check_docs PASS（JS 389）、Python **64/64**、前端单测 245/245、全量 E2E **233/233**；代理实测 total=238（dsp 8 / engine 173 / local 57 / player 11）、开局覆盖 18/81；10 局采集落库 local 47→57、覆盖 8→18 | 完成（v1：导出+采集；蒸馏/队列未做） |
| 2026-12-03 | **P2-7（一）训练流水线底座**：`/game_stats` 新增 `by_prompt`（只统计一方为 dsp 的 AI 对局，按 `prompt_version` 聚合 dsp 视角得分率，和棋算 0.5；排除玩家局/引擎内战/镜像 dsp）；AI 对战页新增「提示词 A/B · 按版本」卡，样本 <20 标注「样本少」；新增 `battle_openings.js`，首手池 12→**81 个中心点固定洗牌**，批量对局按局序取点并写入 `meta.opening`，A/B 两轮可同序配对。**收尾**：`_padWinProbTrace` 终局补齐胜率轨迹、残局首手校验（走偏即拒绝并记错题）、E2E 唯一棋谱/焦点用例去误报。**验证**：build 660129 B / min 401296 B、check_syntax 39、check_docs PASS（JS 381）、单测 245/245、Python 61/61、自对弈 PASS；代理实测 8 局 dsp 版本聚合正确；全量 E2E **229/229（100%）**、无头 A/B 验收 16/16 | 完成（A/B+采样；导出训练样本未做） |
| 2026-12-03 | **P2 复盘教学闭环**：`computeBestMoves` 增 `top`（前 3 候选 + 棋型理由 + 预计胜率）；复盘项可点候选在棋盘试下（金环），「练这一手」把犯错前局面载入研究室并写 `drill:` SRS 卡；研究室命中推荐点推进 SRS、错点提示；报告页新增「复盘练习」卡（无对局也展示）；`srsPuzzleDueCount` 保持「今日复习 (N)」只数题库。**验证**：build 654648 B、check_syntax 38、check_docs PASS、单测 239/239、一致性 1230/0、Python/自对弈 PASS；全量 E2E 223/228（5 项既有：残局 3 + 焦点 2；G13 复盘 8/8）；无头三档布局、候选/试下/练习/答对/键盘回车均通过 | 完成 |
| 2026-12-03 | **P0 复盘准确性修复**：`computeBestMoves` 候选枚举改为「落子前基线 + 包含实际落点」，修复实际手被 `if(board[r][c])` 排除导致 Δ 恒为正；`report_review` P0-3 由 11/12 → **12/12** | 完成 |
| 2026-12-03 | **P2f 等级分与自适应对手**：新增 `src/features/elo.js`（玩家 Elo/RD/执色战绩/见习、按期望胜率最接近 50% 选档并带滞回与胜率带）；对局页新增自适应开关，报告页新增 Elo 卡；代理新增只读 `GET /elo`；新增 `scripts/elo_rate.py`（Bradley-Terry）+ `engine_match.match()` 结构化统计；AI 对战页新增引擎等级分卡；`tests/unit/elo.test.js` 6 例。**验证**：build 643510 字节、check_syntax 38 模块、check_docs PASS、单测 236/236、一致性/Python/自对弈全 PASS；无头冒烟（1440×1000）无 JS 异常，Elo 卡/引擎榜/自适应选档均按预期渲染 | 完成 |
| 2026-10-03 | 本路线图落盘（`docs/ROADMAP.md`），并接入 INIT / README / ARCHITECTURE / DEVELOPMENT / AGENTS 的文档指针 | 完成 |
| 2026-10-03 | P0-1 残局杀题：新视图 + 10 题题集 + 棋型判定（`features/puzzle.js`） | 完成（判定语义见 [DESIGN_PUZZLE.md](DESIGN_PUZZLE.md)） |
| 2026-10-03 | Q2 每日挑战判定由「坐标相等」改为「语义判定」（make/block） | 完成 |
| 2026-10-03 | 全量按钮级 E2E 测试套件 `tests/e2e/` 落盘（18 组 217 用例，100% 通过） | 完成，报告见 [TEST_REPORT_FULL_20261003.md](TEST_REPORT_FULL_20261003.md) |
| 2026-10-03 | 修 E2E 查出的 4 项缺陷：残局页空白（模板缺 `</section>`）、每日挑战点不动（`Progress._dailyCanvasInit` 未定义）、认输被判和棋、`index.min.html` 交付漂移 | 完成，均已留回归门禁用例 |
| 2026-10-03 | `build.py` 默认压缩 + 构建戳 + `make_dist.py --check` 新鲜度校验 | 完成 |
| 2026-10-03 | 阶段 0 收口：`logic_flow.test.js` 实为 72/72 全绿且已注册（原「14 项失败」为过期信息）；`fallback.js` 死分支已修；`DEVELOPMENT.md` 的 Git/路径信息更正；`ARCHITECTURE.md` 的 `DOMContentLoaded` 陈旧描述更正；`main.js` 的 `winprob_light.js` 陈旧引用更正 | 完成 |
| 2026-10-03 | 0.4 新增 `scripts/check_docs.js` 文档/代码一致性门禁（视图结构、档位数、端口、引擎、数量、交叉指针），并注册进 `run_all.js` | 完成 |
| 2026-10-03 | **顺带查出并修复**：自研融合引擎 `fusion` 一直不可用（`scripts/fusion_engine.py` 不在 import 路径，报 `No module named 'fusion_engine'`）；`ENGINE_LABELS` 的键写成了 `fus`（代理认 `fusion`），单人对局路径会把 `fus` 原样发给代理 | 完成，已开放到「地狱」档与 AI 对战 |
| 2026-10-03 | 1.1 视图注册表 `src/app/views.js`：`VIEWS` 声明式注册 + `showView()` 统一处理高亮/重绘/aria + `location.hash` 深链 | 完成，E2E 有 hash 深链/非法 hash 回退用例 |
| 2026-10-03 | 1.8 可访问性（部分）：nav `role=tablist` + tab `aria-selected/aria-controls` + view `role=tabpanel`；6 个 canvas 补 `aria-label`；3 个遮罩补 `role=dialog aria-modal` | 完成（焦点陷阱未做） |
| 2026-10-03 | **P0 工程绿色轮**：分发包 bat 重写为完整逻辑（健康检测→exe→Python 回退→30s 超时弹窗→开 index）；新增 `scripts/check_dist.js` 13 项自检门禁；**G2 由打包置空 + `make_dist.py --check` 断言双保险解除**；G3 解除 | 完成，`make_dist.py --check` 退出 0、`check_dist.js` 13/13 |
| 2026-10-03 | 新增设置面板（主题/音效）+ 战绩·成就弹窗（段位/胜率/成就点亮），侧栏常驻战绩摘要 | 完成，G18 有专用用例覆盖 |
| 2026-10-03 | 修掉 2 个**用例**缺陷（G11 唯一性空间仅 5 种取值撞 MD5 去重；G18 把模态内 `#myStats` 误列为常驻控件）→ 全量 E2E **222/222 通过** | 完成，报告见 [TEST_REPORT_FULL_20261003.md](TEST_REPORT_FULL_20261003.md) |
| 2026-10-03 | 文档收口：`SCORING.md` 移入 `gomoku/docs/` 纳入版本管理；§六 指引与勘误表对齐（G2/G3 已解除、无封顶可解）；T8 三个未跟踪文件处置（2 入库 + `start.html` 加 ignore） | 完成 |
| 2026-10-03 | **残局九等升级**：题库 10 → 46 题（人工 10 + 程序生成 36），分九等（入门→炼狱）；1–3 等一手杀（成五/活四/四三/双三/双四），4–9 等为连续冲四 VCF 2→≥8 手连杀；新增 `scripts/gen_puzzles.js`（引导撒子构造 + worker VCF 逐点 fixed 验证）与 `scripts/verify_puzzles.js`（独立重建棋盘复核，36/36 PASS），数据落 `src/features/puzzle_data.js`；UI 加九等筛选条与连杀手数提示。**关键修复**：`threatOf`（识别跳冲四/跳活三）由 worker 移入 `core/rules.js` 同源共享，残局判定改用 `threatShapeView`，修掉生成题含跳形时漏判的口径不一致；全套 147 前端单测 + 一致性 + 代理 + 自对弈全绿，浏览器残局页真实落子（正确/错误/跳形/翻题/筛选）0 控制台错误 | 完成 |
| — | 阶段 1 余项：1.2 状态层 Store、1.3 `src/api/` 契约层、1.4 `.seg` 组件化、1.5 `AI_REGISTRY`、1.6 模板瘦身、1.7 CSS 分层、1.8 焦点陷阱 | **未做**，等 D1 确认是否继续 |
| — | 阶段 2：棋力报告 P0-2、最佳着法 P0-3 | **未开始**，等 §13 的 D2 拍板 |
| 2026-11-04 | 新文件夹（扁平结构）前端视觉/交互打磨：删 template 孤立标签、残局与引导 emoji→feather 线条 SVG、引导文案 33→107 题、25 处硬编码色→设计令牌、10 处内联样式→CSS 类、.board-wrap 加 vh 约束修复 1320×900 棋盘截断、补 pattern-opt/ab-opt 键盘焦点环；UIC 绘制色常量移至 core/constants.js（修复单测 `UIC is not defined`） | 完成：前端单测 163、一致性 1230、Python 33、文档门禁全绿，6 视图无头截图 + console 零错误 |
| 2026-11-05 | **首屏不滚动布局改造**（解决"需滑动滚轮才能看见所有按钮"）：`@media(min-width:961px)` 内 `.game-layout` 固定为 `calc(100vh-166px)`、`.board-card` 由 grid stretch 给确定高度并 `min-height:0`、`.board-wrap` 用 `flex:1 1 auto`+`aspect-ratio:1` 收缩为正方形、右侧 panel 取消 sticky 在固定高度内独立滚动；同期右侧面板专项（AI 难度 2×2、未选中提亮、卡片间距、滚动条美化、质感选中态）与全按钮按压反馈（154 覆盖/8 禁用/0 未覆盖）。三档（1366×768/1440×900/1920×1080）实测 bodyScrollH=视口（整页不滚动）、6 按钮全部首屏可见、board-wrap 371/503/683 正方形、canvas 跟随 | 完成：构建戳 40a5c40309684176，verify_panel/verify_coverage/check_docs 全绿，run_all 1230 单测+自对弈冒烟 PASS、末行"全部测试通过"；正式版未动 |

| 2026-11-05 | **胜率显示平滑**（解决"落子后百分比浮动过大"）：诊断确认三根因——①算杀硬阈值（0.99/0.95/0.05/0.01）悬崖式跳变且相邻手算杀命中/解除/反杀致极端横跳（最严重，实测单步 98pp）；②静态占位（K42000/e 底/无算杀）与 Worker 精算（K50000/10 底/搜索/节奏/算杀）两套口径差，"先占位再精算"产生二次跳变；③黑白交替节奏奖励+棋型形成 4–6% 固有锯齿。采用风险最低的**显示层 rAF 平滑**：`play_ui.js` 新增 `_wpTarget/_wpShown/_wpRaf` 状态与 `WP_TAU=320`，每帧按 `k=1-exp(-dt/320)` 指数趋近真实目标；终局/空盘（含重开、悔到空盘）立即定位不缓动；真实目标值照常入 `_probTrace`（存档与显示解耦，trace 语义不变）；`styles.css` 去掉对局页 `.wp-fill` 的 0.5s CSS transition（避免与 rAF 双重平滑、填充滞后于数字），报告页入场 transition 保留。底层算杀/评估/sigmoid 语义零改动 | 完成：构建戳 330ac603ceb3ea9d，verify_winprob 喂 99%→1%→99% 极端序列实测最大相邻帧仅 7pp、终局立即 100、空盘立即 60；check_docs/run_all 全绿（前端单测 163 + 一致性 1230、0 失败，hard 冒烟 2 局 PASS），三档无头截图无回归；正式版未动 |
| 2026-11-05 | **胜率计算模块稳定性优化**（按提示词逐条比对后只补缺口，不重复实现已有能力）：① **修正迭代加深根层识别**——原用 `depth === WR_MAX_DEPTH` 识别根层，但 d 为 1..12 且 250ms 预算通常只完成 4~6 层，导致 PV move ordering 与根层威胁偏置几乎从不生效；改用本轮实际 d（`_wrRootDepth`），真正落地「复用上一层最优着法排序」。② 动态 Top-K：`WR_BRANCH` 固定 20 → `_wrBranchFor(d)` 阶梯 20/16/12，浅层多、深层少，降低超时中断概率。③ Worker 返回 `{prob, depth, forced}`：以迭代加深完成的完整深度作 **Minimax 版置信度**（对应提示词的 MCTS 访问次数），浅层估值向先验（上一手已采纳值）收缩；算杀/终局短路 `forced=true` 置信度恒满不收缩。④ 算杀硬阈值 0.99/0.01/0.95/0.05 四档收敛为 `WR_KILL_STRONG=0.97` / `WR_KILL_WEAK=0.90` 两档，减小单步阶跃幅度。⑤ 显示层补 ±1.5% 死区（相对已采纳目标累积判定，防永久滞后）；占位由 `winProbRaw` 改为沿用上一手精算值并标记 `provisional` 不写 `_probTrace`，消除两套口径造成的二次跳变。**已具备故未重复实现**：迭代加深 + aspiration windows 超时回退、Zobrist 置换表（精确/上下界）、连续棋型评分、Killer/History/PV 排序、rAF 指数平滑（等价 EMA）；MCTS 的 sims / 探索系数分支不适用于本项目。**边界**：仅改胜率评估路径，未新增搜索算法、未改 AI 走子棋力，遵守 §1 `worker.js` 冻结约定。 | 完成：构建戳 `ca99dcf183092926`；新增 `tests/unit/winprob_stability.test.js`（11 项含反向对照）并注册进 `run_all.js`；check_syntax / check_docs / run_all（174 单测 + 1230 一致性 + 33 代理 + hard 自对弈 2 局）全绿；`verify_winprob.js` 极端序列最大帧跳变 7pp → 4pp，新增 `verify_winprob_stability.js` 12/12 PASS；正式版未动 |
| 2026-11-05 | **绿色分发包同步 + G2 解除**：打包前先核对 `sanitize_llm_config()` 的写入路径——它只写 `正式版/llm_config.json`，**不回写源配置**；含 Key 的副本先备份到 `开发/backups/`（已被 .gitignore 排除）。本机未安装 PyInstaller，完整命令实跑失败（`No module named PyInstaller`，退出码 1），改用 `--skip-exe`：本轮未改代理源码且 `dist/` 与分发包 exe MD5 一致，语义等价。脚本完成 index.html 同步、启动资产重写、运行时日志清理、Key 清空与 zip 重打。**备份→打包→恢复闭环**：把备份的 `api_key` 写回 `开发/llm_config.json`（保留原有 model/port），使本机开发版大师档可用；分发包与 zip 保持空 Key。 | 完成：`index.html` 构建产物 / 正式版 / zip 三处均 641080 字节且 MD5 一致（`dfb05ddb…`）；分发包与 zip 的 `api_key` 均为空；`make_dist.py --check` 退出码 0（「分发包已与构建产物同步」）；源配置恢复 Key 后复跑 `--check` 仍全绿。**残留风险**：分发包 `gomoku_server.exe` 仍为 10/16 构建，而代理源码在 11/04–11/05 有未提交改动；正式对外发布前需安装 PyInstaller 跑一次完整 `make_dist.py`。 |
| — | **下一轮根治项与决策（不阻塞本次交付）**：① **Key 管理机制化**——拆为 `llm_config.json`（空 Key 模板，进版本库）+ `llm_config.local.json`（真实 Key，加入 .gitignore），打包脚本永远只读模板，G2 从机制上不再触发，无需每次靠 `sanitize_llm_config()` 兜底。② **AI 对战实验室采样层不做降噪**——采样与导出保持 Worker 原始精算值；EMA/死区属显示层信息损失，会抹平棋力与胜率的真实分布，污染调试口径（与「只动胜率评估路径、不改棋力」边界一致）。若观感确需处理，只在渲染曲线时做一次轻量 EMA 并在 UI 标注「显示已平滑，采样为原始值」，或提供「原始 / 平滑」切换且默认原始；不改 Worker 契约、不动 trace。 | 待办（已记录，未实施） |
| 2026-11-05 | **阶段结项**：本阶段（首屏不滚动布局 → 胜率显示平滑 → 胜率计算稳定性 → 绿色包同步 / G2 解除）完成并全量验证通过，变更明细见 [CHANGELOG.md](CHANGELOG.md) 2026-11-05 条目。**下一轮 P0 完成度核对（避免重复劳动）**：右侧面板对比度（`styles.css` 未选中提亮 + hover）、AI 难度 2×2（`#diffSeg` 覆盖通用 `.seg-grid`）、滚动条美化（`.panel` 专用 6px 与全局 8px 渐变）均已在 11/05 首屏改造轮落地并有 `verify_panel`/`verify_coverage` 验证；**仅「棋子微动效」未做**——`board_render.js` 仍为静态 `drawStone` + lastMove 标记，`styles.css` 的 `pz-stone-bounce` 只作用于残局页。下一轮 P0 应只做对局页落子微动效，勿重复前三项。 | 完成（结项；落子微动效后续已落地，见 §15.2） |
| 2026-12-01 | **fusion 自研引擎算法升级（fusion-2.1）**：① **底层提速**——一次性预计算 `LINE4`（每点 4 方向 9 格坐标）/`NEIGH2`（2 格邻域含距离档）/`RAY4`（四方向射线）；`_collect` 改脏格时间戳复用缓冲 + 查表（去掉每格 `in_board`/`max`/`abs`）；`line_score` 用 `str.translate` 重映射 + (线,色) 记忆化；`has_four_pat`/`has_live_three_pat` 由 25 次 Python 循环改为 5 次子串查找（`11111` 刻意不算四，避免禁手把成五误判双四）；`win_run` 一次扫描同时给「是否成五 + 最长连」；`win/vcf/vct` 三套全盘扫描合并为一次 `_scan` 并按 Zobrist 缓存；评估按 (Zobrist, 行棋方) 缓存；缓冲区改线程局部（代理多线程）。② **搜索算法**——PVS（根层全窗口、其余零窗口 + 失败复搜）；LMR（depth≥3、第 3 个候选之后、且该手未造三，先减 1 层，超 alpha 再按原深度复搜）；四连延伸（落子后同色连子 =4 时该路径深度不减，单路径上限 3 次）；动态分支宽度（20/16/14 → 递减到 8）；TT 跨手复用（由 engine 持有，替代每手新建）；浅层威胁排序（落子后最长连 + history）；按威胁触发的静态延伸（只有上一手造出 ≥3 连才在叶节点跑 `leaf_has_four` + 浅层 VCF）。③ **预算**——`max_depth` 12→30（改由时间决定，不再提前撞顶）、`kill_budget` 上限 450→1200ms。**实测（本机 i7-255HX）**：节点吞吐 159 → 4212 节点/秒（**26.5×**）；1s 预算平均深度 1.33→1.93、最难局面 d3→d5；3s 预算平均 1.60→2.40，单局最高 **d3→d6（+3 层）**；残局真题命中率 20%→25%（80 题 / 300ms）；延伸消融 ext_limit 0/2/4/6 = 18%/21%/21%/21%，取 3。 | 完成：引擎单测 11/11；Python↔JS `threat_of` 对拍 24000 探测点 100% 一致（棋型语义零改动）；一致性 1230/0、文档门禁 PASS、hard 自对弈冒烟 PASS。前端单测有 1 项**既有**失败（`report_review` P0-3，仅加载 `src/` JS，与本轮 Python 改动无关）。正式版未同步 |
| 2026-12-02 | **P2i（二）：死代码清理**——先盘点（`docs/DEADCODE_AUDIT_P2i.md`，28.6 KB，逐条附 `rg` 证据）后删除：**15 个零引用顶层函数**（`getAIOption`/`getEngineLabel`/`playWinSound`/`playLoseSound`/`playHintSound`/`_pzGetCurrentLevel`/`toggleWrongOnly`/`_pzIsWrong`/`_animateStonePlace`/`_animateWinFlash`/`showSolution`/`_saveCustomPuzzles`/`exportFavorites`/`srsLabelOf`/`whatifActive`）、**39 个零使用 CSS 类 + 2 组 keyframes + `#pzWrongOnlyBtn` 死按钮**（`dsp-ok/err/warn` 因 `"dsp-"+kind` 动态拼接而保留）、`scripts/make_dist.py` 删 `--with-key`/`inject_key()`、去商汤化收尾（档位标签「商汤 DeepSeek」→「玩家自配」、合规文案与注释去服务商名，`rg '商汤|SenseNova' src` 归零）；磁盘清理根目录一次性脚本 3 个、`*.bak` 5 个、`__pycache__`×3、旧日志与 `build/gomoku_server`。**保留待定**：`store.js`/`api.js`/`AI_REGISTRY` 注册表（ROADMAP 1.2/1.3/1.5 未拍板）、`puzzleSolutions()`、`_startContinueGame()`、`fusion_engine_v1.py`、`test2.py`、`test_puzzle_gen.py`、`blind-on`/`hl` 混排选择器。**验证**：check_syntax 37 模块、build 723308 B、check_docs PASS、一致性 1230/0（仅既有 P0-3 1 项失败）、无头 6 视图切换 `exceptions=[]/consoleErrors=[]`、设置面板字段全可编辑且无「环境变量」字样、`verify_model_config.js` 47/47 | 完成（明细与删除证据见 CHANGELOG P2i 二） |
| 2026-12-02 | **P2i（一）：配置去开发者化**——删环境变量覆盖（SENSENOVA_API_KEY / LLM_BASE_URL / LLM_MODEL / LLM_TIMEOUT / LLM_PORT）、删内置商汤 base_url 与默认 model、配置链收敛为 `llm_config.local.json`（面板）> `llm_config.json`（初始），不再读外层/example；`/config` 去掉 `config_source/env_override`，`/health` 去掉 `provider`；面板删环境变量锁定逻辑。**本机实测（Machine 级 SENSENOVA_API_KEY 仍在）**：移走全部配置冷启动 → `/config` 为空（未配置）→ 面板填 mock → 保存 → 测试连接 → `/ask` 命中 mock；`verify_model_config_cold.js` **17/17**、`verify_model_config.js` **47/47**、Python 单测 **59/59**，环境变量清空后同样通过 | 完成（明细见 CHANGELOG P2i 一） |
| 2026-12-02 | **P2h：模型自定义配置（Base URL / 模型名 / Key）**——代理去掉硬编码 `LLM_URL`：`normalize_base_url()`（兼容 `…/v1` 与完整 `…/v1/chat/completions`、去尾斜杠、只许 http/https、主机补 `/v1`）+ `CFG_LOCK` 下先原子写 `llm_config.local.json` 再热更新内存（`llm_chat` 每轮重读快照→保存免重启）；`GET /config`（仅掩码）、`POST /config`（400 中文校验、key 留空不改）、`POST /config_test`（8s 最小 chat）、`/health` 增 `base_url/config_source`；401/404/403/超时/不可达分类可读文案，日志与报错只出现掩码 key。设置页新增「大模型（DSP）」区块（回填/保存/测试连接/状态行，key 不进 localStorage·DOM·console，窄屏不溢出）。**环境变量仍最高**：`SENSENOVA_API_KEY` 等存在时保存只写文件并在 `notes`/`env_override` 如实告知（本机该变量为 Machine 级，面板 Key 会被压住，输入框已置灰说明）。**验证**：Python 单测 **59/59**；无头 `scripts/verify_model_config.js` **47/47**（mock OpenAI 验证 base_url 生效、model 透传、`/ask` 免重启、401/404/超时/不可达、面板保存+测试连接、零 Key 泄露）；`logs/proxy.log` 中测试 Key 命中 0；build 642134 字节、check_syntax 37 模块 | 完成（明细见 CHANGELOG 2026-12-02 P2h） |
| 2026-12-02 | **功能 5（P1e）：开局定式训练**——新增 `opening_data.js`（首批 5 式：花月/浦月/寒星/恒星/残月；白2·黑3 取自日连珠社 26 珠型图并与 worker `_BASE_OPENINGS.third` 旋转交叉验证；ok=1 严格取 worker 白4 候选，仅棋形有对称不变轴时补镜像点——花月两个凭「看起来对称」加的点已删）+ `opening.js`（`#openingZone` 卡片、直指/斜指筛选、动态模态 420 盘、正确金环/错误红三角+推荐点、显示定式、下一式、SRS 掌握度）+ `scripts/verify_openings.js`；疏星（与 worker 黑3 不符）与角田月（非 26 开局）剔除不猜。**验证**：verify_openings PASS 5/0；build 636158 字节；check_syntax 37 模块；check_docs PASS（JS 363 函数）；单测 229/230（既有 P0-3）；`tests/unit/opening.test.js` 6 例；无头 `scripts/verify_opening.js` **15/15**（截图 `_shots/p1e/*.png`） | 完成 |
| 2026-12-02 | **功能 3（P1c）：复盘 What-if 分支推演**——新增 `src/features/whatif.js`（origin 深拷贝快照、`whatifStart(ply)` 从任意手分叉、`whatifDrawCmp` 原线灰/分支金同图对比、`whatifBack` 回填终局并释放快照、`whatifExit` 清局）；`ui_core.updateSnapbar` 增 `#reviewWhatif`「在这里换我下」；`game.endGame` 增推演早退（不计战绩/不弹复盘）+ `saveGameRecord` 双保险；`play_ui.renderWinProb` 在精算落地后调 `whatifRefresh()`（修掉「分支线永远滞后一手」）。**验证**：build 618200 字节、check_syntax 35 模块、check_docs PASS（JS 346 函数无重名）、单测 223/224（既有 P0-3）、`tests/unit/whatif.test.js` 7 例、无头 `scripts/verify_whatif.js` **22/22**（截图 `_shots/p1c/*.png`） | 完成 |
| 2026-12-02 | **功能 4（P1d）：中途续盘 / 自动暂存**——新增 `src/features/resume.js`（`gomoku_draft`，400ms 防抖 + 卸载兜底；结构/语义双校验：首手黑、不重复占位、手别连续、中途不得已终局；7 天过期静默清除）；`#resumeOverlay` 询问续盘（每会话一次），`resumeContinue` 走 `loadPosition` 重放并**在其后**覆盖计时字段。`game.js` 加 4 个 `typeof` 钩子（placeStone/undo/setHandicap→schedule，endGame→clear），`views.js` mount 补 `resumeOffer()`，草稿键**不入备份**。踩坑：卸载兜底最初会删掉「正等用户续盘」的草稿，已改为只写不删。**验证**：build 607929 字节、check_syntax 34 模块、check_docs PASS、单测 216/217（既有 P0-3）、`tests/unit/resume.test.js` 15 例、无头 `scripts/verify_resume.js` **13/13**（截图 `_shots/p1d/*.png`） | 完成 |
| 2026-12-02 | **功能 2（P0b）：SRS 间隔复习 + 真实弱点闭环 + 自适应每日队列**——新增 `src/features/srs.js`（`gomoku_srs`，SM-2 简化：答对 1→3→7 天、答错回 1 天；`srsDueList/srsAdaptiveQueue/srsWeakTags`；旧 `gomoku_puzzle_wrong` 幂等迁移且旧键保留）；残局页「今日复习 (N)」+ 队列提示条、报告页「今日复习」+ 弱项「按弱项开始复习」、每日弹窗「先复习到期错题」、`trackPuzzle/submitDaily` 写 SRS；`backup.js` 新增 `gomoku_srs` 白名单 + 逐题按 `last` 合并（`_gbMergeSrs`），草稿键仍不入备份。**验证**：构建 597815 字节 / 戳 `45b21e7369aaca2e`；check_syntax 33 模块、check_docs PASS、单测 201/202（唯一失败为既有 `report_review` P0-3）、一致性 1230 / Python / 自对弈冒烟全 PASS；新增 `tests/unit/srs.test.js`(6) + `backup.test.js`(3)；无头验收 `scripts/verify_srs.js` **27/27**（旧错题迁移、徽标、队列、due 变化、刷新保留、弱项入口、造漏防样本防守判 15 分、零 JS 异常），截图 `_shots/p0b/*.png` | 完成（明细见 CHANGELOG 2026-12-02） |
| 2026-12-02 | **fusion-2.3 复测 + 确定性测量设施（结论：未证实棋力提升）**：因 400ms 时间型 A/B 同命令复跑出现 8:12 / 8:4 / 6:6，先补测量设施——① `Searcher` 新增 `depth_only`（按 `max_depth` 搜到底）与 `node_limit`（按节点数封顶）两种可复现模式，`FUSION_FIXED_DEPTH` / `FUSION_NODE_LIMIT` 接入 `choose_move`，固定模式下跳过时间型 `find_kill`；② `Solver` 新增「单次 `vcf()` 调用节点上限」（`vcf_node_cap`，默认 0），修掉叶节点 quiesce VCF 在 `deadline=inf` 下退化成指数爆炸（实测某中局单步 **27 秒**/3072 节点）；③ 置换表杀棋分按 ply 归一化（预防性）。**复测**：同命令双跑逐局一致（含手数）、非法着法 0；组合威胁消融 16 局 **开 8 : 关 7 : 和 1**（无优势）；深度 4 vs 3 对照 6 局 **1:4:1**（偶数层偏保守，深度模式不能比较不同深度）。**结论**：上一轮 27:13 按噪声处理、不再作为 2.3 提升证据；组合项保留但不宣称收益，下一轮转向评估函数的奇偶层偏好校准。 | 完成：引擎单测 11/11、导入正常、确定性双跑一致；CHANGELOG 已加更正说明；正式版未同步 |
| 2026-12-02 | **fusion 自研引擎第三轮升级（fusion-2.3）：组合威胁评估 + 地平线终局修正**：上一轮实测「深度不再转化为胜率」，本轮改评估与叶节点判断——① `patterns.line_shapes` 给出每线双方已成型威胁计数（与 `evaluate._line_shape_counts` 同口径、按线串记忆化），`evaluate.combo_bonus` 加**双四 +300k / 四三 +250k / 双活三 +90k**，`evaluate_for` 与 `EvalState.score` 同时接入（7324 次对拍 maxdiff=0，`FUSION_COMBO=0` 可关）；② `quiesce` 加 O(1) 终局判断——己方盘上有四→必胜、对方有活四→必败，修掉「地平线把对方活四当普通局面」的误判。**实测**：对 fusion-2.2 A/B 400ms **27:13（67.5%，p≈0.019）**；同开局配对消融 组合开 14:6 / 组合关 8:12；残局 80 题 **80/80**、送杀 0；600ms 探针吞吐 15307→**16679 nps**（平均深度 4.15→3.55 属终局修正后的提前止深）。 | 完成：引擎单测 11/11、增量评估对拍 maxdiff=0、Python↔JS 12000 探测点 100%、一致性 1230/0、文档门禁 PASS；正式版仍未同步（需重打 exe）**（注：A/B 数字已按上一条复测更正为噪声）** |
| 2026-12-01 | **fusion 自研引擎第二轮升级（fusion-2.2）**：剖析驱动——① 新增 `evalstate.py` 增量评估（维护 58 条线，`place/undo` 只重算经过落点的 4 条线；与 `evaluate_for` 7324 次随机比对 `maxdiff=0`）；② 热路径扁平化（`threat_of(need_minor=False)` 快路径、`NEIGH2F`/`RAY4F`、`_collect(flat,stones)` 双通道，200 局面逐项一致）；③ **必堵点改写**为「遍历对方极大连续段、按方向累计段长 ≥3」，`_collect` **53.2→34.6µs（-35%）**，600 例与旧实现逐项一致；④ 搜索层加 LMP、`root_moves` 堵点窄根搜索（5 个局面 d=0→d=4~6）、根宽度 20→16；⑤ 修复 `SearchTimeout` 深递归导致**调用方棋盘被污染**（残局基准非法着法 6→0）。**实测**：20 局面/600ms 平均深度 3.6~3.85→**4.15**、吞吐 7858~9916→**15307 nps**；12/16/20 手 1000ms 平均深度 1.33→**2.80**、节点/秒 141→**7762**；残局 80 题 79~80/80（送杀 0）。**新旧 A/B 20 局 = 新 11 : 9 旧（55%）**，方向为正但不显著（p≈0.41），下一轮应转向评估特征与威胁空间。 | 完成：引擎单测 11/11、Python↔JS 12000 探测点 100%、一致性 1230/0、文档门禁 PASS、自对弈冒烟 6 局 exit 0；前端单测 1 项**既有**失败（`report_review` P0-3，与本轮 Python 改动无关）；正式版未同步 |
| — | **下一轮迭代排期**：**P0 前端 UI 打磨**——对局页落子微动效（Canvas 层轻量 scale / 淡入，注意与 Worker 落子时序的竞态，需补回归用例）；右侧面板对比度 / 2×2 / 滚动条三项已核实完成，不重做。**P1 Key 管理根治**——落地 `llm_config.json`（空 Key 模板入库）+ `llm_config.local.json`（真实 Key，加入 .gitignore）；代理读取优先级 `local > 模板`，`make_dist.py` 只读模板，废止手工备份/恢复与 `sanitize_llm_config()` 兜底，彻底解决「开发 / 打包 / 分发」三处 Key 冲突。**P2 编译流程固化**——新增 `release.bat`（或 Makefile）：校验/安装 PyInstaller → 重打 `gomoku_server.exe` → `python build.py` → 完整 `python scripts/make_dist.py` → `make_dist.py --check` → 全量核验脚本，任一步失败即中止，防止「只同步前端、忘打新 exe」复发（本轮已踩：分发包 exe 仍是 10/16 构建）。 | **已完成（2026-12-03）**：release.bat 已落地并接入 PyInstaller/构建/门禁/打包/隔离冒烟；P0 落子微动效后续已落地（`board_render.js` Canvas 缩放 + `tests/unit/drop_anim.test.js`）。 |

### 待拍板（见 §13，UI 侧的默认建议）

| 编号 | 问题 | 默认建议 |
|---|---|---|
| D1 | 阶段 1 深度：全面重构 vs 只加视图注册表 | 先做「视图注册表 + 契约层」小步，不动 worker.js |
| D2 | 棋力报告数据源：本地 `localStorage` vs SQLite | 以本地为主，SQLite 仅做 AI 对战的交叉验证 |
| D3 | 杀题题源：手工题集 vs 求解器生成 | 手工题集 + 求解器做「唯一解」校验（当前 10 题已双验证） |
| D4 | 失误阈值：胜率跌落多少算「可优化」 | 沿用复盘现有的 `computePivots` 阈值，先不另立标准 |

### 15.1 历史任务总览（2026-10-03 快照，勿作为当前计数）

> **2026-12-05 口径修正**：本表是 2026-10-03 的历史看板，保留用于追溯；其中多项已在后续轮次完成，
> 以下“已完成/剩余”数字不再作为当前排期依据。当前真实剩余项见 §15.2。
> 明细仍见 [`docs/待完成/`](待完成/README.md)，但该目录同样按历史快照处理。

| 分类 | 历史项数 | 当前口径 |
|---|---|---|
| 待拍板决策（原阻塞源） | 5 | D5 已决；D2/D3/D4 已由后续实现与产品定型覆盖；D1 已拍板但产品定型后**暂缓执行**；当前无阻塞源 |
| 阶段 1 余项 | 7 | 1.1 视图注册表、1.8 焦点陷阱已完成；1.2–1.7（Store/API/组件/AI_REGISTRY/模板/CSS）**暂缓**，无具体维护阻塞前不启动 |
| 阶段 2 余项 | 8 | P0-2 棋力报告、P0-3 最佳着法已完成；P0-1 基础版与主要增强已完成，剩余仅按需扩题 |
| 阶段 3（P1） | 5 | 限时模式、多引擎会诊已有实现与 E2E；其余按需，不进入当前阶段 |
| 阶段 4（P2） | 5 | 按需；当前不排期 |
| 技术债与观察项 | 8 | T1–T5、T8 已处理；T6（INIT.md 是否入库）保留待确认 |
| 测试覆盖盲区 | 3 | C3 焦点陷阱、C2 dsp 成功路径已覆盖；C1 已补 `E2E_SLOW=1` 慢速 6 手抽样 |
| **合计** | **41** | **历史快照，计数已失效；以 §15.2 为准** |

#### 已完成但旧看板未更新（有代码/测试证据）

- **P0-2 棋力报告**：`src/features/progress.js` 已实现胜率曲线、开局分布、失误类型、分难度胜率、周/月趋势；`src/template.html` `#view-report` 有对应卡片。
- **P0-3 最佳着法**：`src/ui/ui_core.js` 的 `computeBestMoves` 已用于复盘关键手、候选对比与“练这一手”。
- **焦点陷阱 / 键盘导航**：`ui_core.js` 的 `trapFocus/releaseFocus` + E2E `G19.1–G19.4` 已覆盖。
- **限时模式**：E2E `G19 限时模式` 6/6 通过；**多引擎会诊**：E2E `G7` 覆盖 `vote`。
- **残局题库**：当前 107 题九等，含東海連珠会真题与生成题；`scripts/gen_real_puzzles.js`、`scripts/verify_puzzles.js` 已在用。

### 15.2 当前真实剩余项（2026-12-05）

> **v3.2.3 后更新**：v3.2 复盘归因、v3.2.1 C2、v3.2.2 队列完整棋谱预览、v3.2.3 按来源加权采样均已完成。当前 P2 数据面没有剩余必做项；C1（eng/ultra 连续落子）已于 2026-12-05 用 `E2E_SLOW=1` 跑通全量 **260/260（276.0s）**，不再列为未覆盖。D 阶段暂缓项不变。
>
> **2026-12-05 技术债复核**：T1/T2/T3/T4/T5/T6 已由现有代码、E2E 与分发包实测闭环；T7 属产品定型下的有意保留。P0 落子微动效已落地（`board_render.js` + `tests/unit/drop_anim.test.js`），旧排期中的“仍待办”不再成立。

| 优先级 | 项 | 状态 | 说明 |
|---|---|---|---|
| P1 | 复盘失误归因与自动主练习 | 已完成 | 对手逆转手回移到玩家上一手，`impactDelta` 保留真实影响；G24.2 不注入验证“自动识别 → 研究室/SRS”，E2E 256/256；`release_full` 通过并产出 v3.2 包 |
| P1 | 后台队列 G22 E2E | 已完成 | G22.1–G22.7 覆盖表单收敛、旧代理降级、断线退避/恢复、启动禁用、进度、完成刷新、取消与已保存棋谱打开；全量 256/256 |
| P1 | 队列网络超时、退避与恢复 | 已完成 | `spqPost` 8s 超时 + AbortController；轮询失败按 1.6→8s 退避并保留当前任务，恢复后回到 1.6s；错误区分超时/404/服务端/网络 |
| P1 | 训练 3/3 完成后的「开一局」动作 | 已完成 | 训练中心 CTA 切换为「开一局」，一次点击切到对局并启动新局；G23.1 覆盖 |
| P1 | C2 dsp 成功路径 | 已完成 | `AskHandlerTest` 覆盖合法响应与“非法→合法”重试；E2E 拦截 `/ask` 验证落子 (6,8) 与思考文案；全量 256/256、Python 93/93 |
| P2 | 按来源加权采样 | 已完成 | `/export_games weights` + 训练卡开关；平滑轮询，0 权重不参与，G20.6/G20.7 覆盖 |
| P2 | C1 eng/ultra 慢速抽样 | 已完成 | `E2E_SLOW=1` 全量 **260/260（276.0s）**；C1.1/C1.2 各 6 手，Rapfi/rapfi25 切换。真 ultra 每手 ≥60s，测试用 3s 短超时桩保留 UI 全链路，长考由 G8 覆盖 |
| P2 | 队列完整棋谱预览 | 已完成 | 完成态任务按 `game_id` 显示入口，`/get_game` + `loadPosition` + `openReview` 进入完整复盘；G22.7 覆盖 |
| 暂缓 | Worker αβ/VCF 深搜服务端化、蒸馏进 fusion、四步流水线 | 暂缓 | 需独立数据消费者与实验口径，等收口完成后再立项 |
| 暂缓 | `dsp` / `local` 入队、多 worker、优先级调度 | 暂缓 | 单用户桌面场景收益低，先保持单 worker 顺序队列 |
| 暂缓 | 阶段 1.2–1.8 架构重构 | 暂缓 | 没有具体维护阻塞前不启动，避免为重构而重构 |
| 不做 | 手机端、任何新引擎/新搜索算法、第五个一级入口 | 不做 | 产品定型 D6 与 AGENTS 已锁定 |


#### 技术债与观察项（8）

| # | 项 | 来源 | 影响 |
|---|---|---|---|
| T1 | 难度档位漂移：`DIFF_CFG` 有 6 档，`#diffSeg` 只暴露 4 档，`medium`/`hard` 界面不可达 | E2E G3 | ✅ 已闭环：`DIFF_CFG` 与 `#diffSeg` 均为 easy/hard/dsp/ultra 4 档，`medium` 已移除；`check_docs` 断言 4/4 |
| T2 | `/review` 未做入参形态校验：传数组形态 `history` 会把原始 Python 异常文本回传客户端 | E2E G15 | ✅ 已闭环：`build_review_prompt` 统一接受对象/数组形态，非法项回 `bad_history`，不再回传异常原文；E2E G15 覆盖 |
| T3 | `/ask`、`/ask_engine` 对非法坐标（如 `[[25,25]]`）不报错，回一个合法落点 | E2E G15 | ✅ 已闭环：两个入口均调 `check_moves`，非法坐标回 `code=bad_moves`；E2E G15 覆盖 |
| T4 | 无 Key 时 `/ask` 把「配置缺失」包装成 `internal error:` 前缀 | E2E G15 | ✅ 已闭环：`ConfigError` 独立回 `code=no_api_key`，E2E G15 覆盖 |
| T5 | 分发包携带运行时日志（`logs/proxy.log`、`logs/engine_stderr.log`） | 现场核对 | ✅ 已闭环：`正式版.zip` 实测无 `logs/`，仅保留引擎自带 `rapfi.db` |
| T6 | `INIT.md` 位于工作区根目录、**不在 git 仓库内** | 提交时发现 | ✅ 已闭环：`开发/INIT.md` 已入库，`git ls-files` 可查 |
| T7 | 本地对局存档上限 100 局 | E2E G4 | 保留（设计如此）：D2 拍板本地最近 100 局，不入 SQLite |
| T8 | 3 个未跟踪文件处置 | `git status` | ✅ 已处置：`docs/MIGRATION_NEW_PC.md`、`scripts/_shot_game.png` 入库（CHANGELOG 引用截图作为证据，仓库既有 `assets/*.png` 先例）；`start.html` 为纯视觉 mockup（311 行、script 仅 40 行星空动画、零游戏逻辑），已加 .gitignore 保留在磁盘 |

#### 测试覆盖盲区（3）

| # | 盲区 | 原因 |
|---|---|---|
| C1 | `eng` / `ultra` 档未跑连续落子 | ✅ 已补：`E2E_SLOW=1` 全量 **260/260（276.0s）**，C1.1/C1.2 各 6 手（Rapfi / rapfi25）；真 ultra 每手 ≥60s，套件用 3s 短超时桩保留 UI 全链路，长考由 G8 覆盖。完整对局仍未跑 |
| C2 | `dsp` 档**成功路径**未测（只测了无 Key 兜底） | ✅ 已覆盖：`AskHandlerTest` 合法响应/非法→合法重试；E2E 拦截 `/ask` 验证落子 (6,8) 与思考文案 |
| C3 | 焦点陷阱 / 键盘导航未测 | ✅ 已覆盖：G19.1–G19.4（Tab/Shift+Tab 不逃逸、关闭焦点归还、合规弹窗 Esc） |

#### 明确不做（§12，避免被当成遗漏）

在线对战 / 账号体系 / 内购 / 服务器排行榜 / 移动端适配；以及**不改 `worker.js` 的搜索算法**（立界约定，见 §1）。
