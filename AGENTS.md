# AGENTS.md — 五子棋项目开发规则（AI 编码代理必读）

本项目由 AI 与人类协作者长期迭代，以下规则防止「改了不生效 / 产物漂移 / 验证缺失」三类高频事故。

## 项目结构

```
五子棋项目/
├── 五子棋.bat              # 一键启动（检测代理→静默拉起→开 index.html）
├── llm_config.json         # 大模型配置（Key/模型/端口）——不入库
├── llm_prompts.json        # 提示词（含 version，A/B 调优）
└── gomoku/
    ├── index.html          # 唯一交付物（单文件，file:// 双击即用）——构建产物，禁止手改
    ├── build.py            # 构建：src/ 分层模块合并 → index.html（改完源码必须跑）
    ├── gomoku_llm_server.py# Python 代理（http.server + SQLite，端口 8766，无第三方依赖）
    ├── run_tests.bat       # 一键测试
    ├── src/                # 源码（唯一修改入口），分 core/ai/features/ui/app 五层
    │   ├── template.html   # 页面骨架 + CSS/WORKER/MAIN 三占位符
    │   ├── styles.css      # 样式
    │   ├── core/ ai/ features/ ui/ app/   # 分层模块，build.py 的 MAIN_PARTS 即加载顺序
    │   └── ai/worker.js    # Worker：本地 AI（威胁/评估/minimax/αβ/VCF·VCT/胜率）
    ├── tests/ scripts/ docs/ engine_*/
    └── _backup/            # 历史基准，禁止改删
```

## 铁律（违反会导致改动不生效或产物损坏）

1. **改代码只改 `src/`，然后 `python build.py`**。`index.html` 是构建产物，手改会在下次 build 时被覆盖。
2. **不要修改/删除 `_backup/` 下任何文件**（回归基准）。
3. **build.py 与模板占位符严格对应**：`template.html` 只保留占位符注释，任何源码内容不得残留在模板里。
4. **Windows/PowerShell 注意**：复杂 Python 逻辑写成 .py 文件再运行（`python -c` 的引号会被 PS 转义坑）。
5. **验证姿势**：改 AI（Worker）→ `node scripts/check_syntax.js` + `run_tests.bat` + 自对弈回归；改页面 → html skill `shot.py` 自检；改完确认 build 产物确实包含改动。

## 关键架构知识（修改前先读）

- **AI 三档**：入门=本地算法（Worker 内 VCF/VCT+αβ）/ 大师=大模型（经本地代理 8766）/ 地狱=离线引擎（Gomocup 协议）。
- **AI 对战实验室**：机机对弈 + SQLite 落库，战报在页面实时刷新。
- **本地代理**：`gomoku_llm_server.py`（http.server + sqlite3 标准库），前端 fetch `http://127.0.0.1:8766`。改代理必须重启进程才生效。
- **坐标**：内部 0-based (row, col)；Gomocup 协议 x=列,y=行；大模型提示词用 A1-O15 字母坐标。
- **胜率模块**：Worker 内 `_wr*` 前缀，黑方视角，存 `Game._probTrace` 与 history 对齐。
- **共享模块**：`core/consts.js` 与 `core/rules.js` 由 `build.py` 同时注入主线程段与 Worker 段。改这些逻辑**只改 `core/rules.js` 一处**，不要在别处再复制一份（历史镜像漂移出过 ReferenceError）。

## 决策优先级（AI 棋力，来自 gomoku-ai-dev 经验）

- 算杀（VCF）必须优先于防守启发；活三必堵要「真堵」（枚举落子后对方无威胁的点）。
- 改 AI 每轮必做自对弈回归（新旧各执黑白 ≥4 局），结论来自对局不靠感觉。
- 搜索必须有节点预算（VCF/VCT 深搜无预算会指数爆炸卡死）。
