"use strict";
/* P2-7 训练流水线：开局采样池要足够大、可复现、且 A/B 按局序可配对。 */
const { test } = require("node:test");
const assert = require("node:assert");
const { loadEnv } = require("../helper");

const env = loadEnv(["features/battle_openings.js"]);

test("battleOpeningFor：81 个中心首手全部不同", () => {
  const seen = new Set();
  for (let i = 0; i < 81; i++) {
    const p = env.battleOpeningFor(i);
    assert.ok(Array.isArray(p) && p.length === 2, "首手应为 [r,c]");
    const key = p[0] + "," + p[1];
    assert.ok(!seen.has(key), "第 " + i + " 个首手重复：" + key);
    seen.add(key);
  }
  assert.equal(seen.size, 81);
});

test("battleOpeningFor：固定顺序循环，A/B 两轮可复现", () => {
  assert.deepEqual(env.battleOpeningFor(0), env.battleOpeningFor(81));
  assert.deepEqual(env.battleOpeningFor(80), env.battleOpeningFor(161));
  assert.deepEqual(env.battleOpeningFor(-1), env.battleOpeningFor(80));
});

test("battleOpeningFor：全部落在中心 9×9（3..11）", () => {
  for (let i = 0; i < 81; i++) {
    const [r, c] = env.battleOpeningFor(i);
    assert.ok(r >= 3 && r <= 11 && c >= 3 && c <= 11, "越界：" + r + "," + c);
  }
});
