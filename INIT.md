# 五子棋（Gomoku）项目入口 · INIT

> 这是本项目的**顶层入口文件**。任何人（或 AI 助手）接手时，先读本文件，5 分钟弄清：这是什么、怎么运行、目录里有什么、AI 有几档、详细文档在哪。
> 最后更新：2026-10-09（B1：玩家人机对局改落 SQLite、设置面板新增成长数据导出 / 导入备份；修复跨文件重复 AI_REGISTRY、动态面板注入晚于 UI 绑定两个启动 P0；语法门禁新增主线程 / Worker 整段同作用域编译。残局高难度题库重构进行中，当前 33 题）。

---

## 1. 这是什么

一个**本地运行、可离线游玩**的 15×15 五子棋小游戏，星空主题网页前端 + Python 标准库本地代理，面向「自己在本地玩」和「打包成绿色软件发到另一台 Windows 电脑玩」两个场景，不依赖运营服务器。

- **前端**：原生 HTML/CSS/JS（无框架、无 npm 运行时依赖），由 `gomoku/src/` 源码经 `gomoku/build.py` 注入构建为单文件 `gomoku/index.html`。
- **本地代理**：`gomoku/gomoku_llm_server.py`，仅监听 `http://127.0.0.1:8766`（本机回环，不对局域网/公网开放），负责托管本地 Gomocup 引擎、内置自研引擎，并代理云端大模型走子。
- **AI 来源三类**：
  1. 浏览器 Worker 内置 JS AI（入门档，纯前端、零冷启动）；
  2. 本地 Gomocup 引擎（rapfi / rapfi25 / figrid / yixin 等，通过子进程 Gomocup 协议调用，**离线**）；
  3. 自研融合引擎 **fusion-2.0**（纯 Python 标准库实现，棋型评估 + VCF/VCT 算杀 + 迭代加深 αβ 搜索 + 开局库，**运行时不启动任何 exe、不联网**，知识由离线蒸馏固化）；
  4. 云端大模型（商汤 deepseek-v4-pro，仅「大师」档，需要在 `llm_config.json` 填自己的 API Key，不填不影响所有本地玩法）。
- **规则**：标准 15 路五子棋，支持**有禁手（RIF/连珠）/ 无禁手（freestyle）**切换，黑棋禁长连、双四、双三。

---

## 2. 怎么运行

### 本地源码版（开发 / 自己玩）
- 双击根目录 **`五子棋.bat`**：自动进入 `gomoku/`、按需用 `pythonw.exe` 静默拉起本地代理（无黑窗），等待端口就绪后打开 `gomoku/index.html`。
- 关闭浏览器全部页面后，代理会在宽限期后自动退出并释放引擎进程（默认不常驻、不占内存）；离线批量脚本可用环境变量 `GOMOKU_KEEP_ALIVE=1` 让代理保活。

### 绿色免安装分发包（发到另一台电脑）
- 成品目录：**`五子棋分发包/`**（扁平结构，双击其中的 `五子棋.bat` 即玩，免 Python 环境——代理已打包为 `gomoku_server.exe`）。
- 压缩包：`五子棋分发包.zip`（约 85MB，含 rapfi / rapfi25 / figrid 引擎与权重）。
- 重新组装 / 打包：见 [gomoku/docs/DEPLOYMENT.md](gomoku/docs/DEPLOYMENT.md)；**对外公开分发前必须用 `assemble_dist.py --public` 清空内置 API Key**，自用包才可保留自己的 Key。

---

## 3. 目录里有什么（顶层）

| 路径 | 作用 |
| --- | --- |
| `五子棋.bat` | 一键启动入口（源码版，最外层方便双击） |
| `llm_config.json` | 大模型配置（`api_key` / 模型 / 端口 / 超时）。**含密钥，已被 .gitignore 排除，不入库** |
| `llm_prompts.json` | 云端大模型走子 / 复盘提示词，可自行微调 |
| `gomoku/` | 主工程：前端源码与构建产物、本地代理、引擎、自研引擎、脚本、测试、文档 |
| `五子棋分发包/` | 组装好的绿色免安装成品（已被 .gitignore 排除） |
| `五子棋分发包.zip` | 成品压缩包（已被 .gitignore 排除） |
| `.gitignore` | 忽略密钥、数据库、日志、分发包、dist、压缩包等 |
| `规划文档/` | 项目级中文规划 / 评测 / 分析文档（共 6 份）：`优化方向.md`、`功能1-7设计计划.md`、`功能冗余分析.md`、`后续规划.md`、`引擎评测报告.md`、`残局模式重做计划.md` |
| `参考资料/` | 第三方开源参考资料（**9 个引擎 / AI / 工具源码，仅本地离线学习**；不进运行时、不进分发包、不入库），索引见 `参考资料/README_索引.md` |
| `backups/` | 「成长数据备份」导出文件（对局 / 残局进度 / 错题 / 擂台 / 主题等数据；**数据文件，已被 .gitignore 排除，不入库**） |

`gomoku/` 内部结构（`src/` 前端源码分层、`scripts/fusionlib/` 自研引擎、各 `engine_*/` 本地引擎、`tests/` 测试、`docs/` 文档）详见 [gomoku/docs/ARCHITECTURE.md](gomoku/docs/ARCHITECTURE.md)。

---

## 4. 功能与 AI 档位（与代码严格一致）

