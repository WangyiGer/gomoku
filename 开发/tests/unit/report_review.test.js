"use strict";
/* P0-2 棋力报告 + P0-3 最佳着法：纯函数与图表绘制单测。
   关键断言含反向对照（注入人造缺陷证明测试会失败）。
   加载顺序：core 规则/评估（同源，含 winProbRaw/checkWinAt/isForbidden）→
   progress.js（P0-2 分析 + 报告图表）→ ui_core.js（P0-3 本地最佳着法）。
   newBoard 由测试环境注入（主线程/Worker 同源实现在各自文件，单测用字面量等价实现）。 */
const { test } = require("node:test");
const assert = require("node:assert");
const { loadEnv } = require("../helper");

const BLACK = 1, WHITE = 2, EMPTY = 0;

function board() {
  return Array.from({ length: 15 }, () => new Array(15).fill(0));
}

/* 最小 2D canvas + 2D 上下文 mock：记录绘图 API 调用，供图表函数不抛错断言。 */
function makeCtx(calls) {
  const grad = { addColorStop() {} };
  return new Proxy({}, {
    get(t, p) {
      if (p === "measureText") return () => ({ width: 10 });
      if (p === "createLinearGradient") return () => grad;
      const drawn = ["setTransform", "clearRect", "beginPath", "moveTo", "lineTo",
        "stroke", "fill", "fillRect", "fillText", "arc", "closePath", "save",
        "restore", "arcTo", "rect", "setLineDash"];
      if (drawn.indexOf(p) >= 0) return (...a) => { calls.push(p); };
      return () => {};
    },
    set() { return true; }
  });
}
function makeCanvas(ctx) {
  return { width: 0, height: 0, clientWidth: 640, clientHeight: 150, getContext: () => ctx };
}

const env = loadEnv([
  "core/consts.js", "core/constants.js", "core/rules.js",
  "features/progress.js", "ui/ui_core.js"
], {
  window: { devicePixelRatio: 1 },
  document: {
    getElementById: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ className: "", style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, appendChild() {} })
  },
  Game: { over: false, win: null, forbid: false, history: [], board: null, turn: 1, mode: "ai", playerColor: 1, difficulty: "hard", _reviewType: "win" },
  DIFF_CFG: { easy: { label: "陪练" }, hard: { label: "对手" }, dsp: { label: "大模型" }, ultra: { label: "极限" } },
  LLM_PROXY: "",
  BOARD_THEMES: { wood: { base: ["", ""], grid: "", star: "", b: ["", "", ""], w: ["", "", ""], mark: "", accent: "" } },
  renderCanvas: () => {},
  toast: () => {},
  // 主线程/Worker 同源 newBoard 的字面量等价实现（单测注入，避免加载 game.js 的 DOM 依赖）
  newBoard: function () { return Array.from({ length: 15 }, () => new Array(15).fill(0)); }
});

/* ---------------- P0-2：失误检测（D4：玩家手后胜率骤降 ≥15%） ---------------- */

test("P0-2 detectMistakes：玩家手后胜率骤降≥15% 记为失误并按棋型分类", () => {
  const games = [{
    moves: [[7, 7, 1], [7, 8, 2], [7, 9, 1], [7, 10, 2], [7, 11, 1]],
    winProbs: [0.55, 0.50, 0.55, 0.50, 0.30],
    playerColor: BLACK, forbid: false, result: "lose", ts: Date.now()
  }];
  const res = env.detectMistakes(games);
  assert.ok(res.total >= 1, "应至少检测到 1 次失误（实际 " + res.total + "）");
  const sum = Object.keys(res.counts).reduce((a, k) => a + res.counts[k], 0);
  assert.equal(sum, res.total, "各类型计数之和应等于 total");
});

test("P0-2 detectMistakes 反向对照：无骤降时不记失误", () => {
  const games = [{
    moves: [[7, 7, 1], [7, 8, 2], [7, 9, 1], [7, 10, 2]],
    winProbs: [0.55, 0.50, 0.55, 0.50],
    playerColor: BLACK, forbid: false, result: "win", ts: Date.now()
  }];
  assert.equal(env.detectMistakes(games).total, 0, "无 ≥15% 骤降应记 0 次失误");
});

/* ---------------- P0-2：失误棋型分类 ---------------- */

test("P0-2 classifyMistake：对方形成冲四→不堵冲四；活三→漏活三；无威胁→其他", () => {
  const b4 = board();
  [[8, 8, 2], [8, 9, 2], [8, 10, 2], [8, 11, 2]].forEach(([r, c]) => b4[r][c] = WHITE);
  assert.equal(env.classifyMistake(board(), b4, BLACK, false), "missRushFour");
  const b3 = board();
  [[8, 8, 2], [8, 9, 2], [8, 10, 2]].forEach(([r, c]) => b3[r][c] = WHITE);
  assert.equal(env.classifyMistake(board(), b3, BLACK, false), "missLiveThree");
  const b0 = board(); b0[0][0] = WHITE;
  assert.equal(env.classifyMistake(board(), b0, BLACK, false), "other");
});

