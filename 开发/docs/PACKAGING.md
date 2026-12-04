# 五子棋打包指南

> 最后更新：2026-12-03  
> 现行发布流程以 [DEPLOYMENT.md](DEPLOYMENT.md) 为准；本文只保留最常用的打包入口，旧版 `五子棋分发包/` 命名已废弃。

---

## 1. 输出产物

```
正式版/                     ← 绿色免安装目录（扁平结构）
├── 启动五子棋.vbs
├── 安装到桌面.vbs
├── 五子棋.bat
├── gomoku_server.exe       PyInstaller onefile，免 Python
├── index.html              单文件前端
├── gomoku.ico
├── llm_config.json         空 Key 初始配置
├── llm_prompts.json
├── 使用说明.txt
├── engine_rapfi/
├── engine_rapfi25/
├── engine_figrid/
└── engine_yixin/

正式版.zip                   ← 可直接分发的压缩包（33 个文件）
```

打包脚本会从 `llm_config.example.json` 生成空 Key 的 `llm_config.json`，并检查 `llm_config.local.json` 不会混入分发包。

---

## 2. 一键发版（推荐）

在 `开发/` 目录运行：

```bat
release_full.bat
```

流程：`release.bat`（语法检查 → `python build.py` → 单测/一致性/代理/自对弈/文档门禁 → `make_dist.py` 重打 exe + 同步 + 压缩 → `make_dist.py --check` + `check_dist.js` 17 项自检 → `verify_release.py` 隔离冒烟）→ `run_e2e.py`（23 组 244 条 headless 页面回归 + 390/360/768 移动端门禁）。

只想快速重建包、暂不跑页面 E2E：

```bat
release.bat
```

---

## 3. 只重新打包

```bat
python build.py
python scripts\make_dist.py
python scripts\make_dist.py --check
python scripts\verify_release.py
```

`make_dist.py` 会从零创建 `正式版/`，自动复制四个引擎目录、`llm_prompts.json` 和启动资产；不需要手工建目录。

> 旧的 `assemble_dist.py` 仅保留为兼容入口，实际转交 `make_dist.py`。不要再使用 `--keep-key`：正式版始终使用空 Key 模板，真实 Key 只放在开发机的 `llm_config.local.json`。

---

## 4. 发布前检查

```bat
node scripts\check_dist.js
python scripts\make_dist.py --check
python scripts\verify_release.py
python scripts\run_e2e.py
```

四条都退出 0，且 `正式版/llm_config.json` 的 `api_key` 为空，才可对外分发。
