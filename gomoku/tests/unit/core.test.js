"use strict";
/**
 * core.test.js — 核心规则单测：胜负检测 + 禁手
 * 用法：node --test tests/unit/core.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const { loadEnv, emptyBoard, placeCells, CORE_PARTS } = require("../helper");

const env = loadEnv(CORE_PARTS);
const { checkWinAt, hasWin, boardFull, isForbidden } = env;

/* ---------- 胜负检测 ---------- */
test("横向五连判定", () => {
  const b = placeCells([[7, 5], [7, 6], [7, 7], [7, 8], [7, 9]]);
  const w = checkWinAt(b, 7, 9);
  assert.ok(w, "应判定胜负");
  assert.strictEqual(w.color, 1);
  assert.strictEqual(w.line.length, 5);
});

test("竖向五连判定", () => {
  const b = placeCells([[3, 7], [4, 7], [5, 7], [6, 7], [7, 7]]);
  assert.ok(checkWinAt(b, 7, 7));
});

test("斜向（\\）五连判定", () => {
  const b = placeCells([[3, 3], [4, 4], [5, 5], [6, 6], [7, 7]]);
  assert.ok(checkWinAt(b, 7, 7));
});

test("斜向（/）五连判定", () => {
  const b = placeCells([[7, 3], [6, 4], [5, 5], [4, 6], [3, 7]]);
  assert.ok(checkWinAt(b, 3, 7));
});

test("仅四连不判胜", () => {
  const b = placeCells([[7, 5], [7, 6], [7, 7], [7, 8]]);
  assert.strictEqual(checkWinAt(b, 7, 8), null);
});

test("空点不判胜", () => {
  const b = emptyBoard();
  assert.strictEqual(checkWinAt(b, 7, 7), null);
});

test("hasWin 全盘胜负扫描", () => {
  assert.strictEqual(hasWin(emptyBoard()), false);
  const b = placeCells([[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]]);
  assert.strictEqual(hasWin(b), true);
});

test("boardFull 满盘判定", () => {
  assert.strictEqual(boardFull(emptyBoard()), false);
  const full = Array.from({ length: 15 }, () => new Array(15).fill(1));
  assert.strictEqual(boardFull(full), true);
});

/* ---------- 禁手（仅黑棋）---------- */
test("空盘天元非禁手", () => {
  assert.strictEqual(isForbidden(emptyBoard(), 7, 7), false);
});

test("长连禁手（六连）", () => {
  // 已有 5 个黑子横向，落 (7,8) 变六连
  const b = placeCells([[7, 3], [7, 4], [7, 5], [7, 6], [7, 7]]);
  assert.strictEqual(isForbidden(b, 7, 8), true);
});

test("三三禁手（十字双活三）", () => {
  const b = placeCells([[7, 6], [7, 8], [6, 7], [8, 7]]);
  assert.strictEqual(isForbidden(b, 7, 7), true);
});

test("单活三非禁手", () => {
  const b = placeCells([[7, 6], [7, 8]]);
  assert.strictEqual(isForbidden(b, 7, 7), false);
});

test("禁手检测后棋盘还原", () => {
  const b = placeCells([[7, 6], [7, 8]]);
  isForbidden(b, 7, 7);
  assert.strictEqual(b[7][7], 0, "临时落子必须还原");
});
