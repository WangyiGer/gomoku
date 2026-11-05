"use strict";
/* diag_winprob2.js — 用真实 hard AI（aiMove）自对弈，量化实际显示胜率的逐手跳变。
   同时记录 Worker 精算（wrHandleWinProb）与静态占位（winProbRaw）两个口径。 */
const path = require("path");
const { loadEnv, emptyBoard, WORKER_PARTS } = require(path.join(__dirname, "..", "tests", "helper.js"));

const env = loadEnv(WORKER_PARTS, { onmessage: null, postMessage: () => {} });
const aiMove = env.aiMove;
const wrHandleWinProb = env.wrHandleWinProb;
const winProbRaw = env.winProbRaw;
const SIZE = 15, BLACK = 1, WHITE = 2, EMPTY = 0;
const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
const inBoard = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;

function flatten(board) {
  const f = new Array(SIZE * SIZE);
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) f[r * SIZE + c] = board[r][c];
  return f;
}
function hasFiveAt(board, r, c) {
  const color = board[r][c];
  for (const [dr, dc] of DIRS) {
    let cnt = 1;
    for (let s = 1; s < 5; s++) { const nr = r + dr * s, nc = c + dc * s; if (inBoard(nr, nc) && board[nr][nc] === color) cnt++; else break; }
    for (let s = 1; s < 5; s++) { const nr = r - dr * s, nc = c - dc * s; if (inBoard(nr, nc) && board[nr][nc] === color) cnt++; else break; }
    if (cnt >= 5) return true;
  }
  return false;
}

function runGame(blackDiff, whiteDiff, maxMoves) {
  const board = emptyBoard();
  const history = [];
  const rows = [];
  let me = BLACK, over = false;
  for (let i = 0; i < maxMoves; i++) {
    const diff = me === BLACK ? blackDiff : whiteDiff;
    const mv = aiMove(board, me, diff, history, 0);
    if (!mv) break;
    board[mv.r][mv.c] = me;
    history.push({ r: mv.r, c: mv.c, color: me });
    const five = hasFiveAt(board, mv.r, mv.c);
    if (five) over = true;
    const flat = flatten(board);
    const workerP = wrHandleWinProb(flat, { r: mv.r, c: mv.c, color: me }, 250);
    const rawP = winProbRaw(board, BLACK);
    rows.push({ move: history.length, by: me === BLACK ? "黑" : "白", worker: workerP, raw: rawP, over });
    if (over) break;
    me = me === BLACK ? WHITE : BLACK;
  }
  return rows;
}

function jumps(rows, key) {
  const a = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].over || rows[i - 1].over) continue; // 排除终局手
    a.push(Math.abs(rows[i][key] - rows[i - 1][key]));
  }
  return a;
}
function stat(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return {
    mean: a.reduce((x, y) => x + y, 0) / a.length,
    p50: q(0.5), p90: q(0.9), max: s[s.length - 1],
    over10: a.filter((x) => x > 0.1).length, over20: a.filter((x) => x > 0.2).length,
  };
}
function pct(s) {
  if (!s) return s;
  const o = {};
  for (const k in s) o[k] = typeof s[k] === "number" ? Math.round(s[k] * 1000) / 10 : s[k];
  return o;
}

const configs = [
  ["hard", "hard"], ["easy", "easy"], ["hard", "easy"], ["easy", "hard"],
];
const allRows = [];
const bigCliffs = [];
const summaries = [];
for (const [bd, wd] of configs) {
  const rows = runGame(bd, wd, 80);
  allRows.push(...rows);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].over || rows[i - 1].over) continue;
    const j = Math.abs(rows[i].worker - rows[i - 1].worker);
    if (j > 0.15) {
      bigCliffs.push({
        blackDiff: bd, whiteDiff: wd, move: rows[i].move, by: rows[i].by,
        from: Math.round(rows[i - 1].worker * 100), to: Math.round(rows[i].worker * 100),
        kind: rows[i].worker >= 0.9 || rows[i].worker <= 0.1 ? "算杀硬阈值" : "搜索分跳变",
      });
    }
  }
  summaries.push({ cfg: bd + "/" + wd, moves: rows.length, workerJump: pct(stat(jumps(rows, "worker"))) });
}

const wj = stat(allRows.flatMap((r, i) => [])); // 占位
const allWJ = [];
for (const [bd, wd] of configs) {
  const rows = runGame(bd, wd, 80);
  allWJ.push(...jumps(rows, "worker"));
}
const cross = stat(allRows.filter((r) => !r.over).map((r) => Math.abs(r.worker - r.raw)));

console.log(JSON.stringify({
  perGame: summaries,
  overallWorkerJump: pct(stat(allWJ)),
  workerVsRawGap: pct(cross),
  bigCliffs,
}, null, 2));
