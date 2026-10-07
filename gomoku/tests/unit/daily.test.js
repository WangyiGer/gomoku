"use strict";
/* 每日挑战题库校验：题目数据坐标合法、无占位重复、答案为空位（防题库越界/重叠崩 UI）。 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv } = require("../helper");

const env = loadEnv(["core/consts.js", "core/constants.js", "core/rules.js", "features/progress.js"]);
const PUZZLES = vm.runInContext("DAILY_PUZZLES", env);
const BLACK = vm.runInContext("BLACK", env);
const WHITE = vm.runInContext("WHITE", env);
const inB = (r, c) => r >= 0 && r < 15 && c >= 0 && c < 15;

test("每日挑战：题库 ≥8 题，题目元数据齐全", () => {
  assert.ok(PUZZLES.length >= 8, "题库过小（当前 " + PUZZLES.length + " 题）");
  for (const p of PUZZLES) {
    assert.ok(p.title && p.hint && p.answerHint, p.title + " 缺文案");
    assert.ok(p.turn === BLACK || p.turn === WHITE, p.title + " turn 非法");
    assert.ok(Array.isArray(p.answer) && p.answer.length === 2, p.title + " answer 格式错");
    assert.ok(inB(p.answer[0], p.answer[1]), p.title + " 答案越界");
  }
});

test("每日挑战：stones 坐标合法、无重复占位、答案不与棋子重叠", () => {
  for (const p of PUZZLES) {
    const seen = new Set();
    for (const s of p.stones) {
      const [r, c, col] = s;
      assert.ok(inB(r, c), p.title + " 棋子越界 " + r + "," + c);
      assert.ok(col === BLACK || col === WHITE, p.title + " 棋子颜色非法 " + JSON.stringify(s));
      assert.ok(!seen.has(r + "," + c), p.title + " 棋子占位重复 " + r + "," + c);
      seen.add(r + "," + c);
    }
    assert.ok(!seen.has(p.answer[0] + "," + p.answer[1]), p.title + " 答案与棋子重叠");
  }
});

test("每日挑战：答案有效性——进攻题成五 / 防守题堵死对方冲四", () => {
  for (const p of PUZZLES) {
    const b = Array.from({ length: 15 }, () => new Array(15).fill(0));
    for (const [r, c, col] of p.stones) b[r][c] = col;
    const [ar, ac] = p.answer;
    b[ar][ac] = p.turn;
    const w = env.checkWinAt(b, ar, ac);
    if (w) {
      assert.equal(w.color, p.turn, p.title + " 成五方不是落子方（" + ar + "," + ac + "）");
    } else {
      assert.ok(!env.hasWin(b), p.title + " 答案未成五也未能堵死对方（落 " + ar + "," + ac + " 后盘面仍有成五）");
    }
  }
});
