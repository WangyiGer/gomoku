# 网页版五子棋 · 大模型功能

网页版入口是 `gomoku/index.html`：选择 AI 难度「大模型」后，走子与终局后的
AI 复盘点评会经本地代理 `gomoku_llm_server.py` 调用商汤 SenseNova 平台，
API Key 只保存在本地，不会暴露给浏览器。

## 一、启动步骤

1. 配置 API Key，二选一：
   - 环境变量：`setx SENSENOVA_API_KEY "你的Key"`（设置后需重开终端）；
   - 配置文件：复制 `gomoku/llm_config.example.json` 为
     `gomoku/llm_config.json`，把 `api_key` 填成真实 Key。
2. 启动本地代理（推荐双击最外层 `五子棋.bat`，会自动检测并静默拉起代理）；
   也可手动：
   ```bat
   cd gomoku
   set LLM_PORT=8766
   python gomoku_llm_server.py
   ```
3. 打开 `gomoku/index.html`，AI 难度选择「大师」（大模型档）即可。

## 二、配置项

| 字段 | 环境变量 | 说明 |
| --- | --- | --- |
| `api_key` | `SENSENOVA_API_KEY` | 商汤平台 API Key |
| `model` | `LLM_MODEL` | 模型名，默认 `deepseek-v4-pro` |
| `port` | `LLM_PORT` | 本地代理端口，默认 `8766` |
| `timeout` | `LLM_TIMEOUT` | 单次请求超时秒数，默认 `90` |

配置优先级从高到低：环境变量 → `gomoku/llm_config.json` → 最外层 `llm_config.json` → 内置默认值。

## 三、健康检查与接口

- `GET /health`：返回服务状态、模型名与 `key_ready`；
- `GET /health?probe=1`：向商汤做一次真实连通性探测，返回 `api_ok`
  和失败原因 `err`；
- `POST /ask`：入参 `moves + with_think`，返回大模型落点；
- `POST /review`：入参 `history / me / isWin / diff`，返回复盘点评。

前端状态灯会区分“服务未连接、API Key 未配置、API 校验失败、已连接”
四种情况，不会再只看 HTTP 200 就误报连接成功。

## 四、常见问题

- 状态显示“API Key 未配置”：检查环境变量和 `llm_config.json`；
- 状态显示“API 校验失败”：按提示处理 401 / 429 / 5xx，或直接访问
  `http://127.0.0.1:8766/health?probe=1` 看具体错误；
- 端口被占用：修改 `port` / `LLM_PORT` 后重启服务；
- 未启动代理时选择大模型：本局会自动使用本地“大师”AI 兜底，不会卡死。
