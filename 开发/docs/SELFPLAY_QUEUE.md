# 后台自对弈任务队列（P2-9 v3.0）

> 目标：让「AI 对战实验室」的批量对局不依赖浏览器标签页存活，代理在后台按队列跑完并持久化进度/结果；可选生成服务端轻量胜率轨迹并写入训练库。
> 本文只描述当前已落地的能力，未实现的能力明确列在最后一节，避免把规划当现状。

## 1. 边界与定位

前端的批量对战（`src/features/battle.js`）在浏览器侧调用 `aiMoveDeepSeek` / `aiMoveEngine`，并用 JS Worker 的 `callAI("winprob")` 生成逐手胜率轨迹。Python 代理没有等价的 αβ/VCF 深搜 Worker，因此服务端胜率采用**轻量 line-eval**：

- **只支持离线引擎**：`rapfi` / `figrid` / `yixin`（Rapfi 别名）/ `yixin18` / `rapfi25` / `fusion`；`dsp`（大模型）和 `local`（浏览器 Worker）暂不支持。
- **默认不写训练库**：任务只产出对局摘要（胜者、手数、开局、是否非法），与 v1 行为一致；只有显式 `save_games=1` 才写 `games`。
- **可选 line-eval 轨迹**：`save_games=1` 时默认 `trace="line"`，用 Python 移植的 `rules.js` 线扫描评估生成逐手黑方胜率；写库时 `meta.win_probs_source="line-eval"`，与 Worker 深搜轨迹区分。
- **页面关闭后继续跑**：任务持久化在 `selfplay_jobs`，代理的空闲自退出逻辑会为 queued/running 任务让路。
- **进程重启不续跑**：SQLite 里的 queued/running 任务在下次 `db_init()` 时统一标为 `failed`（错误信息含 `server restarted`），因为引擎子进程和棋盘状态无法跨进程恢复；已经完成的局保留在 `result_json` 里。

### 1.1 line-eval 是什么、不是什么

`/winprob` 与队列落库使用的 `wp_*` 函数，逐项移植 `src/core/rules.js` 的 `getLines / PATTERNS / lineScore / evaluateFor / winProbRaw`：位置权重 + 线扫描棋型分 + 2 格邻域机动性，经 `1/(1+exp(-score/42000))` 映射到 0–1。它与前端 `winProbRaw` 同序同值，已用 Node 对拍固定样例。

它不是 Worker 的 `_wrWinProbBlack`：没有迭代加深 αβ、VCF/VCT 算杀、置换表，分辨率明显更粗（开局单子约 0.505，成四才接近 1）。因此：

- 训练导出可用 `trace_source` 参数过滤，或直接读每条记录的 `trace_source` / `meta.win_probs_source` 区分 `line-eval` 与 Worker 轨迹；
- `/dataset_stats` 的 `win_probs_rate` 只统计 Worker/历史轨迹，`line_eval_rate` 单独统计，避免轻量轨迹抬高“轨迹完整率”；
- 不把 line-eval 宣称为强搜索标签，是否用于训练由使用方按来源筛选。

## 2. 数据流

```
POST /selfplay/start
        │
        ▼
selfplay_jobs(status=queued) ──► 单 worker 线程（daemon）
        │                              │
        │                              ├─ 取 81 中心开局之一（按局序唯一）
        │                              ├─ 每手 POST /ask_engine（复用现有引擎进程/锁/规则盾）
        │                              ├─ 本地判胜 / 判禁手 / 判非法落点
        │                              ├─ [save_games=1] win_prob_trace() → db_save_game()
        │                              └─ 每局更新 done + result_json
        ▼
status: running → done / failed / cancelled
```

任务内部走 `http://127.0.0.1:8766/ask_engine`，不复制 Gomocup 协议，也不绕过现有的引擎串行锁。这样同一引擎的请求仍然串行，不同引擎可并行，和前端「极限档」共用同一套引擎生命周期。

保存分支：终局后用 `win_prob_trace(moves, BLACK)` 生成与手数等长的 line-eval 轨迹，`db_save_game()` 沿用现有去重（`moves_hash`）和 `user_id=local`；`meta` 记录 `source=selfplay_job`、`job_id`、`game_index`、`opening`、`win_probs_source` 和 `illegal`。重复局面返回已有 `game_id`，统计记 `duplicates`，不重复插入。

