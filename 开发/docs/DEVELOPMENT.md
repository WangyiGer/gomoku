# 开发指南（DEVELOPMENT）

> 构建、测试、重启、排错与日常改动流程。架构与模块职责见 [ARCHITECTURE.md](ARCHITECTURE.md)；
> **下一步要做什么、哪些不能动、验收门禁是什么**见 [ROADMAP.md](ROADMAP.md)。

## 1. 环境

| 工具 | 路径 / 说明 |
|---|---|
| Python | 用 `py` launcher 调用，或在 `tests/run_all.js` 用 `PYTHON_EXE` 环境变量指定解释器（`pythonw` 用于静默启动代理）。**路径随机器变化**，不要写死 |
| Node.js | 已安装（`node --check` 语法门禁、`node --test` 单测、`node tests/e2e/e2e.js` 端到端回归） |
| Git | 已安装；Git 根为 `E:\ai开发五子棋`，工作区是 `开发/`。`.gitignore` 已排除引擎二进制、`*.db`、`index.min.html`、`_shots/`、`backups/`、`正式版/` |
| Chrome / Edge | 仅端到端回归需要（零依赖 CDP 驱动 headless 浏览器）；`tests/e2e/cdp.js` 自动探测 Chrome/Edge，profile 用独立临时目录 |
| 端口 | 代理固定 8766（8765 被工作区沙箱占用） |

无第三方 pip / npm 依赖，标准库即可运行全部功能（`terser` 仅在压缩 `index.min.html` 时用到，缺失会跳过并告警）。

## 2. 日常改动流程（前端）

前端唯一修改入口是 `src/`，**禁止手改 `index.html`**（构建产物）。

```
1. 改 src/ 下对应分层模块（core / ai / features / ui / app）
2. node scripts/check_syntax.js        # 语法门禁（node --check 全模块）
3. python build.py                     # 拼接 src/ → index.html
4. 浏览器刷新验证（file:// 双击 index.html，或双击 启动五子棋.vbs 走完整启动链路；五子棋.bat 只拉起服务，不打开界面）
5. 跑测试（见 §3）
```

新增模块时：在 `src/` 对应层创建文件，并把路径**按依赖顺序**加入 `build.py` 的
`MAIN_PARTS`（被依赖者在前）；Worker 代码在 `ai/worker.js`（独立作用域），其依赖的
`core/consts.js`、`core/rules.js` 由 `build.py` 同源注入，**不要在 worker 里另抄副本**。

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
| `tests/unit/build_artifact.test.js` | 构建产物结构守门：无外链（离线可用）、占位符已替换、脚本段数量、id 无重复、`$()` 引用存在、Worker Blob 内联启动 |
| `tests/unit/core.test.js` | 胜负检测（四方向五连）、禁手（长连/三三/还原） |
| `tests/unit/winprob.test.js` | 棋型评分、局面评估、胜率映射与终局短路 |
| `tests/test_consistency.js` | Worker 段与主线程段镜像函数一致性（读 index.html，需先 build） |
| `tests/test_llm_server.py` | 代理纯逻辑（棋盘构建、落点解析、提示词、健康检查、探测） |
| `tests/e2e/e2e.js` | **全量按钮级端到端回归**（零依赖 CDP，23 组 236 用例）；见下节 |

### 3.1 全量端到端回归（tests/e2e/）

单元测试管不到「点了按钮到底有没有反应」，这一层用真实浏览器补齐：

```bash
python scripts/run_e2e.py       # 自动起代理 + 23 组 236 条 headless 回归 + 移动端门禁 + 清理进程树
# 或手动：
pythonw gomoku_llm_server.py
cd tests/e2e && node e2e.js
```

- 最终发版用 `release_full.bat`：先跑 `release.bat` 打包，再跑 `run_e2e.py` 页面回归与移动端门禁。
- 产出 `docs/TEST_REPORT_FULL_<日期>.md`（汇总）、`docs/e2e_results_<日期>.json`（逐项原始数据，**每写完一条就落盘**）、`_shots/e2e_<日期>/`（分组截屏）。
- 改完页面建议跑一遍；**已知缺陷位置都有回归门禁用例**，改回旧写法会立刻变红。
- 三个必踩的坑（headless 默认视口只有 762×428、切分段会 `resetGame()`、AI 回合是异步的）见 `tests/e2e/README.md`。

