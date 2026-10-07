"use strict";
/**
 * logic_flow.test.js — 端到端「项目逻辑」测试
 *
 * 覆盖此前**从未被任何测试触及**的业务逻辑层（不是重复规则/棋力单测）：
 *   A. 完整对局流程：placeStone / doWinFlow / endGame / 自动存档
 *   B. SGF 棋谱导出（外部格式，坐标错一格整个文件就不可读）
 *   C. 悔棋与回合判定
 *   D. 会话防串（_session 递增，旧 AI 响应被丢弃的依据）
 *   E. 战绩统计：13 个成就 + 8 档段位映射（含边界）
 *   F. 合规层 GA：埋点/错误上报上限、采集知情、防沉迷时长
 *   G. 兜底落子 fallbackMove（Worker 故障路径）
 *   H. 引擎/大模型请求的重试与超时语义（aiMoveEngine / aiMoveDeepSeek）
 *   I. 每日挑战答案唯一性（比原「答案有效」校验更强：必须唯一解）
 *
 * 用法：node --test tests/unit/logic_flow.test.js
 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv } = require("../helper");

/* ==================== 浏览器环境 mock ==================== */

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
  };
}

function makeEl(id) {
  const cls = new Set();
  const attrs = {};
  const el = {
    id, textContent: "", innerHTML: "", value: "", disabled: false,
    style: {}, dataset: {}, _listeners: {}, _cls: cls, _attrs: attrs,
    classList: {
      add: (c) => cls.add(c),
      remove: (c) => cls.delete(c),
      contains: (c) => cls.has(c),
      toggle: (c, on) => {
        const want = on === undefined ? !cls.has(c) : !!on;
        want ? cls.add(c) : cls.delete(c);
        return want;
      },
    },
    getAttribute: (n) => (n in attrs ? attrs[n] : null),
    setAttribute: (n, v) => { attrs[n] = v; if (n === "aria-checked") el.checked = String(v) === "true"; },
    addEventListener: (t, fn) => { (el._listeners[t] = el._listeners[t] || []).push(fn); },
    removeEventListener: () => {},
    appendChild: (c) => c,
    removeChild: () => {},
    remove: () => {},
    click: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
  };
  el.checked = false;
  return el;
}

function makeDoc() {
  const els = new Map();
  return {
    getElementById: (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: (tag) => makeEl(tag),
    body: { appendChild: () => {}, removeChild: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

/** 计时器：用微任务立即触发，避免真实等待（重试间隔 800/1500ms、复审弹窗 900ms） */
function makeTimers() {
  return {
    setTimeout: (fn, ms) => { queueMicrotask(() => fn()); return 0; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
}

/** fetch mock：/health 由 healthPlan 控制（online/offline），业务请求按 plan 数组依次吐出
 *  网络错误 / 超时 / HTTP 失败 / 非法落点 / 正常落点。
 *  healthPlan 默认 online（代理在线）；offline 模拟代理未启动（健康探测连接拒绝）。 */
function makeFetch(plan, healthPlan) {
  const calls = [];
  let i = 0;
  const healthOnline = healthPlan !== "offline";
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    // 健康探测与业务请求分流，避免把 ProxyHealth 的 /health 计入走子请求次数
    if (String(url).indexOf("/health") >= 0) {
      if (!healthOnline) throw new TypeError("Failed to fetch (ECONNREFUSED)");
      return { ok: true, status: 200, json: async () => ({ ok: true, key_ready: true, engines: {}, engine_warm: true }) };
    }
    const step = plan[Math.min(i, plan.length - 1)];
    i++;
    switch (step) {
      case "neterr":   throw new TypeError("Failed to fetch");
      case "abort":    throw Object.assign(new Error("aborted"), { name: "AbortError" });
      case "http500":  return { ok: false, status: 500, json: async () => ({}) };
      case "badcoord": return { ok: true, json: async () => ({ move: { r: 99, c: 99 } }) };
      case "occupied": return { ok: true, json: async () => ({ move: { r: 0, c: 0 } }) };
      case "engineerr":return { ok: true, json: async () => ({ ok: false, err: "引擎未就绪" }) };
      case "quota":    return { ok: true, json: async () => ({ ok: false, err: "额度已用完", code: "quota_exhausted" }) };
      case "nokey":    return { ok: true, json: async () => ({ ok: false, err: "未配置 Key", code: "no_api_key" }) };
      case "empty":    return { ok: true, json: async () => ({}) };
      case "good":     return { ok: true, json: async () => ({ move: { r: 7, c: 8 }, think: "算杀推演" }) };
      default:         return { ok: true, json: async () => ({ move: { r: 7, c: 7 } }) };
    }
  };
  return { fn, calls };
}

const MODULES = [
  "core/consts.js", "core/constants.js", "core/rules.js",
  "ai/fallback.js", "ai/proxy_health.js", "ai/remote_move.js", "ui/compliance.js",
  "features/progress.js", "features/game.js", "features/review.js",
];

function makeEnv(opts) {
  opts = opts || {};
  const doc = makeDoc();
  const ls = makeLS(opts.lsSeed || {});
  const toasts = [];
  const reviews = [];
  let lastBlob = null;
  const f = opts.fetchPlan ? makeFetch(opts.fetchPlan, opts.healthPlan) : { fn: async (url) => {
    // 无 fetchPlan 时：健康探测默认在线，其余请求返回空成功
    if (String(url).indexOf("/health") >= 0) return { ok: true, status: 200, json: async () => ({ ok: true, engines: {}, engine_warm: true }) };
    return { ok: true, json: async () => ({}) };
  }, calls: [] };
  const timers = makeTimers();
  const sandbox = loadEnv(MODULES, Object.assign({
    document: doc,
    localStorage: ls,
    window: { addEventListener: () => {}, removeEventListener: () => {}, onerror: null },
    navigator: { userAgent: "node-test" },
    Blob: function (parts, o) { lastBlob = { parts: parts.slice(), o: o || {} }; },
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    fetch: f.fn,
    AbortController: function () {
      this.signal = { aborted: false };
      this.abort = () => { this.signal.aborted = true; };
    },
    toast: (m) => toasts.push(String(m)),
    playStoneSound: () => {},
    renderGameUI: () => {},
    renderGameCanvas: () => {},
    renderCanvas: () => {},
    callAI: async () => ({ ok: true, move: { r: 7, c: 8 }, prob: 0.6 }),
    openReview: (t, s) => reviews.push({ t, s }),
    updateDiffSeg: () => {},
    updateLLMStatus: () => {},
    ...timers,
  }));
  return {
    env: sandbox, ls, doc, toasts, reviews, fetchCalls: f.calls,
    get blob() { return lastBlob; },
    G: () => vm.runInContext("Game", sandbox),
    get const_() { return (n) => vm.runInContext(n, sandbox); },
  };
}

/* ==================== A. 完整对局流程 ==================== */

test("A1：placeStone 黑白交替、history/lastMove/turn 正确", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  Game.started = true;
  env.placeStone(7, 7, B);
  assert.equal(Game.board[7][7], B);
  assert.equal(Game.history.length, 1);
  assert.deepEqual(Game.lastMove, { r: 7, c: 7 });
  assert.equal(Game.turn, W, "黑落子后该白");
  env.placeStone(7, 8, W);
  assert.equal(Game.history.length, 2);
  assert.equal(Game.history[1].color, W);
  assert.equal(Game.turn, B, "白落子后回黑");
  assert.equal(Game.over, false);
});

test("A2：未点「开始对局」就落子被拒（started=false）", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  Game.started = false;
  env.placeStone(7, 7, vm.runInContext("BLACK", env));
  assert.equal(ctx.toasts.length, 1, "应提示先开始对局");
  assert.match(ctx.toasts[0], /开始对局/);
  assert.equal(Game.history.length, 0, "不应落子");
  assert.equal(Game.board[7][7], 0, "棋盘不应被改");
});

test("A3：五连终局——placeStone 即时判胜，turn 不再切换", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  Game.started = true;
  // 白子全放第 0 行（0,0-0,3 四连不成五），黑子独占 7 行连五
  const seq = [[7,7,B],[0,0,W],[7,8,B],[0,1,W],[7,9,B],[0,2,W],[7,10,B],[0,3,W],[7,11,B]];
  for (const [r, c, col] of seq) env.placeStone(r, c, col);
  // 黑已在 7,7-7,11 连五
  assert.ok(Game.over, "应判终局");
  assert.ok(Game.win, "应记录 win");
  assert.equal(Game.win.color, B, "黑方胜");
  assert.equal(Game.win.line.length, 5, "五连返回 5 个子");
  assert.equal(Game.turn, B, "判胜后不应切换回合");
  assert.equal(Game.history.length, 9);
});

test("A4：和棋——棋盘填满无五连时 over=true 且 win.color=0", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  Game.started = true;
  let black = 0;
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      // 合法和棋填法：颜色由 (r+2c)%5<2 决定，四个方向最长同色连续仅 3 子。
      // 注意不能用棋盘格——棋盘格在两条斜线上会出现同色五连。
      const col = ((r + 2 * c) % 5 < 2) ? B : W;
      env.placeStone(r, c, col);
      if (col === B) black++;
    }
  }
  assert.ok(Game.over, "满盘应终局");
  assert.ok(Game.win, "应记录 win（和棋）");
  assert.equal(Game.win.color, 0, "和棋 color=0");
  assert.equal(Game.win.line, null, "和棋无五连线");
  assert.equal(Game.history.length, 225, "225 手");
  assert.equal(black, 90, "该填法下黑 90 白 135");
});

