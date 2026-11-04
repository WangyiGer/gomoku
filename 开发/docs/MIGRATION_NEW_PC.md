# 换电脑移植指南（MIGRATION）

> 更新日期：2026-10-03
> 配套包：`五子棋开发包\`（自包含，约 100 MB）
> 关联文档：[DEPLOYMENT.md](DEPLOYMENT.md)（部署到非开发机）· [DEVELOPMENT.md](DEVELOPMENT.md)（开发流程）· [TROUBLESHOOTING.md](TROUBLESHOOTING.md)（排障）

---

## 0. 一句话结论

**把 `五子棋开发包\` 整个文件夹复制到新电脑**，装好第 2 节列的软件，按第 3 节跑一遍验证即可。

不要只 `git clone`——本仓库 `.gitignore` 故意排除了所有引擎二进制（`*.exe *.dll *.bin *.lz4`），
clone 下来没有引擎、没有 `gomoku_server.exe`，AI 对战实验室会全部不可用。

---

## 1. 为什么现在可以整包搬走（本次做的 3 项改造）

搬走之前有三个硬阻塞，都已处理：

### ① `../yixin` 包外依赖（致命，已修）

`gomoku_llm_server.py` 的 `ENGINE_SPECS["yixin"]` 原为 `"dir": "../yixin"`，
指向项目根之外的 `yixin\` 目录（一个 120 MB 的 Yixin GUI 客户端）。
一旦换电脑/移动文件夹/打包，该相对路径必然失效，"弈心 Yixin（六冠王）"引擎直接报"未找到引擎"。

**实测**：`yixin\engine.exe` 与 `engine_rapfi\engine.exe` 是同一份字节
（SHA256 `1E02497433FB765626F954C895B0B92E057AC12A76C76318ABE74D4050914E8E`，均 2485760 字节）。
该 Yixin 客户端的 GUI 部分（GTK DLL、`Yixin.exe`、`share/`、`skin/`）代理完全用不到。

**修法**：改指包内目录 `"dir": "engine_rapfi"`。项目自此**不再依赖任何包外目录**。
（`DEPLOYMENT.md` 早已记录此坑："扁平 frozen 包下这个相对路径会指向包外"。）

### ② 冗余体积（646 MB 可裁）

原 `E:\ai开发五子棋\` 共 **773 MB**，其中：

| 目录 | 体积 | 处理 |
|---|---|---|
| `_archive\` | 336.16 MB | 不入库（.gitignore），归档物，不打包 |
| `yixin\` | 119.91 MB | 已由 ① 移除依赖，不再需要 |
| `五子棋分发包\` | 102.36 MB | 由 `make_dist.py` 随时可重建 |
| `五子棋分发包.zip` | 87.87 MB | 上一行的压缩包副本 |
| `gomoku\build\` | 7.79 MB | PyInstaller 中间产物，可重建 |
| `gomoku\node_modules\` | 4.11 MB | `npm install` 可重建 |
| `gomoku\_shots\` | 4.97 MB | 截图，不入库 |
| `engine_rapfi25` 三个 avx 变体 | 7.06 MB | 本机 CPU 跑不了，见第 5 节 |

裁剪后 **约 103 MB**，缩小 87%。

### ③ 未提交的开发工作（已处理）

`d5d5b5a feat(puzzle)` 已提交。剩余未跟踪文件（`start.html`、`docs/ROADMAP.md`、
`docs/TEST_REPORT_FULL_20261003.md`、`docs/e2e_results_20261003.json`、`scripts/_shot_game.png`）已一并打包。

其中 `start.html` 与 `src/features/puzzle.js` 尚未接入 `build.py` 的模块清单，
当前 `index.html` 里不含残局杀题模块——这是待办，不是缺陷，见第 7 节。

---

## 2. 新电脑要装的软件

| 软件 | 版本下限 | 干什么用 | 要求 |
|---|---|---|---|
| **Python** | 3.7.6+（建议 3.10+） | `build.py` 构建、代理、`make_dist.py`、测试 | 加入 PATH，能直接敲 `python` |
| **Node.js** | 18+（当前用 v24.19.0） | `node:test` 单测、`check_syntax.js`、`selfplay_regression.js` | 加入 PATH |
| **git** | 任意 | 版本历史 | 任意 |
| **pyinstaller** | 5.13+ | 仅当需要重建 `gomoku_server.exe` | `pip install pyinstaller` |
| **curl** | 自带 | `五子棋.bat` 探测端口 | Win10 1803+ 自带 |

> **不需要**任何第三方 Python 包（代理只用 `http.server` / `sqlite3` / `urllib` 标准库）。
> **不需要** npm 装依赖（`package.json` 无运行时依赖，测试用 Node 自带 `node:test`）。

### API Key（可选）

"大师"档（大模型）需要商汤 SenseNova 的 Key。包内 `llm_config.json` 的 `api_key` 是空的，两种填法：

- **方式 A（推荐，不落地）**：`setx SENSENOVA_API_KEY "sk-你的key"`，然后重启代理。
- **方式 B**：编辑 `llm_config.json` 填入 `"api_key": "sk-..."`（`.gitignore` 已排除该文件，不会被提交）。

不填 Key 也能玩：入门/进阶/本地大师（纯前端算法）与地狱档（离线引擎）全部离线可用。

---

## 3. 拷过去之后：验证清单

按顺序跑，全部通过再开始开发。

### 3.1 基础环境

```bat
python --version
node --version
```

### 3.2 语法自检（20 个前端模块 + 代理）

```bat
cd gomoku
node scripts\check_syntax.js
python -m py_compile gomoku_llm_server.py
```

### 3.3 前端构建（验证 `src/` → `index.html` 链路）

```bat
python build.py
```

应输出 `built index.html NNNNNN bytes` 且末尾打印"离线自检通过"。

### 3.4 单元测试（140 项前端 + 1230 项 Worker 一致性 + 14 项代理）

```bat
node tests\run_all.js
```

应看到 `全部测试通过`。

### 3.5 启动代理并访问健康检查

```bat
:: 窗口 A：起代理
cd gomoku
python gomoku_llm_server.py

