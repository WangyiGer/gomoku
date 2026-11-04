"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const SRC = path.join(__dirname, "..", "src");
const rd = f => fs.readFileSync(path.join(SRC, f), "utf8");
const consts = rd("core/consts.js"), rules = rd("core/rules.js");
const curWorker = rd("ai/worker.js");
const baseArg = (process.argv.find(a=>a.startsWith("--base="))||"").split("=")[1] || "_ai_variants/worker_v84_reconstructed.js";
const baseWorker = fs.readFileSync(path.join(__dirname, baseArg), "utf8");
function makeEnv(wc){ const code=consts+"\n"+rules+"\n"+wc; const sb={Math,JSON,Date,console,postMessage(){},onmessage:null}; vm.createContext(sb); vm.runInContext(code,sb); return sb; }
const SELF_BASE = process.argv.includes("--self-base");
const cur=makeEnv(SELF_BASE ? baseWorker : curWorker), base=makeEnv(baseWorker);
const BLACK=1, WHITE=2, SIZE=15;
function eb(){return Array.from({length:SIZE},()=>new Array(SIZE).fill(0));}
function playOne(be,we,diff){
  const b=eb(), hist=[]; let turn=BLACK, moves=0;
  while(moves<SIZE*SIZE){
    const env=turn===BLACK?be:we;
    let m; try{ m=env.aiMove(b,turn,diff,hist.map(x=>({r:x[0],c:x[1]})),0); }catch(e){ return {winner:0,moves,err:turn===BLACK?"BERR":"WERR"}; }
    if(!m||m.r===undefined) return {winner:0,moves,err:"bad"};
    b[m.r][m.c]=turn; hist.push([m.r,m.c]); moves++;
    const w=env.checkWinAt(b,m.r,m.c); if(w) return {winner:w.color,moves};
    turn=3-turn;
  }
  return {winner:0,moves};
}
let cw=0,bw=0,dr=0;
const G = parseInt((process.argv.find(a=>a.startsWith("--games="))||"").split("=")[1] || "8", 10);
for(let g=0;g<G;g++){
  const bic=(g%2===0);
  const be=bic?cur:base, we=bic?base:cur;
  const r=playOne(be,we,"hard");
  let won=false;
  if(r.winner===BLACK&&bic) won=true;
  if(r.winner===WHITE&&!bic) won=true;
  if(r.winner===0) dr++; else if(won) cw++; else bw++;
  console.log("G"+(g+1)+": "+(r.winner===1?"黑":r.winner===2?"白":"和")+"("+r.moves+"手) "+(bic?"new=黑":"new=白")+" → "+(r.err?("ERR:"+r.err):(won?"NEW胜":"OLD胜")));
}
console.log("\n新旧对弈 [hard] "+G+"局: NEW "+cw+" · OLD "+bw+" · 和 "+dr);
