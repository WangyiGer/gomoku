# 故障排查指南 / Troubleshooting

按“症状 → 原因 → 解决”组织。绝大多数问题集中在**本地代理没启动**、**启动方式不对**或**引擎目录不完整**三类。

---

## 1. `dsp` / `ultra` 提示“本地引擎代理未响应”

**原因**：页面在，但本地代理（端口 8766）没启动。常见于直接双击 `index.html`，或只打开了页面没走启动器。

**解决**：
1. 关闭页面，双击 `启动五子棋.vbs`（或桌面“五子棋”快捷方式）。
2. 启动器会先运行 `五子棋.bat`，等待代理健康检查通过后再用 Edge 独立窗口打开棋盘。
3. 不要直接双击 `index.html`；它只适合临时看页面，不会自动拉起代理。

**验证代理**：浏览器访问 <http://127.0.0.1:8766/health>，返回 `{"ok": true, ...}` 即正常。

> 页面全部关闭约 5 分钟后，代理会自动退出并清理引擎子进程；期间重新打开会秒连。

---

## 2. 启动器弹窗“代理启动失败（端口 8766 无响应）”

| 可能原因 | 检查 / 解决 |
|---|---|
| 杀毒软件 / Windows Defender 拦截 | 把 `gomoku_server.exe`、整个解压目录加入信任区/白名单 |
| 端口 8766 被占用 | `netstat -ano | findstr :8766`，按 PID 结束占用进程；端口固定，不能靠改 `llm_config.json` 换端口 |
| 引擎目录不完整 | 确认包根有 `engine_rapfi/`、`engine_rapfi25/`、`engine_figrid/`、`engine_yixin/`，且 exe/dll/权重文件齐全 |
| 既没有 exe 也没装 Python | 绿色包应带 `gomoku_server.exe`；源码运行需安装 Python 3.8+ 并加入 PATH |

---

## 3. 弹窗“未找到 Python”

- **绿色分发包不需要 Python**：确认包根存在 `gomoku_server.exe`，`五子棋.bat` 会优先使用它。
- 源码方式运行：安装 Python 3.8+，勾选 **Add Python to PATH**；Anaconda 也可，bat 会探测常见安装路径。
- 如果只想玩，不要解压后只拿 `index.html` 或只拿 exe；必须保留整个包目录。

---

## 4. `dsp` 档报 429 / “请求过于频繁” / 超时

**原因**：玩家自配的 OpenAI 兼容服务限流、额度用完或网络不通，与本项目代码无关。

**解决**：
1. 等待服务商限流解除，或换一个 Key/模型。
2. 检查设置面板里的 Base URL（填到 `/v1`）、模型名、Key 是否正确。
3. 临时改用 `easy` / `hard`（纯本地）或 `ultra`（外部离线引擎），不受该服务限流影响。
4. AI 对战实验室把“每手思考”调大、对局数调小，降低请求频率。
5. 看 `logs/proxy.log` 中对应请求的错误码与返回体。

---

## 5. 引擎偶发返回非法落点 / “ERROR my move”

**原因**：Gomocup 引擎单例内部棋盘状态偶尔残留，多发生在连续重开、切换禁手规则后。

**处理**：
- 代理已内置自动重建重试 2 次：检测到 `ERROR my move` 会销毁引擎进程、重启后再请求。
- 若仍失败：点“新开局”，或切换一次 AI 档位再切回。
- 日志：`logs/proxy.log`（代理启动、引擎请求、错误与轮转记录）。

---

## 6. 双击后黑窗口一闪而过 / 页面打不开 / 代理一直不就绪

1. 确认启动的是 `启动五子棋.vbs`，不是单独双击 `五子棋.bat`。`五子棋.bat` 只负责拉起/等待代理，不打开界面。
2. 确认包根存在 `五子棋.bat`、`启动五子棋.vbs`、`gomoku_server.exe`、`index.html`，且没有被拆散到不同目录。
3. 在 `开发\` 或解压目录打开命令行，前台运行 `python gomoku_llm_server.py`（不带 w），可直接看到报错。
4. 桌面快捷方式应指向解压目录的 `启动五子棋.vbs`；不要指向 `index.html`。
5. 不要用编辑器另存 `五子棋.bat` / `启动五子棋.vbs`，以免改变编码或换行导致中文路径/弹窗异常。

---

## 7. 页面空白 / 按钮无反应 / 一直加载

1. 强制刷新：`Ctrl + F5`。
2. 使用 Edge / Chrome 最新版，不要用 IE。
3. 按 `F12` 看 Console；`net::ERR_CONNECTION_REFUSED` 指向 8766 的是代理没启动（回到第 1 条）。
4. `index.html` 是构建产物；若被手动改坏，在 `开发\` 运行 `python build.py` 重新生成。

---

## 8. 数据库相关（对局没存档 / 战报不刷新）

- 数据库文件：解压目录或 `开发\` 下的 `gomoku_games.db`（SQLite），代理启动时自动建表。
- 文件被占用（如 DB 浏览器打开着）时写入可能失败：关闭占用程序。
- 战报按“黑方 AI + 白方 AI + 禁手”组合分组，切换组合后显示新组合记录是正常的。
- 想清空历史：先备份，再删除 `gomoku_games.db`，下次启动自动重建。

---

## 9. 关闭程序后仍有进程占内存

- 正常关闭页面约 5 分钟后，代理会自动终止引擎子进程并退出。
- 若页面异常崩溃导致没收到退出信号：任务管理器结束 `gomoku_server.exe` / `pythonw.exe`，以及残留的 `engine.exe` / `pbrain-*.exe` / `figrid.exe`。
- 发版/测试脚本会用进程树清理；日常使用一般不需要手动处理。

---

## 一键自检

在 `<repo-root>\开发` 打开命令行：

```bat
:: 代理是否健康
curl.exe http://127.0.0.1:8766/health

:: 前端语法 + 构建
node scripts\check_syntax.js
python build.py

:: 代理逻辑测试
python tests\test_llm_server.py

:: 分发包自检
node scripts\check_dist.js
python scripts\verify_release.py
```

仍无法解决时，带上 `logs/proxy.log` 最后 50 行、操作步骤和 Windows 版本反馈。