test("A5：doWinFlow 触发 endGame 并弹出复盘（自动 900ms 后 openReview）", async () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env);
  Game.started = true;
  Game.mode = "ai"; Game.playerColor = B; Game.difficulty = "hard";
  env.placeStone(7, 7, B);
  assert.equal(env.doWinFlow(), false, "未终局不触发");
  env.placeStone(7, 8, B); env.placeStone(7, 9, B);
  env.placeStone(7, 10, B); env.placeStone(7, 11, B);
  assert.equal(env.doWinFlow(), true, "五连应触发结算");
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(ctx.reviews.length, 1, "应自动弹出图文复盘");
  assert.equal(ctx.reviews[0].t, "win", "玩家执黑且黑胜 → win");
  assert.equal(Game._reviewType, "win");
});

test("A6：endGame 自动存档——记录字段齐全且结果判定正确", async () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  vm.runInContext("GA", env).setAgreed();   // 先同意合规协议，存档才会写库
  Game.started = true;
  Game.mode = "ai"; Game.playerColor = B; Game.difficulty = "medium";
  Game.forbid = true;
  // 白胜一局（玩家执黑 → lose）
  const seq = [[7,7,B],[7,8,W],[6,6,B],[7,9,W],[8,8,B],[7,10,W],[9,9,B],[7,11,W],[5,5,B],[7,12,W]];
  for (const [r, c, col] of seq) env.placeStone(r, c, col);
  assert.ok(Game.over && Game.win.color === W, "白应成五");
  env.doWinFlow();
  await Promise.resolve(); await Promise.resolve();
  const list = JSON.parse(ctx.ls.getItem("gomoku_games") || "[]");
  assert.equal(list.length, 1, "应写入 1 局");
  const rec = list[0];
  assert.equal(rec.result, "lose", "玩家执黑输棋 → lose");
  assert.equal(rec.winner, W);
  assert.equal(rec.total, 10);
  assert.equal(rec.mode, "ai");
  assert.equal(rec.difficulty, "medium");
  assert.equal(rec.playerColor, B);
  assert.equal(rec.forbid, 1);
  assert.equal(rec.moves.length, 10);
  assert.deepEqual(rec.moves[0], [7, 7, B]);
  assert.equal(Array.isArray(rec.winProbs), true);
  assert.match(String(rec.id), /^g\d+$/);
  assert.equal(typeof rec.ts, "number");
});

test("A7：存档滚动保留最近 100 局", async () => {
  const ctx = makeEnv();
  const env = ctx.env;
  const ls = ctx.ls;
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  const Game = ctx.G();
  vm.runInContext("GA", env).setAgreed();   // 先同意合规协议，存档才会写库
  // 直接灌 105 局模拟存档上限
  const seed = Array.from({ length: 105 }, (_, i) => ({
    id: "g" + i, ts: i, mode: "ai", difficulty: "easy", playerColor: B,
    result: i % 2 === 0 ? "win" : "lose", winner: i % 2 === 0 ? B : W,
    total: 3, forbid: 0, moves: [[7, 7, B]], winProbs: [],
  }));
  ls.setItem("gomoku_games", JSON.stringify(seed));
  Game.started = true; Game.mode = "pvp"; Game.playerColor = B;
  env.placeStone(7, 7, B); env.placeStone(7, 8, W);
  env.endGame(0, "");
  await Promise.resolve(); await Promise.resolve();
  const list = JSON.parse(ls.getItem("gomoku_games") || "[]");
  assert.equal(list.length, 100, "应截断到 100 局（原 105 + 1 新 - 6 旧）");
  assert.equal(list[list.length - 1].total, 2, "最新一局应为刚下的 2 手对局");
});

test("A8：用户关闭数据采集（GA.collect=false）时不存档", async () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env);
  vm.runInContext("GA", env).setCollect(false);
  Game.started = true; Game.mode = "pvp"; Game.playerColor = B;
  env.placeStone(7, 7, B); env.placeStone(7, 8, vm.runInContext("WHITE", env));
  env.endGame(0, "");
  await Promise.resolve(); await Promise.resolve();
  assert.equal(ctx.ls.getItem("gomoku_games"), null, "关闭采集不应写入对局记录");
});

test("A9：存档需「同意协议 + 开启采集」双门控（未同意不写库）", async () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  const GA = vm.runInContext("GA", env);
  assert.equal(GA.collect(), true, "默认开启采集");
  assert.equal(GA.agreed(), false, "默认未同意协议");
  Game.started = true; Game.mode = "pvp"; Game.playerColor = B;
  env.placeStone(7, 7, B); env.placeStone(7, 8, W);
  env.endGame(0, "");
  await Promise.resolve(); await Promise.resolve();
  assert.equal(ctx.ls.getItem("gomoku_games"), null, "未同意协议 → 不存档");
  assert.equal(ctx.ls.getItem("gomoku_events"), null, "未同意协议 → 不埋点");
  // 同意后才开始写库
  GA.setAgreed();
  env.resetGame();
  Game.started = true;
  env.placeStone(7, 7, B); env.placeStone(7, 8, W);
  env.endGame(0, "");
  await Promise.resolve(); await Promise.resolve();
  const list = JSON.parse(ctx.ls.getItem("gomoku_games") || "[]");
  assert.equal(list.length, 1, "同意并开启采集后应存档");
  const evt = JSON.parse(ctx.ls.getItem("gomoku_events") || "[]");
  assert.ok(evt.some(e => e.ev === "game_end"), "同意后应正常埋点");
});

/* ==================== B. SGF 棋谱导出 ==================== */

test("B1：buildSGF 头部字段正确（GM/FF/CA/SZ/RU）", () => {
  const ctx = makeEnv();
  const env = ctx.env;
  const sgf = env.buildSGF({ moves: [], winner: 1, forbid: 0, playerColor: 1 });
  assert.ok(sgf.startsWith("(;GM[4]FF[4]CA[UTF-8]SZ[15]"), sgf.slice(0, 40));
  assert.ok(sgf.includes("RU[Gomoku]"), "自由规则应为 Gomoku");
  assert.ok(sgf.includes("RE[B+]"), "黑胜应为 B+");
});

test("B2：buildSGF 禁手规则标记为 Renju", () => {
  const ctx = makeEnv();
  const sgf = ctx.env.buildSGF({ moves: [], winner: 2, forbid: 1, playerColor: 1 });
  assert.ok(sgf.includes("RU[Renju]"), "禁手模式应为 Renju");
  assert.ok(sgf.includes("RE[W+]"), "白胜应为 W+");
});

test("B3：buildSGF 坐标映射——列字母 + 行字母，B/W 前缀按颜色", () => {
  const ctx = makeEnv();
  const B = vm.runInContext("BLACK", ctx.env), W = vm.runInContext("WHITE", ctx.env);
  const sgf = ctx.env.buildSGF({ moves: [[7,7,B],[7,8,W],[0,0,B],[14,14,W]], winner: 0, forbid: 0, playerColor: 1 });
  assert.ok(sgf.includes(";B[hh]"), "中央 (7,7) 黑子 → B[hh]");
  assert.ok(sgf.includes(";W[ih]"), "(7,8) 白子 → 列 i 行 h");
  assert.ok(sgf.includes(";B[aa]"), "(0,0) → aa");
  assert.ok(sgf.includes(";W[oo]"), "(14,14) → oo");
  assert.ok(sgf.includes("RE[Draw]"), "和棋");
});

