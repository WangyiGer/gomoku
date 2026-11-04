# 五子棋引擎研究与"组合更强引擎"方案

> 目的：读取本地 5 个 Gomocup 引擎的可读内容 → 学习 → 设计组合方案（多引擎协同）→ 产出比单一引擎更强的"地狱档"AI。
> 本文件同时是**断点续读存档**：所有已读取内容都落在这里；续读时先看 `engine_reading_progress.json` 决定补读哪些。
> 最后更新：2026-09-21

---

## 一、引擎清单（5 个本地引擎，目录均在 `gomoku/` 下）

| 目录 | 引擎 | 版本线索 | 可执行文件 | 权重/模型 | 备注 |
|---|---|---|---|---|---|
| engine_rapfi | 弈心 Rapfi | 0.41.1（config min_version） | engine.exe (2.4MB) | mix9svq 系列 lz4 + model210901.bin/model220723.bin | **4 线程版**，TT 32MB |
| engine_rapfi25 | Rapfi 2025 | 0.43.1 | pbrain-rapfi_avx2/avx512/avx512vnni/avxvnni.exe | mix9svqnnue 系列 lz4 | **Gomocup 2025 单线程版**，TT 64MB，README 明确 AVX512VNNI > AVX512 > AVXVNNI > AVX2 |
| engine_yixin | 弈心 2018 本尊 | pbrain-Yixin2018.exe 0.7.13（孙锴原创） | pbrain-Yixin2018.exe (727KB) | 无（自研评估） | 2012-2017 六连冠，YIXIN18.zip 内仅 exe 无文档 |
| engine_figrid | 图格里德 FIGRID | 无 | figrid.exe (2.3MB) | 无 | 不认 RULE 命令（禁手走后端兜底） |
| engine_embryo | Embryo | 1.2.3-new_devel-9f111a5f (Speedy, FreeStyle) | embryo.exe (4.3MB) | 无 | 作者 Mira Fontan，**搜索框架来自 Stockfish**（T. Romstad 等署名） |

## 二、已读取内容存档（断点续读依据）

### 2.1 engine_rapfi/config.toml（0.41.1，全文已读）
- `default_thread_num = 4`（4 线程）、`coord_conversion_mode = "none"`（Gomocup 原生坐标，无需翻转）
- `default_candidate_range = "square3_line4"`（候选范围：3 格邻域+线4）
- `default_tt_size_kb = 32768`（置换表 32MB）
- 模型：`binary_file = "model210901.bin"`，评估器 `type = "mix9svq"`，device `cuda:0`（配置写了 GPU 但实际跑 CPU）
- 权重：freestyle_bsmix / standard_bs15 / **renju_bs15_black + renju_bs15_white**（禁手专用黑白权重）
- 搜索：`aspiration_window = true`、`max_search_depth = 99`、算杀后 `num_iteration_after_mate = 24`
- 时间管理：`match_space = 21.0`、`advanced_stop_ratio = 0.9`、`move_horizon = 64`
- 数据库：`type = "yixindb"`、`url = "rapfi.db"`、`enable_by_default = false`（默认关闭）、compressed_save

### 2.2 engine_rapfi25/config.toml（0.43.1，全文已读）+ README.txt + AUTHORS
- **与 0.41.1 的关键差异**：
  - `default_thread_num = 1`（单线程——Gomocup 2025 比赛版）
  - 评估器 `type = "mix9svqnnue"`（**NNUE 升级版**——比 mix9svq 更强）
  - `default_tt_size_kb = 65536`（置换表 64MB，比旧版大 1 倍）
  - `memory_reserved_mb = [40, 40, 65]`
- README：单线程版专为 Gomocup 2025 构建；指令集优先级 AVX512VNNI > AVX512 > AVXVNNI > AVX2（选本机第一个能跑的）；多线程版在 GitHub dhbloo/rapfi
- AUTHORS：Haobin Duan (dblue) 等 7 人 + Stockfish 作者致谢 + Pikafish 测试平台致谢

### 2.3 engine_yixin/YIXIN18.zip
- 仅含 `pbrain-Yixin2018.exe`（727KB），无文档（压缩包 315KB）
- 备注：弈心 2018 是孙锴（Kai Sun）原创、2012-2017 Gomocup 六连冠、2017 公开赛首个战胜人类顶尖棋手的五子棋程序

### 2.4 engine_figrid
- 仅 figrid.exe（2.3MB），无任何文本

