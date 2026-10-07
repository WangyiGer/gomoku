"use strict";
/**
 * winprob.test.js — 棋型评分与胜率映射单测
 * 用法：node --test tests/unit/winprob.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const { loadEnv, placeCells, CORE_PARTS } = require("../helper");

const env = loadEnv(CORE_PARTS.concat(["ai/winprob.js"]));
const { lineScore, evaluateFor, winProbRaw, winProb, Game } = env;

/* ---------- 棋型评分 ---------- */
test("五连评分", () => {
  assert.ok(lineScore("11111", 1) >= 10000000);
});

test("活四评分", () => {
  assert.ok(lineScore("011110", 1) >= 1000000);
});

test("冲四评分（一端被堵）", () => {
  assert.ok(lineScore("011112", 1) >= 50000, "P5: 冲四评分 60000→50000");
});

test("活三评分", () => {
  assert.ok(lineScore("01110", 1) >= 10000);
});

test("空线零分", () => {
  assert.strictEqual(lineScore("0000000", 1), 0);
});

test("对方棋子不计我方分", () => {
  // 对方活三（222）对我方(1)应为 0
  assert.strictEqual(lineScore("02220", 1), 0);
});

/* ---------- 局面评估 ---------- */
test("我方有棋形时评估为正", () => {
  const b = placeCells([[7, 6], [7, 7], [7, 8]]); // 黑活三
  assert.ok(evaluateFor(b, 1) > 0);
});

test("对方有棋形时我方评估为负", () => {
  const b = placeCells([[7, 6], [7, 7], [7, 8]], 2); // 白活三
  assert.ok(evaluateFor(b, 1) < 0);
});

/* ---------- 胜率映射 ---------- */
test("空盘胜率约 0.5", () => {
  const empty = Array.from({ length: 15 }, () => new Array(15).fill(0));
  const p = winProbRaw(empty, 1);
  assert.ok(Math.abs(p - 0.5) < 0.02, "空盘应接近 0.5，实际 " + p);
});

test("胜率始终在 [0,1]", () => {
  const b = placeCells([[7, 6], [7, 7], [7, 8]]);
  const p = winProbRaw(b, 1);
  assert.ok(p >= 0 && p <= 1);
});

test("我方强局面胜率高于 0.5", () => {
  const b = placeCells([[7, 5], [7, 6], [7, 7], [7, 8]]); // 黑四连
  assert.ok(winProbRaw(b, 1) > 0.5);
});

test("终局短路：我方赢=1，输=0", () => {
  const empty = Array.from({ length: 15 }, () => new Array(15).fill(0));
  Game.over = true;
  Game.win = { color: 1 };
  assert.strictEqual(winProb(empty, 1), 1);
  Game.win = { color: 2 };
  assert.strictEqual(winProb(empty, 1), 0);
  Game.over = false;
  Game.win = null;
});