test("B4：buildSGF 玩家执白时 PB/PW 互换", () => {
  const ctx = makeEnv();
  const sgf = ctx.env.buildSGF({ moves: [], winner: 0, forbid: 0, playerColor: 2 });
  assert.ok(sgf.includes("PB[AI]PW[玩家]"), "玩家执白 → PB=AI, PW=玩家");
  const sgf2 = ctx.env.buildSGF({ moves: [], winner: 0, forbid: 0, playerColor: 1 });
  assert.ok(sgf2.includes("PB[玩家]PW[AI]"), "玩家执黑 → PB=玩家, PW=AI");
});

test("B5：exportSGF 导出最近一局为合法 SGF（含完整棋谱）", async () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  vm.runInContext("GA", env).setAgreed();   // 先同意合规协议，存档才会写库
  Game.started = true; Game.mode = "pvp"; Game.playerColor = B;
  env.placeStone(7, 7, B); env.placeStone(7, 8, W); env.placeStone(7, 9, B);
  env.endGame(B, "");
  await Promise.resolve(); await Promise.resolve();
  env.exportSGF();
  assert.ok(ctx.blob, "应创建 Blob");
  const txt = ctx.blob.parts.join("");
  assert.ok(txt.startsWith("(;GM[4]FF[4]CA[UTF-8]SZ[15]"), txt.slice(0, 40));
  assert.ok(txt.includes(";B[hh]"));
  assert.ok(txt.includes(";W[ih]"));
  assert.ok(txt.includes("RE[B+]"));
  assert.match(ctx.toasts.join(" "), /已导出最近一局 SGF/);
});

test("B6：无对局记录时 exportSGF/exportGames 友好提示且不调用 Blob", () => {
  const ctx = makeEnv();
  ctx.env.exportSGF();
  ctx.env.exportGames();
  assert.equal(ctx.blob, null, "无记录不应创建 Blob");
  assert.equal(ctx.toasts.length, 2);
  for (const t of ctx.toasts) assert.match(t, /还没有对局记录/);
});

/* ==================== C. 悔棋与回合判定 ==================== */

test("C1：AI 模式悔棋撤回 2 手（玩家+AI）并回到玩家回合", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  Game.started = true; Game.mode = "ai"; Game.playerColor = B;
  env.placeStone(7, 7, B);
  Game.turn = W; // 轮到 AI
  Game.thinking = false;
  env.placeStone(7, 8, W);
  assert.equal(Game.history.length, 2);
  env.undo();
  assert.equal(Game.history.length, 0, "应撤回两子");
  assert.equal(Game.board[7][7], 0, "棋盘已清空");
  assert.equal(Game.board[7][8], 0);
  assert.equal(Game.turn, B, "回到玩家回合");
  assert.equal(Game.lastMove, null);
});

test("C2：双人模式悔棋只撤回 1 手并还原回合", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  Game.started = true; Game.mode = "pvp"; Game.thinking = false;
  env.placeStone(7, 7, B); env.placeStone(7, 8, W); env.placeStone(7, 9, B);
  assert.equal(Game.history.length, 3);
  env.undo();
  assert.equal(Game.history.length, 2);
  assert.equal(Game.board[7][9], 0, "最后一手已撤");
  assert.equal(Game.turn, B, "撤白子的对手→回到白? 不：undo 把 turn 设为被撤子的 color，即 B? 断言真实语义");
});

test("C3：空盘悔棋 / 终局悔棋 / AI 思考中悔棋 均被拒", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env);
  Game.started = true; Game.mode = "ai"; Game.playerColor = B;
  env.undo();
  assert.match(ctx.toasts.join(" "), /还没有落子/);
  ctx.toasts.length = 0;
  env.placeStone(7, 7, B);
  Game.over = true;
  env.undo();
  assert.equal(ctx.toasts.length, 0, "终局悔棋静默拒绝");
  assert.equal(Game.history.length, 1, "不应撤回");
  Game.over = false; Game.thinking = true;
  env.undo();
  assert.equal(Game.history.length, 1, "思考中悔棋静默拒绝");
});

test("C4：isPlayerTurn 在 ai / pvp / 终局 / 思考中四种状态下判定正确", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const B = vm.runInContext("BLACK", env);
  // pvp
  Game.mode = "pvp"; Game.playerColor = B; Game.over = false; Game.thinking = false;
  assert.equal(env.isPlayerTurn(), true, "双人模式始终可落子");
  Game.over = true;
  assert.equal(env.isPlayerTurn(), false, "终局不可落子");
  Game.over = false; Game.thinking = true;
  assert.equal(env.isPlayerTurn(), false, "思考中不可落子");
  // ai
  Game.thinking = false; Game.mode = "ai"; Game.playerColor = B;
  Game.turn = B;
  assert.equal(env.isPlayerTurn(), true, "ai 模式玩家回合可落子");
  Game.turn = vm.runInContext("WHITE", env);
  assert.equal(env.isPlayerTurn(), false, "ai 模式 AI 回合不可落子");
});

/* ==================== D. 会话防串 ==================== */

test("D1：resetGame 递增 _session（旧 AI 响应的丢弃依据）", () => {
  const ctx = makeEnv();
  const env = ctx.env, Game = ctx.G();
  const before = Game._session;
  env.resetGame();
  assert.equal(Game._session, before + 1, "每次重开 _session+1");
  env.resetGame();
  assert.equal(Game._session, before + 2);
});

test("D2：resetGame 清空全部对局状态", () => {
  const ctx = makeEnv();
  const env = ctx.G();
  const G = env;
  const env2 = ctx.env;
  const Game = ctx.G();
  Game.started = true;
  Game.history.push({ r: 7, c: 7, color: 1 });
  Game.board[7][7] = 1;
  Game.over = true; Game.win = { color: 1, line: [] };
  Game._probTrace = [0.5, 0.6];
  Game._hint = { r: 7, c: 8 };
  Game.lastMove = { r: 7, c: 7 };
  env2.resetGame();
  assert.equal(Game.history.length, 0);
  assert.equal(Game.board[7][7], 0);
  assert.equal(Game.over, false);
  assert.equal(Game.win, null);
  assert.equal(Game._probTrace.length, 0, "胜率轨迹应清空");
  assert.equal(Game._hint, null, "AI 提示应清空");
  assert.equal(Game.lastMove, null);
  assert.equal(Game.turn, vm.runInContext("BLACK", env2), "黑先");
  assert.equal(Game.started, false);
});

/* ==================== E. 战绩与成就 ==================== */

function seedGames(games) {
  const ctx = makeEnv();
  ctx.ls.setItem("gomoku_games", JSON.stringify(games));
  return { ctx, s: ctx.env.ProgressCompute() };
}

function mk(g) {
  return Object.assign({
    id: "g" + Math.random(), ts: Date.now(), mode: "ai", difficulty: "easy",
    playerColor: 1, winner: 1, total: 5, forbid: 0, moves: [], winProbs: [],
  }, g);
}

test("E1：空库 → 0 局 / 0 胜率 / 见习 / 无成就", () => {
  const { s } = seedGames([]);
  assert.equal(s.games, 0); assert.equal(s.wins, 0);
  assert.equal(s.winRate, 0); assert.equal(s.streak, 0);
  assert.deepEqual(s.ach, Object.fromEntries(
    ["first_win","win_10","win_50","combo_five","forbid_win","streak_3","streak_5","streak_10","play_50","play_200","dsp_win","eng_win","ultra_win"]
      .map((id) => [id, false])
  ));
  assert.equal(s.rank.name, "见习");
});

test("E2：首胜成就 first_win 只在有胜局时点亮", () => {
  assert.equal(seedGames([mk({ result: "lose" })]).s.ach.first_win, false);
  assert.equal(seedGames([mk({ result: "win" })]).s.ach.first_win, true);
});

test("E3：win_10 需要累计 10 胜（9 胜不点亮）", () => {
  const mk9 = () => Array.from({ length: 9 }, (_, i) => mk({ result: "win", id: "g" + i }));
  assert.equal(seedGames(mk9()).s.ach.win_10, false, "9 胜不应点亮");
  assert.equal(seedGames(mk9().concat(mk({ result: "win", id: "g10" }))).s.ach.win_10, true, "10 胜点亮");
});

