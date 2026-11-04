"use strict";
/* 诊断：通过同作用域 shim 正确设置 worker 内 let 预算/时限后，对代表性真题求 VCF/VCT。
   用法：node scripts/_diag_real.js [题号 ...] */
const fs = require("fs"), vm = require("vm"), path = require("path");
const SRC = path.join(__dirname, "..", "src");
const rd = f => fs.readFileSync(path.join(SRC, f), "utf8");
// shim 与 worker 拼在同一次 runInContext（同一脚本词法作用域），可访问其 let/const/function，
// 再把包装器挂到 globalThis(=context)，外部即可控制预算与时限。
const SHIM = `
globalThis.__pz = {
  probe: function(board, side, fixed, vctBudget, ms){
    _wrDeadline = Date.now() + ms;
    _pzVctBudget = vctBudget || 60000;
    _wrVcfNodes = 0; _wrVctNodes = 0;
    var v = null;
    try{ v = _pzVcf(board, side, _PZ_VCF_DEPTH, fixed || null); }
    catch(e){ if(e !== _WR_TIMEOUT) throw e; v = null; }
    if(v) return { ok:true, kill:1, r:v.r, c:v.c, moves:v.n };
    var t = null;
    try{ t = _pzVct(board, side, _PZ_VCT_DEPTH, fixed || null); }
    catch(e){ if(e !== _WR_TIMEOUT) throw e; t = null; }
    if(t) return { ok:true, kill:2, r:t.r, c:t.c, moves:t.n };
    return { ok:false, kill:0, r:-1, c:-1, moves:0 };
  }
};`;
const code = rd("core/consts.js") + "\n" + rd("core/rules.js") + "\n" + rd("ai/worker.js") + "\n" + SHIM;
const env = { Math, JSON, Date, console, postMessage(){}, onmessage:null };
vm.createContext(env); vm.runInContext(code, env);
const html = fs.readFileSync(path.join(__dirname, "real_puzzles_source.html"), "utf8");

const re = /<canvas\s+id='([cdm][0-9a-z]+)'>\s*B\s+01\s+01\s+06\s+06\s*([\s\S]*?)<\/canvas>\s*<script>showBoard\('[^']+'\);<\/script>\s*<span class='mfPop'><span class='[^']*'>([\s\S]*?)<\/span>([\s\S]*?)<\/span>/g;
const map = {};
let mm;
while((mm = re.exec(html))){
  const id = mm[1], tail = (mm[3]||"")+" "+(mm[4]||"");
  const rows = mm[2].split(/\r?\n/).map(s => (s.match(/[.xXoO]/g)||[])).filter(a=>a.length);
  if(rows.length!==6 || rows.some(a=>a.length!==6)) continue;
  const kind = id[0]==="c"?"VCT":id[0]==="d"?"VCF":(/VCF/.test(mm[4]||"")?"VCF":"VCT");
  const lvl = parseInt((/Lvl-\s*([123])/.exec(tail)||[,"0"])[1],10);
  const side = /White/.test(tail)?2:1;
  // 题站渲染脚本 cnvsBrdES.js 权威约定：'O'=黑(Blk=1)、'x'/'X'=白(Wht=2)（与其英文文字说明相反，以渲染为准）
  const grid = rows.map(a=>a.map(ch=>(ch==="O"||ch==="o")?1:(ch==="x"||ch==="X"?2:0)));
  map[id] = { kind, lvl, side, grid };
}
function toBoard(p){
  const b = Array.from({length:15},()=>new Array(15).fill(0)); let n=0;
  for(let i=0;i<6;i++)for(let j=0;j<6;j++){ const w=p.grid[i][j]; if(w){ b[i+4][j+4]=w; n++; } }
  return { b, n };
}
function show6(b){
  const lines=[];
  for(let i=4;i<=9;i++){ let s=""; for(let j=4;j<=9;j++){ s += b[i][j]===1?"x ":b[i][j]===2?"O ":". "; } lines.push("   "+s); }
  return lines.join("\n");
}
const ids = process.argv.slice(2).length ? process.argv.slice(2)
  : ["c001","c002","c003","c005","c020","c050","c100","c150","c200","c240","d001","d002","d005","d015","m1a"];
for(const id of ids){
  const p = map[id];
  if(!p){ console.log(id, "未解析到"); continue; }
  const { b, n } = toBoard(p);
  const t0 = Date.now();
  const r = env.__pz.probe(b, p.side, null, 300000, 6000);
  const dt = Date.now()-t0;
  console.log(id, p.kind, "Lvl"+p.lvl, (p.side===1?"黑":"白")+"先", "子"+n,
    "|", r.ok ? ((r.kill===1?"VCF":"VCT")+" 杀 n="+r.moves+" @"+r.r+","+r.c) : "无杀",
    "("+dt+"ms)");
  if(!r.ok) console.log(show6(b));
}
