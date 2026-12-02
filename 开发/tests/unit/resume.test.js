"use strict";
/**
 * resume.test.js — 中途续盘 / 自动暂存 确定性单测
 *
 * 覆盖（node:test，vm + 最小 DOM/localStorage mock，不依赖构建产物与浏览器）：
 *   1. 写入 / 读取往返：草稿字段与 history 一致，resumeLoad 解析回同一局面
 *   2. 损坏草稿判无效并清除：中途已终局（五连）、重复占位、越界、手别连续、首手白
 *   3. 防抖：连续两次 schedule 只写一次盘
 *   4. 终局清除：over 时不写草稿并清掉已有草稿
 *   5. 推演局（_whatif）不写草稿
 *   6. 7 天过期草稿静默清除
 *   7. resumeOffer：Game.started=true 时不弹；started=false 且草稿有效时弹窗并写文案
 *   8. 继续这局：loadPosition 收到重放配置，计时字段在其后恢复，草稿清除
 *
 * 用法：node --test tests/unit/resume.test.js
 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("vm");
const { loadEnv } = require("../helper");

const DRAFT_KEY = "gomoku_draft";

/* ---------------- mock 环境 ---------------- */
function makeLS(seed) {
  const m = new Map();
  if (seed) for (const [k, v] of Object.entries(seed)) m.set(k, String(v));
  let writes = 0;
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { writes++; m.set(k, String(v)); },
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] || null,
    _writes: () => writes,
    _map: m,
  };
}

function makeEl(id) {
  const cls = new Set();
  const el = {
    id, textContent: "", innerHTML: "", value: "", disabled: false, checked: false,
    style: {}, dataset: {},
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
    readyState: "complete",
    visibilityState: "visible",
    getElementById: (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    querySelectorAll: () => [], querySelector: () => null,
    createElement: () => makeEl("created"),
    body: { appendChild: () => {}, removeChild: () => {} },
    addEventListener: () => {}, removeEventListener: () => {},
  };
}

const MODULES = [
  "core/consts.js", "core/constants.js", "core/rules.js",
  "features/game.js", "features/resume.js",
];

/* 合法手序：黑(7,7) 白(7,8) 黑(6,6) 白(6,7) 黑(8,8)，无五连 */
const MOVES = [
  { r: 7, c: 7, color: 1 },
  { r: 7, c: 8, color: 2 },
  { r: 6, c: 6, color: 1 },
  { r: 6, c: 7, color: 2 },
  { r: 8, c: 8, color: 1 },
];

function validDraft(overrides) {
  return Object.assign({
    ts: Date.now(),
    mode: "ai",
    playerColor: 1,
    difficulty: "easy",
    engName: "rapfi25",
    forbid: false,
    style: "balanced",
    timerEnabled: false,
    timeLimit: 180,
    pTime: 175,
    aTime: 180,
    history: MOVES.map((m) => ({ r: m.r, c: m.c, color: m.color })),
  }, overrides || {});
}

function makeEnv(overrides) {
  const doc = makeDoc();
  const ls = makeLS();
  const timers = new Map();
  let timerSeq = 0;
  const shown = [];
  const sandbox = loadEnv(MODULES, Object.assign({
    document: doc,
    localStorage: ls,
    window: { addEventListener: () => {}, removeEventListener: () => {} },
    navigator: { userAgent: "node-test" },
    setTimeout: (fn) => { const id = ++timerSeq; timers.set(id, fn); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    setInterval: () => 0, clearInterval: () => {},
    toast: () => {},
    playStoneSound: () => {},
    renderGameUI: () => {}, renderGameCanvas: () => {}, renderTimerUI: () => {},
    hideOverlay: () => {}, bindResize: () => {},
    showView: (v) => shown.push(v),
    scheduleAI: () => {},
  }, overrides || {}));
  return {
    env: sandbox, ls, doc, shown, timers,
    fireTimers: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach((fn) => fn()); },
    setGame: (patch) => vm.runInContext("Object.assign(Game, " + JSON.stringify(patch) + ")", sandbox),
    setHistory: (moves) => vm.runInContext("Game.history = " + JSON.stringify(moves), sandbox),
    seedDraft: (draft) => ls.setItem(DRAFT_KEY, JSON.stringify(draft)),
    draft: () => { const raw = ls.getItem(DRAFT_KEY); return raw ? JSON.parse(raw) : null; },
    G: () => vm.runInContext("Game", sandbox),
  };
}

/* ---------------- 1. 写入 / 读取往返 ---------------- */
test("写入/读取往返：草稿字段与 history 一致，resumeLoad 解析回同一局面", () => {
  const ctx = makeEnv();
  ctx.setGame({
    started: true, over: false, mode: "ai", playerColor: 1, difficulty: "easy",
    forbid: false, style: "balanced", _engName: "rapfi25",
    _timerEnabled: false, _timeLimit: 180, _playerTime: 175, _aiTime: 180, _whatif: null,
  });
  ctx.setHistory(MOVES);
  ctx.env.resumeSchedule();
  ctx.fireTimers();

  const d = ctx.draft();
  assert.ok(d, "草稿已写入");
  assert.equal(d.mode, "ai");
  assert.equal(d.playerColor, 1);
  assert.equal(d.difficulty, "easy");
  assert.equal(d.forbid, false);
  assert.equal(d.style, "balanced");
  assert.equal(d.engName, "rapfi25");
  assert.equal(d.timerEnabled, false);
  assert.equal(d.pTime, 175);
  assert.deepEqual(d.history, MOVES);

  const loaded = ctx.env.resumeLoad();
  assert.ok(loaded, "有效草稿应被解析");
  assert.deepEqual(loaded.history, MOVES);
});

/* ---------------- 2. 损坏草稿判无效并清除 ---------------- */
test("损坏草稿：中途已出现五连 → 判无效并清除", () => {
  const ctx = makeEnv();
  const winSeq = [
    { r: 7, c: 5, color: 1 }, { r: 0, c: 0, color: 2 },
    { r: 7, c: 6, color: 1 }, { r: 0, c: 1, color: 2 },
    { r: 7, c: 7, color: 1 }, { r: 0, c: 2, color: 2 },
    { r: 7, c: 8, color: 1 }, { r: 0, c: 3, color: 2 },
    { r: 7, c: 9, color: 1 },
  ];
  ctx.seedDraft(validDraft({ history: winSeq }));
  assert.equal(ctx.env.resumeLoad(), null);
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null, "中途终局的草稿已清除");
});

