"use strict";
/**
 * editor.test.js — 局面编辑器（研究室）确定性单测
 *
 * 浏览器自动化在星幕动画页面对有状态交互不稳定，故编辑器的有状态逻辑在此用
 * vm + 最小 DOM mock 做确定性覆盖：
 *   1. FEN 局面码 encode/decode 往返、两位数空段、手别/禁手后缀、非法输入抛错
 *   2. 摆子 / 占位忽略 / 橡皮 / 悔摆 / 清空 状态机（走真实 onLabClick + boardMetrics 像素换算）
 *   3. 判胜负：四连不谎报、五连高亮（真实 checkWinAt）
 *   4. 求最佳着：Worker 结果编排到 Editor.best（callAI 注入）
 *   5. 从此局面续弈：pvp / 人机玩家先手 / 人机 AI 先手（scheduleAI 仅该情形触发）/ 非法手别 confirm
 *   6. 存为自定义残局题：无关键手拒绝、字段完整、可被残局列表合并
 *   7. _parseSGF：顺序着法坐标、AB/AW 预置子、Renju 标记、非法输入 null
 *
 * 用法：node --test tests/unit/editor.test.js
 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("vm");
const { loadEnv } = require("../helper");

/* ---------------- mock 环境（复刻 logic_flow，补齐编辑器用到的 DOM 接口） ---------------- */
function makeLS(seed) {
  const m = new Map();
  if (seed) for (const [k, v] of Object.entries(seed)) m.set(k, String(v));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] || null,
    _map: m,
  };
}
function makeEl(id) {
  const cls = new Set();
  const el = {
    id, textContent: "", innerHTML: "", value: "", disabled: false, checked: false,
    style: {}, dataset: {}, _cls: cls,
    classList: {
      add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
      toggle: (c, on) => { const w = on === undefined ? !cls.has(c) : !!on; w ? cls.add(c) : cls.delete(c); return w; },
    },
    getAttribute: () => null, setAttribute: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    appendChild: (c) => c, removeChild: () => {}, remove: () => {}, click: () => {},
    querySelectorAll: () => [], querySelector: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
  };
  return el;
}
function makeDoc() {
  const els = new Map();
  return {
    getElementById: (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    querySelectorAll: () => [], querySelector: () => null,
    createElement: () => makeEl("created"),
    body: { appendChild: () => {}, removeChild: () => {} },
    addEventListener: () => {}, removeEventListener: () => {},
  };
}

const MODULES = [
  "core/consts.js", "core/constants.js", "core/rules.js",
  "ai/fallback.js", "ai/proxy_health.js", "ai/remote_move.js", "ui/compliance.js",
  "features/progress.js", "features/game.js", "features/review.js",
  "features/puzzle_data.js", "features/puzzle.js",
  "features/editor.js",
];

function makeEnv(overrides) {
  const doc = makeDoc();
  const ls = makeLS();
  const toasts = [];
  const shown = [];
  let aiMove = { ok: true, move: { r: 7, c: 4 }, prob: 0.2 };
  const sandbox = loadEnv(MODULES, Object.assign({
    document: doc,
    localStorage: ls,
    window: { addEventListener: () => {}, removeEventListener: () => {} },
    navigator: { userAgent: "node-test" },
    Blob: function () {}, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
    FileReader: function () {},
    fetch: async (url) => {
      if (String(url).indexOf("/health") >= 0) return { ok: true, status: 200, json: async () => ({ ok: true, engines: {}, engine_warm: true }) };
      return { ok: true, json: async () => ({}) };
    },
    AbortController: function () { this.signal = { aborted: false }; this.abort = () => {}; },
    setTimeout: (fn) => { queueMicrotask(() => fn()); return 0; }, clearTimeout: () => {},
    setInterval: () => 0, clearInterval: () => {},
    toast: (m) => toasts.push(String(m)),
    playStoneSound: () => {},
    renderGameUI: () => {}, renderGameCanvas: () => {}, renderCanvas: () => {},
    renderTimerUI: () => {}, hideOverlay: () => {}, bindResize: () => {},
    // 与 onLabClick 落点换算自洽的几何 mock：格点 k 中心 = pad + k*cell，round 可逆
    boardMetrics: (W) => { const cell = W / 15, pad = cell / 2; return { cell: cell, pad: pad, th: cell }; },
    callAI: async () => aiMove,
    showView: (v) => shown.push(v),
    confirm: () => true,
    openReview: () => {}, updateDiffSeg: () => {}, updateLLMStatus: () => {},
  }, overrides || {}));
  return {
    env: sandbox, ls, doc, toasts, shown,
    setAIMove: (m) => { aiMove = m; },
    // game.js 用 const Game（词法绑定，不挂 sandbox），必须经 runInContext 取真实对象
    E: () => vm.runInContext("Editor", sandbox),
    G: () => vm.runInContext("Game", sandbox),
    cst: (n) => vm.runInContext(n, sandbox),
  };
}

/* 用真实 boardMetrics 把 (r,c) 换算成 canvas 点击事件（rect 固定 600、左上 0,0） */
function clickAt(ctx, r, c) {
  const bm = vm.runInContext("boardMetrics(600)", ctx.env);
  const ev = { clientX: Math.round(bm.pad + c * bm.cell), clientY: Math.round(bm.pad + r * bm.cell) };
  ctx.env.onLabClick(ev);
}
const flush = () => new Promise((res) => setTimeout(res, 0));

/* ---------------- 1. FEN 局面码 ---------------- */
test("FEN：空盘编码并还原（默认黑手、无禁手）", () => {
  const ctx = makeEnv();
  const b = ctx.cst("newBoard()");
  const fen = ctx.env.encodePosition(b, 1, false);
  assert.equal(fen, Array(15).fill("15").join("/") + " x");
  const dec = ctx.env.decodePosition(fen);
  assert.deepEqual(dec.board, b);
  assert.equal(dec.turn, 1);
  assert.equal(dec.forbid, false);
});

test("FEN：含棋子 / 两位数连续空位 / 白手 / 禁手 往返一致", () => {
  const ctx = makeEnv();
  const b = ctx.cst("newBoard()");
  b[0][0] = 1; b[0][14] = 2; b[14][14] = 1; b[7][7] = 2; // 含边缘，制造两位数空段
  const fen = ctx.env.encodePosition(b, 2, true);
  const dec = ctx.env.decodePosition(fen);
  assert.deepEqual(dec.board, b, "逐格一致");
  assert.equal(dec.turn, 2, "白手");
  assert.equal(dec.forbid, true, "禁手标记");
});

test("FEN：行数 / 列数错误抛错（不静默生成坏局面）", () => {
  const ctx = makeEnv();
  assert.throws(() => ctx.env.decodePosition("15/15 x"), /行/);
  assert.throws(() => ctx.env.decodePosition(Array(15).fill("16").join("/") + " x"), /列/);
  assert.throws(() => ctx.env.decodePosition(Array(15).fill("14").join("/") + " x"), /列/);
});

/* ---------------- 2. 摆子 / 橡皮 / 悔摆 / 清空 ---------------- */
test("摆子：落子模式黑白自动交替、入栈、记录 last；占位忽略", () => {
  const ctx = makeEnv(); const E = ctx.E();
  E.tool = 1; clickAt(ctx, 7, 7);                 // 落黑，自动翻为白手
  assert.equal(E.board[7][7], 1); assert.equal(E.turn, 2); assert.equal(E.stack.length, 1);
  assert.deepEqual(E.last, { r: 7, c: 7 });
  clickAt(ctx, 7, 8);                             // 无需切工具，自动落白
  assert.equal(E.board[7][8], 2); assert.equal(E.turn, 1); assert.equal(E.stack.length, 2);
  const before = E.stack.length;
  clickAt(ctx, 7, 7);                             // 已占位，忽略
  assert.equal(E.stack.length, before);
});

test("橡皮移除并把出手权还给被删色；悔摆恢复；清空归零", () => {
  const ctx = makeEnv(); const E = ctx.E();
  E.tool = 1; clickAt(ctx, 7, 7);
  E.tool = 0; clickAt(ctx, 7, 7);   // 删黑
  assert.equal(E.board[7][7], 0); assert.equal(E.turn, 1); assert.equal(E.stack.length, 2);
  ctx.env.labUndo();
  assert.equal(E.board[7][7], 1, "悔摆恢复黑子"); assert.equal(E.turn, 1);
  ctx.env.labClear();
  assert.equal(E.stack.length, 0); assert.equal(E.turn, 1); assert.equal(E.last, null);
  let n = 0; for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) if (E.board[r][c]) n++;
  assert.equal(n, 0);
});

