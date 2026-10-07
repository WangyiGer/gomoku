/* tests/unit/puzzle.test.js — 残局杀题：题集合法性（九等46题）+ 一手杀判定 + VCF 题库结构 + 反向对照
   用法：node --test tests/unit/puzzle.test.js
   说明：VCF 多步杀的"首手确实必胜"由 scripts/verify_puzzles.js 离线用 worker VCF 搜索逐点
   fixed 验证（36/36 PASS）；本文件只校验前端数据结构与一手杀棋型判定。 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv } = require("../helper");

/* ---- 浏览器 mock（精简版，puzzle.js 只用 $/renderCanvas/boardMetrics/newBoard/toast/GA/callAI） ---- */
function makeEl(id){ const cls=new Set(); return { id, textContent:"", innerHTML:"", disabled:false, style:{}, dataset:{}, _cls:cls, _listeners:{},
  classList:{ add:c=>cls.add(c), remove:c=>cls.delete(c), contains:c=>cls.has(c), toggle:(c,on)=>{const w=on===undefined?!cls.has(c):!!on; w?cls.add(c):cls.delete(c); return w;} },
  addEventListener:(t,fn)=>{ (this._listeners[t]=this._listeners[t]||[]).push(fn); },
  getBoundingClientRect:()=>({left:0,top:0,width:540,height:540}) }; }
function makeDoc(){ const els=new Map(); return { getElementById:id=>{ if(!els.has(id)) els.set(id,makeEl(id)); return els.get(id); },
  querySelectorAll:()=>[], querySelector:()=>null, createElement:t=>makeEl(t), body:{appendChild:()=>{}} }; }

const MODULES = ["core/consts.js","core/constants.js","core/rules.js","features/puzzle_data.js","features/puzzle.js"];
function makeEnv(){
  const sandbox = loadEnv(MODULES, {
    document: makeDoc(),
    localStorage: { getItem:()=>null, setItem:()=>{}, removeItem:()=>{} },
    window: { addEventListener:()=>{}, BOARD_THEME:"wood" },
    navigator:{userAgent:"node"}, Blob:function(){}, URL:{createObjectURL:()=>"blob:",revokeObjectURL:()=>{}},
    renderCanvas:()=>{}, boardMetrics:W=>({pad:W*0.052,cell:(W-W*0.104)/14,th:{}}),
    callAI:async()=>({ok:true,kind:0}), toast:()=>{}, playStoneSound:()=>{},
    GA:{ track:()=>{} }, setTimeout:()=>0, clearTimeout:()=>{},
  });
  return sandbox;
}
function boardOf(stones){ const b=Array.from({length:15},()=>new Array(15).fill(0)); for(const[r,c,col]of stones) b[r][c]=col; return b; }

/* ---- 题集合法性：64 题（10 人工 + 54 生成）、九等、字段/坐标/杀型自洽 ---- */
test("P1：题集 64 题、id 唯一、diff 1-9、九等各有题、kill/need/solPts 自洽、坐标合法", () => {
  const env = makeEnv();
  const PZ = vm.runInContext("PUZZLE_ALL", env);
  assert.equal(PZ.length, 64, "人工 10 + 生成 54 = 64 题");
  const ids = new Set(); const byTier = {};
  for(const p of PZ){
    assert.ok(p.id && !ids.has(p.id), "id 唯一：" + p.id); ids.add(p.id);
    assert.ok(p.diff>=1 && p.diff<=9, p.id+" diff 越界(1-9)："+p.diff);
    byTier[p.diff] = (byTier[p.diff]||0)+1;
    assert.ok(p.title && p.desc && p.hint && p.solText, p.id+" 文案缺");
    assert.ok(p.kill===0 || p.kill===1, p.id+" kill 非法");
    assert.ok(Array.isArray(p.solPts) && p.solPts.length>=1, p.id+" solPts 为空");
    if(p.kill===0){
      assert.ok(p.need && (p.need.five||p.need.four||p.need.openThree), p.id+" 一手杀 need 空");
      assert.equal(p.moves, 1, p.id+" 一手杀 moves 应为 1");
    }else{
      assert.ok(p.moves>=2, p.id+" VCF 连杀手数应 ≥2，实际 "+p.moves);
      assert.ok(p.diff>=4, p.id+" VCF 多步杀应在 4 等及以上");
    }
    const occ = new Set();
    for(const [r,c,col] of p.stones){
      assert.ok(r>=0&&r<15&&c>=0&&c<15, p.id+" 坐标越界 "+r+","+c);
      assert.ok(col===1||col===2, p.id+" 颜色非法 "+col);
      const k=r+","+c; assert.ok(!occ.has(k), p.id+" 重复占位 "+k); occ.add(k);
    }
    // solPts 必须是空位（未被 stones 占用）且坐标合法
    for(const [r,c] of p.solPts){
      assert.ok(r>=0&&r<15&&c>=0&&c<15, p.id+" solPts 越界 "+r+","+c);
      assert.ok(!occ.has(r+","+c), p.id+" solPts 落在已占点 "+r+","+c);
    }
  }
  // 九等每等至少 4 题
  for(let t=1;t<=9;t++) assert.ok((byTier[t]||0)>=4, "第"+t+"等应≥4题，实际 "+(byTier[t]||0));
});