## 3. API

所有接口均为 `POST`，请求/响应 `application/json`；沿用代理现有的 `{ok:true/false}` 契约。

### `POST /winprob`

请求：

```json
{
  "moves": [[7, 7], [7, 8], [8, 8]],
  "me": 1
}
```

- `moves`：必填，`[[r,c]]` 或 `[[r,c,color]]`；0-based，黑先交替，不允许重复落点或越界。
- `me`：1=黑（默认）/2=白；只影响返回视角。

响应：

```json
{"ok": true, "probs": [0.505119, 0.500357, 0.509701], "count": 3, "source": "line-eval"}
```

`probs` 与 `moves` 等长，逐手返回指定方胜率；非法输入返回 `{ok:false, err, code:"bad_moves"|"bad_me"}`。

### `POST /export_games`

训练样本导出，可选按轨迹来源过滤：

```json
{"format": "jsonl", "source": "ai", "trace_source": "line-eval", "limit": 500}
```

- `source`：`ai`（默认，排除 player）/ `dsp` / `engine` / `local` / `player`。
- `trace_source`：`any`（默认）/ `worker` / `line-eval` / `none`；按 `meta.win_probs_source` 判定，旧数据缺失时归 `worker`。
- 每条 JSONL 记录与 CSV 末列都带 `trace_source`；响应另带 `by_trace_source`，统计本次实际导出的三类数量。
- 非法 `trace_source` 返回 400 + `bad_trace_source`。

### `POST /selfplay/start`

请求：

```json
{
  "black_ai": "rapfi",
  "white_ai": "yixin18",
  "games": 10,
  "timeout_ms": 2000,
  "forbid": 0,
  "save_games": 0,
  "trace": "none"
}
```

- `black_ai` / `white_ai`：必填，只接受上述六个引擎名。
- `games`：1–81，默认 1；上限对应中心 9×9 的 81 个不同首手。
- `timeout_ms`：100–300000，默认 2000；每手思考时间。
- `forbid`：0/1，默认 0；为 1 时黑棋禁手，服务端在落子后用 `is_forbidden()` 复核，引擎返回禁手点按黑负处理。
- `save_games`：0/1，默认 0；为 1 时每局终局写入 `games`，并附 `line-eval` 轨迹。
- `trace`：`none` / `line`；`save_games=1` 时默认 `line`，显式传 `none` 会被拒绝，避免写出空轨迹样本；`save_games=0` 时强制 `none`。

响应：

```json
{
  "ok": true,
  "job": {
    "id": 5,
    "status": "queued",
    "black_ai": "rapfi",
    "white_ai": "yixin18",
    "games": 10,
    "timeout_ms": 2000,
    "forbid": false,
    "done": 0,
    "total": 10,
    "progress": {"done": 0, "total": 10},
    "result": null,
    "error": null,
    "options": {"save_games": false, "trace": "none"}
  }
}
```

非法入参返回 `{ok:false, err, code}`；`code` 取值：

| code | 场景 |
|---|---|
| `unsupported_ai` | 传了 dsp/local/vote 或不认识的引擎 |
| `bad_games` | games 非整数、0 或 >81 |
| `bad_timeout_ms` | 超时不在 100–300000 |
| `bad_trace` | trace 不在 none/line，或 save_games=1 却要求 none |
| `bad_id` | 任务 id 非正整数 |
| `not_found` | 任务 id 不存在 |

### `POST /selfplay/jobs`

请求：`{"limit":20}`（默认 20，最大 100）。按 id 倒序返回任务列表，字段与单个任务一致。

### `POST /selfplay/job`

请求：`{"id":5}`。返回单个任务；`result.games` 只含摘要，不含完整棋谱。

### `POST /selfplay/cancel`

请求：`{"id":5}`。queued/running 任务立即变为 `cancelled`，worker 在下一手前看到内存取消标记后停止；已 done/failed 的任务原样返回。

## 4. 表结构

`selfplay_jobs` 由 `db_init()` 创建（与 `games` 同库）：

