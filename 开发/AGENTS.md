# AGENTS.md — 五子棋项目开发规则（AI 编码代理必读）

本项目由 WangyiGer 从零搭建并持续迭代，以下规则防止「改了不生效 / 产物漂移 / 验证缺失」三类高频事故。

**评分与评审口径见 [`docs/SCORING.md`](docs/SCORING.md)**（量表 v1.0：7 维加权 + 锚点 + 门槛项 G1–G4 + 评审流程）。

**接手项目先读** [`docs/ROADMAP.md`](docs/ROADMAP.md)：立界（哪些不动）、现状盘点、阶段 0–4 计划、
前端→后端契约表、验收门禁、风险、待拍板决策，以及 §15 进度追踪（每轮改动后更新）。

## 项目结构

```
E:\ai开发五子棋\
├── 开发\                    # Git 工作区：源码、测试、构建与发版脚本
│   ├── index.html           # 单文件交付物（构建产物，禁止手改）
│   ├── index.min.html       # 独立压缩产物（不跑压缩脚本不会更新）
│   ├── build.py             # src/ 分层模块合并 → index.html
│   ├── gomoku_llm_server.py # Python 代理（http.server + SQLite，端口 8766）
│   ├── gomoku_games.db      # SQLite 对局库
│   ├── 五子棋.bat           # 只拉起/健康检查本地代理，不打开界面
│   ├── 启动五子棋.vbs       # 等健康检查后打开 Edge 独立应用窗口
│   ├── release.bat          # 快速发版（构建/打包/启动器/引擎冒烟）
│   ├── release_full.bat     # 最终发版（release.bat + 236 E2E + 移动端门禁）
│   ├── src\                 # 源码（唯一修改入口），分 core/ai/features/ui/app 五层
│   ├── tests\               # 单测 + 一致性 + 代理逻辑 + e2e/
│   ├── scripts\             # 构建、发版、门禁入口；索引 scripts/README.md，历史工具 archive/
│   ├── docs\                # 正式文档；planning/ 规划，design/ 界面预览
│   ├── engine_*\            # 离线引擎（rapfi / rapfi25 / yixin / figrid）
│   ├── dist\                # PyInstaller 产物（gomoku_server.exe）
│   └── backups\             # 历史备份，禁止改删
├── 正式版\                  # 由 scripts/make_dist.py 生成，禁止手改
└── 正式版.zip               # 对外绿色分发包
```

## 铁律（违反会导致改动不生效或产物损坏）

1. **改代码只改 `src/`，然后 `python build.py`**。`index.html` 是构建产物，手改会在下次 build 时被覆盖。
2. **不要修改/删除 `backups/` 下任何文件**（历史备份）。不要用「复制一份改」的方式开发——直接改 src 对应模块；不要手改 `正式版/`、`正式版.zip`、`dist/`。
3. **build.py 与模板占位符严格对应**：`template.html` 只保留占位符注释，任何源码内容不得残留在模板里（历史事故：Worker 代码残留在模板导致产物重复两份）。
4. **Windows/PowerShell 注意**：复杂 Python 逻辑写成 .py 文件再运行（`python -c` 的引号/`$` 会被 PS 转义坑）；stdout 偶被吞时用 `*>` 重定向到文件再读。
5. **验证姿势**：
   - 改 AI（Worker）→ `node scripts/check_syntax.js` + `run_tests.bat` + 自对弈回归（验证模式见 docs/CHANGELOG.md）；
   - 改页面 → 跑 html skill 的 `shot.py` 自检（consoleErrors 优先）；
   - **改完页面建议再跑一遍全量按钮级回归**：`python scripts\run_e2e.py`
     （自动起代理/清理进程树，零依赖 CDP，23 组 236 条用例 + 390/360/768 移动端门禁，产出 `docs/TEST_REPORT_FULL_<日期>.md` + 逐项 JSON + 截屏；用法与坑见 `tests/e2e/README.md`）；
   - 发版：`release_full.bat`（构建/打包/17 项自检/zip 解压冒烟/236 E2E/移动端门禁）；只重建包用 `release.bat`；
   - 改完必须确认 build 产物里确实包含改动（`grep` 特征串）。**注意 `index.min.html` 是独立产物**，
     不跑压缩脚本就不会更新——历史上它曾落后一天并整体缺失一个功能模块（见 `docs/TEST_REPORT_FULL_20261003.md` 缺陷 P1）。

## 关键架构知识（修改前先读）

- **AI 四档（`core/rules.js` 的 `DIFF_CFG`）**：`easy` 入门 = Worker 浅搜；`hard` 进阶 = Worker 深搜 4 层；`dsp` 大师 = 大模型（玩家自配 OpenAI 兼容接口，经本地代理 8766，无 Key 时自动兜底本地算法）；`ultra` 终极 = 外部引擎不限时长（Rapfi 2025 + 引擎选择）。
  四档在 `#diffSeg` 上**全部可点**；`scripts/check_docs.js` 会断言「`#diffSeg` 暴露的档位 == `DIFF_CFG` 的档位」，少一个就构建门禁失败。
- **AI 对战实验室**：机机对弈 + SQLite 落库（`gomoku_games.db`，字段含 black_ai/white_ai/forbid/prompt_version/total/moves），战报在页面实时刷新。
- **本地代理**：`gomoku_llm_server.py`（http.server + sqlite3 标准库），前端 fetch `http://127.0.0.1:8766`。改代理必须重启进程才生效（pythonw 常驻）。
- **坐标**：内部 0-based (row, col)；Gomocup 协议 x=列,y=行；大模型提示词用 A1-O15 字母坐标。
- **胜率模块**：Worker 内 `_wr*` 前缀（棋型评估 + 迭代加深 αβ + VCF/VCT 算杀 + 置换表），黑方视角，存 `Game._probTrace` 与 history 对齐。
- **共享模块（2026-09-29 重构）**：`core/consts.js`（纯常量）与 `core/rules.js`（胜负/禁手/棋型评估/胜率/DIFF_CFG）由 `build.py` 同时注入主线程段与 Worker 段（`WORKER_PARTS`）。改这些逻辑**只改 `core/rules.js` 一处**——不要在 `worker.js` 或 `winprob.js` 里再复制一份（历史上镜像漂移出过 ReferenceError，现由一致性单测 1230 项守门）。

## 决策优先级（AI 棋力，来自 gomoku-ai-dev 经验）

- 算杀（VCF）必须优先于防守启发；活三必堵要「真堵」（枚举落子后对方无威胁的点）。
- 改 AI 每轮必做自对弈回归（新旧各执黑白 ≥4 局），结论来自对局不靠感觉。
- 搜索必须有节点预算（VCF/VCT 深搜无预算会指数爆炸卡死）。
