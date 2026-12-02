"use strict";
/**
 * whatif.test.js — 复盘 What-if 分支推演 确定性单测
 *
 * 不依赖真实 Worker / 网络 / DOM 渲染：vm + 最小 mock，覆盖
 *   1. whatifStart 的手数 / 手别推导（基底 = 前 ply-1 手，轮到第 ply 手颜色方）
 *   2. origin 快照深拷贝，连续两次分叉互不污染（分支回写不影响原局快照）
 *   3. 分支概率数组与分支 history 对齐；原线概率副本独立
 *   4. 推演条显隐：进入推演显示，返回复盘 / 退出推演隐藏；无 _whatif 不留半局
 *   5. whatifBack 回填终局棋谱 + 胜负 + 胜率轨迹，并重新打开复盘
 *
 * 用法：node --test tests/unit/whatif.test.js
 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("vm");
const { loadEnv } = require("../helper");

const BLACK = 1, WHITE = 2;

/* ---------------- mock 环境（复刻 editor.test.js 范式） ---------------- */
function makeLS() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] || null,
  };
}
function makeCtx() {
  const grad = { addColorStop() {} };
  return new Proxy({}, {
    get(t, p) {
      if (p === "measureText") return () => ({ width: 10 });
      if (p === "createLinearGradient") return () => grad;
      return () => {};
    },
    set() { return true; }
  });
}
function makeEl(id) {
  const cls = new Set();
  const el = {
    id, textContent: "", innerHTML: "", value: "", disabled: false, checked: false,
    hidden: false, width: 420, height: 92, style: {}, dataset: {},
    classList: {
      add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
      toggle: (c, on) => { const w = on === undefined ? !cls.has(c) : !!on; w ? cls.add(c) : cls.delete(c); return w; },
    },
    getAttribute: () => null, setAttribute: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    appendChild: (c) => c, removeChild: () => {}, remove: () => {}, click: () => {},
    querySelectorAll: () => [], querySelector: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
    getContext: () => makeCtx(),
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
  "features/game.js", "ui/ui_core.js", "features/whatif.js",
];

/* 造一局 4 手终局：黑 (7,7) 白 (7,8) 黑 (8,8) 白 (8,9)，白胜 */
function seedGame(G) {
  G.history = [
    { r: 7, c: 7, color: BLACK },
    { r: 7, c: 8, color: WHITE },
    { r: 8, c: 8, color: BLACK },
    { r: 8, c: 9, color: WHITE },
  ];
  G.playerColor = BLACK;
  G.mode = "ai";
  G.difficulty = "hard";
  G.forbid = false;
  G._engName = "rapfi25";
  G._probTrace = [0.60, 0.55, 0.50, 0.45];
  G.win = { color: WHITE, line: null };
  G.over = true;
  G._reviewType = "lose";
  G._reviewSub = "AI 获胜";
  G._whatif = null;
}

function makeEnv(overrides) {
  const doc = makeDoc();
  const ls = makeLS();
  const toasts = [];
  const shown = [];
  const reviews = [];
  const sandbox = loadEnv(MODULES, Object.assign({
    document: doc,
    localStorage: ls,
    window: { addEventListener: () => {}, removeEventListener: () => {}, devicePixelRatio: 1 },
    navigator: { userAgent: "node-test" },
    Blob: function () {}, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
    FileReader: function () {},
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    AbortController: function () { this.signal = { aborted: false }; this.abort = () => {}; },
    setTimeout: (fn) => { queueMicrotask(() => fn()); return 0; }, clearTimeout: () => {},
    setInterval: () => 0, clearInterval: () => {},
    toast: (m) => toasts.push(String(m)),
    playStoneSound: () => {},
    renderGameUI: () => {}, renderGameCanvas: () => {}, renderCanvas: () => {},
    renderTimerUI: () => {}, hideOverlay: () => {},
    showView: (v) => shown.push(v),
    scheduleAI: () => {},
  }, overrides || {}));
  /* 覆盖函数声明挂载到全局的引用（与 editor.test 覆盖 scheduleAI 同一套路）；
     必须在 loadEnv 之后赋值，避免被脚本内的函数声明重新覆盖。 */
  sandbox.openReview = (t, s) => reviews.push([t, s]);
  sandbox.scheduleAI = () => {};
  sandbox.callAI = async () => ({ ok: true, move: { r: 7, c: 7 }, prob: 0.5 });
  return {
    env: sandbox, doc, ls, toasts, shown, reviews,
    G: () => vm.runInContext("Game", sandbox),
    W: () => vm.runInContext("WhatIf", sandbox),
  };
}

/* ---------------- 1. 手数 / 手别推导 ---------------- */
test("whatifStart：第 3 手分叉，基底保留前 2 手，轮到黑方", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);

  const ok = ctx.env.whatifStart(3);
  assert.equal(ok, true);
  assert.equal(G.history.length, 2, "基底应为前 ply-1 = 2 手");
  assert.deepEqual(G.history, [
    { r: 7, c: 7, color: BLACK },
    { r: 7, c: 8, color: WHITE },
  ]);
  assert.equal(G.turn, BLACK, "第 3 手是黑方，轮到黑方落子");
  assert.equal(G.mode, "ai");
  assert.equal(G.difficulty, "hard", "难度沿用原局");
  assert.equal(G.forbid, false, "禁手沿用原局");
  assert.ok(G._whatif, "Game._whatif 已置位");
  assert.equal(G._whatif.basePly, 3);

  const W = ctx.W();
  assert.equal(W.basePly, 3);
  assert.equal(W.origin.history.length, 4, "快照保留完整原局 4 手");
  assert.equal(W.origin.reviewType, "lose");
  assert.equal(W.origin.reviewSub, "AI 获胜");
  assert.equal(W.origin.result, "lose");
  assert.deepEqual(W.origin.probTrace, [0.60, 0.55, 0.50, 0.45]);
  assert.deepEqual(W.originProbs, [0.60, 0.55, 0.50, 0.45]);
  assert.deepEqual(W.branchProbs, []);
  assert.deepEqual(ctx.shown.slice(-1), ["game"], "切回对局视图");
  assert.equal(ctx.doc.getElementById("whatifBar").hidden, false, "推演条已显示");
  assert.match(ctx.doc.getElementById("whatifText").textContent, /第 3 手/);
});