/* ---------------- P0-2：胜率曲线聚合 ---------------- */

test("P0-2 aggregateWinRateCurve：按手数对齐玩家视角胜率（执白取反）", () => {
  const g = { moves: [[7, 7, 1], [7, 8, 2], [7, 9, 1]], winProbs: [0.60, 0.40, 0.55], playerColor: BLACK };
  const out = env.aggregateWinRateCurve([g], 40);
  assert.equal(out.length, 3);
  assert.ok(Math.abs(out[0] - 0.60) < 1e-9 && Math.abs(out[2] - 0.55) < 1e-9, "黑方玩家视角=黑方胜率");
  const wg = { moves: [[7, 7, 1], [7, 8, 2], [7, 9, 1]], winProbs: [0.60, 0.40, 0.55], playerColor: WHITE };
  const outW = env.aggregateWinRateCurve([wg], 40);
  assert.ok(Math.abs(outW[1] - (1 - 0.40)) < 1e-9, "执白玩家视角=1-黑方胜率");
});

test("P0-2 aggregateWinRateCurve 反向对照：无对局返回空数组", () => {
  assert.deepEqual(env.aggregateWinRateCurve([], 40), []);
});

/* ---------------- P0-2：进步趋势时间桶 ---------------- */

test("P0-2 aggregateTrendByPeriod：周/月桶聚合胜率", () => {
  const t1 = new Date(2026, 0, 1).getTime();
  const t2 = new Date(2026, 0, 2).getTime();
  const t3 = new Date(2026, 1, 2).getTime();
  const games = [
    { ts: t1, result: "win" }, { ts: t2, result: "lose" }, { ts: t3, result: "win" }
  ];
  const week = env.aggregateTrendByPeriod(games, "week");
  assert.equal(week.length, 2, "应得到 2 个周桶");
  const month = env.aggregateTrendByPeriod(games, "month");
  assert.equal(month.length, 2, "应得到 2 个月桶（1月/2月）");
  const jan = month.find(m => m.key.indexOf("2026-1") === 0);
  assert.ok(jan && jan.n === 2 && jan.w === 1, "1月桶应有 2 局 1 胜");
});

test("P0-2 aggregateTrendByPeriod 反向对照：同一周只产生 1 个桶", () => {
  const t1 = new Date(2026, 0, 1).getTime();
  const t2 = new Date(2026, 0, 2).getTime();
  const games = [{ ts: t1, result: "win" }, { ts: t2, result: "win" }];
  const week = env.aggregateTrendByPeriod(games, "week");
  assert.equal(week.length, 1, "同一周应为 1 个桶");
  assert.equal(week[0].n, 2);
  assert.equal(week[0].w, 2);
});

/* ---------------- P0-3：本地最佳着法（winProbRaw 邻域候选排序） ---------------- */

test("P0-3 computeBestMoves：玩家实际走最佳点时 Δ≈0 且 best=实际点", () => {
  // 黑在 7,7 7,8 7,9 形成活三；第4手走 7,6 成活四（最佳点之一）
  const hist = [
    { r: 7, c: 7, color: BLACK }, { r: 0, c: 1, color: WHITE },
    { r: 7, c: 8, color: BLACK }, { r: 0, c: 2, color: WHITE },
    { r: 7, c: 9, color: BLACK }, { r: 0, c: 3, color: WHITE },
    { r: 7, c: 6, color: BLACK }
  ];
  const bm = env.computeBestMoves(hist, BLACK);
  const last = bm[6];
  assert.ok(last, "应返回最后一手的 best");
  assert.equal(last.best.r, 7);
  assert.equal(last.best.c, 6, "最佳点应为 7,6（成活四）");
  assert.ok(Math.abs(last.delta) < 0.02, "实际走最佳点时 Δ 应≈0（实际 " + last.delta + "）");
  assert.ok(Array.isArray(last.top) && last.top.length >= 2, "应给出至少 2 个候选着法");
  assert.equal(last.top[0].r, 7);
  assert.equal(last.top[0].c, 6, "候选第一项应等于 best");
  assert.ok(last.top[0].reason && last.top[0].reason.length >= 4, "候选应带棋型理由");
  assert.ok(/四|成五/.test(last.top[0].reason), "活四候选的理由应提到四/成五，实际：" + last.top[0].reason);
});

