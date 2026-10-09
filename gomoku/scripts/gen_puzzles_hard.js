"use strict";
/* ================================================================
   残局题库生成器（九等难度）
   思路：引导式撒子构造中局杀形 → worker VCF/VCT 算杀判定杀型与攻击手数
        → 按九等分级 → 8/9 等 VCT 题经 rapfi25 引擎交叉验证
   输出：scripts/_puzzles_generated.json（供合并进 src/features/puzzle.js）
   用法：node scripts/gen_puzzles.js [--tries=20000] [--seed=20261003]
   ================================================================ */
const fs=require("fs"),vm=require("vm"),path=require("path"),http=require("http");
const SRC=path.join(__dirname,"..","src");
const rd=f=>fs.readFileSync(path.join(SRC,f),"utf8");
const code=rd("core/consts.js")+"\n"+rd("core/rules.js")+"\n"+rd("ai/worker.js");
const env={Math,JSON,Date,console,postMessage(){},onmessage:null};
vm.createContext(env); vm.runInContext(code,env);

const N=15, BLACK=1, WHITE=2, DIRS=[[0,1],[1,0],[1,1],[1,-1]];
const TRIES=parseInt((process.argv.find(a=>a.startsWith("--tries="))||"").split("=")[1]||"20000",10);
let seed=parseInt((process.argv.find(a=>a.startsWith("--seed="))||"").split("=")[1]||"20261003",10);
function rnd(){ seed|=0; seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }
function ri(a,b){ return a+Math.floor(rnd()*(b-a+1)); }
function pick(arr){ return arr[Math.floor(rnd()*arr.length)]; }
function eb(){ return Array.from({length:N},()=>new Array(N).fill(0)); }
function inB(r,c){ return r>=0&&r<N&&c>=0&&c<N; }

/* 沿方向放一组子：shape 为相对步长上的棋子（1=att，0=空跳过，2=def） */
function putLine(b,origin,d,shape,whoMap){
  for(let i=0;i<shape.length;i++){
    const r=origin[0]+d[0]*i, c=origin[1]+d[1]*i;
    if(!inB(r,c)) return false;
    if(shape[i]===1){ if(b[r][c]) return false; b[r][c]=whoMap.att; }
    else if(shape[i]===2){ if(b[r][c]) return false; b[r][c]=whoMap.def; }
  }
  return true;
}
function neighbors(b,r,c,rad){
  const out=[];
  for(let dr=-rad;dr<=rad;dr++)for(let dc=-rad;dc<=rad;dc++){
    if(!dr&&!dc)continue; const rr=r+dr,cc=c+dc;
    if(inB(rr,cc)&&!b[rr][cc])out.push([rr,cc]);
  }
  return out;
}
function countStones(b){
  let bl=0,wh=0; for(let r=0;r<N;r++)for(let c=0;c<N;c++){ if(b[r][c]===1)bl++; else if(b[r][c]===2)wh++; }
  return {bl,wh};
}

