# 五子棋开发者指南

> 版本：3.0
> 最后更新：2026-12-03
> 先读：[AGENTS.md](../AGENTS.md)（硬规则）· [ARCHITECTURE.md](ARCHITECTURE.md)（架构）· [ROADMAP.md](ROADMAP.md)（计划）

---

## 1. 开发环境

### 1.1 系统要求

| 项目 | 要求 |
|---|---|
| 操作系统 | Windows 10/11 64 位 |
| Python | 3.8+，当前开发机 3.13.x |
| Node.js | 18+，仅测试/压缩/E2E 使用 |
| Git | 任意 |
| PyInstaller | 仅重建 `gomoku_server.exe` 时需要，当前 6.22.3 |

代理只用 Python 标准库；前端无运行时 npm 依赖。

### 1.2 首次进入项目

```bat
cd /d E:\ai开发五子棋\开发
python --version
node --version
node scripts\check_syntax.js
python build.py
node tests\run_all.js
```

`python build.py` 会生成 `index.html` 和 `index.min.html` 两个产物；只想跳过压缩版时用 `python build.py --no-minify`。两个产物都不允许手改。

### 1.3 启动代理

```bat
cd /d E:\ai开发五子棋\开发
python gomoku_llm_server.py
```

另开窗口：

```bat
curl.exe http://127.0.0.1:8766/health
```

改代理代码必须重启进程。端口固定 8766；被占用时先查 `netstat -ano | findstr :8766`。

---

## 2. 项目结构

```
E:\ai开发五子棋\
├── 开发\                        # Git 工作区，所有源码修改在这里
│   ├── index.html               # 构建产物（禁止手改）
│   ├── index.min.html           # 独立压缩产物（禁止手改）
│   ├── build.py                 # src/ 分层模块 → index.html + index.min.html
│   ├── gomoku_llm_server.py     # 本地代理（http.server + sqlite3，端口 8766）
│   ├── gomoku_games.db          # SQLite 对局库（运行时生成）
│   ├── 五子棋.bat               # 只拉起/健康检查代理
│   ├── 启动五子棋.vbs           # 等健康检查后开 Edge 独立窗口
│   ├── 安装到桌面.vbs           # 创建桌面快捷方式
│   ├── release.bat              # 快速发版（构建/打包/17 项自检/冒烟）
│   ├── release_full.bat         # 最终发版（release.bat + 236 E2E + 移动端）
│   ├── src\                     # 唯一源码入口，core/ai/features/ui/app 五层
│   ├── tests\                   # 单测、一致性、代理、E2E
│   ├── scripts\                 # 构建、发版、校验、引擎工具
│   ├── docs\                    # 架构、部署、测试报告、评分
│   ├── engine_*\               # 离线引擎（rapfi/rapfi25/yixin/figrid）
│   ├── dist\                    # PyInstaller 产物 gomoku_server.exe
│   └── backups\                 # 历史备份，禁止改删
├── 正式版\                      # make_dist.py 生成，禁止手改
└── 正式版.zip                   # 对外绿色分发包
```

`engine_*` 与 `dist/` 是二进制资产，`.gitignore` 可能排除；换机/克隆后要单独确认。

---

## 3. 开发流程

### 3.1 改代码

1. 只改 `src/` 对应分层模块。
2. 改 `core/consts.js`、`core/rules.js` 时注意它们会同时注入主线程与 Worker，不要复制到 `worker.js` 或 `winprob.js`。
3. 运行 `python build.py`。
4. 运行 `node tests\run_all.js` 与 `node scripts\check_docs.js`。
5. 页面改动跑 `python scripts\run_e2e.py`；发版跑 `release_full.bat`。

### 3.2 常用命令

```bat
:: 语法检查（41 个前端模块）
node scripts\check_syntax.js

:: 构建（默认同时生成压缩版）
python build.py

:: 只构建开发版，跳过压缩版
python build.py --no-minify

:: 全量测试（单测 + 一致性 + 代理 + 自对弈 + 文档）
node tests\run_all.js

:: 单独一致性测试
node tests\test_consistency.js

:: 单独代理测试
python tests\test_llm_server.py

:: 页面 E2E + 移动端门禁（headless，不抢屏幕）
python scripts\run_e2e.py

:: 快速发版
release.bat

:: 最终发版（含 E2E）
release_full.bat
```

### 3.3 验证姿势

- 改 AI：`node scripts\check_syntax.js` + `node tests\run_all.js` + 自对弈回归，结论看对局，不靠感觉。
- 改页面：`python scripts\run_e2e.py`，至少确认 consoleErrors 为 0。
- 改构建/打包：`python scripts\make_dist.py --check` + `node scripts\check_dist.js`。
- 改启动器：`python scripts\verify_launchers.py`。
- 改代理：重启后 `/health`，再跑 `python tests\test_llm_server.py`。

---

## 4. 架构速览

