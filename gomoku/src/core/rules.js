"use strict";
/* ================================================================
   core/rules：核心规则与评估共享模块
   ----------------------------------------------------------------
   主线程与 AI Worker 经 build.py 各注入一次（MAIN_PARTS / WORKER_PARTS），
   两边的胜负检测、禁手、棋型评估与胜率映射来自同一份代码，行为永不漂移。
   历史背景：这些逻辑原分散在 core/ 与 ai/ 多个文件中各有镜像副本（曾发生漂移导致
   ReferenceError），现统一为单点维护。
   ================================================================ */

/* ---- 胜负检测 ---- */
function checkWinAt(board, r, c){
  const color = board[r][c];
  if(!color) return null;
  for(const [dr,dc] of DIRS){
    let line = [[r,c]];
    for(let s=1;s<5;s++){ const nr=r+dr*s,nc=c+dc*s; if(inBoard(nr,nc)&&board[nr][nc]===color) line.push([nr,nc]); else break; }
    for(let s=1;s<5;s++){ const nr=r-dr*s,nc=c-dc*s; if(inBoard(nr,nc)&&board[nr][nc]===color) line.unshift([nr,nc]); else break; }
    if(line.length>=5) return { color, line: line.slice(0,5) };
  }
  return null;
}
function hasWin(board){
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    if(board[r][c] && checkWinAt(board,r,c)) return true;
  }
  return false;
}
function boardFull(board){
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++) if(!board[r][c]) return false;
  return true;
}

/* ---- 禁手检测（仅黑棋）：三三 / 四四 / 长连 ----
   forbiddenKind 返回具体禁手类型（"长连"/"四四"/"三三"），合法点返回 null；
   会临时在 (r,c) 放黑子再还原，调用前该点必须为空。
   isForbidden 是其布尔包装，供对局 / Worker 使用，行为与历史完全一致。 */
function forbiddenKind(board, r, c){
  if(board[r][c]) return null;
  board[r][c] = BLACK;
  let fours = 0, threes = 0;
  for(const [dr,dc] of DIRS){
    let cnt = 1;
    let rr = r - dr, cc = c - dc;
    while(inBoard(rr,cc) && board[rr][cc] === BLACK){ cnt++; rr -= dr; cc -= dc; }
    rr = r + dr; cc = c + dc;
    while(inBoard(rr,cc) && board[rr][cc] === BLACK){ cnt++; rr += dr; cc += dc; }
    if(cnt >= 6){ board[r][c] = EMPTY; return "长连"; }
    const cells = [];
    for(let k = -4; k <= 4; k++){
      const nr = r + dr*k, nc = c + dc*k;
      if(!inBoard(nr,nc)) cells.push(2); else cells.push(board[nr][nc]);
    }
    const s = cells.map(v => v === BLACK ? "1" : (v === EMPTY ? "0" : "2")).join("");
    if(hasFourPat(s)) fours++;
    if(hasLiveThreePat(s)) threes++;
  }
  board[r][c] = EMPTY;
  if(fours >= 2) return "四四";
  if(threes >= 2) return "三三";
  return null;
}
function isForbidden(board, r, c){
  return forbiddenKind(board, r, c) !== null;
}
function hasFourPat(s){
  for(let i = 0; i <= 4; i++){
    let ones = 0, zeros = 0;
    for(let j = i; j < i + 5; j++){
      if(s[j] === "1") ones++; else if(s[j] === "0") zeros++;
    }
    if(ones === 4 && zeros === 1) return true;
  }
  return false;
}
function hasLiveThreePat(s){
  if(s.indexOf("01110") >= 0) return true;
  for(let i = 0; i <= 4; i++){
    const w = s.substr(i, 5);
    if(w === "10110" && (i === 0 || s[i-1] === "0")) return true;
    if(w === "11010" && (i + 5 >= 9 || s[i+5] === "0")) return true;
  }
  return false;
}

