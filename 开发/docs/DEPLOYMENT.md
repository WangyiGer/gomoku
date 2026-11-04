# 部署到新电脑 / Deployment

本项目是**本地绿色软件**，不需要服务器、不需要上架。两种方式拷到另一台 Windows 电脑即可玩。

---

## 方式一：绿色分发包（推荐，免装 Python）

分发包用 PyInstaller 把 Python 代理打包成 `gomoku_server.exe`，目标电脑**无需安装 Python**。

### 打包 / 刷新（在开发机上做）

`五子棋分发包/` 是**独立于源码的交付目录**，其中的 `index.html` 与 `gomoku_server.exe` 都是**构建产物**，
不会随源码改动自动更新——**这是真实踩过的坑**：分发包曾长期停在旧版本，前端没有最新的本地 AI 强化
与离线字体，代理 exe 没有「本地引擎连不上」的根因修复（`PAGE_BYE_GRACE` 5s→300s、单实例探测、
CORS 收紧），用户拿到的就是旧版。

因此用一条命令刷新（在 `gomoku/` 目录下）：

```bat
python build.py                        :: 1. 先从 src/ 重新构建 index.html（必须）
python scripts/make_dist.py            :: 2. 重打包 exe + 同步 index.html + 重压缩 zip（约 1-2 分钟）
python scripts/make_dist.py --check    :: 3. 校验是否同步（发布前跑，退出码 0 才算同步）
```

`make_dist.py` 做的事：PyInstaller 重打包代理 → 复制 `index.html` / `gomoku_server.exe` 到分发包 →
按扁平结构重压缩 `五子棋分发包.zip` → 校验 `index.html` 与构建产物**逐字节一致**、zip 条目与目录文件一一对应。
只同步前端、不动 exe 时加 `--skip-exe`。

> 手动等价操作（脚本不可用时）：`pyinstaller --noconfirm --onefile --name gomoku_server gomoku_llm_server.py`，
> 再把 `gomoku/index.html` 与 `gomoku/dist/gomoku_server.exe` 覆盖进分发包，最后重压缩（内容必须直接在根，无外层目录）。

### 分发目录结构（实际为扁平结构，所有文件在同一级）

```
五子棋分发包/
├── 五子棋.bat            一键启动（cd 当前目录 %~dp0，直接 start gomoku_server.exe）
├── gomoku_server.exe     打包好的代理（PyInstaller onefile，免 Python）
├── index.html            前端单文件
├── llm_config.json       大模型配置（见下方"API Key 处理"）
├── llm_prompts.json      提示词覆盖（可选）
├── 使用说明.txt
├── engine_rapfi/         Rapfi（engine.exe + 3 个 dll + 4 个权重 .bin.lz4 + config.toml）
├── engine_rapfi25/       Rapfi2025（pbrain-rapfi_avx2/avx512 等多版本 exe + 权重）
├── engine_figrid/        FIGRID（静态编译单文件 figrid.exe，无 dll/权重）
└── engine_yixin/         弈心 2018（pbrain-Yixin2018.exe）
```

> **注意两点**：
> 1. 分发包是**扁平结构**（与源码的"外层 bat + gomoku/ 子目录"不同），所以分发包里的 `五子棋.bat` 用 `cd /d "%~dp0"`（当前目录），**不能**用源码版的 `cd /d "%~dp0gomoku"`。
> 2. "弈心六连冠"引擎在源码里位于项目根的 `yixin/`（代理按 `../yixin/engine.exe` 相对路径找）。扁平 frozen 包下这个相对路径会指向包外，**故当前分发包未含六连冠（含其余 4 个引擎）**。要在分发包里补齐，需让代理在 frozen 模式下改用包内基准路径，再放入 `yixin/engine.exe`。

### 目标电脑操作

1. 把整个 `五子棋分发包/` 文件夹拷过去（U 盘 / 压缩包均可，**保持扁平结构不变**）。
2. 双击 `五子棋.bat` → 自动启动 `gomoku_server.exe` → 打开棋盘。
3. 若杀毒拦截 `gomoku_server.exe` 或引擎 exe，加入信任区。

> 引擎权重文件（`.bin.lz4`，每个约 10MB）必须和引擎 exe 在同一目录，否则引擎无法加载 NNUE、棋力骤降或启动失败。

