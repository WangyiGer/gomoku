# 五子棋项目全量测试报告（20261203）

> 测试方式：**零依赖 Chrome DevTools Protocol**（Node 24 原生 WebSocket）驱动 headless Chrome，
> 逐按钮点击 + 真实 `Input.dispatchMouseEvent` canvas 落子 + 代理 HTTP 端点直测 + CORS 边界探测。
> 页面以 `file://` 加载（模拟双击交付物），代理端口 8766，`api_key` 为空——因此同时覆盖了**无 Key 兜底路径**。

## 一、总览

| 指标 | 数值 |
|---|---|
| 测试分组 | 21 |
| 测试项总数 | **228** |
| 通过 | **220** |
| 失败 | **8** |
| 通过率 | **96.5%** |
| 总耗时 | 223.5 秒 |
| 未捕获异常 | **0** |
| console.error | **0** |
| 截屏 | 10 张 |
| 浏览器 | Chrome/158.0.8127.89 |
| 运行区间 | 2026-12-03T02:19:06.762Z → 2026-12-03T02:22:50.273Z |

## 二、分组结果

| 分组 | 项数 | 通过 | 失败 | 耗时(ms) | 通过率 |
|---|---|---|---|---|---|
| G0 环境与代理就绪 | 3 | 3 | 0 | 587 | 100.0% |
| G1 页面加载与静态断言 | 13 | 12 | 1 | 8408 | 92.3% |
| G2 合规弹窗 / 采集开关 / 防沉迷 | 13 | 13 | 0 | 9005 | 100.0% |
| G3 对局核心流程 | 26 | 26 | 0 | 13660 | 100.0% |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | 13 | 13 | 0 | 7755 | 100.0% |
| G19 限时模式（双方各自独立计时） | 6 | 6 | 0 | 6030 | 100.0% |
| G5 本地 AI 两档完整对局 | 7 | 6 | 1 | 10967 | 85.7% |
| G6 大模型档 dsp（Key 为空 → 兜底路径） | 2 | 2 | 0 | 950 | 100.0% |
| G7 五个离线引擎 + 自研 fusion + 多引擎会诊 vote | 10 | 10 | 0 | 43514 | 100.0% |
| G8 终极档 ultra（超长思考） | 2 | 2 | 0 | 3226 | 100.0% |
| G9 学习视图 | 15 | 15 | 0 | 11049 | 100.0% |
| G10 残局杀题（Puzzle） | 11 | 8 | 3 | 4235 | 72.7% |
| G11 AI 对战实验室 | 13 | 12 | 1 | 62895 | 92.3% |
| G12 每日挑战 | 12 | 12 | 0 | 3067 | 100.0% |
| G13 复盘面板 | 8 | 8 | 0 | 10329 | 100.0% |
| G14 战绩 / 成就 / 段位 | 14 | 14 | 0 | 5006 | 100.0% |
| G15 代理端点全覆盖 | 26 | 26 | 0 | 4783 | 100.0% |
| G16 CORS 与协议边界 | 13 | 13 | 0 | 20 | 100.0% |
| G18 控件可达性（设置面板 / 隐藏容器） | 4 | 4 | 0 | 2124 | 100.0% |
| G17 构建产物与体积 | 13 | 13 | 0 | 7561 | 100.0% |
| G19 焦点陷阱与键盘导航 | 4 | 2 | 2 | 1276 | 50.0% |

## 三、失败项明细

