# 换电脑 / 迁移指南

> 更新日期：2026-12-03
> 适用版本：3.0 绿色分发包（33 个文件，约 93 MB）
> 关联文档：[DEPLOYMENT.md](DEPLOYMENT.md) · [DEVELOPMENT.md](DEVELOPMENT.md) · [TROUBLESHOOTING.md](TROUBLESHOOTING.md)

---

## 0. 先分清两种迁移

| 场景 | 带走什么 | 新电脑需要装什么 |
|---|---|---|
| **只玩游戏 / 发给别人** | `正式版.zip` 一个文件 | 不需要 Python、Node、Git |
| **继续开发 / 改代码** | 整个 `E:\ai开发五子棋`（含 `开发\engine_*\`） | Python、Node.js、Git，重建 exe 还需 PyInstaller |

不要只 `git clone` 就以为能直接开发：仓库 `.gitignore` 排除了引擎二进制和 exe，clone 下来没有 `engine_*`，AI 对战和终极档会不可用。引擎二进制要从原机 `开发\engine_*\` 一并拷走。

---

## 1. 玩家迁移：只带绿色包

1. 把 `正式版.zip` 拷到新电脑。
2. **解压整个压缩包**到任意可写目录，不要只把 exe 拖出来。
3. 双击 `启动五子棋.vbs`；想固定入口就双击 `安装到桌面.vbs`，之后从桌面“五子棋”启动。
4. 启动器会先拉起本地代理并等待 `/health` 通过，再用 Edge 独立窗口打开棋盘。

绿色包**不需要安装 Python、Node.js 或浏览器插件**。系统要求：Windows 10/11 64 位，磁盘预留 120 MB 以上。

### 想保留旧对局和配置

把旧目录里的这两个文件复制到新解压目录即可：

| 文件 | 内容 |
|---|---|
| `gomoku_games.db` | 对局库、棋谱、AI 对战记录 |
| `llm_config.local.json` | 玩家在设置面板保存的大模型配置（如果有） |

`gomoku_games.db` 不存在时，代理首次启动会自动建库；`llm_config.local.json` 不存在时，页面会显示“未配置”，不影响本地对弈。

### SmartScreen 提示

程序没有购买商业代码签名证书，Windows 可能显示“Windows 已保护你的电脑 / 未知发布者”。点“更多信息 → 仍要运行”即可。只从可信来源获取压缩包；不要关闭系统防护来强行运行。

---

## 2. 开发者迁移：源码 + 引擎 + 构建链

### 2.1 新电脑安装

| 软件 | 版本建议 | 用途 |
|---|---|---|
| Python | 3.13.x（3.8+ 可运行） | `build.py`、代理、测试、打包 |
| Node.js | 18+ | `node:test`、语法检查、E2E、移动端门禁 |
| Git | 任意 | 版本管理 |
| PyInstaller | 6.x（当前 6.22.3） | 重建 `gomoku_server.exe`，仅发版需要 |

代理只使用 Python 标准库，不需要安装任何第三方运行依赖；前端测试也不需要 npm 包。

### 2.2 拷贝范围

推荐直接整目录复制 `E:\ai开发五子棋`，至少保证：

```
E:\ai开发五子棋\
├── 开发\                 # Git 工作区：src、tests、scripts、docs、引擎目录
└── 正式版\ / 正式版.zip   # 可选，已构建好的发布产物
```

必须额外确认 `开发\engine_rapfi\`、`engine_rapfi25\`、`engine_yixin\`、`engine_figrid\` 四个目录存在；它们被 `.gitignore` 排除，不会随 clone 下来。

### 2.3 首次验证

```bat
cd /d E:\ai开发五子棋\开发
python --version
node --version
node scripts\check_syntax.js
python build.py
node tests\run_all.js
node scripts\check_docs.js
```

`build.py` 会同时生成 `index.html` 与 `index.min.html`。不要手改这两个产物；改 `src/` 后重新跑构建。

### 2.4 启动代理

```bat
cd /d E:\ai开发五子棋\开发
python gomoku_llm_server.py
```

另开窗口验证：

```bat
curl.exe http://127.0.0.1:8766/health
```

期望 `ok: true`；未配置大模型时 `api_key` 为空、`key_ready: false` 属正常。改代理代码后必须重启进程才生效。

### 2.5 完整发版

```bat
cd /d E:\ai开发五子棋\开发
release_full.bat
```

它会依次完成：语法检查 → 构建 → 单测/一致性/文档 → 重打 exe → 打包 `正式版\` 与 `正式版.zip` → 17 项分发包自检 → 启动器/zip 解压/六引擎冒烟 → 243 条页面 E2E → 390/360/768 移动端门禁。

只重建包、不跑 E2E 可用 `release.bat`。

---

## 3. 大模型配置

当前只支持玩家自配 OpenAI 兼容服务，不再使用商汤 SenseNova，也不读环境变量。

配置优先级：

1. `llm_config.local.json` —— 设置面板保存，优先级最高；
2. `llm_config.json` —— 分发包/首次启动的初始配置。

Base URL 填到 `/v1`，模型名按服务商实际名称填。设置面板保存后会热更新，无需重启代理。两项都为空时，大师档自动兜底本地算法，不影响其他档位。

**不要把 `llm_config.local.json` 打进分发包**；`make_dist.py` 与 `check_dist.js` 都会拦截。

---

## 4. 换机常见坑

### 4.1 端口 8766 被占用

代理固定监听 `127.0.0.1:8766`，启动前若有旧进程占用，新进程会因单实例检测退出。

```bat
netstat -ano | findstr :8766
taskkill /F /PID <PID>
```

### 4.2 引擎 CPU 指令集

`engine_rapfi25` 默认使用 `pbrain-rapfi_avx2.exe`；不支持 AVX2 的老 CPU 需要换对应变体。当前开发机实测 avx2 可用，avx512 变体曾静默退出，包内未保留死文件。

### 4.3 启动器等待语义

`启动五子棋.vbs` 会等待 `五子棋.bat` 的健康检查通过后再打开 Edge；失败时退出且不打开空白窗口。`五子棋.bat` 只负责拉起/检查代理，不直接打开页面。

### 4.4 数据文件位置

- 对局库：解压目录下的 `gomoku_games.db`
- 玩家配置：解压目录下的 `llm_config.local.json`
- 日志：`logs\`（源码目录）或临时目录（隔离冒烟）

迁移前先关闭游戏和代理，避免 SQLite 文件被占用。

---

## 5. 当前分发包结构

```
正式版\
├── index.html               # 单文件前端（构建产物）
├── gomoku_server.exe        # 本地代理（PyInstaller，无控制台）
├── llm_config.json          # 空 Key 初始配置
├── llm_prompts.json         # 提示词（含 version）
├── gomoku.ico
├── 五子棋.bat               # 只拉起/健康检查代理
├── 启动五子棋.vbs           # 等健康检查后开 Edge 独立窗口
├── 安装到桌面.vbs           # 创建桌面快捷方式
├── 使用说明.txt
└── engine_rapfi\ / engine_rapfi25\ / engine_yixin\ / engine_figrid\
```

共 33 个文件。`index.min.html` 是开发目录的独立压缩产物，不随分发包提供；`llm_config.local.json`、`gomoku_games.db` 也不在包内。

---

## 6. 迁移后验收清单

- [ ] `正式版.zip` 解压后 33 个文件齐全
- [ ] 双击 `启动五子棋.vbs` 能打开 Edge 独立窗口
- [ ] 桌面快捷方式可创建并启动
- [ ] 六种落子 `rapfi / figrid / yixin / rapfi25 / fusion / vote` 均可用
- [ ] 旧 `gomoku_games.db` 复制后棋谱仍在
- [ ] 设置面板能保存并热更新大模型配置
- [ ] `node scripts\check_dist.js` 17/17
- [ ] `python scripts\verify_release.py` 通过