test("whatifStart：第 2 手分叉轮到白方；非法手数回退到最后一手", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);

  ctx.env.whatifStart(2);
  assert.equal(G.history.length, 1);
  assert.equal(G.turn, WHITE, "第 2 手是白方");

  const ctx2 = makeEnv();
  const G2 = ctx2.G();
  seedGame(G2);
  ctx2.env.whatifStart(99);            // 越界手数兜底为最后一手
  assert.equal(G2.history.length, 3);
  assert.equal(G2.turn, WHITE, "兜底到第 4 手（白）");

  const ctx3 = makeEnv();
  const G3 = ctx3.G();
  seedGame(G3);
  G3.history = [];
  assert.equal(ctx3.env.whatifStart(1), false, "空盘无可分叉棋谱，拒绝开局");
  assert.equal(ctx3.W().origin, null);
});

/* ---------------- 2. 快照不被分支污染 ---------------- */
test("origin 快照与分支隔离：分支回写后再次分叉，原局快照原样保留", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);
  const originHistory = G.history.map((m) => ({ r: m.r, c: m.c, color: m.color }));
  const originTrace = G._probTrace.slice();

  /* 第一次分叉并在分支上走子 / 改胜率轨迹 / 改棋盘 */
  ctx.env.whatifStart(3);
  G.history.push({ r: 9, c: 9, color: BLACK });
  G.board[9][9] = BLACK;
  G._probTrace = [0.40, 0.30];

  /* 第二次分叉：必须仍从原局快照复制，分支改动不得回写 origin */
  ctx.env.whatifStart(2);
  const W = ctx.W();
  assert.deepEqual(W.origin.history, originHistory, "原局棋谱未被分支污染");
  assert.deepEqual(W.origin.probTrace, originTrace, "原线胜率未被分支污染");
  assert.equal(G.history.length, 1, "第二次分叉基底为前 1 手");
  assert.equal(G.turn, WHITE);
  assert.deepEqual(W.branchProbs, []);
});