### 2.5 engine_embryo/log/2026-09-16.txt（运行日志，非常有价值）
- **ABOUT 回复**：`name="Embryo", version="1.2.3-new_devel-9f111a5f", build="Speedy", variant="FreeStyle", author="Mira Fontan, generic search: T. Romstad, M. Costalba, J. Kiiski, G. Linscott"`——**搜索框架源自 Stockfish**
- **协议差异（本项目已踩过的坑，日志实证）**：Embryo 在 `BEGIN` 之后处于 SEARCH MODE，此时发送 `BOARD`/`DONE`/坐标行都会回 `BAD COMMAND ... IN SEARCH MODE`；必须先 `END` 结束一局才能再 `BOARD`。**所以 Embryo 不能按"BEGIN→TURN→BOARD"流程复用进程，必须每手重建或走 END 循环**
- **棋力证据**：中盘 11 子局面 `depth 28-38 ev +M21 n 8036k n/ms 1418 tm 5664 pv ...`——**21 步必胜杀（M21）**、搜索节点 803 万、速度 1418 节点/毫秒；另一局面 `depth 26-23 ev +M17`（17 步杀）——**算杀能力很强**

### 2.6 二进制不可读（仅元信息）
- 所有 .exe：VersionInfo 为空（无文件版本描述）
- NNUE 权重 *.bin.lz4 / model210901.bin / model220723.bin：二进制数值（头部已确认非文本）
- rapfi.db：**不是 SQLite**，是 Rapfi 自定义 yixindb 格式（当前 0.3KB 空库）

## 三、学习笔记：各引擎特点

1. **rapfi25（0.43.1）**：本地最强候选——新 NNUE 评估器 + 64MB TT。单线程但算力集中在单一核心，AVX512VNNI 指令集本机若支持则最优。**禁手权重完整（黑白分离）**。
2. **rapfi（0.41.1）**：4 线程版——多核并行优势，旧评估器（mix9svq）。**多线程在复杂局面可能比单线程版更快到深层**。
3. **弈心 2018**：经典冠军，自研评估，无 NNUE，但开局/中盘稳健，**是"独立意见"的好候选**（与 rapfi 系列算法不同源，组合投票更有价值）。
4. **Embryo**：Stockfish 系搜索 + 算杀极强（M17-M21 级），但**协议特殊（SEARCH MODE 限制）**，每手重建成本高；FreeStyle 变体（无禁手权重）。
5. **FIGRID**：无文档无权重，禁手不认 RULE——**优先级最低**。

## 四、组合更强引擎方案（想法，待实现）

### 方案 A：多引擎仲裁（推荐——棋力上限最高）
- **架构**：地狱档改为 `ensemble`——同局面并行问 **rapfi25（主）+ 弈心2018（副）+ rapfi 4线程（副）**，各自独立思考。
- **时间分配**：总预算 T 时，主引擎 rapfi25 给 T/2，两副引擎各 T/4（主引擎决定下限，副引擎提供"独立纠正票"）。
- **决策规则**：
  1. 主引擎有 VCF 级强制杀（返回的评估/MESSAGE 含必胜）→ 直接用主引擎（副引擎意见作废）；
  2. 三引擎一致 → 采用；
  3. 主副不一致 → 若两个副引擎同点且主引擎不同 → 用副引擎点（多数票）；否则用主引擎；
  4. 任一引擎超时/崩溃 → 剔除，剩余引擎继续（降级为 2 引擎 / 单引擎）。
- **实现要点**：
  - 代理新增 `/ask_engine_ensemble`：并行启动 2-3 个 GomokuEngine 实例（各自 cwd 独立、日志独立），`threading.Thread` 并行调用，等全部返回或超时。
  - 现有 `GomokuEngine` 类完全复用（每个实例独立进程，天然并行）；`_engine_singletons` 按 (engine, rule) 缓存，ensemble 时多取几个。
  - **内存**：rapfi25(64MB TT) + rapfi(32MB) + yixin ≈ 100-150MB 峰值——可接受。
- **风险**：单引擎时间被分薄（T/2 的 rapfi25 可能弱于 T 的 rapfi25）——**需实测**：若 T/2 rapfi25 棋力下降明显，改"主引擎全时 + 副引擎快算（T/5）只做纠正票"。

