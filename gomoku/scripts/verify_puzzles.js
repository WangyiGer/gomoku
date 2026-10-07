"use strict";
/* 独立校验已生成题库：重建棋盘，重新跑 VCF，逐题核对轮次/杀型/手数/正确首手集合。
   不信任生成器自报，任何一项不符即 FAIL。 */
const fs=require("fs"),path=require("path"),vm=require("vm");
const SRC=path.join(__dirname,"..","src");
const rd=f=>fs.readFileSync(path.join(SRC,f),"utf8");
const sb={Math,JSON,Date,console,postMessage(){},onmessage:null};
vm.createContext(sb); vm.runInContext(rd("core/consts.js")+"\n"+rd("core/rules.js")+"\n"+rd("ai/worker.js"),sb);
const N=15,BLACK=1,WHITE=2;
function eb(){return Array.from({length:N},()=>new Array(N).fill(0));}
const data=JSON.parse(fs.readFileSync(path.join(__dirname,"_puzzles_generated.json"),"utf8"));
let pass=0; const fails=[];
const tierExpect={};
function expectedTier(p){
  if(p.kill===1){
    if(p.moves===2)return 4; if(p.moves===3)return 5; if(p.moves===4)return 6;
    if(p.moves===5)return 7; if(p.moves===6||p.moves===7)return 8; if(p.moves>=8)return 9;
  }
  return 0;
}
for(const p of data){
  const errs=[];
  const b=eb();
  let bl=0,wh=0;
  for(const[r,c,w]of p.stones){ if(b[r][c]) errs.push("重叠子"+r+","+c); b[r][c]=w; if(w===1)bl++;else wh++; }
  const side=p.side, opp=3-side;
  // 轮次合法：轮到 side 时，黑先规则下数量关系
  if(side===BLACK && bl!==wh) errs.push("黑先但黑"+bl+"白"+wh);
  if(side===WHITE && bl!==wh+1) errs.push("白先但黑"+bl+"白"+wh);
  // 对方不能立即成五
  if(sb._wrWinMoves(b,opp).length>0) errs.push("对方可立即成五");
  // first 为空且合法
  if(b[p.first.r][p.first.c]) errs.push("first已占");
  // 一手杀题（tier1-3）：直接棋型核对
  let probe=null;
  sb._wrDeadline=Date.now()+2000;
  try{
    if(p.kill===1) probe=sb._pzVcf(b,side,26,null);
  }catch(e){ errs.push("VCF搜索异常:"+e.message); }
  if(p.kill===1){
    if(!probe) errs.push("重新搜索无VCF（记录moves="+p.moves+"）");
    else{
      if(probe.n!==p.moves) errs.push("手数不符 记录"+p.moves+" 实搜"+probe.n);
      if(probe.r!==p.first.r||probe.c!==p.first.c){
        // first 与搜索最优不同不一定错（等价首手），但必须在 sol 集合内
        if(!p.sol.some(s=>s[0]===probe.r&&s[1]===probe.c)) errs.push("搜索首手不在sol");
      }
    }
  }
  // tier 与手数分级一致（4-9等）
  if(p.tier>=4 && expectedTier(p)!==p.tier) errs.push("tier分级错 "+p.tier+" vs "+expectedTier(p));
  // sol 集合逐点 fixed 验证
  if(!p.sol||!p.sol.length) errs.push("sol为空");
  else{
    if(!p.sol.some(s=>s[0]===p.first.r&&s[1]===p.first.c)) errs.push("first不在sol");
    for(const[r,c]of p.sol){
      if(b[r][c]){ errs.push("sol点已占"+r+","+c); continue; }
      let rr=null; sb._wrDeadline=Date.now()+2000;
      try{ if(p.kill===1) rr=sb._pzVcf(b,side,26,{r,c}); }catch(e){}
      if(!rr) errs.push("sol点("+r+","+c+")fixed验证不成立");
    }
  }
  if(errs.length) fails.push({id:p.id,tier:p.tier,errs}); else pass++;
}
let out="校验 "+data.length+" 题：PASS "+pass+" / FAIL "+fails.length+"\n";
// 分级统计
const byTier={}; for(const p of data){ byTier[p.tier]=(byTier[p.tier]||0)+1; }
out+="各等题数: "+JSON.stringify(byTier)+"\n";
for(const f of fails) out+=f.id+"(第"+f.tier+"等): "+f.errs.join("; ")+"\n";
const dst="C:/Users/lenovo/AppData/Local/Temp/_pz_verify.txt";
require("fs").writeFileSync(dst,out);
console.log(out);
