# 残局 / 杀题模式 · 设计规格（DESIGN_PUZZLE）

> 状态：**已实现**（2026-10-03）。视图/题集/判定/Q2 全部落地，146 单测全绿。
> 对齐 [ROADMAP.md](ROADMAP.md)：§1 worker 冻结约定（复用求解器合法）、§3-2 判定不准用坐标相等、
> §6 P0-1（升级现有每日挑战）、§9 契约表、§13 D3（题源手工+反挖结合）。
> 本文是该功能的规格书；实现严格按 §8 改动清单执行。

---

> ## ★ 实现落地更新（2026-10-03，九等难度版，以此为准）
>
> 初版（下文）为 10 题手工集、diff 1–3、设想引入 VCT。**最终实现有重大演进，以下面为准**：
>
> 1. **题库 46 题、九等难度**（入门→炼狱）：人工 10 题 + 程序生成 36 题，数据在 `src/features/puzzle_data.js`（`HAND_PUZZLES` + `GENERATED_PUZZLES`，合并为 `PUZZLE_ALL`，保留 `PUZZLE_SET` 兼容别名）。
> 2. **分级口径**：1 等=一步成五/活四，2 等=四三，3 等=双三/双四（均一手杀）；**4–9 等全部为连续冲四 VCF 连杀**，手数 2 / 3 / 4 / 5 / 6–7 / ≥8 对应 4→9 等。
> 3. **VCT 路线经实测放弃**：随机活二网 6000 局、高预算 VCT 0 命中，且多候选局面枚举易爆炸、工程上易产错题；VCF 准强制、堵点可显式枚举、数学可靠（搜索深度 26），8+ 手 VCF 对人类已是地狱级。UI 如实标注「连续冲四·N 手连杀」，**不冒充 VCT**。
> 4. **题源不是抄网络**：没有现成机器可读的 VCF/VCT 题库（RenjuNet 是整局、Gomocup 只给引擎）。改用 `scripts/gen_puzzles.js` 程序化引导撒子构造杀棋局面，再由 worker 搜索对每个候选点做 fixed 验证；`scripts/verify_puzzles.js` 独立重建棋盘复核，**36/36 PASS**。错题比少题更糟，故每题答案都经搜索证明。
> 5. **判定同源（关键修复）**：跳冲四（XX.XX / X.XXX）、跳活三（010110 / 011010）的识别函数 `threatOf` 原只在 worker，前端用只数连续段的 `shapesThroughPoint`，导致含跳形的生成题漏判。已把 `threatOf` 移入 `core/rules.js`，主线程与 Worker 同源注入；残局判定改用其包装 `threatShapeView(board,r,c,color)`，与 AI 搜索同口径。
> 6. UI 加九等筛选条 `#pzTierBar`（全部 + 1–9 等 chip）与连杀手数提示；`Puzzle.tier/index/solved/wrongs` 状态与上下题/提示/重开沿用下文交互设计。
> 7. 测试：`tests/unit/puzzle.test.js` 扩为 P1–P7（46 题/九等/一手杀/VCF 结构/反向对照/棋型/每日挑战），全套 147 前端单测全绿；浏览器残局页真实落子（正确手判对、错手判错、跳形题、筛选、翻题）0 控制台错误。

---

## 1. 目标与范围

| 项 | 内容 |
|---|---|
| 目标 | 独立的"残局杀题"视图：给出局面 + 先手，玩家找出必胜一手；答对给解析，答错给分支要点 |
| 判定标准 | **用 Worker 求解器判"是否杀成功"**，不比对坐标（§3-2，免疫"等价好手被判错"） |
| 本轮范围 | ① 新视图 + 手工题集（10 题起步）② 新增 2 个 Worker 求解协议 type（复用现有求解器，零新搜索）③ 测试守门 |
| 明确不做 | 题源生成器（`scripts/gen_puzzles.py` 属新代码，§3-4 单独评估，见 §13-D3 的 (b)）、限时、防守类"必堵题"、禁手规则题 |

---