/* ---- 线扫描棋型评估 ---- */
function getLines(board){
  const lines = [];
  let s;
  for(let r=0;r<SIZE;r++){ s=""; for(let c=0;c<SIZE;c++) s+=board[r][c]; lines.push(s); }
  for(let c=0;c<SIZE;c++){ s=""; for(let r=0;r<SIZE;r++) s+=board[r][c]; lines.push(s); }
  for(let d=-(SIZE-1);d<=SIZE-1;d++){ s=""; for(let r=0;r<SIZE;r++){ const c=r-d; if(c>=0&&c<SIZE) s+=board[r][c]; } if(s.length>=5) lines.push(s); }
  for(let d=0;d<=2*(SIZE-1);d++){ s=""; for(let r=0;r<SIZE;r++){ const c=d-r; if(c>=0&&c<SIZE) s+=board[r][c]; } if(s.length>=5) lines.push(s); }
  return lines;
}
const PATTERNS = [
  [/11111/g, 10000000],          // 五连
  [/011110/g, 1000000],          // 活四
  [/011112|211110/g, 50000],     // 冲四（P5: 60000→50000 减少激进冲四）
  [/011101|10111|11011|11101/g, 50000], // 断四（P5: 60000→50000 同步下调）
  [/01110/g, 12000],             // 活三（P5: 10000→12000 更重进攻威胁）
  [/010110|011010/g, 10800],     // 活三（跳，P5: 9000→10800 同步上调）
  [/001110|011100/g, 5000],      // 半活三
  [/010112|011012|211010/g, 1300], // 眠三（跳）
  [/211100|001112/g, 1000],      // 眠三
  [/10011|11001|10101/g, 800],   // 断三
  [/001100|0010100/g, 800],      // 活二（P5: 500→800 更重视潜力）
  [/010010/g, 640],              // 活二（远跳，P5: 400→640 同步上调）
  [/21100|00112/g, 100],         // 眠二（P5: 60→100 更重视潜力）
  [/001010|010100/g, 80]         // 半眠二（P5: 50→80 同步上调）
];
function lineScore(lineStr, color){
  const opp = 3 - color;
  let s = "";
  for(const ch of lineStr){
    const v = +ch;
    s += v===color ? "1" : (v===opp ? "2" : "0");
  }
  let sc = 0;
  for(const [re, val] of PATTERNS){
    let m;
    while((m = re.exec(s)) !== null){
      sc += val;
      s = s.slice(0, m.index) + "#".repeat(m[0].length) + s.slice(m.index + m[0].length);
      re.lastIndex = 0;
    }
  }
  return sc;
}
/* ---- 位置权重表（弈心开局哲学：中心 > 边缘）---- */
const _POS_WEIGHTS = (() => {
  const w = new Float32Array(SIZE*SIZE);
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const d = Math.max(Math.abs(r-7), Math.abs(c-7));
    w[r*SIZE+c] = Math.max(1, 10 - d*1.2);
  }
  return w;
})();

/* ---- 机动性评分：己方 2 格邻域空位数差 × 权重 ---- */
function _mobility(board, me){
  const opp = 3 - me;
  let myE = 0, oppE = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(!v) continue;
    for(let dr=-2;dr<=2;dr++) for(let dc=-2;dc<=2;dc++){
      const nr=r+dr, nc=c+dc;
      if(!inBoard(nr,nc) || board[nr][nc]) continue;
      if(v === me) myE++; else oppE++;
    }
  }
  return (myE - oppE) * 15;
}

function evaluateFor(board, me){
  const opp = 3 - me;
  let meSc = 0, oppSc = 0;
  /* P1: 位置权重加成——遍历己方/对方棋子，按位置权重加分 */
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(!v) continue;
    const pw = _POS_WEIGHTS[r*SIZE+c] * 50;  // 位置分：中心 500，边缘 50
    if(v === me) meSc += pw; else oppSc += pw;
  }
  const lines = getLines(board);
  for(const l of lines){
    meSc += lineScore(l, me);
    oppSc += lineScore(l, opp);
  }
  /* P1: 机动性评分 */
  return meSc - oppSc + _mobility(board, me);
}

/* ---- 胜率映射：棋型分差 → sigmoid 0~1（主线程实时胜率与复盘共用） ---- */
function winProbRaw(board, me){
  const score = evaluateFor(board, me);
  const K = 42000;
  const z = Math.max(-30, Math.min(30, score / K));
  return 1 / (1 + Math.exp(-z));
}

/* ---- 棋子计数（主线程/Worker 共用） ---- */
function totalStones(board){
  let t = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++) if(board[r][c]) t++;
  return t;
}

/* ---- 难度配置：主线程用 label 渲染档位，Worker 用 root/depth/jitter 搜索 ---- */
/* AI 档位精简：6→4（删除 medium 和 eng，减少重叠） */
const DIFF_CFG = {
  easy:   { label:"入门", root:15, depth:3, jitter:0 },   // Worker 浅搜，快速入门
  hard:   { label:"进阶", root:15, depth:4, jitter:0 },   // Worker 深搜，本地最强
  dsp:    { label:"大师", root:0, depth:0, jitter:0 },    // 云端/融合引擎，兜底本地
  ultra:  { label:"终极", root:0, depth:0, jitter:0 },    // 外部引擎不限时，附引擎选择
};