/* ---------------- 3. 判胜负 ---------------- */
test("判胜负：黑横四连不谎报，补第五子判五连并给出连线", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  for (let c = 5; c <= 8; c++) E.board[7][c] = 1;
  E.turn = 2;
  ctx.env.labJudge();
  assert.equal(E.judge, null, "四连不算胜");
  assert.match(ctx.doc.getElementById("labInfo").textContent, /未分胜负/);
  E.board[7][9] = 1;
  ctx.env.labJudge();
  assert.ok(E.judge, "五连应判出");
  assert.equal(E.judge.color, 1);
  assert.equal(E.judge.line.length, 5);
});

/* ---------------- 4. 求最佳着（Worker 编排） ---------------- */
test("求最佳着：白方面对黑四连，采用 Worker 返回的堵点并 ghost 标记", async () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  for (let c = 5; c <= 8; c++) E.board[7][c] = 1;
  E.turn = 2; E.diff = "hard";
  ctx.setAIMove({ ok: true, move: { r: 7, c: 4 }, prob: 0.12 });
  ctx.env.labBestMove();
  await flush(); await flush();
  assert.deepEqual(E.best, { r: 7, c: 4 });
});

test("求最佳着：已有五连不再请求 AI", () => {
  const ctx = makeEnv(); const E = ctx.E(); let called = 0;
  ctx.env.callAI = async () => { called++; return { ok: true, move: { r: 0, c: 0 } }; };
  ctx.env.labClear();
  for (let c = 5; c <= 9; c++) E.board[7][c] = 1;
  ctx.env.labBestMove();
  assert.equal(called, 0);
});