## 2. 勘察结论（写代码的依据，已核对源码）

### 2.1 Worker 已有求解器（可合法复用，§1 冻结约定）
`src/ai/worker.js` 内部：
- `_wrVcfSearch(board, side, depth)` → bool：连续冲四杀（WR_VCF_MAX_DEPTH=24）
- `_wrVctSearch(board, side, depth)` → bool：连续威胁杀（WR_VCT_MAX_DEPTH=12）
- `_wrHasForcedWin(board, side, budgetMs)` → 0 / 1(VCF) / 2(VCT)
- `_wrVcfMoves(board, color)` / `_wrVctMoves(board, color)` → 杀点候选列表（提示/解析用）

### 2.2 Worker 消息协议（`worker.js:1172 onmessage`）
- 分发：`{id,type,...}`，现有 type = `move|winprob|analyze`；未知 type 返回 `{ok:false,err}`。
- 新增 type 只需加 **else-if 分支**，调既有函数即可。
- 前端封装 `callAI(type,payload)`（`worker_client.js`）已存在，直接复用。

### 2.3 既有判定缺陷实证（§3-2 不是推测，是实测）
`features/progress.js` `submitDaily`（L163）：
```js
var ok = sel.r === p.answer[0] && sel.c === p.answer[1];   // 坐标相等
```
DAILY_PUZZLES 第 3 题「活四必胜」：黑 `8,6-8,9` 四连、两端 **8,5 与 8,10 都空**，其中 `answer=[8,10]`。
→ 玩家下 8,5（同样成五）会被判**错误**。这就是"答对被判错"的现成案例。
→ 杀题模式判定必须走求解器；每日挑战的判定建议同轮一并切换（§10-Q2）。

### 2.4 每日挑战结构（杀题题集同构升级）
`{title, stones:[[r,c,1|2]], turn:BLACK|WHITE, answer:[r,c], hint, answerHint}`
UI：`dailyOverlay` 弹窗 + canvas 点选 + `submitDaily`。杀题视图复用这套骨架改造成独立视图。

### 2.5 视图/集成现状
- `template.html` 3 个 `<section class="view">`（对局/学习/AI对战）+ `nav .tab[data-view]` 切换（`play_ui.js:163`）。
- `main.js` 顶层立即执行初始化（`bindGameUI/initStarfield/bindLearnUI/bindBattleUI`…）。
- 布局类 `.game-layout/.board-card/.panel/.card/.btn-row/.btn` 已存在（上一轮视觉升级后直接复用）。

---

## 3. 判定标准（核心设计）

**玩家落子 (r,c) 后判定：**

```
1. 在副本盘面上试落用户颜色 → board'
2. if checkWinAt(board', r, c)  ⇒ 判"胜"（五连最强，绕过求解器边界）
3. else callAI("forcedwin", { board: board', side: 用户色, budgetMs: 800 })
      ⇒ kind ∈ {1,2} → 判对（构成必胜杀形）；kind = 0 → 判错
4. 判错时 callAI("killingmoves", { board: board', color: 用户色 }) 拿杀点列表做"解析提示"
```

**为什么这样判（§3-2 的直接落地）**
- 任何真正构成杀的手（含等价解）都会让 `_wrHasForcedWin` 返回非 0 → 判对；
- 单活三 / 单冲四等非必胜手 → 返回 0 → 判错（恰好也是"不是必胜手"的语义）；
- 不再存在"下对点被判错"。

**写代码前必须确认的语义点（已列入 §11 待办）**
1. `_wrVcfMoves/_wrVctMoves` 是否要求"轮到 side"——决定 forcedwin 调用的盘面语义（用户落子后的新局面调 side=用户，语义应为"从当前局面起用户有连续杀"）。
2. VCT(12) 对**单活三**是否会误判为有杀（若会，单活三会被判对，需在 ops 里排除或加参考解兜底）。
3. `checkWinAt` 对"用户落子即成五"必须先于求解器，避免 `_wrVcfSearch` 对已胜盘面行为不确定。

---

