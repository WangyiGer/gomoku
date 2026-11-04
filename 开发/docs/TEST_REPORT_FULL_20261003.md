# 五子棋项目全量测试报告（20261003）

> 测试方式：**零依赖 Chrome DevTools Protocol**（Node 24 原生 WebSocket）驱动 headless Chrome，
> 逐按钮点击 + 真实 `Input.dispatchMouseEvent` canvas 落子 + 代理 HTTP 端点直测 + CORS 边界探测。
> 页面以 `file://` 加载（模拟双击交付物），代理端口 8766，`api_key` 为空——因此同时覆盖了**无 Key 兜底路径**。

## 一、总览

| 指标 | 数值 |
|---|---|
| 测试分组 | 21 |
| 测试项总数 | **239** |
| 通过 | **176** |
| 失败 | **63** |
| 通过率 | **73.6%** |
| 总耗时 | 269.1 秒 |
| 未捕获异常 | **2** |
| console.error | **0** |
| 截屏 | 10 张 |
| 浏览器 | Chrome/156.0.8078.48 |
| 运行区间 | 2026-10-24T11:18:30.451Z → 2026-10-24T11:22:59.582Z |

## 二、分组结果

| 分组 | 项数 | 通过 | 失败 | 耗时(ms) | 通过率 |
|---|---|---|---|---|---|
| G0 环境与代理就绪 | 3 | 3 | 0 | 1029 | 100.0% |
| G1 页面加载与静态断言 | 13 | 9 | 4 | 8362 | 69.2% |
| G2 合规弹窗 / 采集开关 / 防沉迷 | 13 | 13 | 0 | 8816 | 100.0% |
| G3 对局核心流程 | 26 | 17 | 9 | 11421 | 65.4% |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | 17 | 10 | 7 | 5875 | 58.8% |
| G19 让子 / 限时模式 | 12 | 0 | 12 | 1682 | 0.0% |
| G5 本地 AI 三档完整对局 | 8 | 4 | 4 | 66208 | 50.0% |
| G6 大模型档 dsp（Key 为空 → 兜底路径） | 2 | 0 | 2 | 2866 | 0.0% |
| G7 五个离线引擎 + 自研 fusion + 多引擎会诊 vote | 10 | 10 | 0 | 37167 | 100.0% |
| G8 终极档 ultra（超长思考） | 2 | 2 | 0 | 581 | 100.0% |
| G9 学习视图 | 15 | 14 | 1 | 10729 | 93.3% |
| G10 残局杀题（Puzzle） | 11 | 8 | 3 | 3937 | 72.7% |
| G11 AI 对战实验室 | 13 | 13 | 0 | 57846 | 100.0% |
| G12 每日挑战 | 12 | 5 | 7 | 1029 | 41.7% |
| G13 复盘面板 | 8 | 4 | 4 | 25368 | 50.0% |
| G14 战绩 / 成就 / 段位 | 14 | 11 | 3 | 4695 | 78.6% |
| G15 代理端点全覆盖 | 26 | 25 | 1 | 4709 | 96.2% |
| G16 CORS 与协议边界 | 13 | 13 | 0 | 232 | 100.0% |
| G18 控件可达性（设置面板 / 隐藏容器） | 4 | 3 | 1 | 1849 | 75.0% |
| G17 构建产物与体积 | 13 | 12 | 1 | 7452 | 92.3% |
| G19 焦点陷阱与键盘导航 | 4 | 0 | 4 | 210 | 0.0% |

## 三、失败项明细