:: 窗口 B：探测
curl http://127.0.0.1:8766/health
```

期望：`{"ok": true, "provider": "SenseNova", "key_ready": false, ...}`
（`key_ready: false` 是因为还没填 Key，正常。）

### 3.6 离线引擎逐个自检（GTP 协议握手）

```bat
cd gomoku\engine_rapfi
echo START 15 | engine.exe
```

期望返回 `OK`。四个引擎目录分别验一次：`engine_rapfi` / `engine_rapfi25` /
`engine_figrid` / `engine_yixin`。

### 3.7 直接玩

双击包根的 `五子棋.bat`，浏览器会自动打开棋盘。

---

## 4. 日常开发流程

```bat
:: 1) 改代码 —— 只改 gomoku/src/ 下的分层模块
:: 2) 构建
cd gomoku
python build.py
:: 3) 语法 + 单测
node scripts\check_syntax.js
node tests\run_all.js
:: 4) 改了 AI（Worker）还要跑自对弈回归
node scripts\selfplay_regression.js
:: 5) 提交
git add -A && git commit -m "..."
```

**三条铁律**（详见 [AGENTS.md](../AGENTS.md)）：

1. `index.html` 是构建产物，**禁止手改**，改 `src/` 后跑 `build.py`。
2. `_backup/` 是回归基准，**禁止改删**。
3. 改完必须 `grep` 确认特征串确实进了构建产物（历史上有过 Worker 代码残留导致产物重复两份的事故）。

---

## 5. 环境坑（必读）

### 5.1 CPU 指令集：AVX512 引擎在你的机器上跑不动

`engine_rapfi25` 原本带 4 个编译变体。开发机是 **Intel i5-7300HQ（Kaby Lake 2017）**，
不支持 AVX512 / AVX-VNNI。实测喂真实 GTP 指令：

| 变体 | 结果 |
|---|---|
| `pbrain-rapfi_avx2.exe` | stdout 171 字节，正常应答 ✓ |
| `pbrain-rapfi_avx512.exe` | **stdout 0 字节**，静默死亡 ✗ |
| `pbrain-rapfi_avx512vnni.exe` | **stdout 0 字节**，静默死亡 ✗ |
| `pbrain-rapfi_avxvnni.exe` | 正常（名字误导，实际走 AVX2） |

代理 `ENGINE_SPECS["rapfi25"]` 只调用 `pbrain-rapfi_avx2.exe`，所以**正常玩法不会踩坑**。
包内已删掉两个 avx512 死文件。

**换到新电脑时**：先确认 CPU 是否支持 AVX2（任务管理器 → 性能 → CPU → 型号）。
如果新 CPU 支持 AVX512 且想用更快的变体，需自己补回对应 exe 并改 `ENGINE_SPECS`。

### 5.2 `py -3` 启动器会挂死

开发机上 `py --list` 显示的 Python 3.14 是坏注册（注册表条目在、程序本体缺失），
导致 `py -3 --version` 卡死、拿不到退出码。

**本项目不依赖 `py` 启动器**，只用 PATH 里的 `python`。但 `run_tests.bat` 里有一行
`where python || set PYTHON_EXE=py -3` 的兜底，留着没意义，建议删掉或改成明确报错。
新电脑装好 Python 并确认 `python --version` 有输出即可，不用管 `py`。

### 5.3 端口 8766

代理固定监听 `127.0.0.1:8766`。启动前若有旧进程占着，新进程会因单实例检测静默退出。

```bat
netstat -ano | findstr :8766      :: 查占用
taskkill /F /PID <那个PID>         :: 按 PID 杀掉
```

### 5.4 代理改了代码必须重启进程才生效

代理是常驻进程（`pythonw.exe` 或 `python.exe`），**不是热重载**。
改了 `gomoku_llm_server.py` 必须重启进程。

---

## 6. 包内结构

```
五子棋开发包\
├── 00-先读我.md              ← 本文件的入口（5 行版）
├── 五子棋.bat                一键启动（代理 + 浏览器）
├── INIT.md                   项目 30 秒全貌
├── llm_config.json           大模型配置（api_key 留空，需自填）
├── llm_prompts.json          大模型提示词（含 version，A/B 调优用）
└── gomoku\                   主项目（自包含，无包外依赖）
    ├── index.html            前端交付物（构建产物，勿手改）
    ├── build.py              构建：src/ 分层 → index.html
    ├── gomoku_llm_server.py  本地代理（端口 8766，仅标准库）
    ├── run_tests.bat         一键测试
    ├── gomoku_server.exe     打包好的代理（免 Python，6.2 MB）
    ├── gomoku_games.db       SQLite 对局库（已有历史对局）
    ├── src\                  源码（唯一修改入口，core/ai/features/ui/app 五层）
    ├── tests\ scripts\ docs\ assets\ screenshots\
    ├── engine_rapfi\         弈心 Rapfi（含 config.toml / NNUE 权重 .lz4 / mingw DLL）
    ├── engine_rapfi25\       Rapfi 2025（Gomocup 冠军，仅保留 avx2 变体）
    ├── engine_figrid\        图格里德 FIGRID
    ├── engine_yixin\         弈心 Yixin 2018
    ├── _backup\              回归基准（勿改删）
    └── .git\                 版本历史（82 个跟踪文件）
