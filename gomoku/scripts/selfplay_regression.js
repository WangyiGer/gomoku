"use strict";
/**
 * scripts/selfplay_regression.js — 自对弈回归：本地 AI 自己打自己
 * 交替调用 aiMove(board, me, diff, history, forbid)，统计胜率/和棋率。
 * 用 vm 直接加载 src（同 tests/helper.js），不依赖构建产物。
 * 用法：node scripts/selfplay_regression.js [--games N] [--diff easy|medium|hard]
 */
const path = require("path");
const vm = require("node:vm");
const { loadEnv, emptyBoard, WORKER_PARTS } = require("../tests/helper");

const args = process.argv.slice(2);
const games = parseInt(args[args.indexOf("--games") + 1] || "8", 10);
const di = args.indexOf("--diff");
const diff = (di >= 0 ? args[di + 1] : "hard").toLowerCase();
const forbid = 0;
const oi = args.indexOf("--output");
const outputFile = (oi >= 0 ? args[oi + 1] : null);
const ci = args.indexOf("--compare");
const compareFile = (ci >= 0 ? args[ci + 1] : null);

/* 常量在 core/consts.js（词法环境），需在 vm 上下文内求值取得（重构后 selfplay 曾因此坏掉） */
const env = loadEnv(WORKER_PARTS);
const { aiMove, checkWinAt } = env;
const BLACK = vm.runInContext("BLACK", env);
const WHITE = vm.runInContext("WHITE", env);
const SIZE = vm.runInContext("SIZE", env);

// aiMove 的算杀搜索会在传入棋盘上留下幽灵棋子（同一块棋盘被反复污染，
// 导致自对弈结果失真）；共用棋盘时必须传副本。
const cloneBoard = b => b.map(row => row.slice());

function playOne(){
  const board = emptyBoard();
  const history = [];
  let turn = BLACK;
  let winner = 0;            // 0=和棋 1=黑 2=白
  let moves = 0;
  while(moves < SIZE * SIZE){
    let m;
    try{
      m = aiMove(cloneBoard(board), turn, diff, history.map(x => ({ r: x[0], c: x[1] })), forbid);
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

let blackWin = 0, whiteWin = 0, draw = 0, historySum = 0;
const t0 = Date.now();
for(let g = 1; g <= games; g++){
  const { winner, moves } = playOne();
  historySum += moves;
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

// === Markdown 报告输出 ===
const avgMoves = (historySum / Math.max(1, games)).toFixed(1);
const report = [
  "",
  "## 自对弈回归报告",
  "",
  "| 指标 | 值 |",
  "|---|---|",
  "| 难度 | " + diff + " |",
  "| 局数 | " + games + " |",
  "| 耗时 | " + (ms/1000).toFixed(1) + " s |",
  "| 黑胜 | " + blackWin + "（" + (blackWin/total*100).toFixed(1) + "%）|",
  "| 白胜 | " + whiteWin + "（" + (whiteWin/total*100).toFixed(1) + "%）|",
  "| 和棋 | " + draw + " |",
  "| 平均手数 | " + avgMoves + " |",
  "| 单边全胜 | " + (blackWin === total || whiteWin === total ? "⚠️ 是" : "否") + " |",
  "",
  "> 生成时间: " + new Date().toISOString().slice(0, 19).replace("T", " "),
  "",
].join("\n");
process.stdout.write(report);

// === A/B 对比与 JSON 输出 ===
const fs = require("fs");
const resultData = {
  diff, games, ms, blackWin, whiteWin, draw,
  avgMoves: parseFloat(avgMoves),
  oneSided: (blackWin === total || whiteWin === total),
  timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
};
if(outputFile){
  fs.writeFileSync(outputFile, JSON.stringify(resultData, null, 2));
  process.stdout.write("\n结果已保存到 " + outputFile + "\n");
}
if(compareFile){
  try{
    const prev = JSON.parse(fs.readFileSync(compareFile, "utf8"));
    const dBlk = blackWin - prev.blackWin;
    const dWht = whiteWin - prev.whiteWin;
    const dAvg = (parseFloat(avgMoves) - prev.avgMoves);
    process.stdout.write("\n## A/B 对比\n\n");
    process.stdout.write("| 指标 | 基线 | 当前 | 变化 |\n");
    process.stdout.write("|---|---|---|---|\n");
    process.stdout.write("| 难度 | " + prev.diff + " | " + diff + " | — |\n");
    process.stdout.write("| 黑胜 | " + prev.blackWin + "/" + prev.games + " | " + blackWin + "/" + games + " | " + (dBlk >= 0 ? "+" : "") + dBlk + " |\n");
    process.stdout.write("| 白胜 | " + prev.whiteWin + "/" + prev.games + " | " + whiteWin + "/" + games + " | " + (dWht >= 0 ? "+" : "") + dWht + " |\n");
    process.stdout.write("| 平均手数 | " + prev.avgMoves + " | " + avgMoves + " | " + (dAvg >= 0 ? "+" : "") + dAvg.toFixed(1) + " |\n");
    process.stdout.write("| 单边全胜 | " + (prev.oneSided ? "是" : "否") + " | " + (resultData.oneSided ? "是" : "否") + " | — |\n\n");
    process.stdout.write("> 基线文件: " + compareFile + " (" + prev.timestamp + ")\n\n");
  }catch(e){
    process.stdout.write("\n[WARN] 无法读取对比文件 " + compareFile + ": " + e.message + "\n");
  }
}
