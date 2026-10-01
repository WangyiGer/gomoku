"use strict";
/**
 * ai_decision.test.js — AI 决策单测（worker.js 本地算法）
 * 覆盖：threatOf 棋型计数、killerMove 成五/堵五优先、
 *       aiMove 活四必胜、VCF 杀棋、禁手不下禁点。
 * 用法：node --test tests/unit/ai_decision.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const { loadEnv, emptyBoard } = require("../helper");

const env = loadEnv(["core/consts.js", "core/rules.js", "ai/worker.js"]);
const { threatOf, killerMove, aiMove, isForbidden } = env;
const BLACK = 1, WHITE = 2, EMPTY = 0;

function boardWith(cells, color){
  const b = emptyBoard();
  for(const [r, c] of cells) b[r][c] = color;
  return b;
}
function threatAt(b, r, c, color){
  b[r][c] = color;
  const t = threatOf(b, r, c, color);
  b[r][c] = EMPTY;
  return t;
}

test("threatOf：五连", () => {
  const b = boardWith([[7,5],[7,6],[7,7],[7,8]], BLACK);
  const t = threatAt(b, 7, 9, BLACK);
  assert.ok(t.five >= 1, "五连应计 five，实际 " + JSON.stringify(t));
});

test("threatOf：活四", () => {
  const b = boardWith([[7,6],[7,7],[7,8]], BLACK);
  const t = threatAt(b, 7, 9, BLACK);
  assert.strictEqual(t.fourOpen, 1, "应计 1 个活四，实际 " + JSON.stringify(t));
});

test("threatOf：冲四（一端被堵）", () => {
  const b = boardWith([[7,6],[7,7],[7,8]], BLACK);
  b[7][5] = WHITE;
  const t = threatAt(b, 7, 9, BLACK);
  assert.strictEqual(t.fourRush, 1, "应计 1 个冲四，实际 " + JSON.stringify(t));
});

test("threatOf：活三", () => {
  const b = boardWith([[7,6],[7,7]], BLACK);
  const t = threatAt(b, 7, 8, BLACK);
  assert.strictEqual(t.threeLive, 1, "应计 1 个活三，实际 " + JSON.stringify(t));
});

test("killerMove：己方一手成五优先返回", () => {
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], BLACK);
  const k = killerMove(b, BLACK);
  assert.ok(k && k.type === "win", "应返回 win 成五点，实际 " + JSON.stringify(k));
  assert.ok(k.move[0] === 7 && (k.move[1] === 5 || k.move[1] === 10), "成五点应在端点，实际 " + k.move);
});

test("killerMove：对方唯一成五点被堵", () => {
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], WHITE);
  b[7][5] = BLACK;
  const k = killerMove(b, BLACK);
  assert.ok(k && k.type === "block", "应返回 block 堵点，实际 " + JSON.stringify(k));
  assert.ok(k.move[0] === 7 && k.move[1] === 10, "应堵唯一成五点 (7,10)，实际 " + k.move);
});

test("aiMove：黑活四一轮成五", () => {
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], BLACK);
  const m = aiMove(b, BLACK, "hard", [], 0);
  assert.ok(m, "应返回落点");
  assert.ok(m.r === 7 && (m.c === 5 || m.c === 10), "应补两端成五，实际 " + m.r + "," + m.c);
});

test("aiMove：堵对方活四", () => {
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], WHITE);
  const m = aiMove(b, BLACK, "hard", [], 0);
  assert.ok(m, "应返回堵点");
  assert.ok(m.r === 7 && (m.c === 5 || m.c === 10), "应堵活四端点，实际 " + m.r + "," + m.c);
});

test("aiMove：VCF 局面先手冲四缺口", () => {
  const b = boardWith([[6,7],[6,8],[6,9],[7,6],[8,6],[9,6]], BLACK);
  const m = aiMove(b, BLACK, "hard", [], 0);
  assert.ok(m, "应返回杀棋点");
  const ok1 = m.r === 6 && m.c === 6;
  const ok2 = m.r === 10 && m.c === 6;
  assert.ok(ok1 || ok2, "应返回杀棋点 (6,6) 或 (10,6)，实际 " + m.r + "," + m.c);
  const t = threatAt(b, m.r, m.c, BLACK);
  assert.ok(t.fourOpen >= 1 || t.fourRush >= 1, "落点应形成活四或冲四，实际 " + JSON.stringify(t));
});

test("aiMove：禁手下黑棋 33 禁点被排除", () => {
  const b = boardWith([[5,7],[6,7],[7,5],[7,6]], BLACK);
  assert.ok(isForbidden(b, 7, 7), "前提：该点确为三三禁手");
  const m = aiMove(b, BLACK, "hard", [], 1);
  assert.ok(m, "应返回落点");
  assert.ok(!(m.r === 7 && m.c === 7), "禁手点 (7,7) 不应被下，实际 " + m.r + "," + m.c);
});