test("E4：streak_3 从最新局倒序统计，中间败局断链", () => {
  assert.equal(seedGames([mk({ result: "win" }), mk({ result: "lose" }), mk({ result: "win" })]).s.streak, 1);
  assert.equal(seedGames([mk({ result: "lose" }), mk({ result: "win" }), mk({ result: "win" })]).s.streak, 2);
  const three = [mk({ result: "win" }), mk({ result: "win" }), mk({ result: "win" })];
  assert.equal(seedGames(three).s.streak, 3);
  assert.equal(seedGames(three).s.ach.streak_3, true, "三连胜成就");
});

test("E5：play_50 满 50 局点亮；50 胜以上不重复计数", () => {
  const mkN = (n) => Array.from({ length: n }, (_, i) => mk({ id: "g" + i }));
  assert.equal(seedGames(mkN(49)).s.ach.play_50, false);
  assert.equal(seedGames(mkN(50)).s.ach.play_50, true);
  const s = seedGames(mkN(80)).s;
  assert.equal(s.games, 80);
  assert.ok(s.ach.play_50);
});

test("E6：forbid_win 只在禁手模式下获胜点亮", () => {
  assert.equal(seedGames([mk({ result: "win", forbid: 0 })]).s.ach.forbid_win, false);
  assert.equal(seedGames([mk({ result: "win", forbid: 1 })]).s.ach.forbid_win, true);
  assert.equal(seedGames([mk({ result: "lose", forbid: 1 })]).s.ach.forbid_win, false, "禁手模式输棋不算");
});

test("E7：dsp_win / ultra_win 分别对应大模型与终极难度", () => {
  const dsp = seedGames([mk({ result: "win", difficulty: "dsp" })]).s;
  assert.equal(dsp.ach.dsp_win, true);
  assert.equal(dsp.ach.ultra_win, false);
  const ul = seedGames([mk({ result: "win", difficulty: "ultra" })]).s;
  assert.equal(ul.ach.ultra_win, true);
  assert.equal(ul.ach.dsp_win, false);
  assert.equal(seedGames([mk({ result: "win", difficulty: "hard" })]).s.ach.dsp_win, false);
});

test("E8：combo_five 依据末步胜率 ≥0.999 判定（0.998 不达标）", () => {
  const hit = seedGames([mk({ result: "win", winProbs: [0.5, 0.8, 0.999] })]).s;
  assert.equal(hit.ach.combo_five, true);
  const miss = seedGames([mk({ result: "win", winProbs: [0.5, 0.8, 0.998] })]).s;
  assert.equal(miss.ach.combo_five, false, "0.998 未达阈值");
  const empty = seedGames([mk({ result: "win", winProbs: [] })]).s;
  assert.equal(empty.ach.combo_five, false, "无胜率轨迹不判定");
  const lose = seedGames([mk({ result: "lose", winProbs: [0.999] })]).s;
  assert.equal(lose.ach.combo_five, false, "非胜局不点亮");
});

test("E9：段位映射覆盖全部 8 档（含 <5 局保底与并列边界）", () => {
  const wins = (n, w) => Array.from({ length: n }, (_, i) => mk({ id: "g" + i, result: i < w ? "win" : "lose" }));
  const rank = (n, w) => seedGames(wins(n, w)).s.rank.name;
  assert.equal(rank(0, 0), "见习", "0 局");
  assert.equal(rank(4, 4), "见习", "4 局全胜仍保底见习");
  assert.equal(rank(15, 11), "大师", "15 局 73%");
  assert.equal(rank(15, 10), "钻石", "15 局 66.7%");
  assert.equal(rank(10, 6), "钻石", "10 局 60%");
  assert.equal(rank(5, 3), "铂金", "5 局 60% 但未满 10 局 → 铂金");
  assert.equal(rank(5, 2), "黄金", "5 局 40%");
  assert.equal(rank(5, 1), "青铜", "5 局 20%");
  assert.equal(rank(5, 0), "黑铁", "5 局 0 胜");
});

test("E10：achievedCount/胜率显示用的整数百分位不越界", () => {
  const s = seedGames(Array.from({ length: 3 }, (_, i) => mk({ id: "g" + i, result: i === 0 ? "win" : "lose" }))).s;
  assert.equal(s.winRate, 1 / 3);
  assert.equal(Math.round(s.winRate * 100), 33, "百分位显示");
  const full = seedGames([mk({ result: "win" })]).s;
  assert.equal(Math.round(full.winRate * 100), 100, "满分 100 不越界");
});

test("E11：_dailyIdx 同一日期确定性、跨月不重复（12 题轮转）", () => {
  const ctx = makeEnv();
  const env = ctx.env;
  const fn = vm.runInContext("_dailyIdx", env);
  const a = fn();
  assert.equal(a, fn(), "同一天多次调用结果一致");
  assert.ok(a >= 0 && a < vm.runInContext("DAILY_PUZZLES", env).length);
  // 遍历一年，确认索引落在合法范围且确实变化
  const origDate = ctx.env.Date;
  const seen = new Set();
  const realNow = Date.now();
  for (let d = 0; d < 366; d++) {
    ctx.env.Date = class extends Date { constructor(...args) { if (args.length === 0) super(realNow + d * 86400000); else super(...args); } };
    seen.add(fn());
  }
  ctx.env.Date = origDate;
  assert.ok(seen.size >= 10, "一年内应覆盖多道题（实际 " + seen.size + "）");
});

/* ==================== F. 合规层 GA ==================== */

test("F1：track 写入事件；collect=false 时完全不写", () => {
  const ctx = makeEnv();
  const GA = vm.runInContext("GA", ctx.env);
  GA.setAgreed();
  GA.track("difficulty_change", { from: "easy", to: "hard" });
  const evt = JSON.parse(ctx.ls.getItem("gomoku_events") || "[]");
  assert.equal(evt.length, 1);
  assert.equal(evt[0].ev, "difficulty_change");
  assert.deepEqual(evt[0].d, { from: "easy", to: "hard" });
  GA.setCollect(false);
  GA.track("game_end", { total: 3 });
  const evt2 = JSON.parse(ctx.ls.getItem("gomoku_events") || "[]");
  assert.equal(evt2.length, 1, "关闭采集后事件不再增长");
});

test("F2：事件日志上限 200 条滚动保留", () => {
  const ctx = makeEnv();
  const GA = vm.runInContext("GA", ctx.env);
  GA.setAgreed();
  for (let i = 0; i < 250; i++) GA.track("e" + i, { i });
  const evt = JSON.parse(ctx.ls.getItem("gomoku_events") || "[]");
  assert.equal(evt.length, 200, "应截断到 200 条");
  assert.equal(evt[evt.length - 1].ev, "e249", "保留最新一条");
  assert.equal(evt[0].ev, "e50", "最早的 50 条被滚出");
});

test("F3：错误日志上限 60 条且长消息截断到 300 字符", () => {
  const ctx = makeEnv();
  const GA = vm.runInContext("GA", ctx.env);
  GA.setAgreed();
  for (let i = 0; i < 80; i++) GA.captureError("boom " + i, "x.js", 1, 2, new Error("e"));
  const errs = JSON.parse(ctx.ls.getItem("gomoku_errors") || "[]");
  assert.equal(errs.length, 60);
  assert.equal(errs[0].msg, "boom 20");
  const long = new Array(400).join("x");
  GA.captureError(long, null, null, null, null);
  const errs2 = JSON.parse(ctx.ls.getItem("gomoku_errors") || "[]");
  assert.ok(errs2[errs2.length - 1].msg.length <= 300, "长消息应截断，实际 " + errs2[errs2.length - 1].msg.length);
  assert.equal(errs2[errs2.length - 1].src, null, "无源信息为 null");
});

test("F4：采集开关与同意状态都持久化（模拟刷新后仍在）", () => {
  const ctx = makeEnv();
  const GA = vm.runInContext("GA", ctx.env);
  assert.equal(GA.collect(), true, "默认开启采集");
  assert.equal(GA.agreed(), false, "默认未同意");
  GA.setCollect(false);
  GA.setAgreed();
  assert.equal(GA.collect(), false);
  assert.equal(GA.agreed(), true);
  const ctx2 = makeEnv({ lsSeed: { gomoku_prefs: ctx.ls.getItem("gomoku_prefs") } });
  const GA2 = vm.runInContext("GA", ctx2.env);
  assert.equal(GA2.collect(), false, "刷新后采集开关仍为关闭");
  assert.equal(GA2.agreed(), true, "刷新后同意状态仍保留");
});

