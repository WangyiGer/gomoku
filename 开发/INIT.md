# 五子棋（Gomoku）项目入口 · INIT

> 作者：**WangyiGe**。本项目由作者从零搭建并持续迭代。
>
> 本文件是项目的**顶层入口**。任何人接手时先读本文件，5 分钟弄清：这是什么、目录怎么分、怎么运行、AI 有几档、详细文档在哪。
> 本文件位于 `开发/`（源码工程）目录；同级的 `正式版/` 是免环境绿色发布版；`参考资料/` 仅为作者本机的离线学习资料，不随仓库分发、不参与构建、不进发布包。

---

## 1. 这是什么

一个**本地运行、可离线游玩**的 15×15 五子棋（连珠）小游戏，星空主题，面向「自己在本地玩」和「打包成绿色软件发到另一台 Windows 电脑玩」两个场景，不依赖运营服务器。

- **前端**：原生 HTML/CSS/JS（无框架、无 npm 运行时依赖），由本目录 `src/` 源码经 `build.py` 注入构建为单文件 `index.html`，`file://` 双击即用。
- **本地代理**：`gomoku_llm_server.py`，仅监听 `http://127.0.0.1:8766`（本机回环，不对局域网/公网开放），负责托管本地 Gomocup 引擎、内置自研引擎，并代理云端大模型走子。发布版把它用 PyInstaller 打包成 `gomoku_server.exe`，目标机无需 Python。
- **AI 来源四类**：
  1. 浏览器 Worker 内置 JS AI（入门 / 进阶，纯前端、零冷启动）；
  2. 本地 Gomocup 引擎（rapfi / rapfi25 / figrid / yixin 等，通过子进程 Gomocup 协议调用，**离线**）；
  3. 自研融合引擎 fusion（纯 Python 标准库，棋型评估 + VCF/VCT 算杀 + 迭代加深 αβ，运行时不启动 exe、不联网）；
  4. 玩家自配的 OpenAI 兼容大模型（仅「大师」档，在「设置 → 大模型（DSP）」填自己的 Base URL / 模型 / API Key；未配置时兜底本地算法）。
- **规则**：标准 15 路五子棋，支持**有禁手（RIF/连珠）/ 无禁手（freestyle）**切换，黑棋禁长连、双四、双三。

---

## 2. 项目目录怎么分（项目根目录下）

| 目录 | 作用 | 是否需要 Python |
| --- | --- | --- |
| `开发/`（本目录） | 源码工程：`src/` 前端分层、`build.py`、本地代理源码、引擎、脚本、测试、文档、规划文档 | 源码运行需要；也可放打包好的 `gomoku_server.exe` 免环境 |
| `../正式版/` | 绿色免安装发布版：`gomoku_server.exe` + `index.html` + 引擎 + 一键安装/启动脚本；同级的 `../正式版.zip` 可直接拷贝分发 | 不需要 |
| `../参考资料/` | 第三方引擎 / AI / 工具源码，仅本地离线学习，不进运行时、不进发布包，索引见 `../参考资料/README_索引.md` | — |

---

## 3. 怎么运行

### 正式版（推荐，免 Python 环境）
目录：`../正式版/`
- **首次使用**：双击「安装到桌面.vbs」一次，在桌面生成「五子棋」图标（带棋盘图标）；之后双击桌面图标即可，没有黑色命令窗口，直接弹出**独立应用窗口**（无浏览器地址栏/标签页，像独立软件）。
- **不建桌面图标**：每次双击「启动五子棋.vbs」直接打开。
- 启动时后台静默运行 `gomoku_server.exe`，再用系统自带 Edge 以 `--app` 独立窗口打开 `index.html`；关闭窗口后服务与引擎在几分钟内自动退出、释放内存。

### 开发源码版（本目录）
- 双击「启动五子棋.vbs」：先静默运行「五子棋.bat」按需拉起本地代理（有 `gomoku_server.exe` 用 exe，否则自动查找 `pythonw.exe` 运行 `gomoku_llm_server.py`，无黑窗），再用 Edge `--app` 打开 `index.html`。
- 也可直接双击「五子棋.bat」只拉起服务，再手动打开 `index.html`。
- 关闭浏览器全部页面后，代理在宽限期后自动退出并释放引擎进程（默认不常驻）；离线批量脚本可用环境变量 `GOMOKU_KEEP_ALIVE=1` 让代理保活。

---

## 4. 本目录（开发/）里有什么

| 路径 | 作用 |
| --- | --- |
| `src/` | 前端源码分层：`core/`（常量/规则/评估）、`ai/`（Worker/客户端/远程走子）、`features/`（对局/残局/复盘/学习/对战等）、`ui/`（渲染/弹窗/设置）、`app/`（生命周期/路由）、`template.html`、`styles.css` |
| `build.py` | 把 `src/` 按依赖顺序注入构建为单文件 `index.html`，构建后自带同源注入自检 |
| `index.html` | 构建产物（权威运行文件）；`index.min.html` 是 terser 压缩版，构建戳与之一致 |
| `gomoku_llm_server.py` | 本地代理源码；`gomoku_server.spec` 是其 PyInstaller 打包配置 |
| `engine_*/` | 本地 Gomocup 引擎（rapfi / rapfi25 / figrid / yixin），权重与 exe 同目录 |
| `tests/` | 前端单测、Worker 一致性、Python 代理测试、原生引擎测试、e2e |
| `docs/` | 架构、开发、部署、路线图、评分等正式文档；`docs/planning/` 放项目级中文规划 / 评测 / 分析 |
| `scripts/` | 构建、发版、门禁、题库生成、自对弈、蒸馏等工具；入口分类见 `scripts/README.md`，历史一次性工具在 `scripts/archive/` |
| `llm_config.example.json` / `llm_config.json` / `llm_config.local.json` | 空 Key 模板（**入库**）/ 分发包初始配置（由模板生成）/ 玩家在设置面板保存的真实配置（**.gitignore 排除**）。代理**只读** `local > llm_config.json`，不读环境变量、不读外层目录、不拿 example 当运行配置；未配置 Base URL/Key 时面板显示「未配置」并兜底本地算法。详见 `gomoku_llm_server.py::load_config()` |
| `gomoku_games.db` | 本地 SQLite 对局库（已被 .gitignore 排除） |
| `backups/` | 成长数据备份导出文件（数据文件，已被 .gitignore 排除） |

