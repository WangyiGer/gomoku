"use strict";
/**
 * training.test.js — 训练实验室权重单测（v3.2.3）
 * 覆盖：相对权重归一化、上限/非法值收敛、player 不计入 AI 总权重。
 * 用法：node --test tests/unit/training.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv } = require("../helper");

const env = loadEnv(["features/training.js"]);

function pick(names) {
  vm.runInContext("globalThis.__p = {" + names.map(n => n + ":" + n).join(",") + "};", env);
  return env.__p;
}

test("训练权重：字符串转数字、向下取整、0-99 收敛", () => {
  const p = pick(["_trainNormalizeWeights"]);
  const w = p._trainNormalizeWeights({ dsp: "4.9", engine: 3, local: 0, player: 9 });
  assert.strictEqual(w.dsp, 4);
  assert.strictEqual(w.engine, 3);
  assert.strictEqual(w.local, 0);
  assert.strictEqual(w.player, 0, "player 不应进入 AI 导出权重");
  assert.strictEqual(p._trainNormalizeWeights({ dsp: 999 }).dsp, 99);
  assert.strictEqual(p._trainNormalizeWeights({ dsp: -3 }).dsp, 0);
  assert.strictEqual(p._trainNormalizeWeights({ dsp: "abc" }).dsp, 0);
});

test("训练权重：总计只算 dsp/engine/local，非法输入返回全零", () => {
  const p = pick(["_trainNormalizeWeights", "_trainWeightTotal"]);
  assert.strictEqual(p._trainWeightTotal({ dsp: 4, engine: 3, local: 2, player: 100 }), 9);
  assert.strictEqual(p._trainWeightTotal(p._trainNormalizeWeights(null)), 0);
  assert.strictEqual(p._trainWeightTotal(p._trainNormalizeWeights("bad")), 0);
});