| 字段 | 含义 |
|---|---|
| `id` | 任务号 |
| `created_at` / `started_at` / `finished_at` | 毫秒时间戳 |
| `status` | `queued` / `running` / `done` / `failed` / `cancelled` |
| `black_ai` / `white_ai` | 引擎名 |
| `games` / `timeout_ms` / `forbid` | 任务参数 |
| `done` / `total` | 进度（done 为已完成局数） |
| `result_json` | `{stats:{black_wins,white_wins,draws,illegal,saved,duplicates,save_errors}, games:[摘要...]}`；摘要含 `game_id/duplicate/save_error` |
| `error` | 失败/取消原因 |
| `options_json` | `{"save_games":bool,"trace":"none"|"line"}`；旧 v1 表由 `db_init()` 自动补列 |

## 5. 已验证

- `python tests/test_llm_server.py`：**95/95 PASS**（v1 80 + line-eval/落库/迁移 10 + 导出过滤 1 + v3.2.1 C2 2 + v3.2.3 权重 2）。
- line-eval 固定样例与 `src/core/rules.js` 的 Node 计算逐值对拍：`[[7,7],[7,8],[8,8],[6,6]]` → `[0.505119, 0.500357, 0.509701, 0.500952]`；黑白视角互为补数。
- 队列落库测试：`save_games=1` 写 1 局 9 手样本，`win_probs` 9 项，`meta.source=selfplay_job`、`win_probs_source=line-eval`；默认 `save_games=0` 不写库；`/dataset_stats` 将 line-eval 与 Worker 轨迹分栏统计。
- 导出过滤隔离实测：临时库写入 `line-eval / none / 缺省(worker)` 各 1 条，`trace_source=any` 返回 3 条且 `by_trace_source={worker:1,line-eval:1,none:1}`；三种过滤各返回 1 条；非法值返回 400 `bad_trace_source`。
- 旧 v1 `selfplay_jobs` 表迁移：补 `options_json` 列、保留旧行，读取默认 `{"save_games":false,"trace":"none"}`。
- 编译：`python -m py_compile gomoku_llm_server.py` 通过。
- 真实代理集成（`KEEP_ALIVE=1` 启动，端口 8766）：
  - `rapfi vs rapfi`，1 局 / 300ms：8 秒内 done，17 手，黑胜，`illegal=0`。
  - `fusion vs rapfi`，2 局 / 300ms：约 10 秒 done，2/2 黑胜，手数 17、25，两局开局分别为 `[7,7]`、`[7,6]`（不同开局）。
  - `figrid vs yixin18`，5 局 / 3000ms：创建后 2 秒取消，`status=cancelled`、`done=0`，3 秒后复查未继续推进。
  - `rapfi vs rapfi`，1 局 / 300ms / `forbid=true`：done，33 手，`illegal=0`。
  - 非法 `dsp` / `games=0` / `timeout_ms=50` 均返回明确 `code`，没有创建任务。
- 发行包隔离冒烟：`python scripts/verify_release.py` 把 `正式版.zip` 解压到中文/空格临时目录，启动新 exe，`[1/5] /health ok`、`[2/5]` 六引擎、`[3/5] /winprob ok`、`[4/5] /selfplay/start+job ok；id=1 done=1 saved=1`、`[5/5] /export_games ok；count=1 by_trace_source={worker:0,line-eval:1,none:0}`。
- v2.3 发版记录：`release_full.bat` 通过；重建 `gomoku_server.exe` **10,222,314 B**；`正式版.zip` **33 文件 / 92,977,452 B / SHA256 `597E7CF3…`**；全量 E2E **244/244（100%）/234.6s**。
- 测试产生的任务记录已从本地 `gomoku_games.db` 清理，避免污染用户数据。
- 前端训练卡（v2.3）已在无头 1440×1000 验证：`12 局 AI 样本 / Worker 10 / line-eval 2 / 无轨迹 0`、Worker 完整率 67%、line-eval 完整率 17%，来源明细表 `264×96`、三行可读、页面横向溢出 0。
- v2.3 全量 E2E **244/244（100%）/234.6s**，其中 G20.1 断言来源 chips、三行明细与筛选框，G20.2 断言 `by_trace_detail` 字段，G20.5 断言 `/export_games.trace_source` 正向过滤、`by_trace_source` 计数与非法值 400。
- v3.0 队列界面：真实代理下通过页面启动 `rapfi vs rapfi` 1 局 / 500ms，任务 `#5` 运行中显示 `0/1`、取消按钮可用；完成后显示 `已完成 · 黑 1 · 白 0 · 和 0`，最近任务行状态为「已完成」，取消按钮自动禁用；请求体实测包含 `forbid/save_games/trace` 字段。
- v3.2.3 加权采样：Python 单测覆盖 3:2:1 / limit=6 精确 3/2/1、重复导出 id 序列一致、0 权重来源不参与、权重解析非法值 400；E2E G20.6 覆盖训练卡开关/请求体，G20.7 覆盖真实端点加权与全零权重守卫；全量 E2E **258/258（100%）/216.7s**。

