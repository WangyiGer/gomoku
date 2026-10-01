# 开发指南（DEVELOPMENT）

> 构建、测试、重启、排错与日常改动流程。架构与模块职责见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 1. 环境

| 工具 | 路径 / 说明 |
|---|---|
| Python | `C:\Users\lenovo\anaconda3\python.exe`（pythonw 同目录，用于静默启动代理） |
| Node.js | 已安装（`node --check` 语法门禁、`node --test` 单测） |
| Git | **当前未安装**（仅注册表残留）；`.gitignore` 已备好，安装后 `git init` 即可 |
| 端口 | 代理固定 8766（8765 被工作区沙箱占用） |

无第三方 pip / npm 依赖，标准库即可运行全部功能。

## 2. 日常改动流程（前端）

前端唯一修改入口是 `src/`，**禁止手改 `index.html`**（构建产物）。

```
1. 改 src/ 下对应分层模块（core / ai / features / ui / app）
2. node scripts/check_syntax.js        # 语法门禁（node --check 全模块）
3. python build.py                     # 拼接 src/ → index.html
4. 浏览器刷新验证（file:// 双击 index.html 或五子棋.bat）
5. 跑测试（见 §3）
```

新增模块时：在 `src/` 对应层创建文件，并把路径**按依赖顺序**加入 `build.py` 的
`MAIN_PARTS`（被依赖者在前）；Worker 代码放 `ai/worker.js`（独立作用域，需自带常量副本）。

## 3. 测试

```bat
:: Windows 一键（指定 anaconda Python，跑完暂停）
run_tests.bat
```
或命令行：
```bash
node tests/run_all.js                  # 跨平台一键
```
测试组成：
| 测试 | 覆盖 |
|---|---|
| `tests/unit/core.test.js` | 胜负检测（四方向五连）、禁手（长连/三三/还原） |
| `tests/unit/winprob.test.js` | 棋型评分、局面评估、胜率映射与终局短路 |
| `tests/unit/rules.test.js` | 共享规则模块（胜负/禁手/评估/胜率/难度档） |
| `tests/unit/ai_decision.test.js` | AI 决策（威胁计数/成五堵五/活四必胜/VCF/禁手点排除） |
| `tests/test_consistency.js` | Worker 段与主线程段镜像函数一致性（读 index.html，需先 build） |
| `tests/test_llm_server.py` | 代理纯逻辑（棋盘构建、落点解析、提示词、健康检查、探测） |

新增单测：放 `tests/unit/*.test.js`，用 `node:test` + `node:assert`；
加载 src 模块用 `tests/helper.js` 的 `loadEnv(parts)`（vm + 最小浏览器 mock）。
并在 `tests/run_all.js` 注册新文件。

## 4. 代理改动与重启

改 `gomoku_llm_server.py` 后**必须重启进程才生效**：

```powershell
# 1. 语法检查
C:\Users\lenovo\anaconda3\python.exe -m py_compile gomoku_llm_server.py

# 2. 停掉旧代理
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" |
  Where-Object { $_.CommandLine -match 'gomoku_llm_server' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 3. 静默启动新代理（注意带 LLM_PORT=8766，否则默认 8765 连不上）
$env:LLM_PORT="8766"
Start-Process -FilePath "C:\Users\lenovo\anaconda3\pythonw.exe" `
  -ArgumentList 'gomoku_llm_server.py' -WindowStyle Hidden

# 4. 验证
curl.exe http://127.0.0.1:8766/health
```

## 5. 配置

| 文件 | 作用 |
|---|---|
| 最外层 `llm_config.json` | `api_key / model / port / timeout`；代理实际读取此文件 |
| `llm_prompts.json` | 大模型走子/复盘提示词，含 `version`；**改后 bump version** |
| `gomoku/llm_config.example.json` | 配置模板（不含真实 Key） |
| 环境变量 | `SENSENOVA_API_KEY`（Key）、`LLM_PORT`、`LLM_MODEL`、`LLM_TIMEOUT` |

配置优先级：环境变量 → `gomoku/llm_config.json` → 最外层 `llm_config.json` → 内置默认。

## 6. 引擎维护

- 每个引擎目录必须完整：`exe + config.toml + NNUE 权重（.bin/.bin.lz4）`，缺权重引擎起不来。
- Rapfi2025 按 CPU 指令集选可执行体：本机支持 AVX2、不支持 AVX-512 →
  用 `pbrain-rapfi_avx2.exe`（已配置）。
- 引擎棋力主要由思考时间决定：`INFO timeout_turn`（入门 100ms / 普通 500ms / 困难 2s / 超强 5s）。
- 引擎子进程已设 `CREATE_NO_WINDOW`（无黑窗口）；代理退出时统一终止。

## 7. 排错清单

| 症状 | 排查 |
|---|---|
| 双击 bat / 快捷方式打不开 | bat 必须 **CRLF + GBK**（LF 会让 cmd 解析错乱）；看 `logs/proxy.log` |
| 状态灯“未连接” | curl `/health`；未起代理则按 §4 启动；前端每 5s 自动重试、10s 自愈 |
| “API Key 未配置” | 检查环境变量与最外层 `llm_config.json` |
| “API 校验失败” | `/health?probe=1` 看具体错误（401/429/5xx） |
| 引擎通信失败 / 返回非法落点 | 看 `logs/engine.log`（`>>` 发送 / `<<` 接收 / `!! stderr`）；核对坐标 0-based、`BOARD x,y,who`、命令顺序 |
| 禁手模式无法落子 | 确认开局已锁定禁手；Rapfi 系走 `INFO rule 4`，弈心2018/FIGRID 走后端兜底 |
| 程序关闭后仍占内存 | 代理靠页面心跳，全部页面关闭 5s 后自动终止引擎并退出（90s 兜底） |
| 端口冲突 | 改 `port` / `LLM_PORT`，同步前端 `LLM_PROXY` 与两个 bat |

## 8. 工具脚本（scripts/）

| 脚本 | 作用 |
|---|---|
| `check_syntax.js` | 构建前对 src/ 全模块 `node --check` |
| `analyze_prompts.py` | 按提示词版本统计大模型战绩，辅助 A/B 调优（读上一级 db） |
| `fusion_engine.py` | 自研融合引擎实验（纯算法，开发中） |
| `selfplay_regression.js` | 本地 AI 自对弈回归（统计胜率/和棋率） |
| `enhance_games.py` | 对称数据增强（D4 8 变换扩充样本） |