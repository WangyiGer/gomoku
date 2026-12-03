# 五子棋 · 大模型（DSP）配置与接口

当前版本只使用**玩家自配的 OpenAI 兼容服务**：不内置服务商、不读环境变量、不依赖外层配置。
入口是 `开发/index.html`；「大师」档（`dsp`）的走子与终局复盘点评经本地代理
`gomoku_llm_server.py` 转发，API Key 只保存在本机，不暴露给浏览器。

## 一、配置方式（二选一）

### 1. 页面设置（推荐）

打开游戏 → 右上角齿轮 →「大模型（DSP）」：

- Base URL：填到 `.../v1`，例如 `https://你的服务地址/v1`
- 模型名：填服务商文档里的模型标识，例如 `your-model`
- API Key：填自己的 Key
- 保存后点「测试连接」

面板保存到本机 `llm_config.local.json`（已被 `.gitignore` 排除）。

### 2. 直接编辑配置文件

编辑 `开发/llm_config.json`（绿色版为程序目录下的同名文件）：

```json
{
  "api_key": "你的Key",
  "base_url": "https://你的服务地址/v1",
  "model": "your-model",
  "port": 8766,
  "timeout": 90
}
```

配置优先级：`llm_config.local.json`（面板保存）> `llm_config.json`（初始配置）> 空配置。
**不再读取环境变量，也不再读取外层目录或 example 文件。** 未配置 Base URL/Key 时，页面显示「未配置」，大师档自动兜底本地算法。

## 二、启动

绿色版：双击 `启动五子棋.vbs`，启动器会拉起代理并等待 `/health` 后打开 Edge 独立窗口。

开发环境：

```bat
cd 开发
python gomoku_llm_server.py
```

然后打开 `index.html`，AI 难度选择「大师」。

## 三、健康检查与接口

- `GET /health?fast=1`：秒回服务/模型/Key 状态与引擎就位情况；
- `GET /health?probe=1`：向配置的大模型服务做一次真实连通性探测，返回 `api_ok` 与失败原因 `err`；
- `POST /ask`：入参 `moves + with_think`，返回大模型落点；
- `POST /review`：入参 `history / me / isWin / diff`，返回复盘点评。

前端状态灯区分「服务未连接、API Key 未配置、API 校验失败、已连接」四种情况，不会只看 HTTP 200 就误报成功。

## 四、常见问题

- 状态显示「API Key 未配置」：检查设置面板或 `llm_config.local.json` / `llm_config.json`；
- 状态显示「API 校验失败」：按提示处理 401 / 429 / 5xx，或访问
  `http://127.0.0.1:8766/health?probe=1` 查看具体错误；
- Base URL 填错：必须包含 `/v1`，不要填完整的 `/chat/completions`；
- 端口被占用：修改配置里的 `port` 后重启代理；
- 未启动代理时选择大师档：本局自动使用本地算法兜底，不会卡死；
- **不要把含真实 Key 的 `llm_config.local.json` 或改过的 `llm_config.json` 发给别人**；绿色分发包默认是空 Key。