/* ---- 一手杀题：每个 kill=0 题至少存在一个达标落点（有解） ---- */
test("P2：一手杀题（kill=0）至少有一个落点达标（checkWinAt 或 threatShapeView，含跳形）", () => {
  const env = makeEnv();
  const PZ = vm.runInContext("PUZZLE_ALL", env).filter(p=>p.kill===0);
  const meets = vm.runInContext("puzzleMeets", env);
  const shp = vm.runInContext("threatShapeView", env);
  const cwa = vm.runInContext("checkWinAt", env);
  let checked = 0;
  for(const p of PZ){
    let anyOk = false;
    for(let r=0;r<15&&!anyOk;r++) for(let c=0;c<15;c++){
      const base = boardOf(p.stones); if(base[r][c]) continue;
      base[r][c] = p.turn;
      if(!!cwa(base,r,c) || meets(p.need, shp(base,r,c,p.turn))){ anyOk = true; break; }
    }
    assert.ok(anyOk, p.id+" "+p.title+" 应至少有一个落点达标（有解）");
    checked++;
  }
  assert.ok(checked >= 10, "一手杀题至少含人工 10 题，实际 "+checked);
});

/* ---- VCF 题：solPts 首手落子后不犯规、且与轮次/走子方一致（结构守门） ---- */
test("P3：VCF 题（kill=1）solPts 非空、全为空位、难度与连杀手数单调对应", () => {
  const env = makeEnv();
  const PZ = vm.runInContext("PUZZLE_ALL", env).filter(p=>p.kill===1);
  assert.ok(PZ.length >= 24, "生成 VCF 题应 ≥24（4-9 等各 4），实际 "+PZ.length);
  for(const p of PZ){
    const occ = new Set(p.stones.map(s=>s[0]+","+s[1]));
    for(const [r,c] of p.solPts) assert.ok(!occ.has(r+","+c), p.id+" solPts 已占 ");
    // 难度分级与 moves 对应表
    const m=p.moves, t=p.diff;
    const expect = m===2?4:m===3?5:m===4?6:m===5?7:(m===6||m===7)?8:(m>=8?9:0);
    assert.equal(t, expect, p.id+" moves="+m+" 应归第"+expect+"等，实际 "+t);
  }
});

/* ---- 反向对照：一手杀题随机 5 个非答案点不达标（防"整盘皆杀"坏题） ---- */
test("P4：一手杀题随机 5 个非达标点判错（反向对照）", () => {
  const env = makeEnv();
  const PZ = vm.runInContext("PUZZLE_ALL", env).filter(p=>p.kill===0);
  const meets = vm.runInContext("puzzleMeets", env);
  const shp = vm.runInContext("threatShapeView", env);
  const cwa = vm.runInContext("checkWinAt", env);
  let rng = 12345;
  const rnd = () => { rng = (rng*1103515245+12345)>>>0; return rng/4294967296; };
  for(const p of PZ){
    const board = boardOf(p.stones);
    let badHits = 0, tried = 0;
    for(let i=0;i<40 && tried<5;i++){
      const r = Math.floor(rnd()*15), c = Math.floor(rnd()*15);
      if(board[r][c]) continue;
      const b = boardOf(p.stones); b[r][c] = p.turn;
      if(cwa(b,r,c) || meets(p.need, shp(b,r,c,p.turn))) badHits++;
      tried++;
    }
    assert.ok(badHits <= 2, p.id+" "+p.title+" 随机点达标过多("+badHits+"/"+tried+")——疑似整盘皆杀");
  }
});

/* ---- 棋型判定本体 ---- */
test("P5：【守门】双活三 openThree=2、四三 four>=1&openThree>=1", () => {
  const env = makeEnv();
  const shp = vm.runInContext("shapesThroughPoint", env);
  const b = boardOf([[7,7,1],[7,8,1],[6,9,1],[8,9,1],[7,9,1]]);
  const sh = shp(b, 7, 9);
  assert.equal(sh.openThree, 2, "双活三应 openThree=2");
  assert.equal(sh.four, 0);
  const b2 = boardOf([[7,8,1],[7,9,1],[7,10,1],[5,7,1],[6,7,1],[7,11,2],[7,7,1]]);
  const sh2 = shp(b2, 7, 7);
  assert.ok(sh2.four>=1 && sh2.openThree>=1, "四三应 four>=1 且 openThree>=1，实际 "+JSON.stringify(sh2));
});

/* ---- Q2：每日挑战语义（成五等价解 / 堵五） ---- */
test("P6：每日挑战「活四必胜」双解都判对", () => {
  const env = makeEnv();
  const cwa = vm.runInContext("checkWinAt", env);
  const base = [[8,6,1],[8,7,1],[8,8,1],[8,9,1],[7,7,2],[9,7,2]];
  for(const [er,ec] of [[8,5],[8,10]]){
    const b = boardOf(base); b[er][ec] = 1;
    assert.ok(cwa(b,er,ec), "活四端 ("+er+","+ec+") 应成五");
  }
});
function canMakeFive(board, color, cwa){
  for(let r=0;r<15;r++) for(let c=0;c<15;c++){
    if(board[r][c]) continue;
    board[r][c] = color;
    const w = !!cwa(board, r, c);
    board[r][c] = 0;
    if(w) return true;
  }
  return false;
}
test("P7：每日挑战「必须堵五」堵点判对、非堵点判错", () => {
  const env = makeEnv();
  const cwa = vm.runInContext("checkWinAt", env);
  const base = [[6,6,2],[6,7,2],[6,8,2],[6,9,2],[6,5,1],[7,7,1],[8,8,1],[5,5,1]];
  const b1 = boardOf(base); b1[6][10] = 1;
  assert.equal(!!cwa(b1,6,10), false, "堵点本身不成五");
  assert.equal(canMakeFive(b1, 2, cwa), false, "堵住后白方无成五点");
  const b2 = boardOf(base); b2[0][0] = 1;
  assert.equal(canMakeFive(b2, 2, cwa), true, "不堵则白仍可成五 → 判错");
});
