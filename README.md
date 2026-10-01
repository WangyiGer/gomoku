# Gomoku AI · 五子棋（Web）

> 单文件 Web 五子棋：内置本地 AI 算法（迭代加深 αβ + VCF/VCT 算杀），可选大模型对弈（大师档），可调用 5 款 Gomocup 冠军级离线引擎（地狱/终极档），并附带 AI 对战实验室、实时胜率、AI 复盘与交互式研习课。

## 功能特性

- **六档难度**：入门 / 进阶 / 本地大师 → 大师（大模型）→ 地狱 / 终极（离线引擎）
- **本地 AI 算法**（Web Worker）：迭代加深 αβ + Zobrist 置换表 + 杀手着法/历史启发 + VCF(24层)/VCT(12层) 算杀 + 威胁延伸 + 黑棋禁手 + 职业开局库
- **离线引擎**（Gomocup 协议）：弈心 Rapfi（NNUE）、Rapfi 2025（Gomocup 冠军）、弈心 2018、FIGRID、自研 FusionEngine
- **大模型对弈**：经本地代理转发商汤 SenseNova，浏览器不持有 Key
- **AI 对战实验室**：机机对弈、批量 100 局、SQLite 落库去重、引擎胜率排行
- **实时胜率**：每手后棋型分差 → sigmoid 胜率 + 曲线图
- **AI 复盘**：本地威胁分析（亮点/可优化手）+ 大模型教练点评
- **交互研习课**：连五/活四/冲四/活三/双三/四三 棋形演示
- **禁手规则**：黑棋三三/四四/长连（Renju）可切换
- **单文件交付**：`index.html` 由 `build.py` 合并 `src/` 生成，file:// 双击即用，零安装

## 快速开始

### 方式一：双击启动（推荐）
双击 `五子棋.bat`：自动检测代理 → 静默拉起 Python 代理（端口 8766）→ 打开 `index.html`。

### 方式二：手动
```bat
python build.py              :: 构建（改了 src/ 后必跑）
pythonw gomoku_llm_server.py :: 启动大模型/引擎代理（8766）
:: 双击 index.html
```

### 大模型配置
复制 `llm_config.example.json` → `llm_config.json` 并填入 `api_key`。仅有 Key 才使用大师档；其余档位完全离线无需 Key。

## 难度体系

| 档位 | 引擎 | 说明 |
|---|---|---|
| 入门 easy | 本地算法 | 浅层 αβ + 算杀，教学陪练 |
| 进阶 medium | 本地算法 | 更深搜索 + 随机性 |
| 本地大师 hard | 本地算法 | 深度 4 αβ + VCF/VCT |
| 大师 dsp | 大模型 | 商汤 DeepSeek 经代理 |
| 地狱 eng | 离线引擎 | Rapfi/Yixin/FIGRID 等，2s/手 |
| 终极 ultra | Rapfi 2025 | 不限时长全力推演 |

## 架构

单文件前端（主线程 + Web Worker 同源注入）→ fetch 本地代理 → 引擎/大模型。代理为 Python 标准库（http.server + sqlite3），无第三方依赖。详见 docs/ARCHITECTURE.md。

## 目录结构

```
gomoku/
├── index.html            # 唯一交付物（构建产物，禁止手改）
├── build.py              # 构建：src/ 合并 → index.html
├── gomoku_llm_server.py  # Python 代理
├── 五子棋.bat            # 一键启动
├── src/                  # 源码（唯一修改入口）：core/ai/features/ui/app
├── tests/ scripts/ docs/ # 测试 / 工具 / 文档
└── engine_*/             # 离线引擎（二进制不入库，需自行获取）
```

## 测试

```bat
node scripts/check_syntax.js   :: src/ 语法门禁
python build.py                :: 构建 + 自检
node tests/run_all.js          :: 前端单测 + 一致性 + 代理逻辑
```

## 引擎致谢

| 引擎 | 作者 | 说明 |
|---|---|---|
| Rapfi / Rapfi 2025 | Haobin Duan | NNUE 评估，Gomocup 冠军 |
| 弈心 Yixin 2018 | 孙锴 | 2012–2017 Gomocup 六连冠 |
| FIGRID | — | NNUE α-β |
| FusionEngine | 本项目自研 | 取各引擎精华的本地实现 |

## 许可证

MIT。内置离线引擎遵循其原始许可。
