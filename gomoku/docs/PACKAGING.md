# 五子棋打包指南

> 版本：1.0  
> 最后更新：2026-10-10

---

## 1. 打包概述

### 1.1 打包目标

将五子棋游戏打包为**绿色免安装分发包**，实现：
- 双击即玩，无需安装
- 免 Python 环境（代理已打包为 exe）
- 包含所有引擎和权重文件

### 1.2 输出产物

```
五子棋分发包/
├── 五子棋.bat              # 一键启动
├── gomoku_server.exe       # 代理（打包后）
├── gomoku/
│   ├── index.html          # 游戏前端
│   ├── gomoku_games.db     # 数据库（首次运行创建）
│   ├── llm_config.json     # 配置
│   ├── llm_prompts.json    # 提示词
│   └── engine_*/           # 引擎目录
└── 引擎目录/
    ├── engine_rapfi/
    ├── engine_rapfi25/
    ├── engine_figrid/
    └── engine_yixin/
```

---

## 2. 打包流程

### 2.1 开发版打包

```bash
# 1. 构建前端
cd gomoku
python build.py

# 2. 打包代理为 exe
pyinstaller gomoku_llm_server.py --onefile --name gomoku_server

# 3. 组装分发包
python make_dist.py
```

### 2.2 公开版打包（无 API Key）

```bash
# 清空内置 API Key，适合对外分发
python make_dist.py --public
```

### 2.3 自用版打包（保留 API Key）

```bash
# 保留自己的 API Key，适合自用
python make_dist.py --keep-key
```

---

## 3. 分发包结构

### 3.1 目录结构

```
五子棋分发包/
├── 五子棋.bat              # 一键启动入口
├── gomoku_server.exe       # Python 代理（~15MB）
├── gomoku/
│   ├── index.html          # 游戏前端（~226KB 压缩版）
│   ├── gomoku_games.db     # 数据库（首次运行自动创建）
│   ├── llm_config.json     # 配置（api_key 置空）
│   ├── llm_prompts.json    # 提示词
│   ├── engine_rapfi/       # 引擎 1
│   ├── engine_rapfi25/     # 引擎 2
│   ├── engine_figrid/      # 引擎 3
│   └── engine_yixin/       # 引擎 4
└── README.txt              # 使用说明
```

### 3.2 文件清单

| 文件 | 大小 | 说明 |
|------|------|------|
| 五子棋.bat | 1KB | 启动脚本 |
| gomoku_server.exe | ~15MB | 代理程序 |
| index.html | ~226KB | 游戏前端 |
| engine_*/*.exe | ~50MB | 引擎程序 |
| engine_*/*.xml | ~20MB | 引擎权重 |
| **总计** | **~85MB** | **分发包大小** |

---

## 4. 启动脚本

### 4.1 五子棋.bat

```batch
@echo off
chcp 65001 >nul
title 五子棋启动中...

# 检测代理是否运行
curl -s http://127.0.0.1:8766/health >nul 2>&1
if %errorlevel% neq 0 (
    echo 正在启动代理...
    start /min "" "gomoku_server.exe"
    timeout /t 3 /nobreak >nul
)

# 打开游戏
start "" "gomokuindex.html"
```

---

## 5. 配置说明

### 5.1 llm_config.json

```json
{
  "api_key": "",              # 公开版置空，自用版可填
  "model": "deepseek-v4-pro",
  "port": 8766,
  "timeout": 10,
  "keep_alive": false
}
```

### 5.2 引擎配置

引擎目录结构：

```
engine_rapfi/
├── rapfi.exe
├── weights/
│   ├── opening.xml
│   ├── middle.xml
│   └── endgame.xml
└── config.ini
```

---

## 6. 测试验证

### 6.1 打包前检查

```bash
# 1. 全部测试通过
node tests/run_all.js

# 2. 构建产物正常
python build.py

# 3. 代理正常启动
python gomoku_llm_server.py

# 4. 健康检查
curl http://127.0.0.1:8766/health
```

### 6.2 打包后验证

```bash
# 1. 启动分发包
cd 五子棋分发包
五子棋.bat

# 2. 测试各档 AI
# - 入门：纯前端，无需代理
# - 进阶：本地 AI，无需代理
# - 大师：需 API Key
# - 终极：需引擎

# 3. 测试离线模式
# 关闭代理后，入门/进阶档应可玩
```

### 6.3 测试清单

| 测试项 | 通过 |
|--------|------|
| 双击 五子棋.bat 启动 | ☐ |
| 入门档对局 | ☐ |
| 进阶档对局 | ☐ |
| 终极档对局 | ☐ |
| 离线模式（无代理） | ☐ |
| 数据持久化 | ☐ |
| 复盘导出 | ☐ |

---

## 7. 分发说明

### 7.1 压缩包

```bash
# 创建压缩包
cd 五子棋分发包
7z a -tzip 五子棋分发包.zip .
```

### 7.2 分发注意事项

- **公开分发**：必须使用 --public 清空 API Key
- **自用分发**：可保留 API Key，但注意不要泄露
- **压缩包大小**：约 85MB
- **传输方式**：网盘/邮件/物理介质

### 7.3 用户安装

用户无需安装，解压后：
1. 双击 五子棋.bat
2. 等待启动完成
3. 浏览器自动打开游戏

---

## 8. 常见问题

### Q: 启动时提示找不到 Python？
A: 分发包使用 gomoku_server.exe，无需 Python 环境。

### Q: 大师档无法使用？
A: 编辑 llm_config.json 填入 API Key。

### Q: 引擎无法启动？
A: 检查引擎目录是否完整，确认所有 engine_* 目录都存在。

### Q: 如何更新版本？
A: 替换整个分发包目录，或仅替换 gomoku/ 和 gomoku_server.exe。

### Q: 数据如何迁移？
A: 复制 gomoku_games.db 到新安装的相同位置。

---

## 9. 版本历史

| 版本 | 日期 | 变更 |
|------|------|------|
| 1.0 | 2026-10 | 首次打包支持 |

---

## 10. 参考文档

- [部署指南](DEPLOYMENT.md)
- [开发指南](DEVELOPER_GUIDE.md)
- [用户手册](USER_MANUAL.md)

---

**打包成功！** 📦