test("P0-3 computeBestMoves 反向对照：玩家走劣手时 实际胜率明显低于最佳（Δ<0）", () => {
  // 黑有活三 7,7 7,8 7,9；第4手却走 0,0（远离战斗）
  const hist = [
    { r: 7, c: 7, color: BLACK }, { r: 0, c: 1, color: WHITE },
    { r: 7, c: 8, color: BLACK }, { r: 0, c: 2, color: WHITE },
    { r: 7, c: 9, color: BLACK }, { r: 0, c: 3, color: WHITE },
    { r: 0, c: 0, color: BLACK }
  ];
  const bm = env.computeBestMoves(hist, BLACK);
  const last = bm[6];
  assert.ok(last, "应返回最后一手的 best");
  assert.ok(last.delta < -0.1, "劣手应使 Δ 明显为负（实际 " + last.delta + "）");
  assert.ok(last.bestProb > last.actualProb + 0.1, "最佳点胜率应显著高于实际");
  assert.ok(Array.isArray(last.top) && last.top.length >= 2, "劣手也应给出候选着法");
  assert.ok(last.top.some(t => t.r === 7 && (t.c === 6 || t.c === 10)), "候选中应包含成四的关键点");
});

test("P0-3 computePivots 归因：对手逆转手回移到玩家上一手，可直接生成主练习", () => {
  /* 黑连续走 0,0/0,1/0,2/0,3，白沿 7 路成四。
     旧实现把白第 8/10 手标成“被逆转手”，玩家没有可练的失误；
     新实现应把影响归因到黑第 7/9 手，并保留 impactDelta。 */
  const hist = [
    { r: 7, c: 7, color: BLACK }, { r: 7, c: 8, color: WHITE },
    { r: 0, c: 0, color: BLACK }, { r: 7, c: 9, color: WHITE },
    { r: 0, c: 1, color: BLACK }, { r: 7, c: 10, color: WHITE },
    { r: 0, c: 2, color: BLACK }, { r: 7, c: 11, color: WHITE },
    { r: 0, c: 3, color: BLACK }, { r: 7, c: 12, color: WHITE }
  ];
  const { pivots } = env.computePivots(hist, BLACK);
  assert.equal(pivots.some(p => p.n === 8 || p.n === 10), false, "对手逆转手不应再作为练习项");
  const at7 = pivots.find(p => p.n === 7);
  const at9 = pivots.find(p => p.n === 9);
  assert.ok(at7 && at7.attributed, "第 7 手应被归因为玩家上一手失误");
  assert.ok(at9 && at9.attributed, "第 9 手应被归因为玩家上一手失误");
  assert.equal(at7.r, 0); assert.equal(at7.c, 2);
  assert.equal(at9.r, 0); assert.equal(at9.c, 3);
  assert.ok(at7.impactDelta <= -0.2, "第 7 手真实影响应显著为负（实际 " + at7.impactDelta + "）");

  const bm = env.computeBestMoves(hist, BLACK);
  [at7, at9].forEach((it) => {
    const local = bm[it.n - 1];
    it.best = local.best; it.top = local.top; it.delta = local.delta;
  });
  assert.ok(at7.top && at7.top.length >= 2, "归因项应能补出候选着法");
  const primary = env._pickPrimaryDrill(pivots);
  assert.ok(primary, "应自动选出主练习");
  assert.equal(primary.n, 7, "应优先练影响最大的第 7 手");
  assert.ok(primary.impactDelta <= -0.2, "主练习应保留真实负向影响");
});

/* ---------------- P0-2：报告图表绘制（参数化 canvas） ---------------- */

test("P0-2 drawReportWinCurve：在给定 canvas 上绘制胜率曲线（不抛错，调用绘图 API）", () => {
  const calls = [];
  const cv = makeCanvas(makeCtx(calls));
  env.drawReportWinCurve(cv, [0.5, 0.6, 0.4, null, 0.7]);
  assert.ok(calls.indexOf("beginPath") >= 0 && calls.indexOf("stroke") >= 0, "应调用 beginPath/stroke 绘制曲线");
  assert.ok(calls.indexOf("fillText") >= 0, "应绘制刻度文字");
});

test("P0-2 drawReportTrend：绘制周/月胜率柱状图（不抛错）", () => {
  const calls = [];
  const cv = makeCanvas(makeCtx(calls));
  env.drawReportTrend(cv, [
    { key: "2026-W1", n: 2, w: 1, rate: 0.5 },
    { key: "2026-W2", n: 3, w: 2, rate: 0.67 }
  ]);
  assert.ok(calls.indexOf("fillRect") >= 0, "应调用 fillRect 绘制柱");
});

test("P0-2 图表函数 反向对照：空数据不抛错且清空画布", () => {
  const calls = [];
  const cv = makeCanvas(makeCtx(calls));
  env.drawReportWinCurve(cv, []);
  env.drawReportTrend(cv, []);
  assert.ok(calls.indexOf("clearRect") >= 0, "空数据应清空画布");
});

test("P2 _moveReason：堵对方活四识别正确，且不污染棋盘", () => {
  const b = board();
  b[7][7] = WHITE; b[7][8] = WHITE; b[7][9] = WHITE;
  const reason = env._moveReason(b, 7, 6, BLACK);
  assert.strictEqual(reason, "堵活四");
  assert.strictEqual(b[7][6], EMPTY, "理由计算后应复原落点");
});
