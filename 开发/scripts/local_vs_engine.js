
"use strict";
/**
 * scripts/local_vs_engine.js — 本地 AI(hard) vs Rapfi25 对弈验证
 *
 * 用法：node scripts/local_vs_engine.js [--games 4] [--timeout 8000]
 * 前置：代理已在 127.0.0.1:8766 运行（python gomoku_llm_server.py）
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadEnv, emptyBoard, WORKER_PARTS } = require("../tests/helper");

const args = process.argv.slice(2);
const games = parseInt(args[args.indexOf("--games") + 1] || "4", 10);
const timeoutMs = parseInt(args[args.indexOf("--timeout") + 1] || "8000", 10);
const HOST = "127.0.0.1", PORT = 8766;
const ENGINE = "rapfi25", LOCAL_DIFF = "hard";

const env = loadEnv(WORKER_PARTS);
const { aiMove, checkWinAt } = env;
const BLACK = vm.runInContext("BLACK", env);
const WHITE = vm.runInContext("WHITE", env);
const SIZE = vm.runInContext("SIZE", env);

function askEngine(moves){
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ moves, timeout: timeoutMs, engine: ENGINE });
    const req = http.request({ host: HOST, port: PORT, path: "/ask_engine", method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } },
      res => { let d = ""; res.on("data", c => { d += c; });
        res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); });
    req.on("error", reject);
    req.setTimeout(120000, () => { req.destroy(new Error("代理响应超时")); });
    req.write(body); req.end();
  });
}

async function playOne(localIsBlack){
  const board = emptyBoard();
  const hist = [];
  for(let i = 0; i < SIZE * SIZE; i++){
    const me = i % 2 === 0 ? BLACK : WHITE;
    const mineIsLocal = (i % 2 === 0) === localIsBlack;
    let m;
    if(mineIsLocal){
      m = aiMove(board, me, LOCAL_DIFF, hist.map(h => ({ r: h.r, c: h.c })), 0);
      if(!m) throw new Error("本地 AI 返回空（步 " + i + "）");
    } else {
      const r = await askEngine(hist.map(h => [h.r, h.c]));
      if(!r || !r.ok || !r.move) throw new Error("引擎返回异常: " + JSON.stringify(r).slice(0, 160));
      m = r.move;
    }
    if(m.r === undefined || m.c === undefined || m.r < 0 || m.r >= SIZE || m.c < 0 || m.c >= SIZE)
      throw new Error("坐标异常 " + JSON.stringify(m));
    if(board[m.r][m.c] !== 0) throw new Error("落子占位 " + JSON.stringify(m) + " 步 " + i);
    board[m.r][m.c] = me;
    hist.push({ r: m.r, c: m.c });
    const w = checkWinAt(board, m.r, m.c);
    if(w) return { winner: w.color, moves: hist.length, localIsBlack };
  }
  return { winner: 0, moves: hist.length, localIsBlack };
}

async function main(){
  let probe;
  try {
    probe = await askEngine([]);
    if(!probe || !probe.ok) throw new Error(JSON.stringify(probe).slice(0, 140));
  } catch(e){
    console.error("代理不可用（请先运行 python gomoku_llm_server.py）：" + e.message);
    process.exit(2);
  }
  const t0 = Date.now();
  const res = [];
  for(let g = 0; g < games; g++){
    const localBlack = g % 2 === 0;
    const r = await playOne(localBlack);
    res.push(r);
    const who = (r.winner === 0) ? "和棋" : ((r.winner === BLACK) === r.localIsBlack ? "local" : "engine");
    console.log("第 " + (g + 1) + "/" + games + " 局 黑=" + (localBlack ? "local" : "engine") +
      " → " + (r.winner === 0 ? "和棋" : who + "胜") + "，" + r.moves + " 手");
  }
  const sec = (Date.now() - t0) / 1000;
  let localWin = 0, engineWin = 0, draw = 0;
  res.forEach(r => {
    if(r.winner === 0) draw++;
    else if((r.winner === BLACK) === r.localIsBlack) localWin++;
    else engineWin++;
  });
  const avgMoves = res.reduce((s, r) => s + r.moves, 0) / res.length;
  console.log("\n=== 本地 AI(hard) vs Rapfi25 ===");
  console.log("局数：" + games + "，耗时：" + sec.toFixed(1) + "s");
  console.log("本地胜：" + localWin + "（" + (localWin / games * 100).toFixed(1) + "%）");
  console.log("引擎胜：" + engineWin + "（" + (engineWin / games * 100).toFixed(1) + "%）");
  console.log("和棋：" + draw);
  console.log("平均手数：" + avgMoves.toFixed(1));
}

main().catch(e => { console.error("FATAL:", e.message); process.exit(1); });