### 4.1 前端

```
index.html
├── template.html        页面骨架（只留 @@CSS@@ / @@WORKER@@ / @@MAIN@@ 占位符）
├── styles.css           主题、响应式
├── core/                常量、规则、胜负/禁手/棋型评估/DIFF_CFG
├── ai/                  Worker 本地 AI、胜率、VCF/VCT
├── features/            对局、残局、课程、训练、棋谱
├── ui/                  棋盘渲染、面板、交互
└── app/                 入口、路由、事件绑定
```

### 4.2 AI 四档

| 档位 | 实现 |
|---|---|
| `easy` | Worker 浅搜 |
| `hard` | Worker 深搜（4 层） |
| `dsp` | 玩家自配 OpenAI 兼容接口，经本地代理；无配置时兜底本地算法 |
| `ultra` | 外部离线引擎不限时长（Rapfi 2025 等） |

### 4.3 数据

| 存储 | 用途 |
|---|---|
| `localStorage` | 设置、进度、课程/挑战状态 |
| `gomoku_games.db` | 对局存档、AI 对战、棋谱 |
| `llm_config.local.json` | 设置面板保存的玩家配置（优先级最高） |
| `llm_config.json` | 分发包初始配置（空 Key 模板生成） |

---

## 5. 关键模块

### 5.1 core/rules.js

胜负检测、禁手、棋型评估、胜率、`DIFF_CFG`。被 `build.py` 同时注入主线程与 Worker，只改这一处。

### 5.2 ai/worker.js

威胁检测、棋型评分、minimax + αβ、VCF/VCT、置换表。搜索必须有节点预算，禁止无界深搜。

### 5.3 features/game.js

`Game` 对象、落子、悔棋、终局、历史与胜率轨迹。

### 5.4 features/progress.js

段位、成就、棋力报告、每日挑战与训练进度。

---

## 6. 编码规范

- ES6+，不使用 TypeScript/前端框架。
- 注释中文；单行不超过 120 字符。
- 变量/函数 camelCase，常量 UPPER_SNAKE_CASE，类 PascalCase。
- Worker 内不访问 DOM；跨线程只通过 `postMessage`。
- 不引入运行时外部依赖；新增测试优先用 `node:test` + `node:assert`。

### 禁止事项

- 不手改 `index.html` / `index.min.html` / `正式版/` / `正式版.zip`。
- 不修改或删除 `backups/`。
- 不在 `worker.js` 复制 `core/rules.js` 的规则或评估逻辑。
- 不把真实 Key 写进 `llm_config.example.json` 或提交到 Git。

---

## 7. 调试

### 7.1 页面

```bat
启动五子棋.vbs
```

或直接打开 `开发\index.html`。用浏览器 DevTools 看 Console/Network；自动验证用 `python scripts\run_e2e.py`（headless）。

### 7.2 代理

```bat
python gomoku_llm_server.py
curl.exe http://127.0.0.1:8766/health
curl.exe "http://127.0.0.1:8766/health?probe=1"
```

代理日志与冒烟结果在 `logs\`；具体文件名以脚本输出为准。

### 7.3 Worker

Worker 不能直接开 DevTools，推荐：
1. 用 `node tests\run_all.js` 覆盖纯逻辑；
2. 通过 `postMessage` 输出调试信息；
3. 用 `scripts\run_e2e.py` 观察页面实际行为。

---

## 8. 体积与性能

| 产物 | 当前约 |
|---|---|
| `index.html` | 0.78 MB |
| `index.min.html` | 0.43 MB |
| `正式版.zip` | 92.9 MB（含四个引擎与 exe） |

优化优先看搜索节点预算、VCF/VCT 剪枝、棋型评估缓存；不要用牺牲正确性的方式换速度。

---

## 9. 常见问题

**改完不生效？**
先确认 `python build.py` 成功，再查 `index.html` 是否包含改动特征串；`index.min.html` 必须由构建重新生成，不能手改。

**Worker 与主线程行为不一致？**
跑 `node tests\test_consistency.js`；规则/评估只允许在 `core/rules.js` 维护一份。

**E2E 失败？**
先看 `docs\TEST_REPORT_FULL_<日期>.md` 与 `docs\e2e_results_<日期>.json`，再复现单组；不要直接改测试期望来“通过”。

**发版后包不对？**
跑 `python scripts\make_dist.py --check` + `node scripts\check_dist.js`；确认 `正式版\index.html` 与开发构建 SHA 一致、`llm_config.json` 的 `api_key` 为空、没有 `llm_config.local.json`。

---

## 10. 参考

- [AGENTS.md](../AGENTS.md)
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [ROADMAP.md](ROADMAP.md)
- [SCORING.md](SCORING.md)
- [DEPLOYMENT.md](DEPLOYMENT.md)
- [TEST_REPORT_FULL_20261203.md](TEST_REPORT_FULL_20261203.md)