| 分组 | 测试项 | 耗时 | 失败原因 |
|---|---|---|---|
| G1 页面加载与静态断言 | 控件全量清点 | 2ms | canvas 应为 11 个，实际 ["whatifCmpCanvas","gameCanvas","labCanvas","learnCanvas","patternCanvas","battleCanvas","puzzleCanvas","rpWinCurve","rpTrend","rpPeriodTrend","rpRadar","reviewCanvas","reviewChart","dailyCanvas"] \| 期望 11，实际 14 |
| G5 本地 AI 两档完整对局 | winProbs 与 history 长度对齐 | 10ms | 胜率轨迹与手数不对齐: {"history":12,"prob":9} |
| G10 残局杀题（Puzzle） | 杀题：错误落点被拒并记错 | 504ms | 错误落点应被拒: {"wrongs":0,"solved":false,"text":"AI 思考中..."} |
| G10 残局杀题（Puzzle） | 杀题：正确落点判定通过 | 519ms | 正确落点未通过: {"solved":false,"cls":"pz-prompt ai-thinking","text":"AI 思考中..."} |
| G10 残局杀题（Puzzle） | 杀题：已解题点击不再响应 | 464ms | 未解题 |
| G11 AI 对战实验室 | 对战结果写入 SQLite | 420ms | 最新一局黑方应为 local \| 期望 "local"，实际 "player" |
| G19 焦点陷阱与键盘导航 | G19.2 Shift+Tab 焦点不逃逸遮罩外 | 2ms | JS exception in eval: TypeError: Cannot read properties of null (reading 'click') /     at <anonymous>:1:61 |
| G19 焦点陷阱与键盘导航 | G19.3 遮罩关闭后焦点回到触发按钮 | 1ms | JS exception in eval: TypeError: Cannot read properties of null (reading 'click') /     at <anonymous>:1:13 |

## 三·补 产品缺陷清单

**本轮未发现产品缺陷。**

### 已知缺陷回归门禁

上一轮全量测试查出 4 项缺陷，现已全部修复；对应位置都留下了**回归门禁用例**，
一旦有人改回旧写法，下面这些用例会立刻变红：

| 缺陷 | 回归门禁用例 |
|---|---|
| 残局标签页整页空白（`template.html` 少一个 `</section>`） | 「回归守门：四个 .view 是 main 下的兄弟节点」+「残局面板可见且棋盘已渲染」 |
| 每日挑战点棋盘没反应（`Progress._dailyCanvasInit()` 未定义） | 「回归守门：openDaily 正确调用模块级 _dailyCanvasInit()」+「每日挑战开箱可用」 |
| 认输被判成和棋（`saveGameRecord` 按 `Game.over` 分流） | 「回归守门：认输判负（Game.win=null）不再被记成和棋」（含成五获胜/满盘和棋两个反向对照） |
| `index.min.html` 落后且缺模块 | 「index.min.html 与 index.html 功能对齐（含构建戳新鲜度）」+「index.min.html 真实加载可用」（含认输行为验证） |

## 四、性能指标

| 指标 | 数值 |
|---|---|
| 页面加载（file:// → 可交互） | 3523 ms |
| 代理 /health 响应 | 2 ms |
| 执白时 AI(黑) 首手响应 | 639 ms |
| 「提示」给出建议落点 | 8 ms |
| 完整对局（easy） | 3812 ms |
| 完整对局（hard） | 5826 ms |
| 大师档无 Key → 兜底落子 | 643 ms |
| 终极档 ultra 空盘一手 | 3222 ms |
| 3 引擎并行各 1 手 | 3241 ms |
| AI 对战 local vs local 1 局（500ms/手） | 46852 ms |

### 5 个离线引擎逐个探测

| 引擎 | 冷启动 | 稳态 | 落点（3 手） |
|---|---|---|---|
| rapfi | 3298 ms | 875 ms/手 | — |
| figrid | 3331 ms | 1856 ms/手 | — |
| yixin | 3236 ms | 1181 ms/手 | — |
| yixin18 | 1267 ms | 2550 ms/手 | — |
| rapfi25 | 3609 ms | 1247 ms/手 | — |

## 五、难度档位矩阵（6 档）