/* 引导撒子：多策略混合 */
function genBoard(){
  const side = rnd()<0.72 ? BLACK : WHITE;
  const att=side, def=3-side;
  const wm={att,def};
  const b=eb();
  const cr=ri(6,8), cc=ri(6,8);
  const d1=pick(DIRS);
  let d2=pick(DIRS); while(d2===d1) d2=pick(DIRS);
  const strat=ri(0,4);
  const shapes3=[[1,1,1],[1,0,1,1],[1,1,0,1],[1,1,1,0,1]]; // 三连/跳三
  const shapes2=[[1,1],[1,0,1]];
  const o1=[cr+ri(-1,1),cc+ri(-1,1)];
  if(strat===0){ // 双三段（VCF 温床）
    if(!putLine(b,o1,d1,pick(shapes3),wm)) return null;
    const o2=[o1[0]+d2[0]*ri(0,1)+ri(-1,1), o1[1]+d2[1]*ri(0,1)+ri(-1,1)];
    if(!putLine(b,o2,d2,pick(shapes3),wm)) return null;
  }else if(strat===1){ // 三 + 跳三
    if(!putLine(b,o1,d1,pick(shapes3),wm)) return null;
    const o2=[cr+d2[0]*ri(-1,2), cc+d2[1]*ri(-1,2)];
    if(!putLine(b,o2,d2,pick([[1,0,1,1],[1,1,0,1],[1,1,1]]),wm)) return null;
  }else if(strat===2){ // 多二段散布（VCT 温床）
    for(let k=0;k<3;k++){
      const dd=k===0?d1:(k===1?d2:pick(DIRS));
      const oo=[cr+ri(-2,2),cc+ri(-2,2)];
      if(!putLine(b,oo,dd,pick(shapes2),wm)) {/*容忍*/}
    }
  }else if(strat===3){ // 长阵：两方向铺开（长 VCF/VCT）
    if(!putLine(b,o1,d1,pick([[1,1,1],[1,0,1,1],[1,1,1,0,1]]),wm)) return null;
    if(!putLine(b,[cr+d2[0],cc+d2[1]],d2,pick([[1,1,1],[1,1,0,1]]),wm)) return null;
    if(!putLine(b,[cr-d1[0]*2,cc-d1[1]*2],d1,[1,1],wm)) {/*容忍*/}
  }else{ // 纯活二网（VCT 温床）：只布活二/跳二，不放现成三段，避免被 VCF 抢先
    const dd=[d1,d2,pick(DIRS)];
    for(let k=0;k<3;k++){
      const oo=[cr+ri(-2,2),cc+ri(-2,2)];
      putLine(b,oo,dd[k],pick([[1,1],[1,0,1]]),wm);
    }
    putLine(b,[cr+ri(-1,1),cc+ri(-1,1)],dd[2],[1,1],wm);
  }
  // 收集攻击子
  function collectAtt(){
    const pts=[]; for(let r=0;r<N;r++)for(let c=0;c<N;c++) if(b[r][c]===att) pts.push([r,c]); return pts;
  }
  let attPts=collectAtt();
  // 攻击散子先放（0-2），再据攻击子总数确定防守子数，使轮次天然合法
  const attExtra=ri(0,2);
  for(let k=0;k<attExtra;k++){ const ap=pick(attPts); const cands=neighbors(b,ap[0],ap[1],2).filter(p=>!b[p[0]][p[1]]); if(cands.length){const p=pick(cands);b[p[0]][p[1]]=att;} }
  attPts=collectAtt();
  const cnt0=countStones(b);
  const attCount = side===BLACK ? cnt0.bl : cnt0.wh;
  const defTarget = attCount + (side===WHITE?1:0);   // 黑先：黑攻则黑白相等；白攻则黑=白+1
  // 战区空点池（攻击子周边 2 格）
  let zone=[];
  for(const ap of attPts) zone=zone.concat(neighbors(b,ap[0],ap[1],2));
  for(let k=zone.length-1;k>0;k--){ const j=Math.floor(rnd()*(k+1)); [zone[k],zone[j]]=[zone[j],zone[k]]; }
  let defNow = side===BLACK ? cnt0.wh : cnt0.bl, guard=0, zi=0;
  while(defNow<defTarget && guard<400){
    guard++;
    if(zi>=zone.length){ // 池子用完再扩一圈
      zone=[]; for(const ap of attPts) zone=zone.concat(neighbors(b,ap[0],ap[1],3)); zi=0;
      for(let k=zone.length-1;k>0;k--){ const j=Math.floor(rnd()*(k+1)); [zone[k],zone[j]]=[zone[j],zone[k]]; }
      if(guard>300) break;
    }
    const p=zone[zi++]; if(p&&inB(p[0],p[1])&&!b[p[0]][p[1]]){ b[p[0]][p[1]]=def; defNow++; }
  }
  if(defNow!==defTarget) return null;
  return {b,side};
}

/* 首手棋型 → 一手杀等级（1/2/3），非一手杀返回 0 */
function oneMoveTier(env,b,side,r,c){
  b[r][c]=side;
  let tier=0;
  if(env.checkWinAt(b,r,c)) tier=1;
  else{
    const th=env.threatOf(b,r,c,side);
    if(th.fourOpen>=1) tier=1;
    else if(th.fourRush>=2) tier=3;
    else if(th.fourRush>=1 && th.threeLive>=1) tier=2;
    else if(th.threeLive>=2) tier=3;
  }
  b[r][c]=0;
  return tier;
}
/* 分级：返回 1..9 或 0（不收）。九等全部用数学可靠的一手杀 + VCF 连续冲四杀：
   1=一步成五 2=四三 3=双三/双四（一手杀）；4..9 按 VCF 连续冲四攻击手数分级。
   VCF 为准强制序列（每手冲四、对方堵点显式枚举），答案数学可靠，不依赖易超时的 VCT。 */
