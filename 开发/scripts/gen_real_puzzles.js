"use strict";
/* ================================================================
   残局「真题」题库生成器（東海連珠会 詰連珠 6×6 习题，从难到极难 100 道，九等）
   数据源（离线、权威、自包含）：scripts/real_answers/*.html
     - cNNN = VCT（连续威胁胜）  dNNN = VCF（连续冲四胜）
     - 每题函数内含 ProblemHead1(谁先胜) / ProblemHead2(黑白子数，校验用) /
       ProblemData(题面棋子坐标) / HintData(level-1..3) / AnswerData(官方正解线)
   坐标约定（对照题站渲染脚本 cnvsBrdES.js 与答案页逐格核对）：
     - 题站字符 'O'=黑(Blk=1)、'x'=白(Wht=2)（与其英文文字说明相反，以渲染为准）；
       但答案页 ProblemData/AnswerData 直接用 B/W 标色，无歧义，本脚本只认 B/W。
     - 6×6 局部坐标 col,row 均为 1-based(1..6)，文本顶行 row=1；
       居中映射到 15×15(0-based)：r = row+3, c = col+3（占行/列 4..9）。
     - ProblemData 棋子 token = B/W + "00" + col + row（如 B0032 = 黑 col3,row2）。
     - AnswerData 着法 token = B/W + 手数(2位) + col + row（如 B0154 = 黑第1手 col5,row4）。
   选取：只收「黑先、靠成五/连续威胁胜」的题（白先逼禁手题前端成五判定不适用，排除），
        按官方 level + 攻击手数 + VCF/VCT 打难度分，取最难 100，等频分九等(diff 1..9)。
   输出：scripts/_puzzles_real.json（存档/分析）与 src/features/puzzle_data.js（前端题库）
   用法：node scripts/gen_real_puzzles.js          # dry-run，只打印统计
        node scripts/gen_real_puzzles.js --write  # 真正写盘
   ================================================================ */
const fs = require("fs"), path = require("path");
const ANS_DIR = path.join(__dirname, "real_answers");
const SRC = path.join(__dirname, "..", "src");
const WRITE = process.argv.includes("--write");
const TOTAL = parseInt((process.argv.find(a => a.startsWith("--total=")) || "--total=100").split("=")[1], 10);
const OFFSET = 4;                 // 6×6 居中到 15×15 的偏移（0-based r=(row-1)+4 = row+3）
const BLACK = 1, WHITE = 2;

/* ---------- 解析单个答案页文件，返回题目数组 ---------- */
function parseAnswerFile(file){
  const html = fs.readFileSync(file, "utf8");
  const out = [];
  // 每个 function cNNN(){...} 独占一段；函数体内只有圆括号 S 表达式、无大括号，第一个 } 即函数结束
  const fnRe = /function\s+((?:c|d|m)[0-9a-z]+)\s*\(\)\s*\{([\s\S]*?)\}/g;
  let mm;
  while((mm = fnRe.exec(html))){
    const code = mm[1], body = mm[2];
    const headSide = /ProblemHead1='(Black|White) to play and win/.exec(body);
    const headCnt  = /\(B(\d+),\s*W(\d+)\)/.exec(body);
    const lvlM     = /level-([123])/.exec(body);
    const pdM      = /ProblemData='\s*\(([^']*)\)'/.exec(body);
    const adM      = /AnswerData='\s*\(([^']*)\)'/.exec(body);
    out.push({
      code,
      file: path.basename(file),
      side: headSide ? (headSide[1] === "Black" ? BLACK : WHITE) : 0,
      cntB: headCnt ? parseInt(headCnt[1], 10) : -1,
      cntW: headCnt ? parseInt(headCnt[2], 10) : -1,
      lvl: lvlM ? parseInt(lvlM[1], 10) : 0,
      kind: code[0] === "d" ? "VCF" : (code[0] === "c" ? "VCT" : "MISC"),
      pdRaw: pdM ? pdM[1] : "",
      adRaw: adM ? adM[1] : "",
      head: (body.match(/AnswerHead=([\s\S]*?);/) || [,""])[1]
    });
  }
  return out;
}

