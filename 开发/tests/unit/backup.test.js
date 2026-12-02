"use strict";
/**
 * backup.test.js — 成长数据备份（功能 2 新增 gomoku_srs）
 *
 * 覆盖：
 *   1. 白名单含 gomoku_srs（SRS 记录换机不丢），且不含临时草稿 gomoku_draft
 *   2. _gbMergeSrs 逐题按 last 取较新的一份（不能整对象浅合并把已推进的 stage 冲掉）
 *   3. _gbApplyBackup 只接受白名单键、把 SRS 正确写回 localStorage
 *
 * 用法：node --test tests/unit/backup.test.js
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
function noopEl() {
  return {
    style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild() {}, addEventListener() {}, removeEventListener() {}, setAttribute() {},
    querySelectorAll: () => [], querySelector: () => null, getAttribute: () => null,
    textContent: "", innerHTML: "",
  };
}
function boot(seed) {
  const ls = makeLS(seed);
  return loadEnv(["features/srs.js", "features/backup.js"], {
    localStorage: ls,
    document: {
      readyState: "complete",
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: noopEl,
      addEventListener() {},
      body: { appendChild() {}, removeChild() {} },
    },
    window: { addEventListener() {} },
    console, Date, Math, JSON,
  });
}

test("白名单：含 gomoku_srs，不含临时草稿 gomoku_draft", () => {
  const env = boot();
  vm.runInContext("globalThis.__k = GROWTH_KEYS.join(',');", env);
  const keys = env.__k.split(",");
  assert.ok(keys.indexOf("gomoku_srs") >= 0, "SRS 记录必须进备份");
  assert.ok(keys.indexOf("gomoku_draft") < 0, "对局草稿是临时态，不进备份");
  assert.ok(keys.indexOf("gomoku_puzzle_wrong") >= 0, "旧错题本仍需备份");
});

test("_gbMergeSrs：逐题按 last 取较新，缺的补上", () => {
  const env = boot();
  env.oldObj = {
    p1: { id: "p1", stage: 1, interval: 1, ease: 2.5, due: 1, last: 100 },
    p2: { id: "p2", stage: 4, interval: 7, ease: 2.6, due: 2, last: 900 },
  };
  env.impObj = {
    p1: { id: "p1", stage: 3, interval: 7, ease: 2.6, due: 3, last: 800 },
    p3: { id: "p3", stage: 0, interval: 1, ease: 2.3, due: 4, last: 50 },
  };
  vm.runInContext("globalThis.__m = _gbMergeSrs(oldObj, impObj);", env);
  const m = env.__m;
  assert.strictEqual(m.p1.stage, 3, "last 更大的一方（导入）胜出");
  assert.strictEqual(m.p2.stage, 4, "本机较新的记录不被导入回退");
  assert.strictEqual(m.p3.stage, 0, "本机缺的题要补进来");
});

test("_gbApplyBackup：只吃白名单键并写回 SRS", () => {
  const env = boot({
    gomoku_srs: { p1: { id: "p1", stage: 2, interval: 3, ease: 2.5, due: 1, last: 10 } },
  });
  env.payload = {
    gomoku_srs: JSON.stringify({ p1: { id: "p1", stage: 1, interval: 1, ease: 2.5, due: 9, last: 5 }, p9: { id: "p9", stage: 0, last: 1 } }),
    evil_key: JSON.stringify({ hacked: true }),
  };
  vm.runInContext("globalThis.__r = _gbApplyBackup(payload);", env);
  const raw = env.localStorage.getItem("gomoku_srs");
  const got = JSON.parse(raw);
  assert.strictEqual(got.p1.stage, 2, "本机较新的 stage 保留");
  assert.ok(got.p9, "导入的新题补入");
  assert.strictEqual(env.localStorage.getItem("evil_key"), null, "白名单外的键不得写入");
  assert.ok(env.__r && typeof env.__r === "object");
});