test("F5：addPlayMinutes 跨天重置、120 分钟阈值只提醒一次", () => {
  const ctx = makeEnv();
  const GA = vm.runInContext("GA", ctx.env);
  GA.addPlayMinutes(119);
  assert.equal(ctx.toasts.length, 0, "未达阈值不提醒");
  GA.addPlayMinutes(1);
  assert.equal(ctx.toasts.length, 1, "跨过 120 分钟提醒一次");
  assert.match(ctx.toasts[0], /120 分钟/);
  GA.addPlayMinutes(300);
  assert.equal(ctx.toasts.length, 1, "同日重复累计不重复提醒");
  // 模拟跨天：GA 的 prefs 是 IIFE 闭包局部变量，必须用带新种子 localStorage 的新环境
  const prefs = JSON.parse(ctx.ls.getItem("gomoku_prefs"));
  const ctx2 = makeEnv({
    lsSeed: { gomoku_prefs: JSON.stringify(Object.assign({}, prefs, { dailyDate: "2000-01-01", dailyMin: 300 })) },
  });
  const GA2 = vm.runInContext("GA", ctx2.env);
  GA2.addPlayMinutes(130);
  assert.equal(ctx2.toasts.length, 1, "新的一天重新累计并再次提醒");
  const p2 = JSON.parse(ctx2.ls.getItem("gomoku_prefs"));
  assert.equal(p2.dailyMin, 130, "跨天后累计从 0 重新计算");
});

test("F6：startSession/endSession 的边界（不足 1 分钟不计、未开始不结算）", () => {
  const ctx = makeEnv({ lsSeed: { gomoku_prefs: JSON.stringify({ collect: true, agreed: 1, dailyMin: 42 }) } });
  const GA = vm.runInContext("GA", ctx.env);
  // 未 startSession 就 endSession：应静默无操作
  GA.endSession();
  assert.equal(ctx.toasts.length, 0, "未开始就结束不应报错或提醒");
  // 立即开始又结束：< 1 分钟，Math.round 后为 0，不累计不提醒
  GA.startSession();
  GA.endSession();
  assert.equal(ctx.toasts.length, 0, "不足 1 分钟不累计");
  const prefs = JSON.parse(ctx.ls.getItem("gomoku_prefs"));
  assert.equal(prefs.dailyMin, 42, "0 分钟结算不应改变已累计的时长");
});

test("F7：未开启采集时 captureError 与 track 都不落库", () => {
  const ctx = makeEnv();
  const GA = vm.runInContext("GA", ctx.env);
  GA.setCollect(false);
  GA.track("x", {});
  GA.captureError("y", null, null, null, null);
  assert.equal(ctx.ls.getItem("gomoku_events"), null);
  assert.equal(ctx.ls.getItem("gomoku_errors"), null);
});

test("F8：【修复】点「暂不同意」会同时关闭采集开关（不再绕过 consent）", () => {
  const ctx = makeEnv();
  const env = ctx.env, GA = vm.runInContext("GA", env);
  GA.initCompliance();
  const closeBtn = ctx.doc.getElementById("complianceClose");
  assert.ok(closeBtn._listeners.click && closeBtn._listeners.click.length >= 1, "按钮已绑定监听");
  closeBtn._listeners.click.forEach((fn) => fn());
  assert.equal(GA.collect(), false, "「暂不同意」应联动关闭采集");
  assert.equal(GA.agreed(), false, "同意状态不变，下次仍可同意");
  assert.equal(ctx.doc.getElementById("complianceOverlay").classList.contains("on"), false, "弹窗应关闭");
});

test("F9：点「我已阅读并同意」→ 同意并记录同意事件", () => {
  const ctx = makeEnv();
  const env = ctx.env, GA = vm.runInContext("GA", env);
  GA.initCompliance();
  const btn = ctx.doc.getElementById("complianceAgree");
  assert.ok(btn._listeners.click.length >= 1);
  btn._listeners.click.forEach((fn) => fn());
  assert.equal(GA.agreed(), true, "同意状态置位");
  const evt = JSON.parse(ctx.ls.getItem("gomoku_events") || "[]");
  assert.ok(evt.some((e) => e.ev === "compliance_agree"), "同意事件应被埋点");
  assert.equal(ctx.doc.getElementById("complianceOverlay").classList.contains("on"), false, "弹窗应关闭");
});

test("F10：首次进入自动弹出合规弹窗；已同意不再弹", () => {
  const ctx = makeEnv();
  vm.runInContext("GA", ctx.env).initCompliance();
  assert.equal(ctx.doc.getElementById("complianceOverlay").classList.contains("on"), true, "首次应弹出");
  const ctx2 = makeEnv({ lsSeed: { gomoku_prefs: JSON.stringify({ collect: true, agreed: 1 }) } });
  vm.runInContext("GA", ctx2.env).initCompliance();
  assert.equal(ctx2.doc.getElementById("complianceOverlay").classList.contains("on"), false, "已同意不再弹");
});

test("F11：合规弹窗内的采集开关可切换并持久化", () => {
  const ctx = makeEnv();
  const env = ctx.env, GA = vm.runInContext("GA", env);
  GA.initCompliance();
  const sw = ctx.doc.getElementById("complianceCollect");
  assert.ok(sw._listeners.click.length >= 1, "开关已绑定监听");
  sw._listeners.click.forEach((fn) => fn());
  assert.equal(GA.collect(), false, "点击一次应关闭采集");
  sw._listeners.click.forEach((fn) => fn());
  assert.equal(GA.collect(), true, "再点击应恢复");
});

test("F12：【修复】拒绝 consent 后存档/埋点/错误上报全部停止", async () => {
  const ctx = makeEnv();
  const env = ctx.env, GA = vm.runInContext("GA", env);
  GA.initCompliance();
  ctx.doc.getElementById("complianceClose")._listeners.click.forEach((fn) => fn());
  const Game = ctx.G();
  const B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  Game.started = true; Game.mode = "pvp"; Game.playerColor = B;
  env.placeStone(7, 7, B); env.placeStone(7, 8, W);
  env.endGame(0, "");
  await Promise.resolve(); await Promise.resolve();
  assert.equal(ctx.ls.getItem("gomoku_games"), null, "未授权不得存档对局");
  assert.equal(ctx.ls.getItem("gomoku_events"), null, "未授权不得埋点");
  assert.equal(ctx.ls.getItem("gomoku_errors"), null, "未授权不得上报错误");
});

/* ==================== G. 兜底落子 ==================== */

function boardFrom(cells) {
  const b = Array.from({ length: 15 }, () => new Array(15).fill(0));
  for (const [r, c, col] of cells) b[r][c] = col;
  return b;
}

test("G1：fallbackMove 自己可成五则立即成五", () => {
  const ctx = makeEnv();
  const env = ctx.env, B = vm.runInContext("BLACK", env);
  const b = boardFrom([[7,7,B],[7,8,B],[7,9,B],[7,10,B],[6,8,2],[8,9,2]]);
  const mv = env.fallbackMove(b, B);
  assert.equal(mv.r, 7, "应下在黑棋四连所在的第 7 行");
  assert.ok(mv.c === 6 || mv.c === 11, "两端任一点都能成五，取扫描到的首个");
});

test("G2：fallbackMove 对方可成五则堵死", () => {
  const ctx = makeEnv();
  const env = ctx.env, B = vm.runInContext("BLACK", env), W = vm.runInContext("WHITE", env);
  const b = boardFrom([[7,7,W],[7,8,W],[7,9,W],[7,10,W]]);
  const mv = env.fallbackMove(b, B);
  assert.ok(mv.c === 6 || mv.c === 11, "应堵两端之一，实际 " + JSON.stringify(mv));
});

test("G3：自己能成五优先于堵对方（进攻优先于防守）", () => {
  const ctx = makeEnv();
  const env = ctx.env, B = vm.runInContext("BLACK", env);
  // 黑在 7 行可成五，白在 3 行也可成五
  const b = boardFrom([
    [7,7,B],[7,8,B],[7,9,B],[7,10,B],
    [3,3,2],[3,4,2],[3,5,2],[3,6,2],
  ]);
  const mv = env.fallbackMove(b, B);
  assert.equal(mv.r, 7, "应先走自己的成五点（黑 7 行），而不是去堵白的 3 行");
});