/* 解析坐标 token：B/W + 4 位数字(d1d2d3d4)。isAnswer=true 时 d1d2 为手数，否则应为 00。
   返回 {w, num, r, c}（r,c 为 15×15 0-based）；非法返回 null。 */
function parseTok(text, idx, isAnswer){
  const M = /([BW])(\d)(\d)(\d)(\d)/g;
  M.lastIndex = idx;
  const m = M.exec(text);
  if(!m || m.index !== idx) return null;
  const w = m[1] === "B" ? BLACK : WHITE;
  const a = +m[2], b = +m[3], col = +m[4], row = +m[5];
  if(col < 1 || col > 6 || row < 1 || row > 6) return null;
  if(!isAnswer && (a !== 0 || b !== 0)) return null;      // ProblemData 前两位必须是 00
  return { w, num: isAnswer ? a * 10 + b : 0, r: row - 1 + OFFSET, c: col - 1 + OFFSET, len: m[0].length };
}

/* 由题面 token 串构造 stones，并做计数/重叠/越界校验 */
function buildStones(rec){
  const stones = [], occ = new Set(); let bl = 0, wh = 0; let bad = 0;
  const re = /[BW]\d\d\d\d/g; let m;
  // 逐 token 严格解析（避免漏网格式）
  const tokRe = /([BW])(\d\d)(\d\d)/g; let t;
  while((t = tokRe.exec(rec.pdRaw))){
    const p = parseTok(rec.pdRaw, t.index, false);
    if(!p){ bad++; continue; }
    const key = p.r + "," + p.c;
    if(occ.has(key)){ bad++; continue; }
    occ.add(key);
    stones.push([p.r, p.c, p.w]);
    if(p.w === BLACK) bl++; else wh++;
  }
  return { stones, bl, wh, bad };
}

/* 解析官方正解线（AnswerData），返回 {line, first, attMoves} 或 null */
function buildSolution(rec, occ){
  if(!rec.adRaw) return null;
  const line = [];
  // B/W 为字面颜色（c 系列，双方着法交替）；D 为"先走攻击方"中性记号（d 系列 VCF，只列攻击方连冲点，
  // 颜色等于先胜方 side）；A/a/X 为参考/逼禁手点，不在 [BWD] 内被天然排除。
  const tokRe = /([BWD])(\d)(\d)(\d)(\d)/g; let t;
  while((t = tokRe.exec(rec.adRaw))){
    const col = +t[4], row = +t[5];
    if(col < 1 || col > 6 || row < 1 || row > 6) continue;   // 源站偶发粘连(如 D063651)只取字母后4位，余字忽略
    const ch = t[1];
    const w = ch === "D" ? rec.side : (ch === "B" ? BLACK : WHITE);
    line.push({ w, num: +t[2] * 10 + (+t[3]), r: row - 1 + OFFSET, c: col - 1 + OFFSET });
  }
  if(!line.length) return null;
  line.sort((a, b) => a.num - b.num || a.r - b.r || a.c - b.c);
  const first = line[0];
  if(first.w !== rec.side) return null;                       // 正解首手方必须等于先胜方
  if(occ.has(first.r + "," + first.c)) return null;           // 首手必须落在空位
  const attMoves = line.filter(s => s.w === rec.side).length; // d 系列全为攻击点；c 系列只计攻击方着法
  return { line, first, attMoves };
}

/* ---------- 主流程 ---------- */
const files = fs.readdirSync(ANS_DIR).filter(f => /^[cdm][0-9a-z]+\.html$/.test(f)).sort();
const all = [];
for(const f of files) all.push(...parseAnswerFile(path.join(ANS_DIR, f)));