function classify(env,b,side,res){
  const tier=oneMoveTier(env,b,side,res.r,res.c);
  if(tier >= 1 && tier < MIN_DIFF) return 0; // 过滤简单的一手杀（tier 1-3）
  if(tier) return tier; // tier 4+ 一手杀（理论上不会有，但保留）
  if(res.kill===1){ // VCF 连续冲四，moves=攻击手数
    if(res.moves===2) return 4;
    if(res.moves===3) return 5;
    if(res.moves===4) return 6;
    if(res.moves===5) return 7;
    if(res.moves===6||res.moves===7) return 8;
    if(res.moves>=8) return 9;
  }
  return 0;
}
function stonesOf(b){
  const s=[]; for(let r=0;r<N;r++)for(let c=0;c<N;c++) if(b[r][c]) s.push([r,c,b[r][c]]);
  return s;
}
function sig(stones){ return stones.map(s=>s.join(",")).sort().join("|"); }

/* rapfi25 交叉验证（仅 VCT）。把残局棋盘转成黑先交替上色的 moves 序列 */
function engineVerify(stones, side, solSet, cb){
  const blacks=stones.filter(s=>s[2]===1).map(s=>[s[0],s[1]]);
  const whites=stones.filter(s=>s[2]===2).map(s=>[s[0],s[1]]);
  const moves=[];
  if(side===BLACK){
    if(blacks.length!==whites.length) return cb(null);
    for(let i=0;i<blacks.length;i++){ moves.push(blacks[i]); moves.push(whites[i]); }
  }else{
    if(blacks.length!==whites.length+1) return cb(null);
    for(let i=0;i<whites.length;i++){ moves.push(blacks[i]); moves.push(whites[i]); }
    moves.push(blacks[blacks.length-1]);
  }
  const payload=JSON.stringify({moves, engine:"rapfi25", timeout:4000, forbid:false});
  const req=http.request({host:"127.0.0.1",port:8766,path:"/ask_engine",method:"POST",
    headers:{"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload)}, timeout:12000},
    r=>{ let d=""; r.on("data",x=>d+=x); r.on("end",()=>{
      try{ const j=JSON.parse(d); if(j.ok&&j.move){ cb(solSet.has(j.move.r+","+j.move.c)); } else cb(null); }
      catch(e){ cb(null); }
    }); });
  req.on("error",()=>cb(null)); req.on("timeout",()=>{req.destroy();cb(null);});
  req.write(payload); req.end();
}

const PER_TIER=6;  // 只生成 diff 4+ 的难题
const buckets={}; for(let t=1;t<=9;t++) buckets[t]=[];
const MIN_DIFF=4; // 最小难度等级
const seen=new Set();
let generated=0, scanned=0, withKill=0;
const vcfHist={};   // VCF 攻击手数分布（观察长连杀稀缺度）
function allFull(){ for(let t=MIN_DIFF;t<=9;t++) if(buckets[t].length<PER_TIER) return false; return true; }
for(let it=0; it<TRIES; it++){
  if(allFull()) break;
  const g=genBoard(); if(!g) continue;
  generated++;
  const b=g.b, side=g.side, opp=3-side;
  if(env._wrWinMoves(b,opp).length>0) continue;          // 快筛1：对方不能立即成五
  const vcfM=env._wrVcfMoves(b,side);
  const vctM=env._wrVctMoves(b,side);
  if(vcfM.length===0 && vctM.length===0) continue;       // 快筛2：攻击方有三/四威胁雏形
  scanned++;
  let res=null;
  if(vcfM.length>0){                                     // 冲四/活四手 → VCF（准强制、快而可靠）
    env._wrDeadline=Date.now()+1200;
    try{ const v=env._pzVcf(b,side,26,null); if(v) res={kill:1,r:v.r,c:v.c,moves:v.n}; }catch(e){}
  }
  if(!res) continue;
  if(res.kill===1) vcfHist[res.moves]=(vcfHist[res.moves]||0)+1;
  const tier=classify(env,b,side,res);
  if(!tier || buckets[tier].length>=PER_TIER) continue;
  const stones=stonesOf(b), sg=sig(stones);
  if(seen.has(sg)) continue; seen.add(sg);
  withKill++;
  // 正确首手集合：只在冲四候选点（≤10）上 fixed 验证，快速且覆盖等价好手
  const cands = env._wrVcfMoves(b,side);
  const sol=[];
  for(let k=0;k<Math.min(cands.length,10);k++){
    const m=cands[k]; let rr=null;
    try{ env._wrDeadline=Date.now()+1200; rr=env._pzVcf(b,side,26,{r:m.r,c:m.c}); }catch(e){ rr=null; }
    if(rr) sol.push([m.r,m.c]);
  }
  if(!sol.some(p=>p[0]===res.r&&p[1]===res.c)) sol.unshift([res.r,res.c]);
  buckets[tier].push({tier, side, kill:res.kill, moves:res.moves, first:{r:res.r,c:res.c},
    sol, nStones:stones.length, stones, engineAgree:undefined});
}

// VCF 为准强制数学序列，无需引擎交叉验证；输出 JSON（校验用）+ 前端 puzzle_data.js
function boardFromStones(stones){ const b=Array.from({length:15},()=>new Array(15).fill(0)); for(const[r,c,w]of stones)b[r][c]=w; return b; }
/* 一手杀题（tier1-3）：按 first 点实际 threatOf 棋型动态生成 need，
   保证与前端 threatShapeView 口径一致（含跳四/跳活三），避免写死 need 漏判跳形。 */
function oneMoveShape(p){
  const b=boardFromStones(p.stones); b[p.first.r][p.first.c]=p.side;
  return env.threatOf(b,p.first.r,p.first.c,p.side);
}
function toFront(p){
  const sideName=p.side===1?"黑":"白";
  let need=null,title,desc,hint,solText,kill,moves;
  if(p.tier<=3){
    kill=0; moves=1;
    const t=oneMoveShape(p);
    if(t.five>=1){ need={five:1}; title="一击成五";
      desc=sideName+"先：找出立即成五的一手。"; hint="四连只差一子——补缺口或端口即成五。";
    }else if(t.fourOpen>=1){ need={four:1}; title="活四必杀";
      desc=sideName+"先：一手做出两端皆空的活四，下一手必成五。"; hint="让你的四连两端都留空，对方堵不住。";
    }else if(t.fourRush>=1 && t.threeLive>=1){ need={four:1,openThree:1}; title="四三杀";
      desc=sideName+"先：一手同时形成冲四与活三，对方无法兼顾。"; hint="找一个点，同时点亮一条四线和一条三线。";
    }else if(t.fourRush>=2){ need={four:2}; title="双冲四";
      desc=sideName+"先：一手造出两个冲四（含跳四），对方只能堵住一处。"; hint="两条方向各差一子成四，交汇点即解。";
    }else if(t.threeLive>=2){ need={openThree:2}; title="双活三";
      desc=sideName+"先：一手同时形成两个活三（含跳活三），双三难以同防。"; hint="找两条活三方向的交汇点。";
    }else if(t.fourRush>=1){ need={four:1}; title="冲四叫杀";
      desc=sideName+"先：一手形成冲四，逼对方封堵并开启胜势。"; hint="补成四连的缺口，让对方必须应。";
    }else{ need={openThree:1}; title="活三先手";
      desc=sideName+"先：一手形成活三，占据进攻要点。"; hint="做出两端皆空的活三。"; }
  }else{
    kill=1; moves=p.moves; title="连续冲四 · "+moves+" 手连杀";
    desc=sideName+"先：存在一条连续冲四（VCF）的强制必胜路线，共 "+moves+" 手攻击。找出开启连杀的第一手。";
    hint="VCF 的第一手必然是冲四（让对方不得不堵）——从成四点入手。";
  }
  solText = kill===1
    ? "正解首手 ("+p.first.r+","+p.first.c+")。此后连续冲四 "+moves+" 手成五，对方全程只能被动封堵。"
    : "参考解 ("+p.first.r+","+p.first.c+")。";
  return {id:p.id,title:title,diff:p.tier,cat:"杀题",turn:p.side,kill:kill,moves:moves,
    need:need,stones:p.stones,solPts:p.sol,desc:desc,hint:hint,solText:solText};
}
function finish(){
  const out=[];
  for(let t=1;t<=9;t++){
    buckets[t].forEach((p,idx)=>{
      p.id="g"+t+"_"+(idx+1);
      delete p.engineAgree;
      out.push(p);
    });
  }
  fs.writeFileSync(path.join(__dirname,"_puzzles_generated.json"), JSON.stringify(out,null,1),"utf8");
  // 前端数据文件（build.py 在 puzzle.js 前拼接）
  const front=out.map(toFront);
  const js="/* 自动生成，请勿手改。由 scripts/gen_puzzles.js 产出，共 "+front.length+" 题、九等难度。\n"
    +"   每题 solPts 为经 VCF 搜索 fixed 验证的全部正确首手；kill=0 一手杀，kill=1 连续冲四(VCF)。 */\n"
    +"var GENERATED_PUZZLES = "+JSON.stringify(front,null,1)+";\n";
  fs.writeFileSync(path.join(SRC,"features","puzzle_data.js"), js, "utf8");
  console.log("生成局面尝试(合法):",generated," 含强制杀:",withKill);
  console.log("VCF手数分布:",JSON.stringify(vcfHist));
  for(let t=1;t<=9;t++){
    console.log("第"+t+"等: "+buckets[t].length+" 题");
  }
  console.log("输出 scripts/_puzzles_generated.json 与 src/features/puzzle_data.js，共 "+out.length+" 题");
}
finish();