## 4. Worker 协议扩展（新增 2 个 type）

| type | payload | 响应 |
|---|---|---|
| `forcedwin` | `{board, side, budgetMs}` | `{ok, kind:0|1|2}`（0=无杀） |
| `killingmoves` | `{board, color}` | `{ok, moves:[{r,c}]}`（杀点候选，提示/解析用） |

实现：`worker.js onmessage` 加两个 else-if，body 直接调用既有 `_wrHasForcedWin` / `_wrVcfMoves`+_`wrVctMoves`。零新搜索，符合 §1 冻结约定。

---

## 5. 题集设计（起点 10 题，手工题）

结构（与 DAILY_PUZZLES 同构 + 升级字段）：
```js
{ id:"k1", title:"活四成五", diff:1, cat:"进攻",
  stones:[[8,6,1],[8,7,1],[8,8,1],[8,9,1],[7,7,2],[9,7,2]], turn:BLACK,
  desc:"黑已有活四，两端皆空，走出成五的一手。",
  answer:[8,10], hint:"活四两端任一落子即成五——先看黑方哪条线是四连。",
  answerHint:"无论 8,5 或 8,10 都成五，本参考解取 8,10。" }
```

- **`answer` 仅作参考解与提示，判定不用它**（防 §3-2）。
- 题面必须经**求解器预验证**（测试 G 组做）：`answer` 点落子 → forcedwin≠0；随机 3 个非答案点 → forcedwin=0（反向对照，防"整盘皆杀"的坏题）。
- 难度分级沿用 diff 1-3（连五→双活三/四三→双杀/VCF）。
- 全部自由规则（无禁手）：双三/四四对黑是禁手，杀题若出现这些形必须标注自由规则。

---

## 6. 交互设计（用户旅程）

1. nav 新增 **「残局」** tab（`data-view="puzzle"`）→ `view-puzzle`。
2. 左棋盘（`renderCanvas`，自动继承上一轮的 wood 主题）＋ 右侧面板：
   - **题目卡**：题名 / diff-dots / 题面 / 进度（第 x/N 题）
   - **结果条**：正解 → "正确！"+ answerHint；错误 → "这手不是必胜手"+ 朱砂提示
   - **操作卡**：提示（1 次，用 killingmoves 标出可杀点 ring 标记）、重试、上一题、下一题
3. 答对/答错埋点 `GA.track("puzzle",{ok})`（复用合规埋点，受 collect&&agreed 门控）。

---

## 7. 数据模型与兼容
- 新题集 `PUZZLE_SET` 放 `src/features/puzzle.js`（纯数据 + 状态 + 渲染/绑定，features 允许 DOM）。
- `DAILY_PUZZLES` 与每日挑战**保留原样**；若拍板 §10-Q2，则 `submitDaily` 判定切换为求解器（一行 + 测试）。
- 不改 SQLite（杀题纯前端，无新表；§9 契约表中"puzzles 表"仅当启用 `gen_puzzles.py` 生成器后才有）。

---

## 8. 改动清单（实现时按此执行）

| 文件 | 改动 |
|---|---|
| `src/ai/worker.js` | onmessage 加 `forcedwin` / `killingmoves` 两个 else-if（复用既有求解器） |
| `src/features/puzzle.js`（新） | `PUZZLE_SET` + `Puzzle` 状态 + `renderPuzzle/onPuzzleClick/bindPuzzleUI` |
| `src/template.html` | nav 加「残局」tab；新增 `view-puzzle` section（复用 game-layout/board-card） |
| `src/ui/play_ui.js` | tab 切换分支加 `puzzle → renderPuzzle()` |
| `src/app/main.js` | `bindPuzzleUI()` + `bindResize(puzzleCanvas, wrap, renderPuzzle)` |
| `src/styles.css` | 复用现有组件类；补少量 `.pz-*`（结果条/提示标记，且不与上方视觉升级冲突） |
| `build.py` | MAIN_PARTS 在 `app/main.js` 之前插入 `features/puzzle.js` |
| `tests/unit/*.test.js` | 新增杀题组（§9）并注册进 `run_all.js` |
| （可选）`src/features/progress.js` | `submitDaily` 判定切求解器 → 修 §3-2 |

