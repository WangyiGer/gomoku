"use strict";
/* 真题题库完整性校验（生成后自检）：node scripts/_check_real.js
   校验 _puzzles_real.json / puzzle_data.js 中每道题的坐标、子数、首手、字段合法性，
   并对若干已知官方答案做坐标映射抽查。退出码非 0 表示有问题。 */
const fs = require("fs"), path = require("path");
const file = path.join(__dirname, "..", "src", "features", "puzzle_data.js");
const txt = fs.readFileSync(file, "utf8");
const m = txt.match(/var GENERATED_PUZZLES = (\[[\s\S]*\]);/);
if(!m){ console.error("FAIL: 找不到 GENERATED_PUZZLES"); process.exit(1); }
const a = JSON.parse(m[1]);
const err = [];
const cnt = q => q.stones.reduce((o, s) => { o[s[2]] = (o[s[2]] || 0) + 1; return o; }, {});
let minR = 99, maxR = -1, minC = 99, maxC = -1;
for(const q of a){
  const occ = new Set();
  for(const s of q.stones){
    const r = s[0], c = s[1], w = s[2];
    if(r < 0 || r > 14 || c < 0 || c > 14) err.push(q.id + " 坐标越界 " + r + "," + c);
    const k = r + "," + c;
    if(occ.has(k)) err.push(q.id + " 子力重叠 " + k);
    occ.add(k);
    if(w !== 1 && w !== 2) err.push(q.id + " 非法色值 " + w);
    minR = Math.min(minR, r); maxR = Math.max(maxR, r); minC = Math.min(minC, c); maxC = Math.max(maxC, c);
  }
  if(!q.solPts || !q.solPts.length){ err.push(q.id + " 无首手"); continue; }
  const f = q.solPts[0];
  if(occ.has(f[0] + "," + f[1])) err.push(q.id + " 首手落在已有子 " + f);
  if(f[0] < 4 || f[0] > 9 || f[1] < 4 || f[1] > 9) err.push(q.id + " 首手不在6x6作战区 " + f);
  if(q.turn !== 1) err.push(q.id + " 非黑先");
  if(q.diff < 1 || q.diff > 9) err.push(q.id + " 难度越界 " + q.diff);
  if(q.kill !== 1 && q.kill !== 2) err.push(q.id + " kill 非法 " + q.kill);
  if(!q.source || !q.source.code) err.push(q.id + " 缺溯源 source");
}
// 已知官方答案抽查（6x6 1-based col,row → 15x15 0-based r=row+3,c=col+3）
const expect = {
  td001: { sol: [5, 9], stones: 14, cnt: { 1: 10, 2: 4 }, kill: 1, moves: 6 },  // D0162 col6,row2；B10 W4；VCF 6
  td019: { sol: [6, 7], kill: 1, moves: 10 },                                  // D0143 col4,row3（AdvcData 1 B43）；VCF 10
};
function check(id, e){
  const q = a.find(x => x.id === id);
  if(!q){ err.push("缺少 " + id); return; }
  if(e.sol && (q.solPts[0][0] !== e.sol[0] || q.solPts[0][1] !== e.sol[1]))
    err.push(id + " 首手映射 " + JSON.stringify(q.solPts[0]) + " 应为 " + JSON.stringify(e.sol));
  if(e.stones && q.stones.length !== e.stones) err.push(id + " 子数 " + q.stones.length + " 应为 " + e.stones);
  if(e.cnt){ const c = cnt(q); if(c[1] !== e.cnt[1] || c[2] !== e.cnt[2]) err.push(id + " 黑白子数 " + JSON.stringify(c)); }
  if(e.kill && q.kill !== e.kill) err.push(id + " kill " + q.kill + " 应为 " + e.kill);
  if(e.moves && q.moves !== e.moves) err.push(id + " moves " + q.moves + " 应为 " + e.moves);
}
check("td001", expect.td001);
check("td019", expect.td019);

/* 全量交叉验证：从答案页另一个官方字段 AdvcData（正解树/线性着法）独立提取首手，
   与生成器取自 AnswerData 的 solPts 比对。AdvcData 首个 B/W 两位坐标即主分支第一手
   （c 系列为 S 表达式树 "( B54 ( W44 ..))"，d 系列为编号线 "6 (( 1 B62 W63 )..)"）。 */
const ansDir = path.join(__dirname, "real_answers");
const advcFirst = {};
if(fs.existsSync(ansDir)){
  for(const f of fs.readdirSync(ansDir).filter(x => /\.html$/.test(x))){
    const html = fs.readFileSync(path.join(ansDir, f), "utf8");
    const fnRe = /function\s+((?:c|d|m)[0-9a-z]+)\s*\(\)\s*\{([\s\S]*?)\}/g; let fm;
    while((fm = fnRe.exec(html))){
      const code = fm[1], body = fm[2];
      const am = /AdvcData='([^']*)'/.exec(body);
      if(am){
        const cm = /([BW])([1-6])([1-6])/.exec(am[1]);   // 首个坐标 = 主正解首手
        if(cm) advcFirst[code] = { w: cm[1] === "B" ? 1 : 2, r: (+cm[3]) + 3, c: (+cm[2]) + 3 };
      }
    }
  }
}
let crossChecked = 0;
for(const q of a){
  const code = q.source && q.source.code;
  const ref = advcFirst[code];
  if(!ref){ err.push(q.id + " 答案页无 AdvcData 首手（" + code + "）"); continue; }
  crossChecked++;
  if(ref.w !== 1) err.push(q.id + " AdvcData 首手非黑（" + code + " w=" + ref.w + "），黑先题异常");
  if(ref.r !== q.solPts[0][0] || ref.c !== q.solPts[0][1])
    err.push(q.id + " 首手与 AdvcData 不一致：题库 " + JSON.stringify(q.solPts[0]) + " vs Advc " + JSON.stringify([ref.r, ref.c]));
}
console.log("AdvcData 交叉验证首手:", crossChecked, "题");

// 九等题数与 id 唯一性（占位）
const ids = new Set(); for(const q of a) ids.add(q.id);
if(ids.size !== a.length) err.push("id 有重复");
const tier = {}; for(const q of a) tier[q.diff] = (tier[q.diff] || 0) + 1;

console.log("题数:", a.length, " 唯一id:", ids.size);
console.log("九等分布:", JSON.stringify(tier));
console.log("VCF(kill1):", a.filter(q => q.kill === 1).length, " VCT(kill2):", a.filter(q => q.kill === 2).length);
console.log("子力坐标范围 r " + minR + ".." + maxR + "，c " + minC + ".." + maxC + "（应均在 4..9）");
const d001 = a.find(x => x.id === "td001");
console.log("抽查 td001: 首手", JSON.stringify(d001.solPts[0]), " 子数", d001.stones.length,
  " 黑白", JSON.stringify(cnt(d001)), " kill", d001.kill, " moves", d001.moves, " diff", d001.diff);
const d019 = a.find(x => x.id === "td019");
console.log("抽查 td019: 首手", JSON.stringify(d019.solPts[0]), " moves", d019.moves, " diff", d019.diff);
if(err.length){
  console.error("\nFAIL " + err.length + " 项:\n" + err.slice(0, 30).join("\n"));
  process.exit(1);
}
console.log("\nPASS：真题题库全部校验通过");