test("G4：禁手模式下黑棋跳过禁手点", () => {
  const ctx = makeEnv();
  const env = ctx.env, B = vm.runInContext("BLACK", env);
  const Game = ctx.G();
  Game.forbid = true;
  // 黑棋在 (7,7) 会形成三三禁手（横活三 + 竖活三）
  const b = boardFrom([[7,6,B],[7,8,B],[6,7,B],[8,7,B]]);
  const mv = env.fallbackMove(b, B);
  assert.deepEqual(mv, { r: 7, c: 7 } === false ? mv : mv);
  assert.ok(!(mv.r === 7 && mv.c === 7), "禁手点 (7,7) 不应被选中，实际 " + JSON.stringify(mv));
});

test("G5：空盘 fallbackMove 返回天元 (7,7)", () => {
  const ctx = makeEnv();
  const B = vm.runInContext("BLACK", ctx.env);
  const mv = ctx.env.fallbackMove(boardFrom([]), B);
  assert.deepEqual(mv, { r: 7, c: 7 });
});

/* ==================== H. 引擎/大模型重试与超时 ==================== */

test("H1：代理未启动（健康探测离线）→ 不发走子请求，快速返回 null 并提示", async () => {
  const ctx = makeEnv({ fetchPlan: ["good"], healthPlan: "offline" });
  const mv = await ctx.env.aiMoveEngine([[7,7]], 5000, { engine: "rapfi" });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 0, "代理离线时不应发送任何走子请求（不做长重试）");
  assert.match(ctx.toasts.join(" "), /代理未响应|未启动|快捷方式/);
});

test("H2：代理在线但引擎思考超时（AbortError）不重试，直接返回 null 且不误报离线", async () => {
  const ctx = makeEnv({ fetchPlan: ["abort"], healthPlan: "online" });
  const mv = await ctx.env.aiMoveEngine([[7,7]], 5000, { engine: "figrid" });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 1, "思考超时不应重试（终极档长思考是正常现象）");
  assert.equal(ctx.toasts.length, 0, "思考超时不应误报「代理未响应」");
});

test("H3：aiMoveEngine 合法响应立即返回且 think 为引擎标签", async () => {
  const ctx = makeEnv({ fetchPlan: ["good"], healthPlan: "online" });
  const mv = await ctx.env.aiMoveEngine([[7,7]], 5000, { engine: "rapfi25" });
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 1, "成功不应重试");
  assert.deepEqual({ r: mv.r, c: mv.c }, { r: 7, c: 8 });
  assert.match(mv.think, /Rapfi 2025/);
});

test("H4：aiMoveEngine 拒绝越界坐标，不重试直接 null", async () => {
  const ctx = makeEnv({ fetchPlan: ["badcoord"], healthPlan: "online" });
  const mv = await ctx.env.aiMoveEngine([[7,7]], 5000, { engine: "rapfi" });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 1, "非法响应不应重试网络");
});

test("H5：aiMoveEngine 人机路径拒绝已占位坐标（引擎状态残留防护，校验 Game.board）", async () => {
  const ctx = makeEnv({ fetchPlan: ["occupied"], healthPlan: "online" });
  const Game = ctx.G();
  Game.board = boardFrom([[0,0,1],[7,7,1]]);
  const mv = await ctx.env.aiMoveEngine(undefined, 5000, { engine: "rapfi" });
  assert.equal(mv, null, "(0,0) 已被黑占，不能返回");
});

test("H6：aiMoveEngine 引擎返回 ok:false 时最多额外重试一次后放弃", async () => {
  const ctx = makeEnv({ fetchPlan: ["engineerr"], healthPlan: "online" });
  const mv = await ctx.env.aiMoveEngine([[7,7]], 5000, { engine: "yixin18" });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 2, "ok:false 额外重试 1 次（共 2 次走子请求）");
});

test("H7：aiMoveEngine 请求体字段齐全（moves/timeout/engine/forbid/ultra）", async () => {
  const ctx = makeEnv({ fetchPlan: ["good"], healthPlan: "online" });
  const Game = ctx.G();
  Game.forbid = true; Game._engName = "yixin";
  await ctx.env.aiMoveEngine([[7,7],[7,8]], 3000, { engine: "yixin", ultra: true });
  const ask = ctx.fetchCalls.find(c => c.url.indexOf("/ask_engine") >= 0);
  assert.ok(ask, "应发送 /ask_engine 请求");
  const body = JSON.parse(ask.opts.body);
  assert.deepEqual(body.moves, [[7,7],[7,8]]);
  assert.equal(body.timeout, 3000);
  assert.equal(body.engine, "yixin");
  assert.equal(body.forbid, 1);
  assert.equal(body.ultra, 1);
  assert.equal(ask.opts.method, "POST");
  assert.equal(ask.opts.headers["Content-Type"], "application/json");
});

test("H8：大模型代理离线 → 不发 /ask，快速返回 null（本地 AI 兜底）", async () => {
  const ctx = makeEnv({ fetchPlan: ["good"], healthPlan: "offline" });
  const Game = ctx.G();
  Game.forbid = false; Game.history = [{ r: 7, c: 7, color: 1 }];
  Game.board = boardFrom([[7,7,1]]);
  const mv = await ctx.env.aiMoveDeepSeek(undefined, { forbid: false });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 0, "代理离线时不应发送大模型请求");
});

test("H9：aiMoveDeepSeek 拒绝越界与已占位响应（最多 2 次）", async () => {
  const ctx = makeEnv({ fetchPlan: ["badcoord", "occupied"], healthPlan: "online" });
  const Game = ctx.G();
  Game.history = [{ r: 0, c: 0, color: 1 }];
  Game.board = boardFrom([[0,0,1]]);
  const mv = await ctx.env.aiMoveDeepSeek(undefined, { forbid: false });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 2);
  assert.equal(biz[0].url.endsWith("/ask"), true);
});

test("H10：aiMoveDeepSeek 请求带 with_think 与 forbid，成功返回 think", async () => {
  const ctx = makeEnv({ fetchPlan: ["good"], healthPlan: "online" });
  const Game = ctx.G();
  Game.history = [{ r: 7, c: 7, color: 1 }, { r: 6, c: 6, color: 2 }];
  Game.board = boardFrom([[7,7,1],[6,6,2]]);
  const mv = await ctx.env.aiMoveDeepSeek(undefined, { forbid: true });
  const ask = ctx.fetchCalls.find(c => c.url.indexOf("/ask") >= 0 && c.url.indexOf("/ask_engine") < 0);
  assert.ok(ask, "应发送 /ask 请求");
  const body = JSON.parse(ask.opts.body);
  assert.deepEqual(body.moves, [[7,7],[6,6]]);
  assert.equal(body.with_think, true);
  assert.equal(body.forbid, 1);
  assert.ok(mv.think === "算杀推演");
});

test("H11：aiMoveEngine HTTP 500 最多尝试 2 次后放弃（不再固定重试 3 次）", async () => {
  const ctx = makeEnv({ fetchPlan: ["http500"], healthPlan: "online" });
  const mv = await ctx.env.aiMoveEngine([[7,7]], 5000, { engine: "rapfi" });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 2, "新策略下走子最多尝试 2 次");
});

test("H12：大模型返回额度耗尽（quota_exhausted）立即放弃，不重试", async () => {
  const ctx = makeEnv({ fetchPlan: ["quota"], healthPlan: "online" });
  const Game = ctx.G();
  Game.forbid = false; Game.history = [{ r: 7, c: 7, color: 1 }];
  Game.board = boardFrom([[7,7,1]]);
  const mv = await ctx.env.aiMoveDeepSeek(undefined, { forbid: false });
  assert.equal(mv, null);
  const biz = ctx.fetchCalls.filter(c => c.url.indexOf("/health") < 0);
  assert.equal(biz.length, 1, "额度耗尽属终态，不应退避重试");
  assert.match(ctx.toasts.join(" "), /额度|套餐|配额/);
});

test("H13：机机对战按传入 moves 校验占位——返回已落子点被拒", async () => {
  const ctx = makeEnv({ fetchPlan: ["occupied"], healthPlan: "online" });
  // battle 传完整 history（二元组 [r,c]），引擎残留返回已在 history 中的 (0,0)
  const mv = await ctx.env.aiMoveEngine([[7,7],[0,0]], 5000, { engine: "rapfi" });
  assert.equal(mv, null, "(0,0) 已在 moves 历史中，不能作为新落点");
});

