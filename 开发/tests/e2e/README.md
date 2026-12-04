# tests/e2e —— 全量功能端到端测试（零依赖 CDP）

这套脚本用来**逐按钮、逐功能**跑一遍 `index.html`，并把结果落盘成可复查的报告。
它不依赖 Playwright / Puppeteer，而是用 **Node 原生 `WebSocket` 直连 Chrome DevTools Protocol**。
浏览器以 **headless 无头窗口**运行，不抢占用户桌面。

当前基线：**23 组 / 243 条用例**，最近一次全量结果为 **243/243（100%）**。

## 文件

| 文件 | 说明 |
|---|---|
| `cdp.js` | 零依赖 CDP 客户端：启动 headless Chrome/Edge、连接 page target、`evalJS` / `screenshot` / `cmd`，并缓冲 `Log.entryAdded`、`Runtime.consoleAPICalled`、`Runtime.exceptionThrown` |
| `e2e.js` | 测试主体：23 组 243 条用例 + 报告生成 |

## 运行

```powershell
# 推荐：从开发目录一键跑（自动起代理，跑完清理自己启动的进程树）
cd E:\ai开发五子棋\开发
python scripts\run_e2e.py

# 手动方式
pythonw gomoku_llm_server.py          # 监听 127.0.0.1:8766
cd tests\e2e
node e2e.js
```

> `run_e2e.py` 会先检查 8766 端口：已有健康代理则复用；没有则启动项目自带代理，结束时用
> `taskkill /T` 清理整棵进程树，不会留下引擎子进程。
>
> 页面回归结束后，`run_e2e.py` 还会调用 `scripts/verify_mobile.js`，在 390×844 / 360×800 / 768×1024
> 下检查无横向溢出、6 个 tab 可见、六视图可切换、设置面板可开关，并复用同一个代理。

## 产出

| 产物 | 路径 |
|---|---|
| 汇总报告 | `docs/TEST_REPORT_FULL_<DATE>.md` |
| 逐项原始结果 | `docs/e2e_results_<DATE>.json`（每写完一条就落盘，进程中断也不丢数据） |
| 分组截屏 | `_shots/e2e_<DATE>/*.png` |
| 移动端门禁图 | `logs/mobile_gate_390.png` |
| P1-7 移动端对局页/设置抽屉图 | `_shots/p17_mobile_game.png`、`_shots/p17_mobile_settings.png` |
| 移动端门禁日志 | `logs/release_mobile.log` |

`DATE` 默认取运行当天（本地日期，`YYYYMMDD`）；也可用环境变量 `E2E_DATE=20261203` 固定到指定日期，
方便在发布记录里复核同一份报告。

## 覆盖范围（23 组）

- **G0** 环境与代理就绪
- **G1** 页面加载与静态断言
- **G2** 合规弹窗 / 采集开关 / 防沉迷
- **G3** 对局核心流程（含禁手）
- **G4** 悔棋 / 提示 / 认输 / 导出 / 音效
- **G5** 本地 AI 两档完整对局
- **G6** 大模型档 dsp（Key 为空 → 兜底路径）
- **G7** 五个离线引擎 + 自研 fusion + 多引擎会诊 vote
- **G8** 终极档 ultra（超长思考）
- **G9** 学习视图
- **G10** 残局杀题（Puzzle）
- **G11** AI 对战实验室
- **G12** 每日挑战
- **G13** 复盘面板
- **G14** 战绩 / 成就 / 段位
- **G15** 代理端点全覆盖
- **G16** CORS 与协议边界
- **G17** 构建产物与体积
- **G18** 控件可达性（设置面板 / 隐藏容器）
- **G19** 焦点陷阱与键盘导航
- **G20** 训练实验室（样本概览 / 导出）
- **G21** 我的棋谱库（列表 / 筛选 / 逐手回放）
- **C1** ultra 慢速抽样对局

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

## 历史回归项（均已修复）

下面这些曾导致真实故障的问题，已由当前套件覆盖，不应再出现：

| 历史问题 | 当前守门用例 |
|---|---|
| 残局页因 `#view-battle` 缺少 `</section>` 整页空白 | G10 + G1 静态断言 |
| 「每日挑战」canvas 点击无响应（`_dailyCanvasInit` 调用名错误） | G12 |
| 认输被判成和棋，胜率/连胜/成就统计失真 | G4 + G14 |
| `index.min.html` 落后于 `index.html`，缺少残局模块 | G17 + 构建戳检查 |

## 维护约定

- 新增/删除用例后，同步更新本文件的「23 组 / 243 条」基线。
- 发版前跑 `release_full.bat`（`release.bat` + `run_e2e.py`），不要只跑快速包。
- 报告和截屏只作为验证证据，不手工修改结论。