test("损坏草稿：重复占位 → 判无效并清除", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({
    history: [{ r: 7, c: 7, color: 1 }, { r: 0, c: 0, color: 2 }, { r: 7, c: 7, color: 1 }],
  }));
  assert.equal(ctx.env.resumeLoad(), null);
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null);
});

test("损坏草稿：越界落点 → 判无效并清除", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({ history: [{ r: 15, c: 0, color: 1 }] }));
  assert.equal(ctx.env.resumeLoad(), null);
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null);

  const ctx2 = makeEnv();
  ctx2.seedDraft(validDraft({ history: [{ r: -1, c: 7, color: 1 }] }));
  assert.equal(ctx2.env.resumeLoad(), null);
  assert.equal(ctx2.ls.getItem(DRAFT_KEY), null);
});

test("损坏草稿：手别连续（同色连下）与首手白 → 判无效并清除", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({
    history: [{ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 1 }],
  }));
  assert.equal(ctx.env.resumeLoad(), null);
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null);

  const ctx2 = makeEnv();
  ctx2.seedDraft(validDraft({ history: [{ r: 7, c: 7, color: 2 }] }));
  assert.equal(ctx2.env.resumeLoad(), null);
  assert.equal(ctx2.ls.getItem(DRAFT_KEY), null);
});

test("损坏草稿：history 非数组 / 空谱 / JSON 损坏 → 返回 null", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({ history: [] }));
  assert.equal(ctx.env.resumeLoad(), null);

  const ctx2 = makeEnv();
  ctx2.ls.setItem(DRAFT_KEY, "{not-json");
  assert.equal(ctx2.env.resumeLoad(), null);
});

/* ---------------- 3. 防抖只写一次 ---------------- */
test("防抖：连续两次 schedule，400ms 窗口内只触发一次写盘", () => {
  const ctx = makeEnv();
  ctx.setGame({ started: true, over: false, _whatif: null });
  ctx.setHistory(MOVES);
  ctx.env.resumeSchedule();
  ctx.env.resumeSchedule();
  assert.equal(ctx.ls._writes(), 0, "防抖窗口内尚未写盘");
  ctx.fireTimers();
  assert.equal(ctx.ls._writes(), 1, "防抖回调只写一次");
});