---

## 5. 功能与 AI 档位（与代码严格一致）

- 对战模式：人人对弈、人机对弈、AI 与 AI 对战（可批量自对弈，如 100 局）。
- 教学成长：互动课程 **14 课**；残局杀题 **107 题**（平衡对局，黑白子数差 ≤ 3，VCF/VCT 搜索验证有强制杀，含 71 道网络真题与 36 道生成题，九等难度，玩家执黑），找到关键首手后与 AI 继续对弈成五即过关；每日挑战 **12 题**；共 **13 项成就**；另有本地段位、终局复盘（亮点 / 可优化点 / 快照）。
- 前端共 **四档 AI**（`DIFF_CFG`，由易到难）：`easy`（入门·Worker 浅搜）、`hard`（进阶·Worker 深搜）、`dsp`（大师·玩家自配 OpenAI 兼容服务，失败兜底本地算法）、`ultra`（终极·不限时本地引擎）。
- 代理内部另有 `fusion`（自研融合引擎）与多引擎会诊 `vote`，用于兜底与 AI 对战，不在前端四档之外另开档位。
- 实时胜率预测：棋型评分 + 浅层 αβ + VCF/VCT 杀棋探测，Worker 异步计算不卡 UI。
- 数据：人机对局（含玩家本人）与 AI 对战均落库 `gomoku_games.db`，记录双方、执黑执白、禁手、思考时长/难度等；设置面板可一键导出/导入成长数据备份，换机或清缓存不丢战绩。

---

## 6. 文档地图（接手先看这些）

| 文档 | 什么时候看 |
| --- | --- |
| [README.md](README.md) | 工程总览与快速上手 |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | 第三方引擎归属、许可提示与算法思想参考 |
| [AGENTS.md](AGENTS.md) | 给 AI 助手的开发约束（改代码前必读） |
| [docs/ROADMAP.md](docs/ROADMAP.md) | 路线图与每轮进度追踪（§15） |
| [docs/SCORING.md](docs/SCORING.md) | 综合评分量表与历次评分记录（当前总分以该文件为准） |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 前后端 / 引擎 / 自研引擎架构与目录树 |
| [docs/ENGINE_NATIVE.md](docs/ENGINE_NATIVE.md) | 自研融合引擎设计、棋力实测、离线蒸馏方法 |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | 开发、构建、静态检查与测试流程 |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | 打包、绿色发布版组装与换机部署 |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | 引擎连不上、黑窗、路径 / 编码等问题排查 |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | 版本变更记录 |
| [docs/TEST_REPORT_FULL_20261203.md](docs/TEST_REPORT_FULL_20261203.md) | 最近一次全量按钮级回归测试报告（236/236，100%） |
| [docs/planning/残局模式重做计划.md](docs/planning/残局模式重做计划.md) | 残局模式大改 GDD 与分期实施计划 |
| [docs/planning/优化方向.md](docs/planning/优化方向.md) | 各维度冲分提分路线、工作量与优先级 |
| [docs/planning/引擎评测报告.md](docs/planning/引擎评测报告.md) | 自研融合引擎架构与棋力评测 |
| [docs/planning/功能冗余分析.md](docs/planning/功能冗余分析.md) | 功能全景与冗余 / 精简分析 |
| [docs/planning/功能1-7设计计划.md](docs/planning/功能1-7设计计划.md) | 错题复习 / What-if / 续盘 / 开局定式 / Elo 匹配 / 训练面板等功能 1–7 设计计划 |
| [docs/planning/后续规划.md](docs/planning/后续规划.md) | 后续待办与迭代规划 |
| [../参考资料/README_索引.md](../参考资料/README_索引.md) | 第三方开源项目来源、许可证与用途索引（仅离线参考，不入库、不入发布包） |

---

## 7. 常用命令（在本目录下）

```bat
:: 构建前端（改 src/ 后必跑），同时刷新 index.min.html
python build.py
:: 静态检查与文档一致性
node scripts/check_syntax.js
node scripts/check_docs.js
:: 全量门禁（前端单测 + Worker 一致性 + Python 代理 + 自对弈冒烟）
node tests/run_all.js
```

---

## 8. 安全与隐私红线

- 代理只绑定 `127.0.0.1`，不监听局域网 / 公网；不做账号、社交、广告、内购，不采集无关个人信息。
- 本机真实 Key 只放 `llm_config.local.json`，与 `gomoku_games.db`、日志、备份目录均已被 `.gitignore` 排除；入库的 `llm_config.example.json` 恒为空 Key，分发包由 `make_dist.py` 从模板生成，G2 从机制上不再触发，无需手工备份/恢复。
- 本地引擎与自研引擎全程离线运行；只有主动选择「大师」云端档时才会向云端接口发送棋盘坐标。
