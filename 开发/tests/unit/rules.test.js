"use strict";
/**
 * rules.test.js — core/consts.js + core/rules.js 共享模块单测
 * 运行：node --test tests/unit/rules.test.js（或 node tests/run_all.js）
 * 覆盖：胜负检测、黑棋禁手（三三/四四/长连）、线扫描棋型评估、胜率映射、难度配置。
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadAPI() {
  const read = f => fs.readFileSync(path.join(__dirname, "..", "..", "src", f), "utf8");
  const bundle = read("core/consts.js") + "\n" + read("core/rules.js") +
    "\nglobalThis.__api = { SIZE, EMPTY, BLACK, WHITE, DIRS, inBoard, oppOf, LABELS, PATTERNS, DIFF_CFG, checkWinAt, hasWin, boardFull, isForbidden, hasFourPat, hasLiveThreePat, getLines, lineScore, evaluateFor, winProbRaw, totalStones };\n";
  const ctx = vm.createContext({});
  vm.runInContext(bundle, ctx);
  return ctx.__api;
}

const api = loadAPI();
const { SIZE, EMPTY, BLACK, WHITE, checkWinAt, hasWin, boardFull, isForbidden,
        evaluateFor, winProbRaw, DIFF_CFG } = api;

function emptyBoard() { return Array.from({ length: SIZE }, () => new Array(SIZE).fill(EMPTY)); }
function set(b, cells, v) { for (const [r, c] of cells) b[r][c] = v; }

test("checkWinAt：横五连判胜并返回 5 子", () => {
  const b = emptyBoard();
  set(b, [[7,5],[7,6],[7,7],[7,8],[7,9]], BLACK);
  const w = checkWinAt(b, 7, 9);
  assert.ok(w && w.color === BLACK);
  assert.equal(w.line.length, 5);
});

test("checkWinAt：四连不判胜", () => {
  const b = emptyBoard();
  set(b, [[7,5],[7,6],[7,7],[7,8]], BLACK);
  assert.equal(checkWinAt(b, 7, 8), null);
});

test("hasWin / boardFull", () => {
  const b = emptyBoard();
  set(b, [[0,0],[0,1],[0,2],[0,3],[0,4]], WHITE);
  assert.equal(hasWin(b), true);
  assert.equal(hasWin(emptyBoard()), false);
  const f = emptyBoard();
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) f[r][c] = (r + c) % 2 ? BLACK : WHITE;
  assert.equal(boardFull(f), true);
  assert.equal(boardFull(emptyBoard()), false);
});

test("isForbidden：空盘天元非禁手", () => {
  assert.equal(isForbidden(emptyBoard(), 7, 7), false);
});

test("isForbidden：双活三（三三）判禁", () => {
  const b = emptyBoard();
  set(b, [[7,8],[7,9],[5,7],[6,7]], BLACK);
  assert.equal(isForbidden(b, 7, 7), true);
});

test("isForbidden：长连（六连）判禁", () => {
  const b = emptyBoard();
  set(b, [[7,2],[7,3],[7,4],[7,5],[7,6]], BLACK);
  assert.equal(isForbidden(b, 7, 7), true);
});

test("isForbidden：双冲四（四四）判禁", () => {
  // 横 (7,5)(7,6)(7,8) + 纵 (5,7)(6,7)(8,7)，落 (7,7) 同时成两条四 ⇒ 四四禁手
  const b = emptyBoard();
  set(b, [[7,5],[7,6],[7,8],[5,7],[6,7],[8,7]], BLACK);
  assert.equal(isForbidden(b, 7, 7), true);
});

test("isForbidden：正常着点非禁手", () => {
  const b = emptyBoard();
  set(b, [[7,8],[8,8]], BLACK);
  assert.equal(isForbidden(b, 7, 7), false);
});

test("evaluateFor / winProbRaw：活四局面黑方大优", () => {
  const b = emptyBoard();
  set(b, [[7,7],[7,8],[7,9],[7,10]], BLACK);
  assert.ok(evaluateFor(b, BLACK) > 0);
  assert.ok(winProbRaw(b, BLACK) > 0.9);
  assert.ok(winProbRaw(b, WHITE) < 0.1);
});

test("winProbRaw：空盘 ≈ 0.5", () => {
  assert.ok(Math.abs(winProbRaw(emptyBoard(), BLACK) - 0.5) < 1e-6);
});

test("DIFF_CFG：难度档齐全", () => {
  for (const k of ["easy", "hard", "dsp", "ultra"]) {  // 4档精简后
    assert.ok(DIFF_CFG[k] && typeof DIFF_CFG[k].label === "string");
  }
});