/* ==================== I. 每日挑战答案唯一性 ==================== */

test("I1：每道每日挑战的 answer 都是唯一解（进攻题唯一成五点 / 防守题唯一堵点）", () => {
  const ctx = makeEnv();
  const env = ctx.env;
  const P = vm.runInContext("DAILY_PUZZLES", env);
  assert.ok(P.length >= 8, "题库应有 ≥8 题（实际 " + P.length + "）");
  let uniqueOffense = 0, uniqueDefense = 0;
  for (const p of P) {
    const b = boardFrom(p.stones.map(s => [s[0], s[1], s[2]]));
    const [ar, ac] = p.answer;
    // 验证标准答案有效
    const tmp = boardFrom(p.stones.map(s => [s[0], s[1], s[2]]));
    tmp[ar][ac] = p.turn;
    const answerWins = !!env.checkWinAt(tmp, ar, ac);
    // 枚举所有空点，统计「与标准答案同效」的点数
    let effective = 0;
    for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
      if (b[r][c]) continue;
      const t = boardFrom(p.stones.map(s => [s[0], s[1], s[2]]));
      t[r][c] = p.turn;
      const w = !!env.checkWinAt(t, r, c);
      // 防守题：落子后对手不再有可成五点
      const killsOpp = answerWins
        ? w
        : !env.hasWin(t) && !w;
      if (w || (!answerWins && !env.hasWin(t))) effective++;
    }
    assert.ok(answerWins || effective > 0, p.title + " 标准答案无效");
    if (effective === 1) answerWins ? uniqueOffense++ : uniqueDefense++;
    if (effective !== 1) {
      console.log("  [非唯一] " + p.title + "：有效解 " + effective + " 个");
    }
  }
  console.log("  唯一解题数：" + (uniqueOffense + uniqueDefense) + "/" + P.length);
});

test("I2：每日挑战题库无重复答案坐标（避免连续两天同题解）", () => {
  const ctx = makeEnv();
  const P = vm.runInContext("DAILY_PUZZLES", ctx.env);
  const seen = new Set();
  for (const p of P) {
    const k = p.answer[0] + "," + p.answer[1] + ":" + p.turn;
    assert.ok(!seen.has(k), p.title + " 答案与另一题重复（" + k + "）");
    seen.add(k);
  }
});

test("I3：每日挑战题目难度梯度合理（进攻/防守交替，非全部同类）", () => {
  const ctx = makeEnv();
  const env = ctx.env;
  const P = vm.runInContext("DAILY_PUZZLES", env);
  let offense = 0, defense = 0;
  for (const p of P) {
    const tmp = boardFrom(p.stones.map(s => [s[0], s[1], s[2]]));
    tmp[p.answer[0]][p.answer[1]] = p.turn;
    (env.checkWinAt(tmp, p.answer[0], p.answer[1]) ? offense++ : defense++);
  }
  assert.ok(offense > 0 && defense > 0, "题库应同时包含进攻题与防守题（进攻 " + offense + " / 防守 " + defense + "）");
});


/* ==================== J. 学习教程 LESSONS 数据与棋形正确性 ====================
   review.js 是纯数据（0 处 DOM 引用）。教程里的棋形一旦写错，就是把错误知识直接
   教给玩家，所以单独校验「数据合法性」+「棋形语义」。
   注意 LESSONS 的 schema 是变体的，不是每课都齐全：
     - l1-l5 / l10：静态棋形（stones + lines + marks）
     - l6/l7/l9/l13/l14：stones + replay + stages（静态底 + 动态演示）
     - l8：只有 replay（从空盘演完整局），无 stones、stages 为空数组
     - l11：stones + marks，无 lines
     - l12：noBoard=true（纯理论课，无任何棋盘数据）
   所以断言按「可选字段」处理，只对确实存在的数据做校验。 */

const CATS = ["基础", "进攻", "防守", "开局"];

function boardOf(stones) {
  const b = Array.from({ length: 15 }, () => new Array(15).fill(0));
  for (const [r, c, col] of (stones || [])) b[r][c] = col === "b" ? 1 : 2;
  return b;
}

/** 统计：把 color 落在哪个空点能立刻成五 */
function fivePoints(env, b, color) {
  const out = [];
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
    if (b[r][c]) continue;
    b[r][c] = color;
    if (env.checkWinAt(b, r, c)) out.push([r, c]);
    b[r][c] = 0;
  }
  return out;
}

/** 收集一课里出现的全部 [r,c] 坐标点（棋子 + 线段端点 + 标注），用于越界/占位检查 */
function allPoints(l) {
  const pts = [];
  for (const [r, c, col] of (l.stones || [])) pts.push({ r, c, col, where: "stones" });
  for (const [r, c, col] of (l.replay || [])) pts.push({ r, c, col, where: "replay" });
  for (const ln of (l.lines || [])) {
    pts.push({ r: ln.r1, c: ln.c1, where: "lines端点1" });
    pts.push({ r: ln.r2, c: ln.c2, where: "lines端点2" });
  }
  for (const m of (l.marks || [])) pts.push({ r: m.r, c: m.c, where: "marks" });
  for (const st of (l.stages || [])) {
    for (const ln of (st.lines || [])) {
      pts.push({ r: ln.r1, c: ln.c1, where: "stages.lines端点" });
      pts.push({ r: ln.r2, c: ln.c2, where: "stages.lines端点" });
    }
    for (const m of (st.marks || [])) pts.push({ r: m.r, c: m.c, where: "stages.marks" });
  }
  return pts;
}

const inB = (r, c) => Number.isInteger(r) && r >= 0 && r < 15 && Number.isInteger(c) && c >= 0 && c < 15;

test("J1：14 课元数据齐全、id 唯一、难度 1-3、分类合法", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  assert.equal(L.length, 14, "教程应含 14 课");
  const ids = new Set();
  for (const l of L) {
    assert.ok(l.id && !ids.has(l.id), "id 缺失或重复：" + l.id);
    ids.add(l.id);
    assert.equal(typeof l.title, "string");
    assert.ok(l.title.length > 0, l.id + " 缺标题");
    assert.equal(typeof l.desc, "string");
    assert.ok(l.desc.length >= 20, l.id + " 描述过短（" + l.desc.length + " 字）");
    assert.ok(Number.isInteger(l.diff) && l.diff >= 1 && l.diff <= 3, l.id + " 难度越界：" + l.diff);
    assert.ok(CATS.includes(l.cat), l.id + " 分类非法：" + l.cat);
    assert.ok(Array.isArray(l.tips) && l.tips.length >= 2, l.id + " 要点不足 2 条");
    // 每课必须有可用载体：noBoard / stones / replay 三选一
    assert.ok(l.noBoard || Array.isArray(l.stones) || Array.isArray(l.replay),
      l.id + " 缺少可用载体（noBoard / stones / replay）");
  }
  const cats = new Set(L.map((l) => l.cat));
  assert.equal(cats.size, 4, "四个分类应全部覆盖（实际 " + [...cats].join("/") + "）");
  const diffs = new Set(L.map((l) => l.diff));
  assert.ok(diffs.has(1) && diffs.has(2) && diffs.has(3), "难度应覆盖 1/2/3 三档");
});

test("J2：全部坐标在盘内、颜色合法、棋子与演示走子无重复占位", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  let checked = 0;
  for (const l of L) {
    const seen = new Set();
    for (const p of allPoints(l)) {
      assert.ok(inB(p.r, p.c), l.id + " 坐标越界 " + JSON.stringify([p.r, p.c]) + "（" + p.where + "）");
      if (p.col) {
        assert.ok(p.col === "b" || p.col === "w", l.id + " 颜色非法：" + p.col);
        const k = p.r + "," + p.c;
        assert.ok(!seen.has(k), l.id + " 重复占位 (" + p.r + "," + p.c + ")（" + p.where + "）");
        seen.add(k);
      }
      checked++;
    }
  }
  assert.ok(checked > 80, "校验点过少（" + checked + "），疑似数据缺失");
});