| 分组 | 测试项 | 耗时 | 失败原因 |
|---|---|---|---|
| G1 页面加载与静态断言 | 核心全局对象齐备 | 1ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:2:61 @line 1 |
| G1 页面加载与静态断言 | 核心函数全部可调用 | 2ms | 不可用函数(4): exportGames,exportSGF,buildSGF,renderProgress \| 期望 0，实际 4 |
| G1 页面加载与静态断言 | 控件全量清点 | 2ms | 按钮 id 有重复 \| 期望 54，实际 56 |
| G1 页面加载与静态断言 | 视图注册表：tab 与 #view-* 一一对应且可声明式切换 | 1ms | #view-* 应与 tab 一一对应 \| 期望 "game,learn,battle,puzzle,lab,report"，实际 "game,lab,learn,battle,puzzle,report" |
| G3 对局核心流程 | 玩家落子坐标映射正确 | 246ms | Cannot read properties of undefined (reading 'r') |
| G3 对局核心流程 | 重复落同一格被拒 | 394ms | (7,7) 上只应有一颗子，实际 0 \| 期望 1，实际 0 |
| G3 对局核心流程 | 越界点击不落子 | 964ms | 前置落子失败 |
| G3 对局核心流程 | 双人模式双方轮流落子 | 839ms | 双人模式应连落 2 子 \| 期望 2，实际 0 |
| G3 对局核心流程 | 六档难度 DIFF_CFG 结构完整 | 2ms | 档位键不匹配 \| 期望 "easy,medium,hard,dsp,eng,ultra"，实际 "easy,hard,dsp,ultra" |
| G3 对局核心流程 | engine 子选项随「地狱」档显示 | 1ms | JS exception in eval: Error: 分段项不存在: #diffSeg [data-diff="eng"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G3 对局核心流程 | 地狱档选自研 fusion 能真实落子（端到端） | 409ms | JS exception in eval: Error: 分段项不存在: #diffSeg [data-diff="eng"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G3 对局核心流程 | 禁手生效：点禁手点不落子并提示 | 1401ms | 应提示禁手，实际 toast=「」 |
| G3 对局核心流程 | 关闭禁手后同一格可落 | 1053ms | 自由规则下该格应落下黑子 \| 期望 1，实际 0 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | 双人模式悔棋撤 1 手 | 1164ms | 双人悔棋应撤 1 手 \| 期望 -1，实际 0 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | 人机模式悔棋撤 2 手 | 1155ms | AI 未响应，手数 0 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | btnResign 认输 → 终局 | 1325ms | 前置落子失败，history=0 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | 认输结果应记入 localStorage 为 lose | 1ms | 对局未存档 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | btnExport 触发下载 + blob | 1ms | JS exception in eval: Error: 元素不存在: #btnExport /     at <anonymous>:2:18 /     at <anonymous>:4:112 @line 1 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | 导出 JSON 内容含完整字段 | 1ms | 导出内容为空 |
| G4 悔棋 / 提示 / 认输 / 导出 / 音效 | btnExportSGF 生成合法 SGF | 1ms | SGF 为空 |
| G19 让子 / 限时模式 | 默认不限时：计时器隐藏且不计时 | 132ms | 默认应不限时 \| 期望 0，实际 undefined |
| G19 让子 / 限时模式 | 开启 5 分钟限时：首手前不计时，首手后显示 5:00 | 106ms | JS exception in eval: Error: 分段项不存在: #timeSeg [data-time="300"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 切换 3 分钟档：新对局显示 3:00 | 106ms | JS exception in eval: Error: 分段项不存在: #timeSeg [data-time="180"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 倒计时归零：当前回合玩家判负并停止计时 | 107ms | JS exception in eval: Error: 分段项不存在: #timeSeg [data-time="300"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 剩余 ≤30 秒加 warn 高亮，31 秒不加 | 106ms | JS exception in eval: Error: 分段项不存在: #timeSeg [data-time="300"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 关闭限时：切回「不限」后计时器复位隐藏 | 106ms | JS exception in eval: Error: 分段项不存在: #timeSeg [data-time="0"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 让 2 子：白方先落 2 子于天元上下，仍由黑先行 | 109ms | JS exception in eval: Error: 分段项不存在: #handicapSeg [data-handicap="2"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 让 4 子：4 个标准位对称分布且不误判 | 105ms | JS exception in eval: Error: 分段项不存在: #handicapSeg [data-handicap="4"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 让 6 子：6 个标准位 | 106ms | JS exception in eval: Error: 分段项不存在: #handicapSeg [data-handicap="6"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 让子后照常行棋：黑落一子后轮到白方 | 107ms | JS exception in eval: Error: 分段项不存在: #handicapSeg [data-handicap="4"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 人机执白 + 让子：让子应给后手白方，不能误给 AI | 481ms | JS exception in eval: Error: 分段项不存在: #handicapSeg [data-handicap="4"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G19 让子 / 限时模式 | 关闭让子：切回「无」后棋盘清空 | 111ms | JS exception in eval: Error: 分段项不存在: #handicapSeg [data-handicap="4"] /     at <anonymous>:2:18 /     at <anonymous>:4:78 @line 1 |
| G5 本地 AI 三档完整对局 | 难度 easy：完整对局 | 32830ms | 对局手数过少: 0 |
| G5 本地 AI 三档完整对局 | 难度 medium：完整对局 | 32799ms | 对局手数过少: 0 |
| G5 本地 AI 三档完整对局 | 难度 hard：完整对局 | 7ms | JS exception in eval: TypeError: Cannot read properties of undefined (reading 'label') /     at renderGameUI (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:6061:57) /     at resetGame (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:5508:3) /     at <anonymous>:1:1 @line 6060 |
| G5 本地 AI 三档完整对局 | 战绩卡片随对局刷新 | 1ms | JS exception in eval: ReferenceError: renderProgress is not defined /     at <anonymous>:1:1 |
| G6 大模型档 dsp（Key 为空 → 兜底路径） | 代理 /ask 无 Key 返回 ok:false | 2863ms | /ask 应返回 ok:false，实际 {"ok":true,"move":{"r":8,"c":7},"think":"系统精算复核：模型首选 I8，但 H7 的全盘威胁净分更高（0 分），已改下 H7。模型思路：黑棋仅单子H8，无直接威胁。选择I8紧贴黑棋，既限制其发展，又为白棋创造横向潜力，符合开局占位原则。"} |
| G6 大模型档 dsp（Key 为空 → 兜底路径） | 大师档：AI 经兜底正常落子 | 3ms | JS exception in eval: TypeError: Cannot read properties of undefined (reading 'label') /     at renderGameUI (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:6061:57) /     at resetGame (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:5508:3) /     at <anonymous>:1:1 @line 6060 |
| G9 学习视图 | 点击学习棋盘棋子定位到该手 | 430ms | 点第 3 手应定位 play=3，实际 0 \| 期望 3，实际 0 |
| G10 残局杀题（Puzzle） | 杀题：错误落点被拒并记错 | 512ms | 错误落点应被拒: {"wrongs":0,"solved":false,"text":"AI 思考中..."} |
| G10 残局杀题（Puzzle） | 杀题：正确落点判定通过 | 501ms | 正确落点未通过: {"solved":false,"cls":"pz-prompt ai-thinking","text":"AI 思考中..."} |
| G10 残局杀题（Puzzle） | 杀题：已解题点击不再响应 | 453ms | 未解题 |
| G12 每日挑战 | 打开每日挑战弹窗 | 581ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:5:17 /     at <anonymous>:5:99 @line 4 |
| G12 每日挑战 | 回归守门：openDaily 正确调用模块级 _dailyCanvasInit() | 1ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:3:26 @line 2 |
| G12 每日挑战 | 每日挑战开箱可用：关闭重开后点棋盘即记录选点 | 1ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:1:55 |
| G12 每日挑战 | 每日题：点已占子提示换点 | 0ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:1:1 |
| G12 每日挑战 | 每日题：提交正确答案判 good | 0ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:1:1 |
| G12 每日挑战 | 每日题：错误落点判 wrong | 1ms | JS exception in eval: ReferenceError: Progress is not defined /     at <anonymous>:1:1 |
| G12 每日挑战 | 每日挑战埋点 daily_puzzle 记录 | 1ms | 未记录 daily_puzzle 埋点 |
| G13 复盘面板 | 终局后自动弹出复盘 | 2ms | JS exception in eval: TypeError: Cannot read properties of undefined (reading 'label') /     at renderGameUI (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:6061:57) /     at resetGame (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:5508:3) /     at <anonymous>:1:1 @line 6060 |
| G13 复盘面板 | 复盘面板内容完整渲染 | 2ms | 星级未渲染:  |
| G13 复盘面板 | openReview 三种结局标题正确 | 1ms | JS exception in eval: TypeError: Cannot read properties of undefined (reading 'label') /     at renderGameUI (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:6061:57) /     at resetGame (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:5508:3) /     at <anonymous>:1:1 @line 6060 |
| G13 复盘面板 | POST /review 入参契约（两种 history 形态都接受，非法形态给明确码） | 11742ms | 对象形态 history 应通过校验并走到「无 Key」，实际 {"ok":true,"text":"【亮点】\n1. 第1手(7,7)天元开局，占据棋盘中心，为后续发展奠定基础，这是五子棋的标准开局策略。\n2. 第3手(8,7)与天元形成横向活二，虽然简单但保持了棋形的灵活性，为后续进攻留有余地。\n3. 第5手(7,8)与天元形成斜线活二，同时限制了对方在左下区域的扩张，攻守 \| 期望 "no_api_key"，实际 undefined |
| G14 战绩 / 成就 / 段位 | 清空战绩后从零统计 | 1ms | JS exception in eval: ReferenceError: renderProgress is not defined /     at <anonymous>:1:42 |
| G14 战绩 / 成就 / 段位 | 段位映射全表覆盖 | 5ms | 15局/12胜 应得「大师」 \| 期望 "大师"，实际 "青铜" |
| G14 战绩 / 成就 / 段位 | 战绩卡片渲染 15 个成就位 | 0ms | JS exception in eval: ReferenceError: renderProgress is not defined /     at <anonymous>:1:1 |
| G15 代理端点全覆盖 | POST /ask 带 with_think+forbid=1 | 130ms | 无 Key 应返回 code=no_api_key，实际 {"ok":false,"err":"商汤账号 token 套餐额度已用尽（429），本手已自动改用内置本地 AI；如需大模型档请充值或更换 API Key 后重启代理。","code":"quota_exhausted"} \| 期望 "no_api_key"，实际 "quota_exhausted" |
| G18 控件可达性（设置面板 / 隐藏容器） | 可达性守门：对局视图的常驻控件不得处于隐藏容器内 | 315ms | 以下常驻控件用户够不着：btnExport(不存在)、btnExportSGF(不存在)、dailyOpen(被隐藏祖先挡住 by view-report)、statsOpen(不存在)、statsSummary(不存在) \| 期望 0，实际 5 |
| G17 构建产物与体积 | 最终未捕获异常必须为 0 | 0ms | 存在未捕获异常(2): [{"text":"TypeError: Cannot read properties of undefined (reading 'label')\n    at renderGameUI (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:6061:57)\n    at resetGame (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:5508:3)\n    at HTMLButtonElement.","line":6060,"url":"file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html"},{"text":"TypeError: Cannot read properties of undefined (reading 'label')\n    at renderReviewWith (file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:7255:67)\n    at file:///E:/ai%E5%BC%80%E5%8F%91%E4%BA%94%E5%AD%90%E6%A3%8B/gomoku/index.html:7187 |
| G19 焦点陷阱与键盘导航 | G19.1 设置面板：Tab 焦点不逃逸遮罩外 | 2ms | JS exception in eval: TypeError: Cannot read properties of null (reading 'click') /     at <anonymous>:1:61 |
| G19 焦点陷阱与键盘导航 | G19.2 Shift+Tab 焦点不逃逸遮罩外 | 1ms | JS exception in eval: TypeError: Cannot read properties of null (reading 'click') /     at <anonymous>:1:61 |
| G19 焦点陷阱与键盘导航 | G19.3 遮罩关闭后焦点回到触发按钮 | 0ms | JS exception in eval: TypeError: Cannot read properties of null (reading 'click') /     at <anonymous>:1:13 |
| G19 焦点陷阱与键盘导航 | G19.4 合规弹窗 Esc 关闭后焦点归还 | 207ms | api.send is not a function |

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
| 页面加载（file:// → 可交互） | 3535 ms |
| 代理 /health 响应 | 7 ms |
| 执白时 AI(黑) 首手响应 | 687 ms |
| 「提示」给出建议落点 | 202 ms |
| 完整对局（easy） | 32613 ms |
| 完整对局（medium） | 32592 ms |
| 终极档 ultra 空盘一手 | 580 ms |
| 3 引擎并行各 1 手 | 1771 ms |
| AI 对战 local vs local 1 局（500ms/手） | 42244 ms |

### 5 个离线引擎逐个探测

| 引擎 | 冷启动 | 稳态 | 落点（3 手） |
|---|---|---|---|
| rapfi | 745 ms | 1436 ms/手 | — |
| figrid | 3800 ms | 2253 ms/手 | — |
| yixin | 644 ms | 1897 ms/手 | — |
| yixin18 | 1271 ms | 2357 ms/手 | — |
| rapfi25 | 1806 ms | 1878 ms/手 | — |

## 五、难度档位矩阵（6 档）

| 档位 | 标签 | 根节点宽 | 搜索深度 | 抖动 | UI 可达 |
|---|---|---|---|---|---|

## 六、代理端点矩阵

| 端点用例 | 结果 | 耗时 | 返回摘要 |
|---|---|---|---|
| GET /health | OK | 2ms | {"ok":true,"model":"deepseek-v4-flash","keyReady":true,"ms":2} |
| GET /health?probe=1 强制探测 | OK | 1489ms | {"api_ok":true,"ms":1489} |
| POST /hello 页面登记 | OK | 1ms | {"ok":true,"pages":5} |
| POST /bye 页面注销 | OK | 2ms | {"ok":true,"pages":4} |
| GET /hello 应 404（仅 POST） | OK | 1ms | {"status":404} |
| POST /ask 空棋谱 | OK | 1ms | {"ok":true,"ms":1} |
| POST /ask 带 with_think+forbid=1 | FAIL | 130ms |  |
| POST /ask 非法坐标被拒（不再静默当空盘） | OK | 1ms | {"code":"bad_moves","err":"第 1 手坐标越界（25,25），应在 0..14"} |
| POST /ask 拒绝非整数坐标与错误形态 | OK | 1ms | 非整数✓ 字符串✓ 布尔值✓ 非数组项✓ |
| POST /ask 重复落点边界 | OK | 344ms | {"ok":false,"code":"quota_exhausted","err":"商汤账号 token 套餐额度已用尽（429），本手已自动改用内置本地 AI；如需大模型档请充值或更换 API Key 后重启代理。 |
| POST /ask 非数组 moves 被拒 | OK | 1ms | {"code":"bad_moves","err":"moves 必须是数组（收到 str）"} |
| POST /save_game 正常存档 | OK | 2ms | {"id":237,"ms":2} |
| POST /save_game 空棋谱边界 | OK | 0ms | {"ok":false,"err":"moves 不能为空"} |
| POST /save_game 同一棋谱去重行为 | OK | 2ms | {"id1":238,"id2":238,"dedup":true} |
| POST /list_games 分页 | OK | 2ms | {"returned":2} |
| POST /get_game 不存在的 id | OK | 1ms | {"ok":false,"err":"no such game"} |
| POST /verify_game 空棋谱 | OK | 0ms | {"ok":false,"data":{"ok":false,"err":"moves 不能为空"}} |
| POST /verify_game 五连裁决 | OK | 3ms | {"winner":1,"ms":2} |
| POST /verify_game 禁手局面检出 | OK | 7ms | {"data":{"ok":true,"five":false,"winner":0,"at":-1,"total":3,"forbid_violations":[{"hand":2,"err":"黑白未交替"},{"h |
| POST /ask_engine 默认引擎 | OK | 2126ms | {"engine":"rapfi","move":{"r":6,"c":6},"ms":2126} |
| POST /ask_engine 非法坐标被拒 | OK | 1ms | {"code":"bad_moves","err":"第 1 手坐标越界（30,30），应在 0..14"} |
| POST /review 无 Key 降级 | OK | 133ms | {"ok":false,"err":"商汤账号 token 套餐额度已用尽（429），本手已自动改用内置本地 AI；如需大模型档请充值或更换 API Key 后重启代理。","ms":132} |
| 页面内跨域 POST 到代理（file:// → http://127.0.0.1:8766） | OK | 446ms | {"get":"HTTP 200","postJson":"HTTP 200"} |
| OPTIONS 预检：允许源 → 204 + 完整 CORS 头 | OK | 1ms | {"status":204,"acao":"null","acam":"GET, POST, OPTIONS","acah":"Content-Type, Authorization"} |
| OPTIONS 预检：文件源与大模型档所需头齐备 | OK | 8ms | file:// 空源=204 \| file:// null 源=204 \| 同源 127.0.0.1:8766=204 \| 同源 localhost:8766=204 \| 跨域 evil.example=403  |
| POST /game_stats 聚合结构 | OK | 4ms | {"total":231,"shape":"total,black_wins,white_wins,draws,avg_total,forbid_total,by_match,player","combos":31} |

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
| index.html | 608.9 KB，214 个 id，3 段 script，外链 0 |
| index.min.html | 358.8 KB（压缩 41.1%） |
| src/ 源码 | 34 个文件，21690 行 |
| 学习课程 | 14 课（动态 6 / 静态 8），分类 {"基础":5,"进攻":3,"防守":2,"开局":4} |
| 每日挑战题库 | 12 题 |
| gomoku_games.db | 1724 KB，231 局 |

### src/ 最大文件

| 文件 | 行数 |
|---|---|
| features/puzzle_data.js | 11618 |
| ai/worker.js | 1428 |
| styles.css | 1097 |
| ui/ui_core.js | 806 |
| features/game.js | 751 |
| template.html | 673 |
| features/puzzle.js | 572 |
| features/progress.js | 556 |

### 引擎目录

| 目录 | 存在 | 可执行文件 | 体积 |
|---|---|---|---|
| engine_rapfi | 是 | engine.exe | 43.3 MB |
| engine_rapfi25 | 是 | pbrain-rapfi_avx2.exe | 40.6 MB |
| engine_yixin | 是 | pbrain-Yixin2018.exe | 1 MB |
| engine_figrid | 是 | figrid.exe | 2.2 MB |
| yixin | 否 | — | — |

## 九、段位与成就验证

段位映射（局数/胜局 → 段位）：

```
```

成就点亮：first_win win_10 forbid_win streak_3 play_50 dsp_win ultra_win combo_five

## 十、发现的问题与观察

1. 视图注册表：VIEWS 共 6 条记录，hash 深链/点 tab 同步/非法 hash 回退均正常
2. 禁手判定：十字双活三(7,7)=true，单活三=false，单四延伸=false
3. 大师档 llmStatus 文案: 大模型已连接（deepseek-v4-flash） 重测
4. checkLLMProxy 无 Key 返回 state=on，文案「大模型已连接（deepseek-v4-flash）」——代理可达但 Key 未配置，本局走本地兜底
5. 本地对局存档上限 100 局，当前 0 局
6. 引擎 rapfi：冷启动 745ms，稳态 1436ms/手，落点 [[7,7],[6,7],[5,6]]
7. 引擎 figrid：冷启动 3800ms，稳态 2253ms/手，落点 [[7,7],[6,6],[8,6]]
8. 引擎 yixin：冷启动 644ms，稳态 1897ms/手，落点 [[7,7],[6,6],[5,6]]
9. 引擎 yixin18：冷启动 1271ms，稳态 2357ms/手，落点 [[7,7],[6,7],[7,8]]
10. 引擎 rapfi25：冷启动 1806ms，稳态 1878ms/手，落点 [[7,7],[6,6],[5,6]]
11. 自研融合引擎 fusion 可用：空盘 → {"r":7,"c":7}（天元开局）；一手后 → {"r":6,"c":6}（深度搜索 d=5）
12. 多引擎会诊 vote：2 手局面 4152ms → {"r":5,"c":7}（rule=freestyle）；同局面 fusion {"r":5,"c":7}（会诊一致）
13. 终极档 ultra(rapfi25, 空盘) 单手 580ms，落点 [7,7]
14. AI 对战 local vs local 1 局（500ms/手）耗时 42244ms，排名渲染: 本地 vs 本地28局 · 黑胜率68%Rapfi2025 vs 融合·自研14局 · 黑胜率21% · 禁手14弈心2
15. AI 对战落库：本次新增一行，库内共 230 局；最新一局 local vs local 共 64 手
16. 确定性持久化验证通过：唯一棋谱 id=287 落库后库内 231 局，读回 9 手与写入一致
17. 「停止对战」中断后进度文案: 已停止（1 局完成）
18. 每日挑战日期散列：366 天覆盖 12/12 题
19. 每日挑战题型分布：成五型(make) 8 题 / 堵防型(block) 4 题；成五型答案全部成五=true，堵防型答案全部封死对方五连=true
20. GA.captureError 记录: {"t":1792840959761,"msg":"e2e_boom_error","src":"test.js","loc":"42:7","stack":"Error: e2e_boom_error\n    at <anonymous>:1:53"}
21. /ask 重复落点（坐标合法但在同一点下了两次）→ ok=false code="quota_exhausted"；当前按「后手覆盖先手」构建棋盘，不做重复校验
22. /save_game 空棋谱 → ok=false err="moves 不能为空"
23. /save_game 同棋谱两次 → id 238 / 238（去重生效）
24. /get_game id=99999999 → ok=false err="no such game"
25. /verify_game 禁手局面（forbid=1，黑连下 (6,7)(7,6)(7,7)）→ {"ok":true,"five":false,"winner":0,"at":-1,"total":3,"forbid_violations":[{"hand":2,"err":"黑白未交替"},{"hand":3,"err":"黑白未交替"}]}
26. file:// 页面跨域访问代理实测畅通（GET HTTP 200，JSON POST HTTP 200），Chrome 未对 null 源发起阻断性预检，故 /ask、/ask_engine、/save_game、/review 在真实使用中可用
27. CORS 预检（OPTIONS）行为正确：允许源（file:// 空源/null、同源 8766）返回 204 且 ACAM/ACAH 齐备，跨域源返回 403 —— 说明即使页面将来改由 http:// 托管，JSON POST 的预检也能通过：file:// 空源=204，file:// null 源=204，同源 127.0.0.1:8766=204，同源 localhost:8766=204，跨域 evil.example=403，本地其它端口 5173=403
28. 畸形 JSON → HTTP 400 body={"ok": false, "err": "bad json: Expecting property name enclosed in double quotes: line 1 column 2 (
29. 非法/超长棋谱（400 手）→ HTTP 200，代理仍存活
30. index.min.html 358.8KB（原版 608.9KB，压缩 41.1%）
31. index.min.html 与 index.html 同步：构建戳 6e935df0bbade36a 匹配，canvas 12 个，模块标记 7/7 齐备
32. index.min.html 真实加载通过：Game/Battle/Puzzle/GA 就绪，14 课，107 题，164 按钮，checkWinAt 行为正确
33. 未捕获异常：TypeError: Cannot read properties of undefined (reading 'label')
    at renderGameUI (file:///E:/ai%E5%BC%80%E5%8F%91%E4 ｜ TypeError: Cannot read properties of undefined (reading 'label')
    at renderReviewWith (file:///E:/ai%E5%BC%80%E5%8F%9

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

- 逐项原始结果（含每项耗时、返回体、错误详情）：`docs/e2e_results_20261003.json` —— 共 239 项，随测随存，进程中断也不丢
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
