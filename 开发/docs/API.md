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
  "llm": {"configured": true, "model": "deepseek-v4-pro"}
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
  "engine": "deepseek-v4-pro",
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

## 4. 错误码

| 错误码 | 说明 |
|--------|------|
| api_key_missing | 未配置 API Key |
| api_key_invalid | API Key 无效 |
| engine_not_found | 引擎不存在 |
| invalid_board | 棋盘数据无效 |
| invalid_move | 落子坐标无效 |
| timeout | 请求超时 |
| internal_error | 内部错误 |

---

## 5. 配置说明

### 5.1 llm_config.json

```json
{
  "api_key": "sk-xxx",
  "model": "deepseek-v4-pro",
  "port": 8766,
  "timeout": 10,
  "keep_alive": false
}
```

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