const stats = { total: all.length, white: 0, noLvl: 0, badCount: 0, badFirst: 0, noSol: 0, kept: 0 };
const noSolCodes = [], badCodes = [];
const kept = [];
for(const rec of all){
  if(rec.side === WHITE){ stats.white++; continue; }          // 白先（多为逼禁手）题前端暂不支持
  if(!rec.lvl) stats.noLvl++;
  const { stones, bl, wh, bad } = buildStones(rec);
  if(bad){ stats.badCount++; badCodes.push(rec.code + "(格式bad=" + bad + ",B" + bl + "/W" + wh + "应B" + rec.cntB + "/W" + rec.cntW + ")"); continue; }
  if(rec.cntB >= 0 && (bl !== rec.cntB || wh !== rec.cntW)){ stats.badCount++; badCodes.push(rec.code + "(子数B" + bl + "/W" + wh + "应B" + rec.cntB + "/W" + rec.cntW + ")"); continue; }  // 子数强校验
  const occ = new Set(stones.map(s => s[0] + "," + s[1]));
  const sol = buildSolution(rec, occ);
  if(!sol){ stats.noSol++; noSolCodes.push(rec.code); rec._noSolRaw = rec.adRaw.slice(0, 90); continue; }
  if(sol.first.w !== rec.side){ stats.badFirst++; continue; }

  // 难度分：官方 level 为主，攻击手数越长越难，VCT(威胁分支)略难于同手数 VCF，长 VCF 加成
  const lvl = rec.lvl || 2;
  let score = ({ 1: 0, 2: 120, 3: 300 })[lvl] + (sol.attMoves - 1) * 18;
  if(rec.kind === "VCT") score += 10;                        // 同 level 同手数 VCT 分支略多于 VCF，小幅加权
  if(/continuous Fours/i.test(rec.head) && sol.attMoves >= 5) score += 10;
  if(/forbidden|Overline|3-3|4-4/i.test(rec.head)) score += 15;

  kept.push({ rec, stones, sol, score, lvl });
}

// 按难度分降序取最难 TOTAL 道，再升序等频切九等（diff 1 相对最易 … 9 极难；整体均为高难真题）
kept.sort((a, b) => b.score - a.score || a.rec.code.localeCompare(b.rec.code));
const chosen = kept.slice(0, TOTAL);
chosen.sort((a, b) => a.score - b.score || a.rec.code.localeCompare(b.rec.code));
chosen.forEach((it, i) => {
  it.diff = Math.min(9, Math.floor(i * 9 / chosen.length) + 1);
});
chosen.sort((a, b) => a.diff - b.diff || a.rec.code.localeCompare(b.rec.code));

/* 转前端 schema（与 scripts/gen_puzzles.js toFront 字段对齐） */
function toFront(it){
  const p = it.rec, k = it.sol.attMoves, f = it.sol.first;
  const isVcf = p.kind === "VCF";
  const title = (isVcf ? "真题·连续冲四 " : "真题·连续威胁 ") + k + " 手杀";
  const desc = "黑先胜（東海連珠会真题 " + p.code + "，" + p.kind + " / 官方 Lvl-" + it.lvl +
    "）：存在一条强制必胜路线，约 " + k + " 手攻击成五。请执黑找出制胜之路，AI 会全力防守。";
  const hint = isVcf
    ? "正解以连续冲四（VCF）展开：第一手必是冲四叫杀，此后每手逼对方唯一封堵。"
    : "正解以连续活三/冲四威胁（VCT）展开：留意做双威胁、四三与叫杀的先后次序。";
  const solText = "官方正解首手 (" + f.r + "," + f.c + ")，此后 " + p.kind + " 约 " + k +
    " 手攻击成五（東海連珠会 " + p.code + "）。";
  return {
    id: "t" + p.code,
    title: title,
    diff: it.diff,
    cat: "真题杀题",
    turn: BLACK,
    kill: isVcf ? 1 : 2,        // 1=VCF 连续冲四，2=VCT 连续威胁
    moves: k,
    need: null,
    stones: it.stones,
    solPts: [[f.r, f.c]],
    desc: desc,
    hint: hint,
    solText: solText,
    time: 300,                  // 真题难度高，每题限时 5 分钟
    source: { code: p.code, kind: p.kind, lvl: it.lvl, attMoves: k, score: Math.round(it.score),
              line: it.sol.line.map(s => [s.w, s.r, s.c]) }
  };
}

