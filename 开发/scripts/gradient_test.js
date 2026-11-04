"use strict";
/**
 * scripts/gradient_test.js — 档位梯度量化：入门(easy，本地算法) vs 终极(rapfi25，离线引擎)
 *
 * 用途：SCORING 维度 1（AI 棋力）10 档口径之一「六档梯度可测」；
 * 口径原文：「档位梯度 = 入门 vs 终极自对弈 20 局，胜场差距 <10 场则记差距不明显」。
 *
 * 用法：node scripts/gradient_test.js [--games 20] [--timeout 3000] [--output <md 路径>]
 * 前置：代理已在 127.0.0.1:8766 运行（python gomoku_llm_server.py）
 *
 * 注意：本脚本测的是「入门 vs 终极」两档的梯度，不等于「普通玩家胜率」（后者需真人 50 局样本）。
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadEnv, emptyBoard, WORKER_PARTS } = require("../tests/helper");

const args = process.argv.slice(2);
const games = parseInt(args[args.indexOf("--games") + 1] || "20", 10);
const timeoutMs = parseInt(args[args.indexOf("--timeout") + 1] || "3000", 10);
const oi = args.indexOf("--output");
const outputFile = oi >= 0 ? args[oi + 1] : null;
const HOST = "127.0.0.1", PORT = 8766;
const ENGINE = "rapfi25", WEAK_DIFF = "easy";
const MAX_TRIES = 3;   // 与前端 H1-H11 一致：引擎返回异常可重试

const env = loadEnv(WORKER_PARTS);
const { aiMove, checkWinAt } = env;
const BLACK = vm.runInContext("BLACK", env);
const SIZE = vm.runInContext("SIZE", env);

function post(p, body){
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: HOST, port: PORT, path: p, method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } },
      res => { let d = ""; res.on("data", c => { d += c; });
        res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); });
    req.on("error", reject);
    req.setTimeout(120000, () => { req.destroy(new Error("代理响应超时")); });
    req.write(data); req.end();
  });
}

// 保活：/hello 让页面计数 +1，否则代理在 PAGE_BYE_GRACE(300s) 后自清理
function keepAlive(){ return post("/hello", {}).catch(() => {}); }

// 引擎出子：若返回已占点，按前端重试语义重发（最多 MAX_TRIES 次）
async function askEngine(moves, board){
  let last = null;
  for (let t = 1; t <= MAX_TRIES; t++){
    const r = await post("/ask_engine", { moves, timeout: timeoutMs, engine: ENGINE });
    if (!r || !r.ok || !r.move) return r;
    last = r;
    if (board[r.move.r][r.move.c] === 0) return r;
    console.log("      [warn] 引擎返回已占点 " + JSON.stringify(r.move) + "，第 " + t + " 次重试");
  }
  return last;
}

const cloneBoard = b => b.map(row => row.slice());

async function playOne(blackIsEngine){
  const board = emptyBoard();
  const hist = [];
  for (let i = 0; i < SIZE * SIZE; i++){
    const me = i % 2 === 0 ? BLACK : 3 - BLACK;
    const mineIsEngine = (i % 2 === 0) === blackIsEngine;
    let m;
    if (mineIsEngine){
      const r = await askEngine(hist.map(h => [h.r, h.c]), board);
      if (!r || !r.ok || !r.move) throw new Error("引擎返回异常: " + JSON.stringify(r).slice(0, 160));
      m = r.move;
      if (board[m.r][m.c] !== 0) throw new Error("引擎重试后仍返回已占点 " + JSON.stringify(m));
    } else {
      // aiMove 的算杀搜索会在传入棋盘上留下幽灵棋子，共用棋盘时必须传副本
      m = aiMove(cloneBoard(board), me, WEAK_DIFF, hist.map(h => ({ r: h.r, c: h.c })), 0);
      if (!m) throw new Error("本地 AI 返回空（步 " + i + "）");
    }
    if (m.r === undefined || m.c === undefined || m.r < 0 || m.r >= SIZE || m.c < 0 || m.c >= SIZE)
      throw new Error("坐标异常 " + JSON.stringify(m));
    if (board[m.r][m.c] !== 0) throw new Error("落子占位 " + JSON.stringify(m) + " 步 " + i);
    board[m.r][m.c] = me;
    hist.push({ r: m.r, c: m.c });
    const w = checkWinAt(board, m.r, m.c);
    if (w) return { winner: w.color, moves: hist.length, engineIsBlack: blackIsEngine };
  }
  return { winner: 0, moves: hist.length, engineIsBlack: blackIsEngine };
}

async function main(){
  await keepAlive();
  let probe;
  try {
    probe = await askEngine([], emptyBoard());
    if (!probe || !probe.ok) throw new Error(JSON.stringify(probe).slice(0, 140));
  } catch(e){
    console.error("代理不可用（请先运行 python gomoku_llm_server.py）：" + e.message);
    process.exit(2);
  }
  const t0 = Date.now();
  const res = [];
  const anomalies = [];
  for (let g = 0; g < games; g++){
    if (g > 0 && g % 5 === 0) await keepAlive();
    const engBlack = g % 2 === 0;
    let r;
    try {
      r = await playOne(engBlack);
    } catch(e){
      anomalies.push("第 " + (g + 1) + " 局（黑=" + (engBlack ? "eng" : "weak") + "）：" + e.message);
      console.log("第 " + (g + 1) + "/" + games + " 局 黑=" + (engBlack ? "eng" : "weak") + " -> 异常中止：" + e.message);
      continue;
    }
    res.push(r);
    const who = r.winner === 0 ? "和棋" : ((r.winner === BLACK) === engBlack ? "eng" : "weak");
    console.log("第 " + (g + 1) + "/" + games + " 局 黑=" + (engBlack ? "eng" : "weak") + " -> " + (r.winner === 0 ? "和棋" : who + "胜") + "，" + r.moves + " 手");
  }
  const sec = (Date.now() - t0) / 1000;
  let engWin = 0, weakWin = 0, draw = 0;
  res.forEach(r => {
    if (r.winner === 0) draw++;
    else if ((r.winner === BLACK) === r.engineIsBlack) engWin++;
    else weakWin++;
  });
  const n = res.length;
  const avgMoves = n ? res.reduce((s, r) => s + r.moves, 0) / n : 0;
  const gap = Math.abs(engWin - weakWin);
  const verdict = gap >= 10 ? "差距明显" : "差距不明显";
  const L = [];
  L.push("# 档位梯度量化报告");
  L.push("");
  L.push("- 日期：" + new Date().toISOString().slice(0, 10));
  L.push("- 强档：**" + ENGINE + "**（离线引擎 / 终极档，单步超时 " + timeoutMs + " ms）");
  L.push("- 弱档：**" + WEAK_DIFF + "**（本地算法 / 入门档）");
  L.push("- 计划局数：" + games + "，完成 " + n + " 局，异常中止 " + anomalies.length + " 局（黑白轮换，各半）");
  L.push("- 耗时：" + sec.toFixed(1) + " s");
  L.push("");
  L.push("| 指标 | 值 |");
  L.push("|---|---|");
  if (n){
    L.push("| 强档胜 | " + engWin + "（" + (engWin / n * 100).toFixed(1) + "%）|");
    L.push("| 弱档胜 | " + weakWin + "（" + (weakWin / n * 100).toFixed(1) + "%）|");
    L.push("| 和棋 | " + draw + " |");
    L.push("| 平均手数 | " + avgMoves.toFixed(1) + " |");
    L.push("| 胜场差 | " + gap + "（口径阈值 10）|");
    L.push("| 判定 | **" + verdict + "** |");
  } else {
    L.push("| 判定 | **无有效对局，无法量化** |");
  }
  L.push("");
  L.push("> 口径：SCORING 维度 1 ——「档位梯度 = 入门 vs 终极自对弈 20 局，胜场差距 <10 场则记差距不明显」。");
  L.push("> 本脚本只测**入门 vs 终极**两档，不代表六档全梯度；更**不等于**「普通玩家胜率」");
  L.push("> （后者需真人 50 局样本，见 docs/待完成/）。");
  if (anomalies.length){
    L.push("");
    L.push("## 异常中止记录");
    L.push("");
    anomalies.forEach(a => L.push("- " + a));
    L.push("");
    L.push("> 引擎偶发返回已占点（代理内部重试一次 + 本脚本再重试 " + MAX_TRIES + " 次后仍未解析）");
    L.push("> 属测试盲区，值得单独排查：见 docs/待完成/06-测试覆盖盲区.md。");
  }
  L.push("");
  L.push("> 生成时间：" + new Date().toISOString());
  L.push("");
  const md = L.join("\n");
  if (outputFile){
    fs.writeFileSync(path.resolve(outputFile), md, "utf8");
    console.log("\n报告已写入 " + path.resolve(outputFile));
  }
  console.log("\n" + md);
  console.log("\n结论：" + verdict + "（胜场差 " + gap + " / 阈值 10，有效 " + n + " 局）");
  return n > 0 && gap >= 10;
}

main().then(ok => process.exit(ok ? 0 : 1)).catch(e => {
  console.error("FATAL:", e.message);
  console.error(e.stack);
  process.exit(1);
});
