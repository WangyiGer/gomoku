/* tests/unit/puzzle.test.js — 残局杀题：100 道网络真题题集合法性 + VCF/VCT 结构 + 棋型判定
   用法：node --test tests/unit/puzzle.test.js
   说明：真题来自日本東海連珠会 6×6 詰連珠官方答案页，由 scripts/gen_real_puzzles.js 解析、
   scripts/_check_real.js 做坐标/子数/首手与 AdvcData 交叉验证；本文件校验前端数据结构与
   棋型判定（threatShapeView/checkWinAt）。真题无一手杀题（kill=0），P2/P4 仅保留占位。 */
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

/* ---- 题集合法性：100 道真题、九等、字段/坐标/杀型/溯源自洽 ---- */
test("P1：题集 100 道真题、id 唯一、diff 1-9、九等各有题、kill/solPts/source 自洽、坐标合法", () => {
  const env = makeEnv();
  const PZ = vm.runInContext("PUZZLE_ALL", env);
  assert.equal(PZ.length, 100, "真题题库应为 100 道，实际 " + PZ.length);
  const ids = new Set(); const byTier = {};
  for(const p of PZ){
    assert.ok(p.id && !ids.has(p.id), "id 唯一：" + p.id); ids.add(p.id);
    assert.ok(p.diff>=1 && p.diff<=9, p.id+" diff 越界(1-9)："+p.diff);
    byTier[p.diff] = (byTier[p.diff]||0)+1;
    assert.ok(p.title && p.desc && p.hint && p.solText, p.id+" 文案缺");
    assert.ok(p.kill===1 || p.kill===2, p.id+" 真题 kill 应为 1(VCF)/2(VCT)，实际 "+p.kill);
    assert.equal(p.turn, 1, p.id+" 真题当前只收黑先题");
    assert.ok((p.time|0) > 0, p.id+" 缺限时 time");
    assert.ok(p.source && p.source.code, p.id+" 缺溯源 source.code");
    assert.ok(p.source.lvl===2 || p.source.lvl===3, p.id+" 真题应全为官方 level-2/3，实际 "+p.source.lvl);
    assert.ok(Array.isArray(p.solPts) && p.solPts.length>=1, p.id+" solPts 为空");
    assert.ok(p.moves>=1 && p.moves===p.source.attMoves, p.id+" moves 应等于官方攻杀手数 attMoves："+p.moves+"/"+p.source.attMoves);
    const occ = new Set();
    for(const [r,c,col] of p.stones){
      assert.ok(r>=4&&r<=10&&c>=4&&c<=10, p.id+" 真题子力应在 6×6 居中作战区(4..10) "+r+","+c);
      assert.ok(col===1||col===2, p.id+" 颜色非法 "+col);
      const k=r+","+c; assert.ok(!occ.has(k), p.id+" 重复占位 "+k); occ.add(k);
    }
    // solPts 必须是空位（未被 stones 占用）且在作战区
    for(const [r,c] of p.solPts){
      assert.ok(r>=0&&r<15&&c>=0&&c<15, p.id+" solPts 越界 "+r+","+c);
      assert.ok(!occ.has(r+","+c), p.id+" solPts 落在已占点 "+r+","+c);
    }
  }
  // 九等每等至少 10 题（实际 1 等 12、其余各 11）
  for(let t=1;t<=9;t++) assert.ok((byTier[t]||0)>=10, "第"+t+"等应≥10题，实际 "+(byTier[t]||0));
});

/* ---- 真题无一手杀题（kill=0），占位保留 ---- */
test("P2：一手杀题（真题题库无 kill=0）", () => {
  const env = makeEnv();
  const one = vm.runInContext("PUZZLE_ALL", env).filter(p=>p.kill===0);
  assert.equal(one.length, 0, "真题题库不应含一手杀题，实际 "+one.length);
});

/* ---- VCF/VCT 真题结构守门：数量、首手空位、类型与溯源一致 ---- */
test("P3：VCF 20 / VCT 80，solPts 非空且为空位，source.kind 与 kill 一致", () => {
  const env = makeEnv();
  const all = vm.runInContext("PUZZLE_ALL", env);
  const vcf = all.filter(p=>p.kill===1);
  const vct = all.filter(p=>p.kill===2);
  assert.equal(vcf.length, 20, "真题 VCF 应为 20，实际 "+vcf.length);
  assert.equal(vct.length, 80, "真题 VCT 应为 80，实际 "+vct.length);
  for(const p of vcf){
    const occ = new Set(p.stones.map(s=>s[0]+","+s[1]));
    for(const [r,c] of p.solPts) assert.ok(!occ.has(r+","+c), p.id+" VCF solPts 已占 ");
    assert.equal(p.source.kind, "VCF", p.id+" kill=1 但 source.kind 非 VCF");
    assert.ok(p.moves>=4, p.id+" VCF 攻杀手数应 ≥4，实际 "+p.moves);
  }
  for(const p of vct){
    const occ = new Set(p.stones.map(s=>s[0]+","+s[1]));
    for(const [r,c] of p.solPts) assert.ok(!occ.has(r+","+c), p.id+" VCT solPts 已占 ");
    assert.equal(p.source.kind, "VCT", p.id+" kill=2 但 source.kind 非 VCT");
  }
});

/* ---- 反向对照（仅对旧一手杀题 kill=0；真题无此类题，集合为空自然通过；
   真题首手唯一性/正确性由 scripts/_check_real.js 用 AdvcData 交叉验证） ---- */
test("P4：一手杀题随机 5 个非达标点判错（反向对照；真题无一手杀，空集合）", () => {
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