- 对战模式：人人对弈、人机对弈、AI 与 AI 对战（可批量自对弈，如 100 局）。
- 教学成长：互动课程 **14 课**；残局杀题 **100 题**（日本東海連珠会「6×6 詰連珠」官方真题，全部 level-2/3 高难，含 20 道 VCF 连续冲四 + 80 道 VCT 混合威胁，按官方难度与攻杀手数综合评分后等频切为九等；由 `scripts/gen_real_puzzles.js` 从离线官方答案页 `scripts/real_answers/` 解析、`scripts/_check_real.js` 校验），找到关键首手后与 AI 继续对弈成五即过关；每日挑战 **12 题**；共 **13 项成就**；另有本地段位、终局复盘（亮点 / 可优化点 / 快照）。
- 前端共 **四档 AI**（`DIFF_CFG`，由易到难）：`easy`（入门·Worker 浅搜）、`hard`（进阶·Worker 深搜）、`dsp`（大师·云端引擎）、`ultra`（终极·不限时）。
- 代理内部另有 `fusion`（自研 fusion-2.0）与多引擎会诊 `vote` 参数，用于兜底与 AI 对战，不在前端四档之外另开档位。
- 实时胜率预测：棋型评分 + 浅层 αβ 搜索 + VCF/VCT 杀棋探测，Worker 异步计算不卡 UI。
- 数据：人机对局（含玩家本人）与 AI 对战均落库 `gomoku/gomoku_games.db`（SQLite），记录双方是谁、执黑执白、有无禁手、思考时长 / 难度等，供复盘与后续自我增强分析；玩家局在 `/game_stats` 统计中与机机局分流。设置面板可一键导出 / 导入「成长数据备份」（对局、残局进度与错题、擂台、主题等），换机或清缓存不丢战绩。

---

## 5. 文档地图（接手先看这些）

| 文档 | 什么时候看 |
| --- | --- |
| [gomoku/README.md](gomoku/README.md) | 工程总览与快速上手 |
| [gomoku/AGENTS.md](gomoku/AGENTS.md) | 给 AI 助手的开发约束（改代码前必读） |
| [gomoku/docs/ROADMAP.md](gomoku/docs/ROADMAP.md) | 路线图与每轮进度追踪（§15） |
| [gomoku/docs/SCORING.md](gomoku/docs/SCORING.md) | **综合评分量表 v1.2（当前总分 9.525）** 与历次评分记录（评分依据） |
| [gomoku/docs/ARCHITECTURE.md](gomoku/docs/ARCHITECTURE.md) | 前后端 / 引擎 / 自研引擎架构与目录树 |
| [gomoku/docs/ENGINE_NATIVE.md](gomoku/docs/ENGINE_NATIVE.md) | 自研 fusion-2.0 引擎设计、棋力实测、离线蒸馏方法 |
| [gomoku/docs/DEVELOPMENT.md](gomoku/docs/DEVELOPMENT.md) | 开发、构建、静态检查与测试流程 |
| [gomoku/docs/DEPLOYMENT.md](gomoku/docs/DEPLOYMENT.md) | 打包、绿色分发包组装与换机部署 |
| [gomoku/docs/TROUBLESHOOTING.md](gomoku/docs/TROUBLESHOOTING.md) | 引擎连不上、黑窗、路径 / 编码等问题排查 |
| [gomoku/docs/CHANGELOG.md](gomoku/docs/CHANGELOG.md) | 版本变更记录 |
| [gomoku/docs/TEST_REPORT_FULL_20261003.md](gomoku/docs/TEST_REPORT_FULL_20261003.md) | 最近一次全量按钮级回归测试报告 |
| [规划文档/残局模式重做计划.md](规划文档/残局模式重做计划.md) | **残局模式大改 GDD 与分期实施计划（计划中、未动工）**，冲评分维度 3 教学成长 9→10 |
| [参考资料/README_索引.md](参考资料/README_索引.md)（根目录） | 9 个第三方开源项目（rapfi 源码 / AlphaZero / LLM 对战与评测 / NNUE 训练器 / Piskvork）的来源、许可证与用途索引；**仅离线参考，不入库、不入分发包** |
| [规划文档/优化方向.md](规划文档/优化方向.md) | 各维度冲 10 分的提分路线、工作量与优先级 |
| [规划文档/引擎评测报告.md](规划文档/引擎评测报告.md) | fusion-2.0 自研引擎架构与棋力评测 |
| [规划文档/功能冗余分析.md](规划文档/功能冗余分析.md) | 功能全景与冗余 / 精简分析（10-07 历史快照，数量可能过时） |
| [规划文档/功能1-7设计计划.md](规划文档/功能1-7设计计划.md) | 错题复习 / What-if / 续盘 / 开局定式 / Elo 匹配 / 训练面板等功能 1–7 的设计计划 |
| [规划文档/后续规划.md](规划文档/后续规划.md) | 后续待办与迭代规划 |

---

## 6. 常用命令（在 `gomoku/` 目录下）

```bat
:: 构建前端（改 src/ 后必跑）
python build.py
:: 静态检查四件套
node scripts/check_syntax.js index.html
node scripts/check_docs.js
node tests/run_all.js
:: 分发包同步门禁
python scripts/make_dist.py --check
node scripts/check_dist.js
```

---

## 7. 安全与隐私红线

- 代理只绑定 `127.0.0.1`，不监听局域网 / 公网；不做账号、社交、广告、内购，不采集无关个人信息。
- `llm_config.json` 的 API Key、`gomoku_games.db`、日志、分发包目录与 zip 均已在 `.gitignore` 中排除；**推送任何公开仓库或公开分发前，确认 Key 已清空**（公开包走 `assemble_dist.py --public`）。
- 本地引擎与自研引擎全程离线运行；只有主动选择「大师」云端档时才会向商汤接口发送棋盘文本。