/* ---------------- 5. 从此局面续弈 ---------------- */
test("续弈·双人：装配 board/history/turn，进入对局视图，不调度 AI", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  E.board[7][7] = 1; E.board[7][8] = 2; E.stack.push({ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 2 });
  E.turn = 1; E._mode = "pvp";
  let sched = 0; ctx.env.scheduleAI = () => { sched++; };
  ctx.env.labContinue();
  const G = ctx.G();
  assert.equal(G.started, true);
  assert.equal(G.mode, "pvp");
  assert.equal(G.turn, 1);
  assert.equal(G.board[7][7], 1); assert.equal(G.board[7][8], 2);
  assert.deepEqual(ctx.shown.slice(-1), ["game"]);
  assert.equal(sched, 0);
});

test("续弈·人机玩家执黑且轮到黑：不调度 AI", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  E.board[7][7] = 1; E.board[7][8] = 2;
  E.stack.push({ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 2 });
  E.turn = 1; E._mode = "ai"; E._side = 1; E.diff = "easy";
  let sched = 0; ctx.env.scheduleAI = () => { sched++; };
  ctx.env.labContinue();
  const G = ctx.G();
  assert.equal(G.mode, "ai"); assert.equal(G.playerColor, 1); assert.equal(G.turn, 1);
  assert.equal(sched, 0, "轮到玩家不应调度 AI");
});

test("续弈·人机玩家执白空盘开局：AI 执黑自动下第一手", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  E._mode = "ai"; E._side = 2; E.diff = "easy";   // 玩家执白，AI 执黑
  let sched = 0; ctx.env.scheduleAI = () => { sched++; };
  ctx.env.labContinue();
  const G = ctx.G();
  assert.equal(G.started, true);
  assert.equal(G.playerColor, 2);
  assert.equal(G.turn, 1, "空盘开局轮到黑方");
  assert.equal(sched, 1, "AI 执黑先手应自动 scheduleAI");
});

test("续弈：空盘玩家执黑可正常开局且不调度 AI", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  E._mode = "ai"; E._side = 1;
  let sched = 0; ctx.env.scheduleAI = () => { sched++; };
  ctx.env.labContinue();
  const G = ctx.G();
  assert.equal(G.started, true);
  assert.equal(G.turn, 1); assert.equal(G.playerColor, 1);
  assert.equal(sched, 0, "玩家执黑先手不应调度 AI");
});

