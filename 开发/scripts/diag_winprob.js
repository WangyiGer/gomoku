"use strict";
/* diag_winprob.js — 量化实时胜率逐手跳变（纯静态 winProbRaw 口径）。
   用 tests/helper 加载同源 core，贪心自对弈生成局面序列，逐手记录黑方胜率。 */
const path = require("path");
const { loadEnv, emptyBoard, CORE_PARTS } = require(path.join(__dirname, "..", "tests", "helper.js"));

const env = loadEnv(CORE_PARTS);
const winProbRaw = env.winProbRaw;
const SIZE = 15, BLACK = 1, WHITE = 2;
const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
const inBoard = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;

function candidates(board) {
  const seen = new Set();
  const out = [];
  let any = false;
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
    if (!board[r][c]) continue;
    any = true;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
      const nr = r + dr, nc = c + dc;
      if (!inBoard(nr, nc) || board[nr][nc]) continue;
      const k = nr * SIZE + nc;
      if (seen.has(k)) continue;
      seen.add(k); out.push([nr, nc]);
    }
  }
  if (!any) return [[7, 7]];
  return out;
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

function greedyMove(board, color) {
  const cand = candidates(board);
  let best = null, bv = -Infinity;
  for (const [r, c] of cand) {
    board[r][c] = color;
    const p = winProbRaw(board, color);
    board[r][c] = 0;
    if (p > bv) { bv = p; best = [r, c]; }
  }
  return best;
}

function runGame(maxMoves) {
  const board = emptyBoard();
  const seq = [];
  let color = BLACK, ended = false;
  for (let i = 0; i < maxMoves; i++) {
    const mv = greedyMove(board, color);
    if (!mv) break;
    board[mv[0]][mv[1]] = color;
    if (hasFiveAt(board, mv[0], mv[1])) { ended = true; seq.push(winProbRaw(board, BLACK)); break; }
    seq.push(winProbRaw(board, BLACK));
    color = color === BLACK ? WHITE : BLACK;
  }
  return { seq, ended };
}

function stats(a) {
  if (!a.length) return null;
  const sorted = a.slice().sort((x, y) => x - y);
  const sum = a.reduce((s, x) => s + x, 0);
  const pct = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    mean: sum / a.length,
    max: sorted[sorted.length - 1],
    p50: pct(0.5), p90: pct(0.9), p99: pct(0.99),
    over10: a.filter((x) => x > 0.10).length,
    over20: a.filter((x) => x > 0.20).length,
  };
}

const GAMES = 8;
const allJumps = [];
const games = [];
for (let g = 0; g < GAMES; g++) {
  const r = runGame(80);
  const jumps = [];
  for (let i = 1; i < r.seq.length; i++) jumps.push(Math.abs(r.seq[i] - r.seq[i - 1]));
  games.push({ moves: r.seq.length, ended: r.ended, seq: r.seq.map((x) => Math.round(x * 100)) });
  allJumps.push(...jumps);
}

const out = {
  games,
  jumpStats: stats(allJumps),
  jumpStatsPct: (() => { const s = stats(allJumps); if (!s) return null; const o = {}; for (const k in s) o[k] = typeof s[k] === "number" ? Math.round(s[k] * 1000) / 10 : s[k]; return o; })(),
};
console.log(JSON.stringify(out, null, 2));