### 方案 B：分层调度（低开销、立刻可做）
- 现有架构已有**规则盾（必杀/必堵）** 和 **本地 VCF/VCT 算杀（Worker 内）**——补一条调度：
  1. 开局 ≤6 手：本地开局策略（已有）或 rapfi25 快速层；
  2. 有算杀局面：本地 VCF(24层)/VCT(12层) 先查（毫秒级）→ 命中直接落（**比任何引擎都快且准**）；
  3. 中盘：rapfi25 全时；
  4. 残局（空 ≤20）：本地 VCF 精确算杀 + rapfi25 双确认。
- **收益**：几乎零额外开销，把"秒杀"能力前置，避免引擎在必胜局面浪费时间。
- **实现**：`handle_ask_engine` 里先调 `shield_move`（已有）→ 命中直接返回；未命中再走引擎。

### 方案 C：参数调优（零代码）
- rapfi25：`default_tt_size_kb` 64MB → 128MB（本机内存充裕，置换表大 → 同局面命中率高 → 等效更深）；
- rapfi25：`default_candidate_range` square3_line4 → square4（候选更全，慢一些但更强）；
- rapfi（0.41.1 多线程）：`default_thread_num` 保持 4，可在对局中用它做"长思考"档（timeout 大时多线程更划算）。
- **禁手档**：明确用 renju 黑白权重（config 已配好，`INFO rule 4` 已生效）。

### 方案 D：棋力验证（组合必须用数据说话）
- 用现有 **AI 对战实验室**：`ensemble(黑) vs rapfi25(白)`、`ensemble vs 弈心` 各 10-20 局（100 局按钮已有）；
- 对照：`rapfi25 vs 弈心`、`rapfi(4线程) vs 弈心`——建立单引擎基准排行；
- 目标：ensemble 对任意单引擎胜率 ≥ 60% 才算组合有效；否则回到方案 B 或调权重。

## 五、推荐实施顺序

1. **第一步（本轮已定）**：读完引擎内容，本文件存档（已完成）；
2. **第二步**：方案 C 参数调优（改 config.toml 即可，零风险，先让 rapfi25 更强）；
3. **第三步**：方案 B 算杀优先调度（改 handle_ask_engine 加 shield 前置，小改动）；
4. **第四步**：方案 A 多引擎仲裁（新建 /ask_engine_ensemble + 决策逻辑，改动中等）；
5. **第五步**：方案 D 对战验证 + 权重调优（用 AI 对战实验室批量跑）。

## 六、断点续读说明

- 本文件 = 已读内容存档；`engine_reading_progress.json` = 读取进度状态机；
- 续读时：读本文件 → 看 progress JSON 中 status=待读 的文件 → 逐个读并更新；
- 引擎目录新增文件时，跑 `read_engine.py` 重新扫描即可（自动更新进度并列出新可读文件）。

---

## 方案 A 实施状态（2026-09-21）：融合引擎 FusionEngine v1 已完成并接入

**用户新要求**：不采用"多引擎仲裁 ensemble"设想；由我自己完成一个引擎，可复用外部引擎代码，结合这几个引擎取其精华。

**实现**：E:\ai开发五子棋\gomoku\fusion_engine.py
- 融合点：rapfi25（迭代加深αβ+Zobrist TT+killer/history+时间管理）｜Embryo（威胁延伸+深VCF(20层)/VCT(10层)算杀）｜弈心2018（开局天元哲学）｜本地规则层（_place_threat棋型检测+规则盾编排+is_forbidden禁手）
- 决策编排：空盘天元→成五→堵五→VCF(400ms预算)→VCT(400ms)→堵活四/冲四→αβ迭代加深(深度1-6,预算余量)→进攻兜底
- 代理接入：/ask_engine engine=fusion（延迟import，分支在ENGINE_SPECS检查前）
- 前端：AI对战实验室「融合·自研」（fus选项）

**实测棋力（2000ms/手 vs rapfi25）**：0:4 负；白方抵抗手数 39→67（优化后）。结论：纯Python局部搜索 + 本地评估无法超越 C++ NNUE 世界冠军引擎（预期内）；融合引擎的价值在于"理解引擎原理后的自研实现 + 规则盾保障下限 + 毫秒级算杀"。

**后续可选项**：①融合引擎的αβ接 rapfi25 当"终局仲裁"（真 ensemble，需用户确认）②评估函数加跳型检测（_XX_型）③VCT 加"双活三"威胁节点 ④对弈库分析（数据库已有对局）反过来调 fusion 的棋型分值。