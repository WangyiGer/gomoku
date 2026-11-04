# 故障排查指南 / Troubleshooting

按"症状 → 原因 → 解决"组织。绝大多数问题集中在**本地代理没运行**或**引擎子进程被拦截**两类。

---

## 1. 地狱/终极档提示"本地引擎代理未响应"

**原因**：浏览器页面在，但本地代理（端口 8766）没启动——常见于直接双击 `index.html`（没走 bat）、或代理已自动退出。

**解决**：
1. 关闭页面，**双击桌面「五子棋」快捷方式**（或最外层 `五子棋.bat`），不要直接双击 `index.html`。
2. bat 会自动检测并拉起代理（优先 `gomoku_server.exe`，否则自动找 Python），等待约 2–5 秒后打开页面。
3. 若弹出"五子棋代理启动失败"窗口，按窗口提示排查（见下文第 2、3 条）。

**验证代理是否在运行**：浏览器访问 <http://127.0.0.1:8766/health>，返回 `{"ok": true, ...}` 即正常。

> 代理在页面全部关闭 **5 分钟**后会自动退出（省内存）；5 分钟内重新打开页面会秒连。前端调用引擎失败时会自动重试 3 次。

---

## 2. 双击 bat 弹窗"代理启动失败（端口 8766 无响应）"

按以下顺序排查：

| 可能原因 | 检查 / 解决 |
|---|---|
| 杀毒软件 / Windows Defender 拦截 | 在杀软"信任区/白名单"加入 `gomoku_server.exe`（或 `pythonw.exe`）和整个项目文件夹 |
| 端口 8766 被其他程序占用 | 命令行运行 `netstat -ano | findstr :8766`，看是否有 `LISTENING`；记下 PID，任务管理器结束该进程，或修改 `llm_config.json` 的 `port` |
| 引擎目录不完整 | 确认 `engine_rapfi/`、`engine_rapfi25/`、`engine_figrid/`、`engine_yixin/` 目录及其中 `.exe`、`.dll`、`.bin.lz4` 权重文件都在 |
| 既没有 exe 也没装 Python | 安装 Python 3.8+（勾选 Add to PATH），或使用含 `gomoku_server.exe` 的绿色分发包 |

---

## 3. 弹窗"未找到 Python"

- 绿色分发包（含 `gomoku_server.exe`）不需要 Python——确认 `gomoku/gomoku_server.exe` 存在，bat 会优先用它。
- 源码方式运行：安装 Python 3.8+，安装时勾选 **Add Python to PATH**；或使用 Anaconda（bat 会自动探测 `%USERPROFILE%\anaconda3`）。

---

## 4. 大师档（大模型）报 429 / "请求过于频繁"

**原因**：商汤 SenseNova 接口限流，与本项目代码无关。批量 AI 对战（尤其 100 局）或短时间多次复盘容易触发。

**解决**：
1. 等待 1–2 小时限流自动解除。
2. 临时改用**地狱/终极档**（完全离线，不受限流影响，棋力更强）。
3. AI 对战实验室把"每手思考"调大、对局数调小，降低请求频率。
4. 检查 `llm_config.json` 的 `api_key` 是否有效、额度是否用完。

---

## 5. 引擎偶发返回非法落点 / "ERROR my move"

**原因**：Gomocup 引擎单例的内部棋盘状态偶尔残留（多发生在连续重开、切换禁手规则后）。

**现状与处理**：
- 代理已内置**自动重建重试 2 次**：检测到 `ERROR my move` 会销毁引擎进程、重新启动后再请求，绝大多数情况自动恢复。
- 若仍失败：点"新开局"重开一局；或切换一次 AI 档位再切回。
- 日志见 `gomoku/logs/proxy.log` 与 `gomoku/logs/engine.log`（记录每一行收发命令）。

---

## 6. 双击 bat 后黑窗口一闪而过 / 页面打不开 / 代理一直不就绪

1. 右键 `五子棋.bat` → **编辑**，确认第一行 `cd /d "%~dp0gomoku"` 指向的 `gomoku` 子目录存在。
2. 手动前台运行看报错：在 `gomoku/` 目录打开命令行，运行 `python gomoku_llm_server.py`（不带 w），错误会直接打印在窗口里。
3. 桌面快捷方式必须指向**最外层** `E:\ai开发五子棋\五子棋.bat`，"起始位置"为 `E:\ai开发五子棋`。
4. **Python 检测坑（曾导致双击后代理永不就绪）**：旧版 bat 用 `where pyw` 找到的 `C:\Windows\pyw.exe` 是 Python **启动器（转发器）**，不是真实解释器，anaconda 未注册时转发会失败；`where /r` 递归扫描 anaconda 目录又极慢（>30s）。现行 bat 已改为真实路径 `if exist` 毫秒级直检（anaconda3/miniconda3/Python*）。若你装的是非常规位置的 Python，在 bat 的 `3a` 段按样例补一行 `if exist "你的路径\pythonw.exe"` 即可。
5. bat 文件必须保存为 **GBK 编码 + CRLF 换行**（中文 Windows cmd）；用 VS Code 另存时选 GBK/GB2312，不要存 UTF-8（中文弹窗会乱码）。

---

## 7. 页面空白 / 按钮无反应 / 一直加载

1. 强制刷新绕过缓存：`Ctrl + F5`。
2. 确认用现代浏览器（Edge / Chrome），不要用 IE。
3. 按 `F12` 打开控制台，看红色报错；`net::ERR_CONNECTION_REFUSED` 指向 8766 的是**代理没启动**（回到第 1 条），不是页面 bug。
4. `index.html` 是构建产物，若被手动改坏，重新运行 `python build.py` 从 `src/` 生成。

---

## 8. 数据库相关（对局没存档 / 战报不刷新）

- 数据库文件：`gomoku/gomoku_games.db`（SQLite）。代理启动时自动建表，无需手动创建。
- 若文件被占用（如用 DB 浏览器打开着），写入可能失败：关闭其他占用程序。
- 战报按"黑方 AI + 白方 AI + 禁手"组合分组，切换组合后显示的是新组合的记录，这是正常的。
- 想清空历史：删除 `gomoku_games.db`，下次启动自动重建（**先备份**）。

---

## 9. 关闭程序后仍有进程占内存

- 正常情况下页面全关 5 分钟后代理会自动终止所有引擎子进程并退出。
- 若页面异常崩溃导致代理没收到退出信号：任务管理器结束 `pythonw.exe` / `gomoku_server.exe`，以及残留的 `engine.exe` / `pbrain-*.exe` / `figrid.exe`。
- 代理有心跳超时（90 秒无请求）兜底，正常情况下不需要手动清理。

---

## 一键自检命令

在 `gomoku/` 目录打开命令行：

```bat
:: 代理是否健康
curl http://127.0.0.1:8766/health

:: 前端语法 + 构建自检
node scripts\check_syntax.js index.html
python build.py

:: 代理逻辑测试
python tests\test_llm_server.py
```

仍无法解决时，带上 `logs/proxy.log`、`logs/engine.log` 的最后 50 行反馈。