/* 统计过 (r,c) 的 4 条线上棋型数（调用前 board[r][c] 须已置为落子方）。
   返回 {five,four,openThree}：成五 / 冲四·活四 / 活三 的条数（仅计实体连续连，
   跳四/跳三暂不识别——题库出题已规避）。用于「残局杀题」判定一手是否构成必胜形：
     成五(five>=1) / 双四(four>=2) / 四三(four>=1 且 openThree>=1) / 双三(openThree>=2)。
   共享核心：主线程与 Worker 同源注入，供 puzzle.js 与单测共用。 */
function shapesThroughPoint(board, r, c){
  var color = board[r][c];
  if(!color) return { five:0, four:0, openThree:0 };
  var dirs = [[0,1],[1,0],[1,1],[1,-1]];
  var five = 0, four = 0, openThree = 0;
  function inB(rr, cc){ return rr>=0 && rr<15 && cc>=0 && cc<15; }
  for(var d=0; d<4; d++){
    var dr = dirs[d][0], dc = dirs[d][1];
    var L = 0;
    for(var k=1; k<=4; k++){ var rr=r-dr*k, cc=c-dc*k; if(!inB(rr,cc) || board[rr][cc]!==color) break; L++; }
    var R = 0;
    for(var k=1; k<=4; k++){ var rr=r+dr*k, cc=c+dc*k; if(!inB(rr,cc) || board[rr][cc]!==color) break; R++; }
    var run = 1 + L + R;
    if(run >= 5){ five++; continue; }
    var lr = r-dr*(L+1), lc = c-dc*(L+1);
    var rr2 = r+dr*(R+1), cc2 = c+dc*(R+1);
    var leftEmpty  = inB(lr,lc) && board[lr][lc] === 0;
    var rightEmpty = inB(rr2,cc2) && board[rr2][cc2] === 0;
    if(run === 4 && (leftEmpty || rightEmpty)) four++;
    if(run === 3 && leftEmpty && rightEmpty) openThree++;
  }
  return { five: five, four: four, openThree: openThree };
}

/* 更强的棋型识别（过 (r,c) 四条线，9 格窗口取最强一类）。
   与 AI Worker 同源（原仅 worker.js 内部使用，现移入 core 供残局/学习/每日判定共用），
   修复 shapesThroughPoint 只数"实体连续段"而漏判的：
     跳冲四(XX.XX / X.XXX，缺口可成五)、跳活三(010110 / 011010)。
   返回 {five, fourOpen, fourRush, threeLive, threeSleep, twoLive}：
     five 成五 / fourOpen 活四 / fourRush 冲四(含跳四) / threeLive 活三(含跳活三) /
     threeSleep 眠三 / twoLive 活二（后两项为信息字段）。
   依赖 consts 的 DIRS/inBoard/EMPTY 与本文件 hasFourPat/hasLiveThreePat。 */
function threatOf(board, r, c, color){
  var t = { five:0, fourOpen:0, fourRush:0, threeLive:0, threeSleep:0, twoLive:0 };
  for(var d=0; d<DIRS.length; d++){
    var dr = DIRS[d][0], dc = DIRS[d][1];
    var s = "";
    for(var k=-4; k<=4; k++){
      var nr = r+dr*k, nc = c+dc*k;
      if(!inBoard(nr,nc)) s += "2";
      else { var v = board[nr][nc]; s += (v===color ? "1" : (v===EMPTY ? "0" : "2")); }
    }
    if(/11111/.test(s)) t.five++;
    else if(/011110/.test(s)) t.fourOpen++;
    else if(hasFourPat(s)) t.fourRush++;
    else if(hasLiveThreePat(s)) t.threeLive++;
    else {
      var sleep3 = false;
      for(var i=0;i<=4;i++){ var o=0,z=0; for(var j=i;j<i+5;j++){ if(s[j]==="1")o++; else if(s[j]==="0")z++; } if(o===3 && z===1){ sleep3=true; break; } }
      if(sleep3) t.threeSleep++;
      else if(/0110/.test(s)) t.twoLive++;
    }
  }
  return t;
}

/* threatOf → 残局判定用的三档棋型视图（five/four/openThree）。
   four 合并活四与冲四；openThree 含跳活三。供 puzzle.js / 单测统一口径。 */
function threatShapeView(board, r, c, color){
  var t = threatOf(board, r, c, color);
  return { five:t.five, four:t.fourOpen + t.fourRush, openThree:t.threeLive };
}