新增单测：放 `tests/unit/*.test.js`，用 `node:test` + `node:assert`；
加载 src 模块用 `tests/helper.js` 的 `loadEnv(parts)`（vm + 最小浏览器 mock）。
并在 `tests/run_all.js` 注册新文件。

## 4. 代理改动与重启

改 `gomoku_llm_server.py` 后**必须重启进程才生效**：

```powershell
# 1. 语法检查
py -m py_compile gomoku_llm_server.py

# 2. 停掉旧代理
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" |
  Where-Object { $_.CommandLine -match 'gomoku_llm_server' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 3. 静默启动新代理（端口固定 8766，见 gomoku_llm_server.py::PORT）
Start-Process -FilePath "pythonw.exe" `
  -ArgumentList 'gomoku_llm_server.py' -WindowStyle Hidden

# 4. 验证
curl.exe http://127.0.0.1:8766/health
```

## 5. 配置

| 文件 | 作用 |
|---|---|
| `llm_config.example.json` | **空 Key 模板，入库**；仅作打包模板与示例，运行时不读；分发包 `llm_config.json` 由 `make_dist.py` 从此文件生成 |
| `llm_config.local.json` | **本机真实 Key，`.gitignore` 排除**；设置面板保存到这里，优先级最高，不进包、不入库 |
| `llm_config.json` | 分发包内由模板生成的空配置；最终用户也可直接把自己的 Key 填进来 |
| `llm_prompts.json` | 大模型走子/复盘提示词，含 `version`；**改后 bump version** |

配置优先级：`llm_config.local.json` → `llm_config.json`；两者都没有时 `base_url/model/api_key` 为空，页面显示「未配置」并由玩家在面板填写。**不再读取环境变量、外层目录或 example 作为运行配置**（见 `gomoku_llm_server.py::load_config()`）。
**禁止**把真实 Key 写入 `llm_config.example.json`；模板含 Key 时 `make_dist.py` 会直接报错中止。

## 6. 引擎维护

- 每个引擎目录必须完整：`exe + config.toml + NNUE 权重（.bin/.bin.lz4）`，缺权重引擎起不来。
- Rapfi2025 按 CPU 指令集选可执行体：本机支持 AVX2、不支持 AVX-512 →
  用 `pbrain-rapfi_avx2.exe`（已配置）。
- 引擎棋力主要由思考时间决定：`INFO timeout_turn`（入门 100ms / 普通 500ms / 困难 2s / 超强 5s）。
- 引擎子进程已设 `CREATE_NO_WINDOW`（无黑窗口）；代理退出时统一终止。

## 7. 排错清单

| 症状 | 排查 |
|---|---|
| 双击 bat / 快捷方式打不开 | bat 首行 `chcp 65001`（UTF-8 代码页），文件保存为 UTF-8；看 `logs/proxy.log` |
| 状态灯“未连接” | curl `/health`；未起代理则双击 bat（优先 exe 否则自动找 Python）；前端引擎调用自动重试 3 次 |
| “API Key 未配置” | 检查设置面板或 `llm_config.local.json` / `llm_config.json`（不再读环境变量） |
| “API 校验失败” | `/health?probe=1` 看具体错误（401/429/5xx） |
| 引擎通信失败 / 返回非法落点 | 看 `logs/engine.log`（`>>` 发送 / `<<` 接收 / `!! stderr`）；代理已内置重建重试 2 次；核对坐标 0-based、`BOARD x,y,who`、命令顺序 |
| 禁手模式无法落子 | 确认开局已锁定禁手；Rapfi 系走 `INFO rule 4`，弈心2018/FIGRID 走后端兜底 |
| 程序关闭后仍占内存 | 代理靠页面心跳，全部页面关闭 5min（`PAGE_BYE_GRACE=300`）后自动终止引擎并退出（90s 兜底）；单实例检测防重复启动 |
| 端口冲突 | 优先关闭占用 8766 的程序；如确需改端口，必须同步改 `gomoku_llm_server.py::PORT` 与前端 `LLM_PROXY`（默认不建议改） |

## 8. 工具脚本（scripts/）

| 脚本 | 作用 |
|---|---|
| `check_syntax.js` | 构建前对 src/ 全模块 `node --check` |
| `analyze_prompts.py` | 按提示词版本统计大模型战绩，辅助 A/B 调优（读上一级 db） |
| `fusion_engine.py` | 自研融合引擎实验（纯算法，开发中） |
