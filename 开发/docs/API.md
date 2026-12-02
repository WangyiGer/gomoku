# 五子棋代理接口文档

> 版本：1.0  
> 最后更新：2026-10-10  
> 服务端口：8766（本机回环）

---

## 1. 服务概述

- **服务地址**：http://127.0.0.1:8766
- **启动方式**：python gomoku_llm_server.py
- **依赖**：Python 3.8+（仅标准库，无第三方依赖）
- **协议**：HTTP REST API + SQLite 存储

---

## 2. 接口列表

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /health | 健康检查 |
| POST | /ask | 云端大模型走子 |
| POST | /ask_engine | 本地引擎走子 |
| POST | /review | AI 复盘分析 |
| POST | /save_game | 保存对局记录 |
| GET | /list_games | 获取对局列表 |
| GET | /verify_game | 验证对局合法性 |
| GET | /stats | 获取统计数据 |
| GET | /prompts | 获取提示词配置 |
| GET | /config | 读取大模型配置（Key 掩码） |
| POST | /config | 保存大模型配置并热更新（无需重启） |
| POST | /config_test | 用当前配置测试连通性（8s 超时） |

---

## 3. 接口详情

### 3.1 /health - 健康检查

**请求**
```
GET /health
```

**响应**
```json
{
  "status": "ok",
  "version": "1.0",
  "engines": ["rapfi", "rapfi25", "figrid", "yixin", "yixin18", "fusion", "vote"],
  "llm": {"configured": true, "model": "your-model"}
}
```

---

### 3.2 /ask - 云端大模型走子

**请求**
```json
POST /ask
Content-Type: application/json

{
  "board": [[0,0,...],[0,0,...]],
  "me": 1,
  "history": [[7,7],[7,8]],
  "forbid": 0,
  "style": "balanced",
  "timeout": 10
}
```

**响应**
```json
{
  "ok": true,
  "move": {"r": 7, "c": 8},
  "prob": 0.65,
  "engine": "your-model",
  "latency": 3.2
}
```

---

### 3.3 /ask_engine - 本地引擎走子

**请求**
```json
POST /ask_engine
Content-Type: application/json

{
  "board": [[0,0,...],[0,0,...]],
  "me": 1,
  "history": [[7,7],[7,8]],
  "forbid": 0,
  "engine": "rapfi",
  "timeout": 5
}
```

**响应**
```json
{
  "ok": true,
  "move": {"r": 7, "c": 8},
  "prob": 0.60,
  "engine": "rapfi",
  "latency": 0.5
}
```

---

### 3.4 /review - AI 复盘分析

**请求**
```json
POST /review
Content-Type: application/json

{
  "history": [[7,7,1],[7,8,2]],
  "winner": 1,
  "total": 10,
  "win_prob": [0.5, 0.55]
}
```

**响应**
```json
{
  "ok": true,
  "bestMoves": [7, 12, 18],
  "mistakes": [15],
  "analysis": "分析文本...",
  "score": 7.5
}
```

---

### 3.5 /save_game - 保存对局记录

**请求**
```json
POST /save_game
Content-Type: application/json

{
  "black": "player",
  "white": "ai",
  "winner": 1,
  "total": 35,
  "moves": [[7,7],[7,8]],
  "forbid": 0,
  "prompt_version": "v1.0"
}
```

**响应**
```json
{
  "ok": true,
  "id": 123,
  "message": "对局已保存"
}
```

---

### 3.6 /list_games - 获取对局列表

**请求**
```
GET /list_games?limit=50&offset=0
```

**响应**
```json
{
  "ok": true,
  "games": [
    {
      "id": 123,
      "black": "player",
      "white": "ai",
      "winner": 1,
      "total": 35,
      "date": "2026-10-10"
    }
  ],
  "total": 1234
}
```

---

### 3.7 /verify_game - 验证对局合法性

**请求**
```json
POST /verify_game
Content-Type: application/json

{
  "moves": [[7,7,1],[7,8,2]],
  "winner": 1,
  "forbid": 0
}
```

**响应**
```json
{
  "ok": true,
  "valid": true,
  "winner": 1,
  "line": [[7,7],[7,8],[7,9],[7,10],[7,11]]
}
```

---

### 3.8 /stats - 获取统计数据

**请求**
```
GET /stats
```

**响应**
```json
{
  "ok": true,
  "total_games": 1234,
  "player_wins": 456,
  "ai_wins": 765,
  "draws": 13,
  "avg_moves": 45.2
}
```

---

### 3.9 /prompts - 获取提示词配置

**请求**
```
GET /prompts
```

**响应**
```json
{
  "ok": true,
  "version": "v1.0",
  "prompts": {
    "ask": "...",
    "review": "..."
  }
}
```

---

### 3.10 /config - 读取/保存大模型配置（P2h）

页面「设置 → 大模型（DSP）」使用，可配置任意 OpenAI 兼容服务。
**P2i 起没有内置服务商与默认地址/模型**：未配置时返回空串，页面提示「未配置」，由玩家填写。

**GET /config**

