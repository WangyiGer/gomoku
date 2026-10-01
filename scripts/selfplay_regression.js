"use strict";
/**
 * scripts/selfplay_regression.js — 自对弈回归：本地 AI 自己打自己
 * 交替调用 aiMove(board, me, diff, history, forbid)，统计胜率/和棋率。
 * 用 vm 直接加载 src（同 tests/helper.js），不依赖构建产物。
 * 用法：node scripts/selfplay_regression.js [--games N] [--diff easy|medium|hard]
 */
const path = require("path");
const { loadEnv, emptyBoard } = require("../tests/helper");

const args = process.argv.slice(2);
const games = parseInt(args[args.indexOf("--games") + 1] || "8", 10);
const di = args.indexOf("--diff");
const diff = (di >= 0 ? args[di + 1] : "hard").toLowerCase();
const forbid = 0;

const env = loadEnv(["ai/worker.js"]);
const { aiMove, checkWinAt } = env;
const BLACK = 1, WHITE = 2, SIZE = 15;

function playOne(){
  const board = emptyBoard();
  const history = [];
  let turn = BLACK;
  let winner = 0;            // 0=和棋 1=黑 2=白
  let moves = 0;
  while(moves < SIZE * SIZE){
    let m;
    try{
      m = aiMove(board, turn, diff, history.map(x => ({ r: x[0], c: x[1] })), forbid);
    }catch(e){
      throw new Error("aiMove 第 " + moves + " 手崩溃 (diff=" + JSON.stringify(diff) + ", turn=" + turn + ", history=" + JSON.stringify(history) + "): " + e.message + "\n" + e.stack);
    }
    if(!m || m.r === undefined || m.c === undefined){
      throw new Error("aiMove 返回异常: " + JSON.stringify(m));
    }
    if(board[m.r][m.c] !== 0){
      throw new Error("落子占位 (" + m.r + "," + m.c + ") 步 " + moves);
    }
    board[m.r][m.c] = turn;
    history.push([m.r, m.c]);
    moves++;
    const w = checkWinAt(board, m.r, m.c);
    if(w){
      winner = w.color;
      break;
    }
    turn = 3 - turn;
  }
  return { winner, moves, history };
}

let blackWin = 0, whiteWin = 0, draw = 0;
const t0 = Date.now();
for(let g = 1; g <= games; g++){
  const { winner, moves } = playOne();
  if(winner === BLACK) blackWin++;
  else if(winner === WHITE) whiteWin++;
  else draw++;
  process.stdout.write(`第 ${g}/${games} 局：${winner === BLACK ? "黑胜" : winner === WHITE ? "白胜" : "和棋"}（${moves} 手）\n`);
}
const ms = Date.now() - t0;
const total = games;
process.stdout.write(
  `\n自对弈回归 [${diff}] ${games} 局，耗时 ${(ms/1000).toFixed(1)}s\n` +
  `黑胜 ${blackWin}（${(blackWin/total*100).toFixed(1)}%）· 白胜 ${whiteWin}（${(whiteWin/total*100).toFixed(1)}%）· 和棋 ${draw}\n`
);
if(blackWin === total || whiteWin === total){
  process.stdout.write("[WARN] 单边全胜，疑似同一 AI 固定先手优势，建议人工抽看几局\n");
}