const front = chosen.map(toFront);
const tierCount = {};
for(const q of front) tierCount[q.diff] = (tierCount[q.diff] || 0) + 1;
const lvlCount = {};
for(const it of chosen) lvlCount[it.lvl] = (lvlCount[it.lvl] || 0) + 1;

console.log("答案页文件:", files.length, " 解析题目总数:", stats.total);
console.log("排除-白先题:", stats.white, " 子数/格式异常:", stats.badCount,
  " 无正解:", stats.noSol, " 首手异常:", stats.badFirst, " 无level(已兜底):", stats.noLvl);
console.log("可收录黑先成五题:", kept.length, " 实际选取:", chosen.length);
console.log("入选官方难度分布 Lvl:", JSON.stringify(lvlCount),
  " VCF:", front.filter(q => q.kill === 1).length, " VCT:", front.filter(q => q.kill === 2).length);
console.log("九等分布:", JSON.stringify(tierCount));

/* 诊断：异常/无正解题号 + VCF/VCT 难度分布 + 选取线 cutoff */
if(!WRITE){
  console.log("--- 诊断 ---");
  console.log("子数/格式异常题:", JSON.stringify(badCodes));
  console.log("无正解题(" + noSolCodes.length + "):", noSolCodes.join(","));
  for(const rec of all){ if(rec._noSolRaw) console.log("  [" + rec.code + "] adRaw:", rec._noSolRaw); }
  const vcf = kept.filter(x => x.rec.kind === "VCF").sort((a,b)=>b.score-a.score);
  const vct = kept.filter(x => x.rec.kind === "VCT");
  const lvlOf = arr => { const o={}; for(const x of arr) o[x.lvl]=(o[x.lvl]||0)+1; return JSON.stringify(o); };
  if(vcf.length){
    console.log("可收录 VCF(" + vcf.length + ") lvl分布" + lvlOf(vcf) + " 手数范围" +
      Math.min(...vcf.map(x=>x.sol.attMoves)) + ".." + Math.max(...vcf.map(x=>x.sol.attMoves)) +
      " 最高分" + Math.round(vcf[0].score) + "(" + vcf[0].rec.code + ") 最低" + Math.round(vcf[vcf.length-1].score));
    console.log("VCF 最难15道:", vcf.slice(0,15).map(x=>x.rec.code+"(L"+x.lvl+",k"+x.sol.attMoves+",s"+Math.round(x.score)+")").join(" "));
  }else{
    console.log("可收录 VCF: 0");
  }
  console.log("可收录 VCT(" + vct.length + ") lvl分布" + lvlOf(vct) +
    " 第100名 cutoff score=" + Math.round(kept.slice().sort((a,b)=>b.score-a.score)[Math.min(99,kept.length-1)].score));
}

if(WRITE){
  fs.writeFileSync(path.join(__dirname, "_puzzles_real.json"), JSON.stringify(front, null, 1), "utf8");
  const banner =
    "/* 自动生成，请勿手改。由 scripts/gen_real_puzzles.js 从東海連珠会詰連珠真题答案页产出，\n" +
    "   共 " + front.length + " 道、从难到极难、九等难度。来源：https://tokai-renjukai.pya.jp/JirTa2/6x6E.html\n" +
    "   题面与正解首手(solPts)均取自官方答案；kill=1 连续冲四(VCF)，kill=2 连续威胁(VCT)；turn 恒为黑先。\n" +
    "   重新生成：把官方答案页放入 scripts/real_answers/ 后执行 node scripts/gen_real_puzzles.js --write */\n";
  const js = banner + "var GENERATED_PUZZLES = " + JSON.stringify(front, null, 1) + ";\n";
  fs.writeFileSync(path.join(SRC, "features", "puzzle_data.js"), js, "utf8");
  console.log("已写入 scripts/_puzzles_real.json 与 src/features/puzzle_data.js");
}else{
  console.log("(dry-run，未写盘；加 --write 生效)");
}
