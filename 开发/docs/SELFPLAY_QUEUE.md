# 后台自对弈任务队列（P2-9 v1）

> 目标：让「AI 对战实验室」的批量对局不依赖浏览器标签页存活，代理在后台按队列跑完并持久化进度/结果。
> 本文只描述当前已落地的 v1，未实现的能力明确列在最后一节，避免把规划当现状。

## 1. 为什么先做「引擎对局」

前端的批量对战（`src/features/battle.js`）在浏览器侧调用 `aiMoveDeepSeek` / `aiMoveEngine`，并用 JS Worker 的 `callAI("winprob")` 生成逐手胜率轨迹。Python 代理没有等价的胜率 Worker；如果服务端直接复刻完整批量对战，只能得到空 `win_probs`，会污染 `/dataset_stats` 的「轨迹完整率」和后续训练导出。

因此 v1 的边界是：

- **只支持离线引擎**：`rapfi` / `figrid` / `yixin`（Rapfi 别名）/ `yixin18` / `rapfi25` / `fusion`；`dsp`（大模型）和 `local`（浏览器 Worker）暂不支持。
- **不自动写入 `games` 表**：任务只产出对局摘要（胜者、手数、开局、是否非法），不伪造 `win_probs`，也不改变训练样本统计。
- **页面关闭后继续跑**：任务持久化在 `selfplay_jobs`，代理的空闲自退出逻辑会为 queued/running 任务让路。
- **进程重启不续跑**：SQLite 里的 queued/running 任务在下次 `db_init()` 时统一标为 `failed`（错误信息含 `server restarted`），因为引擎子进程和棋盘状态无法跨进程恢复；已经完成的局保留在 `result_json` 里。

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
        │                              └─ 每局更新 done + result_json
        ▼
status: running → done / failed / cancelled
```

任务内部走 `http://127.0.0.1:8766/ask_engine`，不复制 Gomocup 协议，也不绕过现有的引擎串行锁。这样同一引擎的请求仍然串行，不同引擎可并行，和前端「极限档」共用同一套引擎生命周期。

## 3. API

所有接口均为 `POST`，请求/响应 `application/json`；沿用代理现有的 `{ok:true/false}` 契约。

### `POST /selfplay/start`

请求：

```json
{
  "black_ai": "rapfi",
  "white_ai": "yixin18",
  "games": 10,
  "timeout_ms": 2000,
  "forbid": 0
}
```

- `black_ai` / `white_ai`：必填，只接受上述六个引擎名。
- `games`：1–81，默认 1；上限对应中心 9×9 的 81 个不同首手。
- `timeout_ms`：100–300000，默认 2000；每手思考时间。
- `forbid`：0/1，默认 0；为 1 时黑棋禁手，服务端在落子后用 `is_forbidden()` 复核，引擎返回禁手点按黑负处理。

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
    "error": null
  }
}
```

非法入参返回 `{ok:false, err, code}`；`code` 取值：

| code | 场景 |
|---|---|
| `unsupported_ai` | 传了 dsp/local/vote 或不认识的引擎 |
| `bad_games` | games 非整数、0 或 >81 |
| `bad_timeout_ms` | 超时不在 100–300000 |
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
| `result_json` | `{stats:{black_wins,white_wins,draws,illegal}, games:[摘要...]}` |
| `error` | 失败/取消原因 |

## 5. 已验证

- `python tests/test_llm_server.py`：**80/80 PASS**（原有 70 项 + 新增 10 项：参数校验、任务表 CRUD/取消、重启残留清理、执行编排、四方向判胜）。
- 编译：`python -m py_compile gomoku_llm_server.py` 通过。
- 真实代理集成（`KEEP_ALIVE=1` 启动，端口 8766）：
  - `rapfi vs rapfi`，1 局 / 300ms：8 秒内 done，17 手，黑胜，`illegal=0`。
  - `fusion vs rapfi`，2 局 / 300ms：约 10 秒 done，2/2 黑胜，手数 17、25，两局开局分别为 `[7,7]`、`[7,6]`（不同开局）。
  - `figrid vs yixin18`，5 局 / 3000ms：创建后 2 秒取消，`status=cancelled`、`done=0`，3 秒后复查未继续推进。
  - `rapfi vs rapfi`，1 局 / 300ms / `forbid=true`：done，33 手，`illegal=0`。
  - 非法 `dsp` / `games=0` / `timeout_ms=50` 均返回明确 `code`，没有创建任务。
- 发行包隔离冒烟：`python scripts/verify_release.py` 把 `正式版.zip` 解压到中文/空格临时目录，启动新 exe，`[3/3] /selfplay/start+job ok；id=1 done=1`。
- 测试产生的 4 条任务记录已从本地 `gomoku_games.db` 清理，避免污染用户数据。

## 6. 尚未实现

- 服务端生成 `win_probs`（需要把 JS Worker 的胜率逻辑做成可调用服务，或接 Node 子进程）。
- 自动写入 `games` 训练库与训练导出联动。
- `dsp` / `local` 参与后台任务。
- 多 worker 并发、任务优先级、失败重试；当前是单 worker 顺序队列。
- 前端入口（AI 实验室的「后台队列」卡）；v1 先交付 API 与数据层。