/* ---------------- 3. 概率数组对齐 ---------------- */
test("分支胜率镜像分支 _probTrace，与分支 history 对齐；原线副本独立", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);
  ctx.env.whatifStart(3);
  const W = ctx.W();

  /* 分支走了两手，主线程写入两手后的胜率 */
  G.history.push({ r: 9, c: 9, color: BLACK }, { r: 6, c: 6, color: WHITE });
  G._probTrace = [0.52, 0.48];
  ctx.env.whatifRefresh();

  assert.deepEqual(W.branchProbs, [0.52, 0.48], "branchProbs 与分支 history 等长对齐");
  assert.deepEqual(W.originProbs, [0.60, 0.55, 0.50, 0.45], "原线副本不受分支轨迹影响");

  /* 悔棋缩短：probTrace 变短后刷新，branchProbs 同步收缩 */
  G.history.pop();
  G._probTrace = [0.52];
  ctx.env.whatifRefresh();
  assert.deepEqual(W.branchProbs, [0.52]);
});

/* ---------------- 4. 推演条显隐 / 退出 ---------------- */
test("whatifExit：清 _whatif、隐藏推演条、回干净对局页，不留半局", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);
  ctx.env.whatifStart(3);
  assert.equal(ctx.doc.getElementById("whatifBar").hidden, false);

  ctx.env.whatifExit();
  assert.equal(G._whatif, null);
  assert.equal(G.history.length, 0, "重开后棋谱清空");
  assert.equal(G.over, false);
  assert.equal(ctx.W().active, false);
  assert.equal(ctx.W().origin, null);
  assert.equal(ctx.W().branchProbs.length, 0);
  assert.equal(ctx.doc.getElementById("whatifBar").hidden, true, "推演条已隐藏");
});

test("whatifBack：回填终局棋谱 + 胜负 + 胜率轨迹，并重新打开复盘", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);
  ctx.env.whatifStart(3);
  assert.equal(ctx.reviews.length, 0);

  ctx.env.whatifBack();
  const W = ctx.W();
  assert.equal(W.active, false);
  assert.equal(G._whatif, null);
  assert.equal(G.history.length, 4, "完整原局棋谱恢复");
  assert.deepEqual(G.history, [
    { r: 7, c: 7, color: BLACK },
    { r: 7, c: 8, color: WHITE },
    { r: 8, c: 8, color: BLACK },
    { r: 8, c: 9, color: WHITE },
  ]);
  assert.ok(G.over, "回到终局状态，不存在可继续落子的半局");
  assert.equal(G.win.color, WHITE);
  assert.deepEqual(G._probTrace, [0.60, 0.55, 0.50, 0.45]);
  assert.equal(G._reviewType, "lose");
  assert.equal(G._reviewSub, "AI 获胜");
  assert.deepEqual(ctx.reviews, [["lose", "AI 获胜"]], "按原复盘类型重新打开复盘");
  assert.equal(ctx.doc.getElementById("whatifBar").hidden, true, "返回复盘后推演条隐藏");
});

test("无原局快照时 whatifBack 退化为退出推演（不误开复盘）", () => {
  const ctx = makeEnv();
  const G = ctx.G();
  seedGame(G);
  ctx.env.whatifExit();
  ctx.env.whatifBack();
  assert.equal(ctx.reviews.length, 0);
  assert.equal(G.history.length, 0);
  assert.equal(ctx.doc.getElementById("whatifBar").hidden, true);
});