test("续弈：手别不一致按 confirm 决定；已有五连拒绝", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  E.board[7][7] = 1; E.board[7][8] = 1;                       // 两黑，手别却标黑先
  E.stack.push({ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 1 });
  E.turn = 1; E._mode = "pvp";
  ctx.env.confirm = () => false;
  ctx.env.labContinue();
  assert.equal(ctx.G().started, false, "confirm 取消则不续弈");
  ctx.env.confirm = () => true;
  ctx.env.labContinue();
  assert.equal(ctx.G().started, true, "confirm 同意则强制续弈");
  // 五连局面不可续弈（独立环境，避免已开局状态干扰）
  const c2 = makeEnv(); const E2 = c2.E(); c2.env.labClear();
  for (let c = 5; c <= 9; c++) E2.board[7][c] = 1;
  E2.stack.push(1, 2, 3, 4, 5); E2.turn = 2; E2._mode = "pvp";
  c2.env.labContinue();
  assert.equal(c2.G().started, false, "五连局面不可续弈");
});

/* ---------------- 6. 存为自定义残局题 ---------------- */
test("存题：无最佳着拒绝；有最佳着写入完整字段并能被残局列表合并", () => {
  const ctx = makeEnv(); const E = ctx.E();
  ctx.env.labClear();
  for (let c = 5; c <= 8; c++) E.board[7][c] = 1;
  E.board[6][6] = 2; E.turn = 2;
  // 无 best
  ctx.env.labSavePuzzle();
  assert.equal(ctx.env._loadCustomPuzzles().length, 0);
  assert.ok(ctx.toasts.some((t) => /求最佳着/.test(t)));
  // 给 best + 标题/难度
  E.best = { r: 7, c: 4 };
  ctx.doc.getElementById("labPzTitle").value = "测试黑四连";
  ctx.doc.getElementById("labPzTier").value = "6";
  ctx.env.labSavePuzzle();
  const list = ctx.env._loadCustomPuzzles();
  assert.equal(list.length, 1);
  const p = list[0];
  assert.equal(p.title, "测试黑四连");
  assert.equal(p.diff, 6);
  assert.equal(p.kill, 1);
  assert.equal(p.turn, 2);
  assert.deepEqual(p.solPts, [[7, 4]]);
  assert.equal(p.stones.length, 5);
  assert.match(p.id, /^cus-/);
  // 残局视图合并：全部难度下可见该自定义题
  ctx.cst("Puzzle.tier=0");
  const vis = ctx.env.visiblePuzzles();
  assert.equal(vis.length, ctx.cst("PUZZLE_ALL.length") + 1);
  assert.ok(vis.some((q) => q.id === p.id));
});

/* ---------------- 7. SGF 解析（修好的 _parseSGF） ---------------- */
test("SGF：顺序着法 B/W 坐标（首字母=列 c，次字母=行 r）", () => {
  const ctx = makeEnv();
  const rec = ctx.env._parseSGF("(;GM[4]SZ[15];B[hh];W[hg];B[ih])");
  assert.ok(rec);
  assert.equal(rec.moves.length, 3);
  assert.deepEqual(rec.moves[0], { r: 7, c: 7, color: 1 });
  assert.deepEqual(rec.moves[1], { r: 6, c: 7, color: 2 }); // hg：列 h=7，行 g=6
  assert.deepEqual(rec.moves[2], { r: 7, c: 8, color: 1 }); // ih：列 i=8，行 h=7
  assert.equal(rec.playerColor, 1);
});

test("SGF：AB/AW 预置子排在最前；RU[Renju] 识别禁手", () => {
  const ctx = makeEnv();
  const rec = ctx.env._parseSGF("(;GM[4]SZ[15]RU[Renju]AB[hh][hg]AW[hi];B[ii])");
  assert.ok(rec);
  assert.equal(rec.forbid, true);
  assert.equal(rec.moves.length, 4);
  assert.deepEqual(rec.moves[0], { r: 7, c: 7, color: 1 }); // hh
  assert.deepEqual(rec.moves[1], { r: 6, c: 7, color: 1 }); // hg
  assert.deepEqual(rec.moves[2], { r: 8, c: 7, color: 2 }); // hi：列 h=7，行 i=8
  assert.deepEqual(rec.moves[3], { r: 8, c: 8, color: 1 }); // ii
});

test("SGF：无着法返回 null；自由规则 RU[Gomoku] 不禁手", () => {
  const ctx = makeEnv();
  assert.equal(ctx.env._parseSGF("(;GM[4]SZ[15]RU[Gomoku])"), null);
  const rec = ctx.env._parseSGF("(;SZ[15];B[hh])");
  assert.equal(rec.forbid, false);
});