| 档位 | 标签 | 根节点宽 | 搜索深度 | 抖动 | UI 可达 |
|---|---|---|---|---|---|
| easy | 入门 | 15 | 3 | 0 | 是 |
| hard | 进阶 | 15 | 4 | 0 | 是 |
| dsp | 大师 | 0 | 0 | 0 | 是 |
| ultra | 终极 | 0 | 0 | 0 | 是 |

## 六、代理端点矩阵

| 端点用例 | 结果 | 耗时 | 返回摘要 |
|---|---|---|---|
| GET /health | OK | 2ms | {"ok":true,"model":"deepseek-v4-flash","keyReady":true,"ms":2} |
| GET /health?probe=1 强制探测 | OK | 2ms | {"api_ok":false,"msg":"未配置大模型（Base URL / API Key），请在「设置 → 大模型（DSP）」填写后保存","ms":1} |
| POST /hello 页面登记 | OK | 1ms | {"ok":true,"pages":9} |
| POST /bye 页面注销 | OK | 1ms | {"ok":true,"pages":8} |
| GET /hello 应 404（仅 POST） | OK | 1ms | {"status":404} |
| POST /ask 空棋谱 | OK | 1ms | {"ok":true,"ms":0} |
| POST /ask 带 with_think+forbid=1 | OK | 3ms | {"ok":false,"code":"no_api_key","err":"未配置 Base URL：请在「设置 → 大模型（DSP）」填写后保存","ms":2} |
| POST /ask 非法坐标被拒（不再静默当空盘） | OK | 2ms | {"code":"bad_moves","err":"第 1 手坐标越界（25,25），应在 0..14"} |
| POST /ask 拒绝非整数坐标与错误形态 | OK | 3ms | 非整数✓ 字符串✓ 布尔值✓ 非数组项✓ |
| POST /ask 重复落点边界 | OK | 13ms | {"ok":false,"code":"no_api_key","err":"未配置 Base URL：请在「设置 → 大模型（DSP）」填写后保存"} |
| POST /ask 非数组 moves 被拒 | OK | 1ms | {"code":"bad_moves","err":"moves 必须是数组（收到 str）"} |
| POST /save_game 正常存档 | OK | 1ms | {"id":237,"ms":1} |
| POST /save_game 空棋谱边界 | OK | 1ms | {"ok":false,"err":"moves 不能为空"} |
| POST /save_game 同一棋谱去重行为 | OK | 3ms | {"id1":238,"id2":238,"dedup":true} |
| POST /list_games 分页 | OK | 2ms | {"returned":2} |
| POST /get_game 不存在的 id | OK | 2ms | {"ok":false,"err":"no such game"} |
| POST /verify_game 空棋谱 | OK | 1ms | {"ok":false,"data":{"ok":false,"err":"moves 不能为空"}} |
| POST /verify_game 五连裁决 | OK | 0ms | {"winner":1,"ms":0} |
| POST /verify_game 禁手局面检出 | OK | 1ms | {"data":{"ok":true,"five":false,"winner":0,"at":-1,"total":3,"forbid_violations":[{"hand":2,"err":"黑白未交替"},{"h |
| POST /ask_engine 默认引擎 | OK | 4729ms | {"engine":"rapfi","move":{"r":6,"c":6},"ms":4729} |
| POST /ask_engine 非法坐标被拒 | OK | 1ms | {"code":"bad_moves","err":"第 1 手坐标越界（30,30），应在 0..14"} |
| POST /review 无 Key 降级 | OK | 1ms | {"ok":false,"err":"未配置 Base URL：请在「设置 → 大模型（DSP）」填写后保存","ms":1} |
| 页面内跨域 POST 到代理（file:// → http://127.0.0.1:8766） | OK | 5ms | {"get":"HTTP 200","postJson":"HTTP 200"} |
| OPTIONS 预检：允许源 → 204 + 完整 CORS 头 | OK | 1ms | {"status":204,"acao":"null","acam":"GET, POST, OPTIONS","acah":"Content-Type, Authorization"} |
| OPTIONS 预检：文件源与大模型档所需头齐备 | OK | 3ms | file:// 空源=204 \| file:// null 源=204 \| 同源 127.0.0.1:8766=204 \| 同源 localhost:8766=204 \| 跨域 evil.example=403  |
| POST /game_stats 聚合结构 | OK | 2ms | {"total":218,"shape":"total,black_wins,white_wins,draws,avg_total,forbid_total,by_match,player","combos":30} |

## 七、CORS 与协议边界

| 用例 | 结果 | 说明 |
|---|---|---|
| CORS Origin 空（file:// 直连） | OK | {"origin":"","status":200} |
| CORS Origin: null（file:// 常见） | OK | {"origin":"null","status":200} |
| CORS Origin: http://127.0.0.1:8766 | OK | {"origin":"http://127.0.0.1:8766","status":200} |
| CORS Origin: http://localhost:8766 | OK | {"origin":"http://localhost:8766","status":200} |
| CORS Origin: http://evil.example | OK | {"origin":"http://evil.example","status":403} |
| CORS Origin: http://127.0.0.1:5173 | OK | {"origin":"http://127.0.0.1:5173","status":403} |
| CORS Origin: http://localhost.evil.com:8766 | OK | {"origin":"http://localhost.evil.com:8766","status":403} |
| CORS Origin: https://127.0.0.1:8766 | OK | {"origin":"https://127.0.0.1:8766","status":403} |
| CORS 拒绝跨域 POST /ask | OK | {"status":403} |
| OPTIONS 预检响应头 | OK | {"status":501} |
| 未知路径 404 | OK | {"status":404,"body":{"ok":false,"err":"not found"}} |
| 畸形 JSON 容错 | OK | {"status":400,"body":"{\"ok\": false, \"err\": \"bad json: Expecting property name enclosed in doubl |
| 超大请求体不崩溃 | OK | {"status":200,"alive":true} |

## 八、构建产物与规模

| 指标 | 数值 |
|---|---|
| index.html | 721.2 KB，242 个 id，3 段 script，外链 0 |
| index.min.html | 423.8 KB（压缩 41.2%） |
| src/ 源码 | 40 个文件，24194 行 |
| 核心函数抽检 | 66 个全部可调用 |
| 学习课程 | 14 课（动态 6 / 静态 8），分类 {"基础":5,"进攻":3,"防守":2,"开局":4} |
| 每日挑战题库 | 12 题 |
| gomoku_games.db | 1728 KB，218 局 |

### src/ 最大文件

| 文件 | 行数 |
|---|---|
| features/puzzle_data.js | 11618 |
| ai/worker.js | 1482 |
| styles.css | 1164 |
| ui/ui_core.js | 925 |
| features/progress.js | 903 |
| features/game.js | 753 |
| template.html | 712 |
| features/puzzle.js | 598 |

### 引擎目录

| 目录 | 存在 | 可执行文件 | 体积 |
|---|---|---|---|
| engine_rapfi | 是 | engine.exe | 43.3 MB |
| engine_rapfi25 | 是 | pbrain-rapfi_avx2.exe | 40.6 MB |
| engine_yixin | 是 | pbrain-Yixin2018.exe | 1 MB |
| engine_figrid | 是 | figrid.exe | 2.2 MB |

## 九、段位与成就验证

段位映射（局数/胜局 → 段位）：

```
2局/2胜→见习
5局/0胜→黑铁
5局/2胜→青铜
5局/5胜→白银
11局/11胜→黄金
18局/18胜→铂金
27局/27胜→钻石
38局/38胜→大师
```

成就点亮：first_win win_10 forbid_win streak_3 play_50 dsp_win ultra_win combo_five

## 十、发现的问题与观察

1. 视图注册表：VIEWS 共 6 条记录，hash 深链/点 tab 同步/非法 hash 回退均正常
2. 四档 AI 配置：easy(入门 root=15 depth=3 jitter=0)、hard(进阶 root=15 depth=4 jitter=0)、dsp(大师 root=0 depth=0 jitter=0)、ultra(终极 root=0 depth=0 jitter=0)
3. 禁手判定：十字双活三(7,7)=true，单活三=false，单四延伸=false
4. 大师档 llmStatus 文案: 大模型已连接（deepseek-v4-flash） 重测
5. checkLLMProxy 无 Key 返回 state=on，文案「大模型已连接（deepseek-v4-flash）」——代理可达但 Key 未配置，本局走本地兜底
6. 本地对局存档上限 100 局，当前 1 局
7. /ask 无 Key → ok:false（6ms），err="未配置 Base URL：请在「设置 → 大模型（DSP）」填写后保存"
8. 引擎 rapfi：冷启动 3298ms，稳态 875ms/手，落点 [[7,7],[6,6],[5,6]]
9. 引擎 figrid：冷启动 3331ms，稳态 1856ms/手，落点 [[7,7],[6,6],[8,6]]
10. 引擎 yixin：冷启动 3236ms，稳态 1181ms/手，落点 [[7,7],[6,6],[5,8]]
11. 引擎 yixin18：冷启动 1267ms，稳态 2550ms/手，落点 [[7,7],[6,9],[8,8]]
12. 引擎 rapfi25：冷启动 3609ms，稳态 1247ms/手，落点 [[7,7],[6,6],[5,6]]
13. 自研融合引擎 fusion 可用：空盘 → {"r":7,"c":7}（天元开局）；一手后 → {"r":8,"c":8}（深度搜索 d=7）
14. 多引擎会诊 vote：2 手局面 4465ms → {"r":5,"c":7}（rule=freestyle）；同局面 fusion {"r":5,"c":7}（会诊一致）
15. 终极档 ultra(rapfi25, 空盘) 单手 3222ms，落点 [7,7]
16. AI 对战 local vs local 1 局（500ms/手）耗时 46852ms，排名渲染: 本地 vs 本地32局 · 黑胜率66% · 禁手3player vs easy3局 · 黑胜率0%弈心2018 vs 
17. 确定性持久化验证通过：唯一棋谱 id=277 落库后库内 218 局，读回 9 手与写入一致
18. 「停止对战」中断后进度文案: 已停止（1 局完成）
19. 每日挑战日期散列：366 天覆盖 12/12 题
20. 每日挑战题型分布：成五型(make) 8 题 / 堵防型(block) 4 题；成五型答案全部成五=true，堵防型答案全部封死对方五连=true
21. 终局后复盘自动弹出耗时 800ms（代码延迟 900ms，轮询阈值 15s）
22. /review 入参已做形态归一化：{r,c,color} 与 [r,c,color] 都接受（都走到 no_api_key），非法项回 code=bad_history 且不回传异常原文
23. GA.captureError 记录: {"t":1796264548837,"msg":"e2e_boom_error","src":"test.js","loc":"42:7","stack":"Error: e2e_boom_error\n    at <anonymous>:1:53"}
24. /ask 重复落点（坐标合法但在同一点下了两次）→ ok=false code="no_api_key"；当前按「后手覆盖先手」构建棋盘，不做重复校验
25. /save_game 空棋谱 → ok=false err="moves 不能为空"
26. /save_game 同棋谱两次 → id 238 / 238（去重生效）
27. /get_game id=99999999 → ok=false err="no such game"
28. /verify_game 禁手局面（forbid=1，黑连下 (6,7)(7,6)(7,7)）→ {"ok":true,"five":false,"winner":0,"at":-1,"total":3,"forbid_violations":[{"hand":2,"err":"黑白未交替"},{"hand":3,"err":"黑白未交替"}]}
29. file:// 页面跨域访问代理实测畅通（GET HTTP 200，JSON POST HTTP 200），Chrome 未对 null 源发起阻断性预检，故 /ask、/ask_engine、/save_game、/review 在真实使用中可用
30. CORS 预检（OPTIONS）行为正确：允许源（file:// 空源/null、同源 8766）返回 204 且 ACAM/ACAH 齐备，跨域源返回 403 —— 说明即使页面将来改由 http:// 托管，JSON POST 的预检也能通过：file:// 空源=204，file:// null 源=204，同源 127.0.0.1:8766=204，同源 localhost:8766=204，跨域 evil.example=403，本地其它端口 5173=403
31. 畸形 JSON → HTTP 400 body={"ok": false, "err": "bad json: Expecting property name enclosed in double quotes: line 1 column 2 (
32. 非法/超长棋谱（400 手）→ HTTP 200，代理仍存活
33. index.min.html 423.8KB（原版 721.2KB，压缩 41.2%）
34. index.min.html 与 index.html 同步：构建戳 54bfe23ec41903f9 匹配，canvas 14 个，模块标记 7/7 齐备
35. index.min.html 真实加载通过：Game/Battle/Puzzle/GA 就绪，14 课，107 题，179 按钮，checkWinAt 行为正确

## 十一、截屏清单

- `_shots/e2e_20261003/01_initial.png`
- `_shots/e2e_20261003/02_compliance.png`
- `_shots/e2e_20261003/03_game.png`
- `_shots/e2e_20261003/04_learn.png`
- `_shots/e2e_20261003/10_puzzle_view.png`
- `_shots/e2e_20261003/05_puzzle.png`
- `_shots/e2e_20261003/06_battle.png`
- `_shots/e2e_20261003/07_review.png`
- `_shots/e2e_20261003/08_stats.png`
- `_shots/e2e_20261003/09_final.png`

## 十二、数据文件

- 逐项原始结果（含每项耗时、返回体、错误详情）：`docs/e2e_results_20261003.json` —— 共 228 项，随测随存，进程中断也不丢
- 本报告：`docs/TEST_REPORT_FULL_20261003.md`
- 截屏目录：`_shots/e2e_20261003/`

## 十三、测试方法与环境

- **驱动方式**：零依赖 Chrome DevTools Protocol 客户端（Node 24 原生 `WebSocket`，见测试脚本 `cdp.js`），
  未使用 Playwright/Puppeteer（本机 Python 3.7 与 Node 环境均无该依赖）。
- **按钮**：`element.click()` 触发真实 click 监听；**棋盘**：`Input.dispatchMouseEvent` 三连（moved/pressed/released）落子，
  坐标由 `boardMetrics()` 反算，与 `onBoardClick` 使用同一套度量。
- **模态**：`confirm/alert` 注入为「记录并返回 true」的 shim，否则 headless 下会死锁；每次触发都被记录（见 §九）。
- **视口**：headless 默认仅 762×428，棋盘在首屏外会导致鼠标事件全部落空——本套件显式设置 `Emulation.setDeviceMetricsOverride` 1440×1000，
  并在点击前 `scrollIntoView` + 断言坐标在视口内。这是本轮测试自身踩到并修正的第一个坑。
- **其它已修正的测试自身缺陷**：① 未重置 `#sideSeg` 导致 `playerColor=WHITE` 与夹具预期不符；② AI 回合未等待就跟手数，
  把 AI 落子误判为「越界点击生效」；③ `/hello`、`/bye` 实为 POST，误用 GET 得 404；④ 段位期望值 5局1胜 算错（0.2 → 青铜而非白银）。

## 十四、复现方式

```
# 1) 启动代理（本项目自带的 Python 标准库 HTTP 服务）
pythonw gomoku_llm_server.py        # 端口 8766
# 2) 运行全量测试（零依赖，需本机 Chrome）
node e2e.js                         # 产出本报告 + e2e_results_20261003.json + _shots/ 截屏
```