## 6. 前端训练卡（v2.3 / v3.2.3）

- `#btTrain` 读取 `/dataset_stats`，在原有来源（本地/引擎/大模型）、开局覆盖、Worker 轨迹完整率之外，新增 `by_trace_source` chips：Worker / line-eval / 无轨迹；`line_eval_complete` 存在时再显示 line-eval 完整率。
- chips 下新增 `by_trace_detail` 三行明细表：来源 / 样本 / 均手 / 完整 / 开局；空来源行淡显，行 `title` 显示黑胜、白胜、和棋数。旧代理没有该字段时整表隐藏，chips 与导出不受影响。
- `#btTrainTrace` 提供 `any / worker / line-eval / none` 四个选项；`trainExport` 把它作为 `trace_source` 传给 `/export_games`，导出成功 toast 会标注实际来源。
- v3.2.3：新增 `#btTrainWeighted` 开关与 `#btTrainWeights` 三列输入（大模型 / 引擎 / 本地，默认 4:3:2，相对权重）；勾选后 `trainExport` 在请求体带 `weights`，全零权重前端拦截；导出 toast 显示实际 `by_source` 计数。旧代理缺少 `by_source` 时开关禁用。

## 7. 前端后台队列（v3.0）

AI 实验室新增「后台队列 · 离线引擎」卡（`src/features/selfplay_queue.js`）：

- 双方引擎下拉（Rapfi / Rapfi 2025 / 弈心 2018 / 融合·自研 / FIGRID）、局数 1–50、每手 0.5–5 秒、黑棋禁手、保存训练样本（`save_games=1` + `trace=line`）。
- 「启动后台队列」调用 `/selfplay/start`，成功后立即显示任务号并每 1.6 秒轮询 `/selfplay/jobs`；运行中显示完成局数、黑白和与入库数，取消按钮只在 queued/running 时可用。
- 「取消当前任务」调用 `/selfplay/cancel`，已完成的局保留；任务结束后自动刷新训练卡统计与战报。
- 最近 8 条任务按 id 倒序展示（状态、双方引擎、进度或结果摘要）；页面关闭后任务继续，重新进入 AI 实验室会恢复轮询。
- 旧代理没有 `/selfplay/*` 时显示「当前代理版本不支持后台队列」，不影响训练卡与原有对战。
- v3.1 可靠性：`spqPost` 8 秒超时 + AbortController；轮询失败按 1.6 → 2.6 → 4.1 → 6.6 → 8 秒退避，恢复后重置 1.6 秒；失败时保留当前任务与取消按钮并显示明确原因，不再静默停轮询；任务列表失败行也展示错误文本；局数前端收敛为 1–50（服务端仍保留 81 上限）。
- v3.1 E2E：G22.1–G22.6 覆盖表单/默认值、旧代理 404 降级、网络失败退避与恢复、启动禁用/任务号/进度、完成刷新训练卡与战报、运行中取消收敛；全量 E2E **253/253（100%）**。

## 8. 尚未实现

- 把 Worker 的 αβ/VCF 深搜胜率做成服务端可调用服务（当前只有 line-eval 轻量轨迹）。
- `dsp` / `local` 参与后台任务。
- 多 worker 并发、任务优先级、失败重试；当前是单 worker 顺序队列。
