"use strict";
/**
 * srs.test.js — SRS 间隔重复调度（功能 2 · P0b）确定性单测
 *
 * 覆盖：
 *   1. 答对推进 1 → 3 → 7 天，stage 递增、ease 上调、due 前移
 *   2. 答错 / 看答案回到 1 天、stage 归零、ease 下调
 *   3. 到期队列按 due 升序、计数正确
 *   4. 旧错题 gomoku_puzzle_wrong（id 数组 / {id} 对象 / 脏数据）迁移幂等、不覆盖已有记录
 *   5. 自适应队列：到期优先 → 弱项标签 → 新题补齐，且不重复
 *   6. 掌握判定、损坏存储容错
 *
 * 用法：node --test tests/unit/srs.test.js
 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("vm");
const { loadEnv } = require("../helper");

function makeLS(seed) {
  const m = new Map();
  if (seed) for (const [k, v] of Object.entries(seed)) m.set(k, typeof v === "string" ? v : JSON.stringify(v));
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

function boot(seed, puzzles) {
  const ls = makeLS(seed);
  const env = loadEnv(["features/srs.js"], {
    localStorage: ls,
    console,
    Date,
    Math,
    JSON,
  });
  if (puzzles) env.PUZZLE_ALL = puzzles;
  env.__ls = ls;
  return env;
}
function pick(env, names) {
  vm.runInContext("globalThis.__p = {" + names.map((n) => n + ":" + n).join(",") + "};", env);
  return env.__p;
}
const DAY = 86400000;

test("答对：stage 1→2→3，间隔 1→3→7 天，ease 上调", () => {
  const env = boot();
  const p = pick(env, ["srsReview", "srsGet"]);
  let r = p.srsReview("p1", true, { kind: "puzzle", tier: 3, tags: ["vcf"] });
  assert.strictEqual(r.stage, 1);
  assert.strictEqual(r.interval, 1);
  assert.strictEqual(r.right, 1);
  assert.ok(r.due >= Date.now() + 1 * DAY - 5000);
  const e1 = r.ease;

  r = p.srsReview("p1", true);
  assert.strictEqual(r.stage, 2);
  assert.strictEqual(r.interval, 3);
  assert.ok(r.ease > e1, "答对应小幅上调 ease");

  r = p.srsReview("p1", true);
  assert.strictEqual(r.stage, 3);
  assert.strictEqual(r.interval, 7);
  assert.ok(r.due >= Date.now() + 7 * DAY - 5000);

  const got = p.srsGet("p1");
  assert.strictEqual(got.stage, 3);
  assert.deepStrictEqual(got.tags, ["vcf"], "归一化后标签保留");
});

test("答错：回到 1 天、stage 归零、ease 下调、wrong 累加", () => {
  const env = boot();
  const p = pick(env, ["srsReview"]);
  let r = p.srsReview("p2", true);
  r = p.srsReview("p2", true);
  const easeBefore = r.ease;
  r = p.srsReview("p2", false);
  assert.strictEqual(r.stage, 0);
  assert.strictEqual(r.interval, 1);
  assert.strictEqual(r.wrong, 1);
  assert.ok(r.ease < easeBefore);
  assert.ok(r.ease >= 1.3, "ease 不得低于下限");
  assert.ok(r.due <= Date.now() + 1 * DAY + 5000);
});

test("到期队列：按 due 升序，只收集已到期项", () => {
  const env = boot();
  const p = pick(env, ["srsReview", "srsDueList", "srsDueCount"]);
  // 人造三条：两条已到期（不同 due），一条未来
  const now = Date.now();
  env.__ls.setItem("gomoku_srs", JSON.stringify({
    a: { id: "a", stage: 0, interval: 1, due: now - 3 * DAY, last: 0 },
    b: { id: "b", stage: 1, interval: 1, due: now - 1 * DAY, last: 0 },
    c: { id: "c", stage: 2, interval: 3, due: now + 2 * DAY, last: 0 },
  }));
  const due = p.srsDueList();
  // 数组来自 vm 沙箱（跨 realm），比较内容而非引用
  assert.strictEqual(due.map((x) => x.id).join(","), "a,b");
  assert.strictEqual(p.srsDueCount(), 2);
  assert.strictEqual(p.srsDueList(1).length, 1);
});

test("旧错题迁移：id 数组 / {id} 对象 / 脏数据，幂等且不覆盖已有", () => {
  const env = boot({
    gomoku_puzzle_wrong: ["p1", { id: "p2" }, null, ""],
    gomoku_srs: { p3: { id: "p3", stage: 4, interval: 7, ease: 2.5, due: 1, last: 5, right: 4, wrong: 0 } },
  });
  const p = pick(env, ["srsGet", "srsMigrateLegacy"]);
  const a = p.srsGet("p1"), b = p.srsGet("p2"), c = p.srsGet("p3");
  assert.ok(a && a.stage === 0 && a.wrong === 1, "旧错题应转成 stage=0 且记一次错");
  assert.ok(b && b.kind === "puzzle");
  assert.strictEqual(c.stage, 4, "已有记录不得被迁移重置");
  const added = p.srsMigrateLegacy();
  assert.strictEqual(added, 0, "第二次迁移应幂等");
  assert.strictEqual(env.__ls.getItem("gomoku_puzzle_wrong") !== null, true, "旧键保留给「只看错题」");
});

test("自适应队列：到期 → 弱项 → 新题，不重复，长度受 limit 约束", () => {
  const puzzles = [
    { id: "p1", diff: 1, kill: 0, title: "一手杀1" },
    { id: "p2", diff: 5, kill: 1, title: "VCF5" },
    { id: "p3", diff: 8, kill: 2, title: "VCT8" },
    { id: "p4", diff: 2, kill: 0, title: "一手杀2" },
  ];
  const env = boot();
  env.PUZZLE_ALL = puzzles;
  const p = pick(env, ["srsAdaptiveQueue", "srsReview", "srsWeakTags"]);
  // p2 到期；弱项=残局（→ vcf/vct/hard）
  env.__ls.setItem("gomoku_srs", JSON.stringify({
    p2: { id: "p2", kind: "puzzle", stage: 0, interval: 1, ease: 2.5, due: Date.now() - DAY, last: 0, right: 0, wrong: 1 },
  }));
  const dims = [
    { key: "opening", label: "开局", score: 80, low: false },
    { key: "endgame", label: "残局", score: 30, low: false },
  ];
  const weak = p.srsWeakTags(dims);
  assert.ok(weak.length > 0 && weak[0].tag === "vcf", "残局弱应优先映射到 vcf");

  const q = p.srsAdaptiveQueue(3, dims);
  assert.strictEqual(q.items.length, 3);
  assert.strictEqual(q.items[0].id, "p2");
  assert.strictEqual(q.items[0].source, "due");
  assert.strictEqual(q.due, 1);
  const ids = q.items.map((x) => x.id);
  assert.strictEqual(new Set(ids).size, ids.length, "队列不得重复");
  assert.ok(q.weak >= 1, "应至少有一条弱项推荐");
});

test("掌握判定与损坏存储容错", () => {
  const env = boot({ gomoku_srs: "{ 这不是 JSON" });
  const p = pick(env, ["srsGet", "srsMastered", "srsSummary", "srsReview"]);
  assert.strictEqual(p.srsGet("x"), null);
  assert.strictEqual(p.srsMastered("x"), false);
  const s = p.srsSummary();
  assert.deepStrictEqual({ due: s.due, total: s.total, mastered: s.mastered }, { due: 0, total: 0, mastered: 0 });
  let r = null;
  for (let i = 0; i < 4; i++) r = p.srsReview("y", true);
  assert.strictEqual(r.stage, 4);
  assert.strictEqual(p.srsMastered("y"), true);
});

test("P2 复盘练习卡：同一局面去重、到期入队、答对后保留题目数据", () => {
  const env = boot();
  const p = pick(env, ["srsUpsertDrill", "srsDrills", "srsDrillCount", "srsReview"]);
  const data = {
    history: [{ r: 7, c: 7, color: 1 }, { r: 0, c: 1, color: 2 }],
    turn: 1, n: 3, diff: "hard", forbid: false, answer: { r: 7, c: 8 },
  };
  const a = p.srsUpsertDrill(data, "第 3 手", ["复盘", "失误"]);
  assert.strictEqual(a.kind, "drill");
  assert.ok(a.data && a.data.answer && a.data.answer.c === 8, "题目数据应完整保存");
  assert.strictEqual(p.srsDrillCount(), 1);
  const b = p.srsUpsertDrill(data, "第 3 手", ["复盘"]);
  assert.strictEqual(b.id, a.id, "同一局面不应重复建卡");
  assert.strictEqual(p.srsDrills(0).length, 1, "到期队列不应重复");
  const r = p.srsReview(a.id, true, { kind: "drill", label: "第 3 手" });
  assert.strictEqual(r.stage, 1);
  assert.ok(r.data && r.data.answer.r === 7, "答对后仍保留题目数据");
  assert.strictEqual(p.srsDrills(0).length, 0, "未到期时不应出现在队列里");
});

test("今日复习计数只算题库：复盘练习不撑大「今日复习 (N)」", () => {
  const env = boot({ gomoku_srs: { pz1: { id: "pz1", kind: "puzzle", due: Date.now() - 1000, stage: 0, ease: 2.5, interval: 1 } } }, [{ id: "pz1" }]);
  const p = pick(env, ["srsUpsertDrill", "srsPuzzleDueCount", "srsDueCount", "srsDrillCount"]);
  p.srsUpsertDrill({ history: [{ r: 7, c: 7, color: 1 }], turn: 1, n: 0, answer: { r: 7, c: 8 } }, "练习");
  assert.strictEqual(p.srsDrillCount(), 1);
  assert.strictEqual(p.srsPuzzleDueCount(), 1, "题库到期数应为 1");
  assert.strictEqual(p.srsDueCount(), 2, "原始到期数仍包含 drill，用于区分口径");
});
