# scripts/ 脚本索引

> 目录约定：**根目录只放入口/门禁脚本**；历史一次性工具在 `archive/`；数据文件和实验脚本暂留根目录，后续再分批归类。

## 1. 构建与发版（会改产物）

| 脚本 | 用途 |
|---|---|
| `check_syntax.js` | 41 个前端模块逐文件 + 主线程/Worker 整段编译 |
| `minify.js` | `build.py` 调用，生成 `index.min.html` 与构建戳 |
| `make_dist.py` | 重打 `gomoku_server.exe`、同步 `正式版/`、生成 zip |
| `check_dist.js` | 分发包 17 项自检（文件/引擎/空 Key/SHA） |
| `verify_release.py` | 解压 `正式版.zip` 到中文/空格路径，启动 exe，验六种落子 |
| `verify_launchers.py` | 启动器等待/失败退出/URL 编码/快捷方式门禁 |
| `run_e2e.py` | 起停代理，跑 243 条页面 E2E + 移动端门禁 |
| `verify_mobile.js` | 390/360/768 视口、六 tab、横向溢出、对局主操作栏与设置抽屉开合/焦点检查 |
| `selfplay_regression.js` | AI 自对弈回归 |
| `headless_shot.js` | 无头截图（不抢桌面） |

常用入口在项目根：`release.bat`（快速发版）、`release_full.bat`（含 E2E）。

## 2. 功能验收（按需跑）

`verify_*.js` 是无头功能验收脚本，按功能命名，例如：

- `verify_opening.js` / `verify_openings.js`：开局定式
- `verify_srs.js`：间隔复习
- `verify_whatif.js` / `verify_resume.js`：复盘分支 / 续盘
- `verify_prompt_ab.js`：提示词 A/B
- `verify_model_config.js` / `verify_model_config_cold.js`：大模型配置
- `verify_winprob.js` / `verify_winprob_stability.js`：胜率

这些脚本多数会写 `_shots/` 截图；`_shots/` 已被 `.gitignore` 排除。

## 3. 题库 / 引擎 / 调参工具

| 脚本 | 用途 |
|---|---|
| `gen_puzzles.js` / `gen_puzzles_v2.py` / `gen_puzzles_hard.js` | 生成残局题库 |
| `gen_real_puzzles.js` | 从真题源生成题库 |
| `distill_openings.py` | 开局库蒸馏 |
| `engine_match.py` / `local_vs_engine.js` / `elo_rate.py` | 引擎对战与评分 |
| `fusion_engine.py` / `fusion_engine_v1.py` | 自研融合引擎 |
| `profile_fusion.py` | fusion 热点剖析（固定深度/真实预算两口径，前后对比 JSON） |
| `verify_scan_equiv.py` | fusion 威胁扫描热路径改造的口径等价门禁 |
| `ab_fusion.py` | fusionlib 改动 vs git HEAD 基线自对弈回归（自动提取基线） |
| `tune_params.py` / `selfplay.py` | 参数调优与自对弈数据收集 |
| `native_vs_js_check.py` | 原生引擎与 JS 规则对拍 |

## 4. 数据文件

`selfplay_data.json`、`selfplay_v2.json`、`selfplay_v3.json`、`tune_report.json`、`_puzzles_generated.json`、`_puzzles_real.json`、`real_puzzles_source.html` 是生成/中间数据，不是入口脚本；不要当作文档或发布资产。

## 5. 归档

`archive/` 放历史一次性工具，**不参与构建/发版/测试门禁**：

- `archive/collect_human_games.py`：早期真人对局收集脚本（已不再维护）
- `archive/tuning/tune_output.txt`、`tune_v2.txt`：早期调参输出

新增脚本请遵守：入口优先放根目录并在此登记；一次性实验放 `archive/` 或明确命名 `debug_*` / `diag_*` / `measure_*`，不要混入发版链。