```json
GET /config
```
```json
{
  "ok": true,
  "base_url": "https://api.example.com/v1",
  "model": "gpt-4o-mini",
  "timeout": 90,
  "key_ready": true,
  "key_masked": "sk-a****cdef"
}
```

- **永不返回明文 Key**：`key_masked` 只保留前 4 后 4（长度 ≤8 时为 `****`）。
- 未配置时：`base_url` / `model` 为 `""`，`key_ready=false`，`key_masked=""`。
- 不再返回 `config_source` / `env_override`（P2i 已删除环境变量与多级配置链）。

**POST /config**

```json
POST /config
Content-Type: application/json

{
  "base_url": "https://api.example.com/v1",
  "model": "gpt-4o-mini",
  "api_key": "sk-xxx",      // 可省略；留空 = 不修改
  "timeout": 30             // 可省略；5–300 秒
}
```

- `base_url` 自动归一化：去尾斜杠；兼容带 `/chat/completions` 的完整端点；
  只允许 `http://` / `https://`；只填主机时按惯例补 `/v1`。
- 校验通过后写入 `llm_config.local.json`（原子替换，尽量收紧文件权限），
  并**热更新内存配置**——下一次 `/ask`、`/review` 立即使用新配置，无需重启。
- 合法响应：
```json
{
  "ok": true,
  "config": {
    "base_url": "https://api.example.com/v1",
    "model": "gpt-4o-mini",
    "timeout": 30,
    "key_ready": true,
    "key_masked": "sk-x****xxxx",
    "restarted": false
  }
}
```
- 非法输入 → `400`：
```json
{"ok": false, "err": "Base URL 必须以 http:// 或 https:// 开头", "code": "bad_config"}
```

**POST /config_test**

```json
POST /config_test
{}
```
```json
{"ok": true, "reply": "ok", "base_url": "https://api.example.com/v1",
 "model": "gpt-4o-mini", "ms": 412}
```
失败示例（按错误类型分类，均中文可读）：
```json
{"ok": false, "code": "invalid_key", "err": "接口返回 401：API Key 无效或已过期（key=sk-a****cdef）…", "ms": 305}
{"ok": false, "code": "not_found",  "err": "接口返回 404：路径或模型名不存在（base_url=…，model=…）。请检查 Base URL 是否填到 …/v1…"}
{"ok": false, "code": "timeout",    "err": "请求超时（8s）：Base URL … 响应过慢或不可达"}
{"ok": false, "code": "unreachable","err": "网络不可达：无法连接 …"}
```

> 说明：日志、异常、`/config`、`/health` 一律只出现掩码 Key，绝不打印完整 Key。

---

## 4. 错误码

| 错误码 | 说明 |
|--------|------|
| api_key_missing | 未配置 API Key |
| api_key_invalid | API Key 无效 |
| engine_not_found | 引擎不存在 |
| invalid_board | 棋盘数据无效 |
| invalid_move | 落子坐标无效 |
| bad_config | /config 入参非法（400，中文文案） |
| invalid_key | Key 无效（401，提示去设置更换） |
| not_found | 路径/模型不存在（404，检查 Base URL 与模型名） |
| forbidden | 无权访问（403） |
| unreachable | 网络不可达（Base URL 或网络问题） |
| timeout | 请求超时 |
| internal_error | 内部错误 |

---

## 5. 配置说明

### 5.1 大模型配置（玩家自配，P2i）

```json
{
  "api_key": "你的Key",
  "base_url": "https://你的服务商/v1",
  "model": "服务商文档里的模型名",
  "port": 8766,
  "timeout": 90
}
```

- `base_url` 填到 `.../v1` 即可（也可粘贴完整 `.../v1/chat/completions`，代理会自动归一化）。
- **运行配置只有两个来源**：`llm_config.local.json`（设置面板保存，优先）> `llm_config.json`（分发包初始配置）。
- 运行时不读环境变量、不读仓库外层配置、不拿 `llm_config.example.json` 当运行配置；example 仅作打包模板/文档示例。
- **无内置服务商**：不预设 base_url 与模型名，未配置时 `base_url=""`、`model=""`、`key_ready=false`，页面提示「未配置」。
- 面板保存后写入 `llm_config.local.json` 并立即热更新，无需重启；端口固定 8766。

### 5.2 llm_prompts.json

```json
{
  "version": "v1.0",
  "ask": "你是一个五子棋 AI...",
  "review": "请分析这盘棋..."
}
```

---

## 6. 部署说明

### 6.1 开发环境
```bash
cd gomoku
python gomoku_llm_server.py
```

### 6.2 生产环境
```bash
pythonw.exe gomoku_llm_server.py
```

### 6.3 分发包
```bash
python make_dist.py --public
```

---

## 7. 版本历史

| 版本 | 日期 | 变更 |
|------|------|------|
| 1.0 | 2026-09 | 基础接口 |
| 2.0 | 2026-10 | 新增 /review /verify_game /stats |

---

**API 稳定性**：所有接口向后兼容，新增字段不影响旧客户端。