---

## 方式二：拷贝源码 + 安装 Python

适合目标电脑愿意装 Python、或需要改代码的情况。

### 目标电脑准备

1. 安装 **Python 3.8+**（[python.org](https://www.python.org/downloads/) 或 Anaconda），安装时勾选 **Add Python to PATH**。
2. 无需 pip install 任何第三方包——代理只用 Python 标准库（`http.server` / `sqlite3` / `subprocess` / `urllib`）。
3. 现代浏览器（Edge / Chrome，系统自带 Edge 即可）。

### 需要拷贝的内容

整个项目根目录（`E:\ai开发五子棋\`），**至少包含**：

| 必须 | 内容 |
|---|---|
| ✅ | `五子棋.bat`（最外层启动脚本） |
| ✅ | `gomoku/index.html`（前端） |
| ✅ | `gomoku/gomoku_llm_server.py`（代理源码） |
| ✅ | `gomoku/llm_config.json`（大模型 Key，见下） |
| ✅ | `gomoku/engine_*/`（全部离线引擎目录，含权重） |
| ✅ | `gomoku/assets/`（星空背景等素材） |
| ✅ | 最外层 `llm_config.json`、`llm_prompts.json` |
| ⬜ | `gomoku/src/`（仅改代码/重新构建时需要） |
| ⬜ | `gomoku/build.py`、`tests/`、`scripts/`、`docs/`（开发用） |
| ❌ | `gomoku/gomoku_games.db`（你的对局历史，不想带走可不拷） |
| ❌ | `gomoku/_backup/`、`_archive/`（历史归档，体积大，无需拷） |
| ❌ | `gomoku/logs/`（日志，自动重建） |

### 启动

双击 `五子棋.bat`。它会按 `pyw → pythonw → python → 常见安装路径` 的顺序自动找 Python。

---

## API Key 处理（大师档）

- 入门 / 进阶 / 本地大师 / 地狱 / 终极档**完全离线，不需要 Key**。
- 只有**大师档（商汤 deepseek-v4-pro 大模型）**需要 Key，填在 `llm_config.json`：

```json
{ "api_key": "sk-你的Key", "model": "deepseek-v4-pro", "port": 8766, "timeout": 90 }
```

- **自己玩**：可以把 Key 写进分发包一起拷（方便）。
- **分享给别人 / 公开发布**：**务必删掉 `llm_config.json` 里的真实 Key**，只保留 `llm_config.example.json` 模板，让使用者填自己的 Key。泄露 Key 可能被盗用额度。

---

## 创建桌面快捷方式

在目标电脑上：

1. 右键 `五子棋.bat` → 发送到 → 桌面快捷方式。
2. 右键桌面快捷方式 → 属性：
   - **目标**：`<分发目录>\五子棋.bat`
   - **起始位置**：分发目录（bat 所在文件夹，**不能留空**，否则找不到 gomoku 子目录）
   - 可改图标、重命名为「五子棋」。

---

## 常见部署坑

| 问题 | 解决 |
|---|---|
| 双击 bat 提示找不到 Python | 装 Python 并勾选 Add to PATH，或改用含 exe 的分发包 |
| 引擎启动失败 / 棋力很弱 | 检查 `.dll` 和 `.bin.lz4` 权重是否和 exe 一起拷了、是否同目录 |
| 换电脑后路径失效 | bat 用 `%~dp0` 相对路径，只要保持文件夹内部结构，放任意盘/任意目录都行 |
| 大师档不能用、其他档正常 | Key 没拷或失效；离线档不受影响 |
| 杀软删除 exe | 恢复并加信任区；引擎 exe 和 gomoku_server.exe 都要加 |

---

## 升级（用新版覆盖旧版）

- 覆盖 `index.html`、`gomoku_llm_server.py`（或 `gomoku_server.exe`）、`engine_*/` 即可。
- **不要覆盖** `gomoku_games.db`（对局历史）和 `llm_config.json`（Key），除非有意重置。
- 覆盖源码后若用源码方式运行，需重新 `python build.py` 生成 index.html。
- **发新分发包**：`python build.py && python scripts/make_dist.py`，再用
  `python scripts/make_dist.py --check` 确认前端与 exe 都进了包（退出码 0）。