```

**引擎目录是完整自包含的**：每个引擎目录内都带了它自己的 `config.toml`、
NNUE 权重（`*.bin.lz4`）与运行期 DLL。实测 `engine.exe` 脱离 Yixin GUI 客户端的全部 GTK DLL
单独运行正常，只需 exe + config + 模型 + 权重（合计约 41 MB）。

---

## 7. 没打进包的东西

| 未打包 | 体积 | 为什么不要 | 怎么补回来 |
|---|---|---|---|
| `_archive\` | 336 MB | 历史归档，`.gitignore` 排除，开发无关 | 留在原机；确需则从原机单独拷 |
| `yixin\` | 120 MB | Yixin GUI 客户端，代理只用其中 `engine.exe`（已在 `engine_rapfi\`） | 想玩 Yixin 棋盘客户端才需要 |
| `五子棋分发包\` | 102 MB | 分发给别人玩的包 | `cd gomoku && python scripts\make_dist.py` 重建 |
| `五子棋分发包.zip` | 88 MB | 上一行的压缩包 | 同上，重建后再压 |
| `gomoku\node_modules\` | 4.1 MB | `npm install` 可重建 | `cd gomoku && npm install` |
| `gomoku\build\` | 7.8 MB | PyInstaller 中间产物 | `python scripts\make_dist.py` 会自动重建 |
| `logs\` / `__pycache__\` | <1 MB | 运行时产物 | 自动生成 |

### 已知待办（不是缺陷）

`start.html`（落地页）与 `src/features/puzzle.js`（残局杀题模式）已提交，
但 `puzzle.js` **尚未接入 `build.py` 的模块清单**，所以当前 `index.html` 里不含该模块。
接入方式：在 `build.py` 的 `MAIN_PARTS` 列表里加入 `features/puzzle.js`，再跑 `build.py`。

---

## 8. 体积对比

```
原 E:\ai开发五子棋\        773.20 MB   （含归档与重复）
五子棋开发包\              ~103 MB     （自包含，含 git 历史与全部引擎）
                            ↓ 缩小 87%
```