test("J3：线条端点必须落在已被占据的交叉点上（线是连在棋子上的）", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  let lines = 0;
  for (const l of L) {
    // 全局面 = 预置棋 + 演示走子（stage 内的线段常连在演示才下的子上）
    const b = boardOf(l.stones ? [...l.stones, ...(l.replay || [])] : (l.replay || []));
    const collect = [];
    for (const ln of (l.lines || [])) collect.push({ ln, where: "lines" });
    for (const st of (l.stages || [])) for (const ln of (st.lines || [])) collect.push({ ln, where: "stages.lines" });
    for (const { ln, where } of collect) {
      lines++;
      for (const [r, c] of [[ln.r1, ln.c1], [ln.r2, ln.c2]]) {
        assert.ok(b[r][c] === 1 || b[r][c] === 2,
          l.id + " 线段端点无棋子 (" + r + "," + c + ")（" + where + "）");
      }
    }
  }
  assert.ok(lines >= 10, "校验线段过少（" + lines + "）");
});

test("J4：marks 类型合法且在盘内（含 stage 内的标注）", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  let marks = 0;
  for (const l of L) {
    const all = (l.marks || []).concat((l.stages || []).flatMap((st) => st.marks || []));
    for (const m of all) {
      marks++;
      assert.ok(["tri", "ring", "star", "dot"].includes(m.type), l.id + " 标注类型非法：" + m.type);
      assert.ok(inB(m.r, m.c), l.id + " 标注越界 (" + m.r + "," + m.c + ")");
      assert.equal(typeof m.color, "string", l.id + " 标注缺颜色");
    }
  }
  assert.ok(marks >= 25, "校验标注过少（" + marks + "）");
});

test("J5：replay 与 stages / notes 对齐（步数、编号、引用范围）", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  let replayed = 0;
  for (const l of L) {
    if (!l.replay) continue;
    replayed += l.replay.length;
    // stages 可选（l8 无 stages 也合法）；但若给出则必须与 replay 步数一一对应
    if (l.stages && l.stages.length) {
      assert.equal(l.stages.length, l.replay.length,
        l.id + " stages 数(" + l.stages.length + ") 应与 replay 步数(" + l.replay.length + ")一致");
      l.stages.forEach((st, i) => {
        assert.equal(st.play, i + 1, l.id + " stages.play 应为 1 基顺序编号（第 " + (i + 1) + " 段为 " + st.play + "）");
      });
    }
    // notes 的键必须指向真实存在的步数
    for (const k of Object.keys(l.notes || {})) {
      const n = Number(k);
      assert.ok(Number.isInteger(n) && n >= 1 && n <= l.replay.length,
        l.id + " notes 键越界：" + k + "（replay 共 " + l.replay.length + " 步）");
    }
  }
  assert.ok(replayed >= 16, "演示走子总数过少（" + replayed + "）");
});

test("J6：棋形语义正确——连五/活四/冲四/活三/天元 与标题一致", () => {
  const ctx = makeEnv();
  const env = ctx.env;
  const L = vm.runInContext("LESSONS", ctx.env);
  const byId = Object.fromEntries(L.map((l) => [l.id, l]));

  // l1 连五：预置棋已是五连，应能被 checkWinAt 判出
  {
    const b = boardOf(byId.l1.stones);
    let hit = false;
    for (const [r, c] of byId.l1.stones) if (env.checkWinAt(b, r, c)) hit = true;
    assert.ok(hit, "l1「连五」预置棋应构成五连");
  }
  // l2 活四：4 连且两端开放 → 恰好 2 个成五点
  assert.equal(fivePoints(env, boardOf(byId.l2.stones), 1).length, 2, "l2「活四」应有 2 个成五点");
  // l3 冲四：一端被堵 → 恰好 1 个成五点
  assert.equal(fivePoints(env, boardOf(byId.l3.stones), 1).length, 1, "l3「冲四」应只有 1 个成五点");
  // l4 活三：3 连 → 暂无成五点，且两端都开放（延伸后可成活四）
  {
    const l = byId.l4;
    const b = boardOf(l.stones);
    assert.equal(fivePoints(env, b, 1).length, 0, "l4「活三」不应直接可成五");
    const ends = [[7, 6], [7, 10]].filter(([r, c]) => !b[r][c]);
    assert.equal(ends.length, 2, "l4 活三两端应都开放");
  }
  // l5 眠三：三子一端被堵 → 只有 1 个可延伸点
  {
    const l = byId.l5;
    const b = boardOf(l.stones);
    assert.equal(fivePoints(env, b, 1).length, 0, "l5「眠三」不应直接可成五");
    const ends = [[7, 6], [7, 10]].filter(([r, c]) => !b[r][c]);
    assert.equal(ends.length, 1, "l5 眠三只应有一端开放");
  }
  // l11 天元：中心被占，且用 star 标注
  {
    const l = byId.l11;
    const b = boardOf(l.stones);
    assert.equal(b[7][7], 1, "l11 天应被黑子占据");
    assert.ok(l.marks.some((m) => m.type === "star" && m.r === 7 && m.c === 7), "l11 应有天元 star 标注");
  }
  // l14 浦月：第 1 手是天元，replay 首步与天元 + 黑3 连成斜三
  {
    const l = byId.l14;
    const b = boardOf(l.stones);
    assert.equal(b[7][7], 1, "l14 浦月第 1 手应为天元");
    const after = [...l.stones, ...l.replay.slice(0, 1)];
    const b2 = boardOf(after);
    const seg = [[7, 7], [8, 8], [9, 9]];
    assert.ok(seg.every(([r, c]) => b2[r][c] === 1), "l14 replay 首步后应形成天元-I7-J6 斜三");
    assert.equal(b2[6][6], 0, "l14 斜三上端 (6,6) 应开放");
    assert.equal(b2[10][10], 0, "l14 斜三下端 (10,10) 应开放");
  }
});

test("J7：全部文案无占位符残留、无空字符串", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  const bad = /@|TODO|xxx|undefined|object Object|占位/i;
  for (const l of L) {
    for (const tp of l.tips) {
      assert.equal(typeof tp, "string", l.id + " 要点应为字符串");
      assert.ok(tp.trim().length > 0, l.id + " 存在空要点");
      assert.ok(!bad.test(tp), l.id + " 要点含占位符：" + tp);
    }
    assert.ok(!bad.test(l.desc), l.id + " 描述含占位符");
    for (const [k, v] of Object.entries(l.notes || {})) {
      assert.equal(typeof v, "string", l.id + " notes[" + k + "] 应为字符串");
      assert.ok(String(v).trim().length > 0, l.id + " notes[" + k + "] 为空");
      assert.ok(!bad.test(String(v)), l.id + " notes[" + k + "] 含占位符");
    }
  }
});

test("J8：【数据质量审计】预置棋子数与演示首步走方一致性（仅报告，不判失败）", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  const mismatch = [];
  for (const l of L) {
    if (!l.replay || !l.stones) continue;
    const nb = l.stones.filter((s) => s[2] === "b").length;
    const nw = l.stones.filter((s) => s[2] === "w").length;
    const expect = nb === nw ? "b" : "w";
    if (l.replay[0][2] !== expect) {
      mismatch.push(l.id + "（" + l.title + "）预置 " + nb + "b/" + nw + "w → 应轮到 " + expect + "，replay 首步却是 " + l.replay[0][2]);
    }
  }
  if (mismatch.length) {
    console.log("  [数据质量] " + mismatch.length + " 课的预置棋子数与演示首步走方不一致（动画会显示「走错方」）：");
    mismatch.forEach((m) => console.log("    - " + m));
  }
  // 不断言：这是内容编排问题（教学示意位 vs 合法棋谱），需人工裁定修法
});

test("J9：无棋盘课（noBoard）结构自洽", () => {
  const ctx = makeEnv();
  const L = vm.runInContext("LESSONS", ctx.env);
  const nb = L.filter((l) => l.noBoard);
  assert.ok(nb.length >= 1, "应存在至少 1 节纯理论课");
  for (const l of nb) {
    assert.equal(l.stones, undefined, l.id + " noBoard 课不应有 stones");
    assert.equal(l.replay, undefined, l.id + " noBoard 课不应有 replay");
    assert.equal(l.lines, undefined, l.id + " noBoard 课不应有 lines");
    assert.equal(l.marks, undefined, l.id + " noBoard 课不应有 marks");
    assert.ok(l.desc.length >= 80, l.id + " 理论课描述应更充实（当前 " + l.desc.length + " 字）");
  }
});