---

## 9. 测试计划（含反向对照，沿用本项目惯例）

| 组 | 断言 |
|---|---|
| 题集合法性 | id 唯一 / diff 1-3 / cat 合法 / 坐标·颜色合法 / 无重复占位（仿 J 组） |
| **判定正确性（关键）** | 每题：answer 点落子 → checkWinAt 或 forcedwin==1/2；**随机 3 个非答案点 → forcedwin==0**（反向对照） |
| **守门（§3-2 不再复发）** | 把判定公式注入为"坐标相等"→ 测试必须失败（人造缺陷正验） |
| worker 协议 | `forcedwin` 返回 ok+kind∈{0,1,2}；`killingmoves` 返回 moves；未知 type 仍 err |
| 回归 | `run_all` 全绿（140 + 新组 + 1230 + 14 + 自对弈）+ `make_dist --check` |

---

## 10. 风险与开放问题（需你拍板后动工）

| # | 项 | 说明 / 建议 |
|---|---|---|
| R-A | VCT 对超深杀（>12 层）会漏判 | 手工题控制在 VCF(24)/浅 VCT 内；超深杀判"错"属保守，题集规避 |
| R-B | 求解器判定有延迟 | budget 800ms + UI 判定中微状态；处在前端调用 worker 既有链路，可接受 |
| R-C | 视图暂不加 hash 深链 | 阶段 1（视图注册表）统一做；本轮直接注册 tab，不阻塞 |
| **Q1** | 题量 | 建议起步 10 题（覆盖连五/双活三/四三/双杀各档），够吗？ |
| **Q2** | 每日挑战判定是否同轮切求解器 | 建议：**是**（一行 + 测试，一劳永逸消 §3-2 的"活四 8,5/8,10 双解判错"） |

---

## 11. 写代码前待办（语义确认）—— ✅ 已用 vm 探针实测完成（2026-10-03）

探针：consts.js + rules.js + worker.js（截到 1171 行 onmessage 前）在 vm 沙箱拼接，
直接调用 `_wrHasForcedWin/_wrVcfMoves/checkWinAt`。

| # | 问题 | 实测结论 | 对设计的影响 |
|---|---|---|---|
| 1 | `_wrVcfMoves` 是否要求轮到 side | **不要求**。返回 side 当前可落点中能形成冲四/杀威胁的候选点（含开口延伸点，如单活三盘给出 7,6/7,10/7,5/7,11，前两个高分区 sc=1.1e8）。空盘返回 [] | `killingmoves` 直接可用作"提示可杀点 / 解析";且"答案点必在其中"可作为题集校验 |
| 2 | VCF/VCT 是否误判单活三为杀 | **不误判**。单活三两端空 → 黑=1：这是**正确语义**（黑先下任一端即活四，必胜，成立）。真正的单冲四（一端已堵且无续）→ 黑=0。双活三已落子轮到白 → 黑=1、白=0 | forcedwin 判定安全；但**单活三/活四类"活形"题天然多杀点**，必须靠 §9 反向对照（随机 3 个非答案点→0）守门，防止"整盘皆杀"坏题 |
| 3 | `checkWinAt` 时序/返回值 | 返回 truthy 对象 `{color,line}`，`if(checkWinAt())` 可直接用；对已五盘面先于求解器判 True 无副作用 | 判定流程：checkWinAt（五连直接对）→ 再 forcedwin，顺序成立 |

**判定调用形态（实证确认）**：玩家落子后，把**新盘面**（含玩家落子）交给
`callAI("forcedwin", { board, side: 玩家色 })` → `kind≠0` 判对。D 组双活三盘面实测 kind=1 即此形态。

> 附加发现：`_wrHasForcedWin` 在"玩家刚落完、轮到对手"的盘面上对玩家方返回非 0，恰好等价于
> "这手构成必胜形"——不需要先翻转回合，直接可用。
