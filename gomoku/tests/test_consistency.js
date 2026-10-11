#!/usr/bin/env node
/**
 * test_consistency.js — 一致性单测
 * 断言 index.html 中「Worker 段」与「主线程段」重复定义的函数行为完全一致，
 * 防止未来两处镜像代码漂移（历史上曾因不一致出过 ReferenceError）。
 *
 * 用法：node tests/test_consistency.js
 */
"use strict";
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

// 提取两段脚本：Worker（<script type="text/worker">）与主线程（<script>）
const workerM = html.match(/<script type="text\/worker"[^>]*>([\s\S]*?)<\/script>/);
const mainM = html.match(/<script>([\s\S]*?)<\/script>/);
if (!workerM || !mainM) {
  console.error("FAIL 提取脚本段失败");
  process.exit(1);
}

// 提取单个函数源码（function name(...) {...}，按花括号平衡）
function extractFunc(src, name) {
  const re = new RegExp("function\\s+" + name + "\\s*\\(");
  const m = re.exec(src);
  if (!m) return null;
  let i = src.indexOf("{", m.index);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  return src.slice(m.index, i + 1);
}

// 注入公共依赖，再依次定义目标函数（依赖顺序：hasFourPat/hasLiveThreePat 先于 isForbidden）
const COMMON = [
  "const SIZE = 15;",
  "const EMPTY = 0, BLACK = 1, WHITE = 2;",
  "const DIRS = [[0,1],[1,0],[1,1],[1,-1]];",
  "const inBoard = (r,c) => r>=0 && r<SIZE && c>=0 && c<SIZE;",
].join("\n");
const FUNCS = ["hasFourPat", "hasLiveThreePat", "forbiddenKind", "isForbidden", "checkWinAt"];

function makeEnv(src) {
  let code = COMMON;
  for (const n of FUNCS) {
    const f = extractFunc(src, n);
    if (!f) return null;
    code += f + "\n";
  }
  const ctx = vm.createContext({});
  vm.runInContext(code, ctx);
  return ctx;
}

const w = makeEnv(workerM[1]);
const m = makeEnv(mainM[1]);
if (!w || !m) {
  console.error("FAIL 函数提取失败（目标函数未匹配到）");
  process.exit(1);
}

// 确定性伪随机（LCG，测试可复现）
function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
}

let pass = 0, fail = 0;
function eq(label, a, b) {
  if (JSON.stringify(a) === JSON.stringify(b)) {
    pass++;
  } else {
    fail++;
    console.error("FAIL " + label + "\n  worker=" + JSON.stringify(a) + "\n  main  =" + JSON.stringify(b));
  }
}

// 1) hasFourPat / hasLiveThreePat 字符串用例
const pats = [
  "011110", "011112", "211110", "01110", "10110", "11010",
  "111100", "001111", "011010", "010110", "111110", "000000",
];
for (const s of pats) {
  eq("hasFourPat(" + s + ")", w.hasFourPat(s), m.hasFourPat(s));
  eq("hasLiveThreePat(" + s + ")", w.hasLiveThreePat(s), m.hasLiveThreePat(s));
}

// 2) isForbidden 固定棋盘用例
function emptyBoard() { return Array.from({ length: 15 }, () => new Array(15).fill(0)); }
function mk(blackCells) {
  const b = emptyBoard();
  for (const [r, c] of blackCells || []) b[r][c] = 1;
  return b;
}
const fixed = [
  { b: mk(), r: 7, c: 7, label: "空盘天元" },
  { b: mk([[7, 6], [7, 8], [6, 7], [8, 7]]), r: 7, c: 7, label: "三三" },
  { b: mk([[7, 3], [7, 4], [7, 5], [7, 6], [7, 8]]), r: 7, c: 7, label: "长连" },
  { b: mk([[7, 6], [7, 8]]), r: 7, c: 7, label: "单活三" },
  { b: mk([[7, 5], [7, 6], [7, 8], [7, 9]]), r: 7, c: 7, label: "补足成五" },
  { b: mk([[0, 0], [0, 1], [0, 2], [0, 3]]), r: 0, c: 4, label: "边线补五" },
];
for (const t of fixed) {
  eq("isForbidden(" + t.label + ")", w.isForbidden(t.b, t.r, t.c), m.isForbidden(t.b, t.r, t.c));
}

// 3) 随机棋盘：对随机空点断言两段 isForbidden 一致（isForbidden 会临时改棋盘再还原，故传深拷贝）
const rnd = lcg(20260918);
for (let t = 0; t < 60; t++) {
  const b = emptyBoard();
  const stones = 4 + Math.floor(rnd() * 16);
  for (let i = 0; i < stones; i++) {
    const r = Math.floor(rnd() * 15), c = Math.floor(rnd() * 15);
    if (!b[r][c]) b[r][c] = (i % 2 === 0) ? 1 : 2;
  }
  const empties = [];
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) if (!b[r][c]) empties.push([r, c]);
  const n = Math.min(20, empties.length);
  for (let k = 0; k < n; k++) {
    const [r, c] = empties[Math.floor(rnd() * empties.length)];
    eq("isForbidden@rnd#" + t + "(" + r + "," + c + ")",
      w.isForbidden(b.map(x => x.slice()), r, c),
      m.isForbidden(b.map(x => x.slice()), r, c));
  }
}

console.log("一致性单测：%d 通过，%d 失败", pass, fail);
process.exit(fail ? 1 : 0);
