"use strict";
/* ================================================================
   core/rules：核心规则与评估共享模块
   ----------------------------------------------------------------
   主线程与 AI Worker 经 build.py 各注入一次（MAIN_PARTS / WORKER_PARTS），
   两边的胜负检测、禁手、棋型评估与胜率映射来自同一份代码，行为永不漂移。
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

/* ---- 禁手检测（仅黑棋）：三三 / 四四 / 长连 ---- */
function isForbidden(board, r, c){
  if(board[r][c]) return false;
  board[r][c] = BLACK;
  let fours = 0, threes = 0;
  for(const [dr,dc] of DIRS){
    let cnt = 1;
    let rr = r - dr, cc = c - dc;
    while(inBoard(rr,cc) && board[rr][cc] === BLACK){ cnt++; rr -= dr; cc -= dc; }
    rr = r + dr; cc = c + dc;
    while(inBoard(rr,cc) && board[rr][cc] === BLACK){ cnt++; rr += dr; cc += dc; }
    if(cnt >= 6){ board[r][c] = EMPTY; return true; }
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
  if(fours >= 2) return true;
  if(threes >= 2) return true;
  return false;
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
  [/011112|211110/g, 60000],     // 冲四（一端被堵）
  [/011101|10111|11011|11101/g, 60000], // 断四（仍可一步成五）
  [/01110/g, 10000],             // 活三
  [/010110|011010/g, 9000],      // 活三（跳）
  [/001110|011100/g, 5000],      // 半活三
  [/010112|011012|211010/g, 1300], // 眠三（跳）
  [/211100|001112/g, 1000],      // 眠三
  [/10011|11001|10101/g, 800],   // 断三
  [/001100|0010100/g, 500],      // 活二
  [/010010/g, 400],              // 活二（远跳）
  [/21100|00112/g, 60],          // 眠二
  [/001010|010100/g, 50],        // 半眠二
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
function evaluateFor(board, me){
  const opp = 3 - me;
  let meSc = 0, oppSc = 0;
  const lines = getLines(board);
  for(const l of lines){
    meSc += lineScore(l, me);
    oppSc += lineScore(l, opp);
  }
  return meSc - oppSc;
}

/* ---- 胜率映射：棋型分差 → sigmoid 0~1 ---- */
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

/* ---- 难度配置 ---- */
const DIFF_CFG = {
  easy:   { label:"入门", root:15, depth:3, jitter:0   },
  medium: { label:"进阶", root:13, depth:2, jitter:60  },
  hard:   { label:"本地大师", root:15, depth:4, jitter:0 },
  dsp:    { label:"大师", root:0, depth:0, jitter:0 },
  eng:    { label:"地狱", root:0, depth:0, jitter:0 },
  ultra:  { label:"终极", root:0, depth:0, jitter:0 },   // 不限时长·固定 Rapfi 2025
};
