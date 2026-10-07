# tests/e2e —— 全量功能端到端测试（零依赖 CDP）

这套脚本用来**逐按钮、逐功能**跑一遍 `index.html`，并把结果落盘成可复查的报告。
它不依赖 Playwright / Puppeteer（本机 Python 3.7 与 Node 环境都没有该依赖），
而是用 **Node 24 原生 `WebSocket` 直连 Chrome DevTools Protocol**。

## 文件

| 文件 | 说明 |
|---|---|
| `cdp.js` | 零依赖 CDP 客户端：启动 headless Chrome、连接 page target、`evalJS` / `screenshot` / `cmd`，并缓冲 `Log.entryAdded`、`Runtime.consoleAPICalled`、`Runtime.exceptionThrown` |
| `e2e.js` | 测试主体：214 条用例 + 报告生成 |

## 运行

```powershell
# 1) 先起代理（大模型档 / 引擎档 / 存档相关用例需要它）
pythonw gomoku_llm_server.py          # 监听 127.0.0.1:8766

# 2) 跑测试（需本机安装 Chrome，路径写在 cdp.js 顶部）
cd tests\e2e
node e2e.js
```

## 产出

| 产物 | 路径 |
|---|---|
| 汇总报告 | `docs/TEST_REPORT_FULL_<DATE>.md` |
| 逐项原始结果 | `docs/e2e_results_<DATE>.json`（每写完一条就落盘，进程中断也不丢数据） |
| 分组截屏 | `_shots/e2e_<DATE>/*.png` |

`DATE` 与产物文件名在 `e2e.js` 顶部常量里改。

## 覆盖范围（20 组）

G0 环境与代理 · G1 加载与静态断言 · G2 合规/采集/防沉迷 · G3 对局核心（含禁手）·
G4 悔棋/提示/认输/导出/音效 · G5 本地 AI 三档完整对局 · G6 大模型档兜底 · G7 五个离线引擎 ·
G8 终极档 ultra · G9 学习视图 · G10 残局杀题 · G11 AI 对战实验室 · G12 每日挑战 ·
G13 复盘面板 · G14 战绩/成就/段位 · G15 代理端点全覆盖 · G16 CORS 与协议边界 · G17 构建产物与体积 · G18 控件可达性守门 · G19 让子 / 限时模式

## 三个必须知道的坑

1. **视口**：headless Chrome 默认视口只有 762×428，棋盘在首屏之外，
   所有 `Input.dispatchMouseEvent` 都会落空、且按钮点击看起来「没反应」。
   套件已显式设置 `Emulation.setDeviceMetricsOverride` 1440×1000，并在点击前 `scrollIntoView`。
2. **模态与 confirm**：`confirm/alert` 在 headless 下会死锁，套件通过
   `Page.addScriptToEvaluateOnNewDocument` 注入「记录并返回 true」的 shim。
   另外复盘/终局遮罩会吞掉棋盘点击，`clickBoard('gameCanvas')` 会先收起它们。
3. **分段切换会重置对局**：`#modeSeg` / `#sideSeg` / `#diffSeg` / `#forbidSeg` 的点击监听都会
   调 `resetGame()`，所以必须「先点完所有 seg，最后再点开始对局」，否则 `Game.started` 被清掉。
   套件用 `uiNewGame(mode, side, diff, forbid)` 统一处理。

## 已知的产品缺陷（本轮 4 项，详见测试报告）

| 级别 | 现象 | 根因 |
|---|---|---|
| P0 | 点「残局」标签整页空白，杀题功能不可达 | `src/template.html` 里 `#view-battle` 的 `</section>` 缺失，`#view-puzzle` 被解析成它的子节点，父级 `display:none` 时整棵子树不渲染 |
| P0 | 「每日挑战」能打开但点棋盘没反应、无法答题 | `src/features/progress.js` 的 `openDaily()` 调用了不存在的 `Progress._dailyCanvasInit()`（真正的是模块级函数 `_dailyCanvasInit()`），抛 TypeError，canvas 的 click 监听永远绑不上 |
| P1 | 认输被判成和棋，胜率/连胜/成就统计失真 | `src/features/game.js` 的 `saveGameRecord()`：认输路径先置 `Game.over=true` 再调 `endGame(oppOf(playerColor))`，于是走「`Game.over` 为真只看 `Game.win`」分支，`Game.win` 为 null 时 `result` 恒为 `"draw"`，`winner` 参数被丢弃 |
| P1 | 用 `index.min.html` 交付的用户看不到残局页 | 压缩版比 `index.html` 旧一天，完全不含残局模块（`puzzleCanvas`/`PUZZLE_SET`/`killingPoints` 全缺） |

## 观察项（非缺陷）

- 难度档位漂移：`DIFF_CFG` 有 6 档，`#diffSeg` 只暴露 4 档，`medium` / `hard` 从界面不可达（只能用代码设置）。
- `battle.js` 的 `AI_OPTIONS` 里有 `fus`（→ `engine:"fusion"`），但代理 `ENGINE_SPECS` 没有该引擎；
  由于 battleSeg UI 没暴露它，实际不可达，属死配置。
- `/ask`、`/ask_engine` 对非法坐标（如 `[[25,25]]`）不报错，而是回一个合法落点，属宽容降级。
- `/review` 收到错误形态的 `history`（数组而非 `{r,c,color}` 对象）时会把原始 Python 异常文本回传客户端；
  页面实际发送的形态正确，故不影响正常使用。