/* ---------------- 4. 终局清除 ---------------- */
test("终局：over 时 schedule 不写草稿，并清掉已有草稿", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft());
  ctx.setGame({ started: true, over: true, history: MOVES });
  ctx.env.resumeSchedule();
  ctx.fireTimers();
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null, "终局草稿已清除");
});

/* ---------------- 5. 推演局不写草稿 ---------------- */
test("推演局（_whatif）：不产生草稿，已有草稿被清掉", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft());
  ctx.setGame({ started: true, over: false, _whatif: { basePly: 3 } });
  ctx.setHistory(MOVES);
  ctx.env.resumeSchedule();
  ctx.fireTimers();
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null, "推演局不落草稿");
});

/* ---------------- 6. 7 天过期清除 ---------------- */
test("过期草稿：超过 7 天静默清除，不弹窗不报错", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({ ts: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
  assert.equal(ctx.env.resumeLoad(), null);
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null);
});

/* ---------------- 7. resumeOffer 弹窗条件 ---------------- */
test("resumeOffer：Game.started=true 时不弹续盘遮罩", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft());
  ctx.setGame({ started: true, over: false });
  ctx.env.resumeOffer();
  const overlay = ctx.doc.getElementById("resumeOverlay");
  assert.ok(!overlay.classList.contains("on"), "进行中的对局不弹续盘");
});

test("resumeOffer：started=false 且草稿有效时弹窗，文案含手数与模式", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft());
  ctx.setGame({ started: false });
  ctx.env.resumeOffer();
  const overlay = ctx.doc.getElementById("resumeOverlay");
  const info = ctx.doc.getElementById("resumeInfo");
  assert.ok(overlay.classList.contains("on"), "有效草稿应弹窗");
  assert.match(info.textContent, /5 手/);
  assert.match(info.textContent, /人机对战/);
  assert.match(info.textContent, /自由规则/);
});

test("resumeOffer：草稿无效时不弹窗", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({ history: [] }));
  ctx.setGame({ started: false });
  ctx.env.resumeOffer();
  const overlay = ctx.doc.getElementById("resumeOverlay");
  assert.ok(!overlay.classList.contains("on"));
});

/* ---------------- 8. 继续这局 ---------------- */
test("继续这局：loadPosition 收到重放配置，计时字段在其后恢复，草稿清除", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft({
    mode: "ai", playerColor: 2, difficulty: "hard", forbid: true,
    style: "defensive", engName: "fusion",
    timerEnabled: true, timeLimit: 180, pTime: 90, aTime: 120,
  }));
  let captured = null;
  ctx.env.loadPosition = function (cfg) { captured = cfg; };
  ctx.setGame({ started: false });

  ctx.env.resumeContinue();
  assert.ok(captured, "已调用 loadPosition");
  assert.equal(captured.mode, "ai");
  assert.equal(captured.playerColor, 2);
  assert.equal(captured.forbid, true);
  assert.equal(captured.difficulty, "hard");
  assert.equal(captured.style, "defensive");
  assert.equal(captured.engName, "fusion");
  assert.equal(captured.turn, 2, "末手黑(1) → 下一手白(2)");
  assert.deepEqual(captured.history, MOVES);

  const G = ctx.G();
  assert.equal(G._timerEnabled, true, "限时开关恢复");
  assert.equal(G._playerTime, 90, "玩家剩余时间恢复");
  assert.equal(G._aiTime, 120, "AI 剩余时间恢复");
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null, "续盘后草稿清除");
  assert.deepEqual(ctx.shown.slice(-1), ["game"], "进入对局视图");
});

test("放弃：清草稿并隐藏遮罩", () => {
  const ctx = makeEnv();
  ctx.seedDraft(validDraft());
  ctx.env.resumeDiscard();
  assert.equal(ctx.ls.getItem(DRAFT_KEY), null);
  const overlay = ctx.doc.getElementById("resumeOverlay");
  assert.ok(!overlay.classList.contains("on"));
});
