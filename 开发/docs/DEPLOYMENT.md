# 部署到新电脑 / Deployment

本项目是**本地绿色软件**，不需要服务器、不需要上架。发布物是 `正式版/` 目录和 `正式版.zip`，由源码一键重建。

---

## 一、发布前：一条命令生成正式版

最终发版（含页面级 E2E，推荐）：

```bat
release_full.bat
```

它先跑 `release.bat` 完成构建/打包/启动器/引擎冒烟，再跑 `python scripts/run_e2e.py`
完成 23 组 244 条 headless 页面回归，以及 390/360/768 移动端关键交互门禁；任一步失败即中止。

只重建安装包、暂不跑页面 E2E：

```bat
release.bat
```

`release.bat` 会依次执行：

1. `node scripts/check_syntax.js`：全部源码模块语法检查；
2. `python build.py`：从 `src/` 重建 `index.html` 与 `index.min.html`；
3. `node tests/run_all.js` + `node scripts/check_docs.js`：单测、Worker/主线程一致性、Python 代理、自对弈、文档门禁；
4. `python scripts/make_dist.py`：PyInstaller 重打 `gomoku_server.exe`，补齐引擎/提示词/启动资产，生成 `正式版/` 与 `正式版.zip`；
5. `python scripts/make_dist.py --check` + `node scripts/check_dist.js`：校验前端、exe、zip、空 Key、必需启动资产与目录一致性（17 项自检）；
6. `python scripts/verify_release.py`：先跑 `verify_launchers.py`（启动器等待健康检查、中文路径 URL 编码、快捷方式创建、等待语义），再把交付的 `正式版.zip` 直接解压到带中文/空格的临时目录，校验 33 个文件、必需资产与空 Key，真实启动 `gomoku_server.exe`，检查 `/health` 与 `rapfi / figrid / yixin / rapfi25 / fusion / vote` 六种引擎落子，最后清理进程和临时目录。

页面级回归也可以单独跑（`run_e2e.py` 会自动起代理并在结束后清理进程树）：

```bat
python scripts\run_e2e.py
```

当前全量结果为 **244/244（100%）**，移动端门禁 **26/26**；详见 `docs/TEST_REPORT_FULL_20261204.md`、`logs/release_mobile.log`。

### 只重建/刷新正式版

```bat
python build.py
python scripts\make_dist.py            :: 完整重打 exe + 同步 + 重压缩
python scripts\make_dist.py --check    :: 只校验，不修改
```

`make_dist.py` 会从零创建 `正式版/`，并复制：

- `index.html`（与构建产物逐字节一致）；
- `dist/gomoku_server.exe`；
- `gomoku.ico`、`启动五子棋.vbs`、`安装到桌面.vbs`、`五子棋.bat`、`使用说明.txt`；
- `llm_prompts.json`；
- `engine_rapfi/`、`engine_rapfi25/`、`engine_figrid/`、`engine_yixin/`；
- `llm_config.json`（从 `llm_config.example.json` 生成的**空 Key**模板）。

> `assemble_dist.py` 保留为旧命令兼容入口，现在统一转交 `make_dist.py`；不要再维护两套打包逻辑。

---

## 二、正式版目录结构

```
正式版/
├── 启动五子棋.vbs       静默起服务 + Edge --app 独立窗口
├── 安装到桌面.vbs       创建桌面「五子棋」快捷方式
├── 五子棋.bat           仅负责健康检查/启动 gomoku_server.exe
├── gomoku_server.exe    PyInstaller onefile，免 Python
├── index.html           前端单文件
├── gomoku.ico           应用图标
├── llm_config.json      空 Key 初始配置
├── llm_prompts.json     提示词
├── 使用说明.txt
├── engine_rapfi/        Rapfi（exe + dll + 权重）
├── engine_rapfi25/      Rapfi 2025（多版本 exe + 权重）
├── engine_figrid/       FIGRID
└── engine_yixin/        弈心 2018
```

分发包是**扁平结构**（所有文件在同一级），所以启动资产都用 `%~dp0` / `WScript.ScriptFullName` 定位当前目录。不要把文件拆到子目录，也不要只拷 `gomoku_server.exe`。

---

## 三、目标电脑操作

1. 解压 `正式版.zip` 到任意目录（路径可含中文）。
2. 首次使用：双击 **`安装到桌面.vbs`**，在桌面生成带棋盘图标的「五子棋」快捷方式。
3. 之后双击桌面「五子棋」，或每次双击 **`启动五子棋.vbs`**。
4. 关闭应用窗口后，本地服务与引擎会在宽限期后自动退出并释放内存。

目标电脑需要 Windows 10/11 自带的 Edge；不需要安装 Python、Node 或任何运行时。

---

## 四、API Key（大师档）

- 入门 / 进阶 / 大师（本地兜底）/ 终极档均可离线运行，不需要 Key。
- 只有选择「大师」云端大模型时，才需要玩家自己的 OpenAI 兼容服务。
- 推荐在页面「设置 → 大模型（DSP）」填 Base URL（到 `.../v1`）、模型名、API Key；保存后写入本机 `llm_config.local.json`，立即生效。
- 也可以直接编辑 `正式版/llm_config.json` 的 `api_key` 字段；该文件在分发包里默认是空 Key。
- **公开分享时不要把真实 Key 打进 zip**。`make_dist.py` 始终从空 Key 模板生成配置，并会检查分发目录里没有 `llm_config.local.json`。

---

## 五、创建桌面快捷方式（手动方式）

如果不想用 `安装到桌面.vbs`，也可以在目标电脑：

1. 右键 `启动五子棋.vbs` → 发送到 → 桌面快捷方式；
2. 右键快捷方式 → 属性 → 更改图标，选择同目录的 `gomoku.ico`；
3. 起始位置保持为正式版目录。

---

## 六、常见部署坑

| 问题 | 解决 |
|---|---|
| 双击没反应 / 服务起不来 | 确认 `gomoku_server.exe` 与 `index.html` 同目录；确认 8766 端口未被占用；被杀软拦截时加入信任区 |
| 引擎启动失败 / 棋力很弱 | 检查 `engine_*/` 是否完整，`.dll` 与 `.bin.lz4` 权重必须和引擎 exe 同目录 |
| 换电脑后路径失效 | 保持扁平结构，整个目录一起拷；启动资产使用相对路径 |
| 大师档不能用、其他档正常 | 没填 Key、Key 失效或服务不可达；离线档不受影响 |
| 页面打开了但 AI 不动 | 看 `正式版/logs/proxy.log`；确认服务健康接口 `http://127.0.0.1:8766/health` 可访问 |
| 发布包误带 Key | 重新运行 `python scripts/make_dist.py`，再用 `--check` 与 `node scripts/check_dist.js` 双重校验 |

---

## 七、升级正式版

- 用新 `正式版.zip` 整体覆盖旧目录最稳妥。
- 至少需要更新 `index.html`、`gomoku_server.exe`、`engine_*/`、`llm_prompts.json` 与启动资产。
- **不要覆盖** `gomoku_games.db`（对局历史）和 `llm_config.local.json`（玩家自己的 Key），除非有意重置。
- 发布前必须确认：

```bat
python scripts\make_dist.py --check
node scripts\check_dist.js
```

两条命令都退出 0，且分发包内 `llm_config.json` 的 `api_key` 为空，才可对外分发。
