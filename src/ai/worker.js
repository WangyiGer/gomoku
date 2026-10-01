"use strict";
/* ================================================================
   常量（core/consts.js）与核心规则/评估（core/rules.js）由 build.py
   注入 Worker 段，本文件不再重复定义——主线程与 Worker 同源。
   ================================================================ */
function newBoard(){ return Array.from({length:SIZE}, () => new Array(SIZE).fill(EMPTY)); }

function winProb(board, me){
  const score = evaluateFor(board, me);
  const K = 42000;
  const z = Math.max(-30, Math.min(30, score / K));
  return 1 / (1 + Math.exp(-z));
}

/* ---- 威胁分析 + 杀棋层 ---- */
function threatOf(board, r, c, color){
  const t = { five:0, fourOpen:0, fourRush:0, threeLive:0, threeSleep:0, twoLive:0 };
  for(const [dr,dc] of DIRS){
    let cnt = 1, b1 = 0, b2 = 0;
    let nr = r+dr, nc = c+dc;
    while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr+=dr; nc+=dc; }
    if(!inBoard(nr,nc) || board[nr][nc]!==EMPTY) b1 = 1;
    nr = r-dr; nc = c-dc;
    while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr-=dr; nc-=dc; }
    if(!inBoard(nr,nc) || board[nr][nc]!==EMPTY) b2 = 1;
    const open = 2 - b1 - b2;
    if(cnt >= 5) t.five++;
    else if(cnt === 4){ if(open===2) t.fourOpen++; else t.fourRush++; }
    else if(cnt === 3){ if(open===2) t.threeLive++; else t.threeSleep++; }
    else if(cnt === 2 && open===2){ t.twoLive++; }
  }
  return t;
}
function killScore(t){
  if(t.five >= 1) return 1000;
  if(t.fourOpen >= 1) return 100;
  if(t.threeLive >= 2 || (t.fourRush >= 1 && t.threeLive >= 1) || t.fourRush >= 2) return 50;
  return 0;
}
function killerMove(board, me){
  const opp = 3 - me;
  const cands = [];
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    if(board[r][c]) continue;
    let near = false;
    for(let dr=-2;dr<=2 && !near;dr++) for(let dc=-2;dc<=2;dc++){
      const nr=r+dr, nc=c+dc;
      if(inBoard(nr,nc) && board[nr][nc]){ near = true; break; }
    }
    if(near) cands.push([r,c]);
  }
  if(!cands.length) return null;
  for(const [r,c] of cands){
    board[r][c] = me;
    if(checkWinAt(board,r,c)){ board[r][c]=EMPTY; return {move:[r,c], type:"win"}; }
    board[r][c] = EMPTY;
  }
  const oppWins = [];
  for(const [r,c] of cands){
    board[r][c] = opp;
    if(checkWinAt(board,r,c)) oppWins.push([r,c]);
    board[r][c] = EMPTY;
  }
  if(oppWins.length === 1) return {move:oppWins[0], type:"block"};
  let bestForce = null, bestS = 0;
  for(const [r,c] of cands){
    board[r][c] = me;
    const s = killScore(threatOf(board, r, c, me));
    board[r][c] = EMPTY;
    if(s > bestS){ bestS = s; bestForce = [r,c]; }
  }
  if(bestForce && bestS >= 50) return {move:bestForce, type:"force"};
  return null;
}

/* ---- 候选点 + alpha-beta 搜索 ---- */
function getCandidates(board, limit, me){
  const cands = [];
  const opp = 3 - me;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    if(board[r][c]) continue;
    let near = false, h = 0;
    for(let dr=-2;dr<=2;dr++) for(let dc=-2;dc<=2;dc++){
      const nr=r+dr, nc=c+dc;
      if(!inBoard(nr,nc) || !board[nr][nc]) continue;
      near = true;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      const w = dist<=1 ? 4 : 1;
      h += (board[nr][nc]===me ? w*3 : w*2);
    }
    if(near){
      for(const color of [me, opp]){
        board[r][c] = color;
        if(checkWinAt(board, r, c)){
          h += color===me ? 1000000 : 500000;
          board[r][c] = EMPTY;
          break;
        }
        board[r][c] = EMPTY;
      }
      h += 6 - Math.max(Math.abs(r-7), Math.abs(c-7))*0.3;
      cands.push({r, c, h});
    }
  }
  if(!cands.length) return [{r:7, c:7, h:0}];
  cands.sort((a,b) => b.h - a.h);
  return cands.slice(0, limit);
}
let _killer = {};
let _history = {};
const _MM_TT_BITS = 16;
const _MM_TT_SIZE = 1 << _MM_TT_BITS, _MM_TT_MASK = _MM_TT_SIZE - 1;
const _MM_SIDE = 0x2545f491;
const _mmTTKey  = new Float64Array(_MM_TT_SIZE);
const _mmTTVal  = new Float64Array(_MM_TT_SIZE);
const _mmTTDep  = new Int32Array(_MM_TT_SIZE);
const _mmTTFlag = new Int32Array(_MM_TT_SIZE);
let _mmNodes = 0, _mmDeadline = 0;
const _MM_TIMEOUT = {};
const _MM_BUDGET = { easy: 150, medium: 150, hard: 350 };
function _mmHashFull(board){
  let h = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(v) h ^= _wrZobAt(r, c, v);
  }
  return h;
}
function minimax(board, depth, alpha, beta, isMax, me, opp, last, forbid, hash){
  if(last && board[last.r][last.c]){
    const w = checkWinAt(board, last.r, last.c);
    if(w){
      const mul = w.color === me ? 1 : -1;
      return mul * (10000000 - depth);
    }
  }
  const tkey = isMax ? hash : (hash ^ _MM_SIDE);
  const slot = tkey & _MM_TT_MASK;
  if(_mmTTDep[slot] >= depth && _mmTTKey[slot] === tkey){
    const v = _mmTTVal[slot], f = _mmTTFlag[slot];
    if(f === 1) return v;
    if(f === 2 && v >= beta) return v;
    if(f === 3 && v <= alpha) return v;
  }
  if(depth === 0) return evaluateFor(board, me);
  if((++_mmNodes & 1023) === 0 && Date.now() > _mmDeadline) throw _MM_TIMEOUT;
  const limit = depth >= 2 ? 9 : 12;
  let moves = getCandidates(board, limit, me);
  if(!moves.length) return 0;
  if(forbid && me === BLACK){
    moves = moves.filter(m => !isForbidden(board, m.r, m.c));
    if(!moves.length) return 0;
  }
  {
    const k = _killer[depth];
    moves.sort((a, b) => {
      const ka = k && a.r === k.r && a.c === k.c ? 1e8 : 0;
      const kb = k && b.r === k.r && b.c === k.c ? 1e8 : 0;
      const ha = _history[a.r + "," + a.c] || 0;
      const hb = _history[b.r + "," + b.c] || 0;
      return (b.h + kb + hb) - (a.h + ka + ha);
    });
  }
  const a0 = alpha, b0 = beta;
  let best, f;
  if(isMax){
    best = -Infinity;
    for(const m of moves){
      board[m.r][m.c] = me;
      const v = minimax(board, depth-1, alpha, beta, false, me, opp, m, forbid,
                        hash ^ _wrZobAt(m.r, m.c, me));
      board[m.r][m.c] = 0;
      if(v > best) best = v;
      if(best > alpha) alpha = best;
      if(beta <= alpha){
        _killer[depth] = m;
        _history[m.r + "," + m.c] = (_history[m.r + "," + m.c] || 0) + depth * depth;
        break;
      }
    }
  }else{
    best = Infinity;
    for(const m of moves){
      board[m.r][m.c] = opp;
      const v = minimax(board, depth-1, alpha, beta, true, me, opp, m, forbid,
                        hash ^ _wrZobAt(m.r, m.c, opp));
      board[m.r][m.c] = 0;
      if(v < best) best = v;
      if(best < beta) beta = best;
      if(beta <= alpha){
        _killer[depth] = m;
        _history[m.r + "," + m.c] = (_history[m.r + "," + m.c] || 0) + depth * depth;
        break;
      }
    }
  }
  if(best <= a0) f = 3; else if(best >= b0) f = 2; else f = 1;
  _mmTTKey[slot] = tkey; _mmTTVal[slot] = best; _mmTTDep[slot] = depth; _mmTTFlag[slot] = f;
  return best;
}

/* ---- 职业开局库 ---- */
const OPENINGS = {
  blackThird: [
    { name:"花月", pos:[6,8] },
    { name:"浦月", pos:[8,8] },
    { name:"恒星", pos:[7,9] },
    { name:"寒星", pos:[5,7] },
    { name:"残月", pos:[6,9] },
  ],
  black5: {
    "花月": {
      "7,8": [[8,6],[8,8],[8,9]],
      "8,9": [[8,6],[8,8],[7,8]],
    },
    "浦月": {
      "7,8": [[9,9],[8,8]],
      "6,6": [[9,9],[8,8]],
    },
    "恒星": {
      "7,8": [[8,8]],
      "8,7": [[8,8]],
      "8,8": [[7,8]],
      "9,7": [[7,8],[6,9]],
    },
    "寒星": {
      "5,8": [[7,6],[6,6],[6,8]],
      "5,9": [[7,5],[6,6]],
      "4,7": [[8,6],[6,8]],
      "6,9": [[7,5],[6,6],[6,8]],
    },
    "残月": {
      "7,9": [[8,8]],
      "7,6": [[5,6]],
    },
  },
  white4: {
    "6,8": [[7,8],[8,9]],
    "8,8": [[7,8],[6,6]],
    "7,9": [[7,8],[8,7]],
    "5,7": [[5,8],[4,7],[5,9]],
    "6,9": [[7,9],[7,6]],
  },
};

let _opening = null;
function aiMove(board, me, diff, history, forbid){
  _killer = {}; _history = {};
  const cfg = DIFF_CFG[diff];
  forbid = forbid || 0;
  const opp = 3 - me;
  const hist = history || [];
  const hLen = hist.length;
  if(totalStones(board) === 0){
    _opening = null;
    return { r:7, c:7 };
  }
  if(me === BLACK){
    if(hLen === 2){
      const o = OPENINGS.blackThird[Math.floor(Math.random()*OPENINGS.blackThird.length)];
      _opening = o.name;
      return { r:o.pos[0], c:o.pos[1] };
    }
    if(hLen === 4 && _opening){
      const w4 = hist[3];
      const picks = OPENINGS.black5[_opening] && OPENINGS.black5[_opening][w4.r+","+w4.c];
      if(picks && picks.length){
        const p = picks[Math.floor(Math.random()*picks.length)];
        if(board[p[0]][p[1]] === EMPTY) return { r:p[0], c:p[1] };
      }
    }
  }else if(me === WHITE && hLen === 3){
    const b3 = hist[2];
    const picks = OPENINGS.white4[b3.r+","+b3.c];
    if(picks && picks.length){
      const p = picks[Math.floor(Math.random()*picks.length)];
      if(board[p[0]][p[1]] === EMPTY) return { r:p[0], c:p[1] };
    }
  }
  const kill = killerMove(board, me);
  if(kill && !(forbid && me === BLACK && isForbidden(board, kill.move[0], kill.move[1]))){
    return { r:kill.move[0], c:kill.move[1] };
  }
  if(cfg.depth >= 3){
    _wrVcfNodes = 0; _wrVctNodes = 0;
    const _oldDl = _wrDeadline;
    _wrDeadline = Date.now() + 150;
    try{
      if(_wrVcfSearch(board, me, WR_VCF_MAX_DEPTH)){
        const _m = _wrVcfMoves(board, me);
        if(_m.length && !(forbid && me === BLACK && isForbidden(board, _m[0].r, _m[0].c))){
          _wrDeadline = _oldDl; return { r:_m[0].r, c:_m[0].c };
        }
      }
      if(_wrVctSearch(board, me, WR_VCT_MAX_DEPTH)){
        const _m = _wrVctMoves(board, me);
        if(_m.length && !(forbid && me === BLACK && isForbidden(board, _m[0].r, _m[0].c))){
          _wrDeadline = _oldDl; return { r:_m[0].r, c:_m[0].c };
        }
      }
    }catch(_e){
      if(_e !== _WR_TIMEOUT) throw _e;
    }
    _wrDeadline = _oldDl;
  }

  let moves = getCandidates(board, cfg.root, me);
  if(forbid && me === BLACK) moves = moves.filter(m => !isForbidden(board, m.r, m.c));
  if(cfg.depth >= 3){
    for(const m of moves){
      board[m.r][m.c] = me;
      const t = threatOf(board, m.r, m.c, me);
      const e = evaluateFor(board, me);
      board[m.r][m.c] = EMPTY;
      m.h = e + t.fourOpen*1500 + t.threeLive*300 + t.fourRush*220 + t.threeSleep*60 + t.twoLive*12;
    }
    moves.sort((a,b) => b.h - a.h);
  }

  if(cfg.depth === 1){
    let bestVal = -Infinity;
    const scored = [];
    for(const m of moves){
      board[m.r][m.c] = me;
      const v = evaluateFor(board, me) + (Math.random()*2-1)*cfg.jitter;
      board[m.r][m.c] = EMPTY;
      scored.push({m, v});
      if(v > bestVal) bestVal = v;
    }
    const top = scored.filter(x => x.v >= bestVal - cfg.jitter);
    const pick = top[Math.floor(Math.random()*top.length)];
    return pick ? pick.m : moves[0];
  }
  const rootHash = _mmHashFull(board);
  let bestMove = moves[0], bestVal = -Infinity;
  const maxDepth = cfg.depth;
  _mmNodes = 0;
  _mmDeadline = Date.now() + (_MM_BUDGET[diff] || 350);
  for(let d = 1; d <= maxDepth; d++){
    let dBestMove = null, dBestVal = -Infinity, done = true;
    for(const m of moves){
      board[m.r][m.c] = me;
      let v;
      try{
        v = minimax(board, d-1, -Infinity, Infinity, false, me, opp, m, forbid,
                    rootHash ^ _wrZobAt(m.r, m.c, me))
            + (Math.random()*2-1)*cfg.jitter;
      }catch(e){
        if(e !== _MM_TIMEOUT) throw e;
        done = false;
        board[m.r][m.c] = EMPTY;
        break;
      }
      const t = threatOf(board, m.r, m.c, me);
      let oppMax = 0;
      const oc = getCandidates(board, 6, opp);
      for(const om of oc){
        const ot = threatOf(board, om.r, om.c, opp);
        const lv = threatLevel(ot);
        if(lv > oppMax) oppMax = lv;
      }
      board[m.r][m.c] = EMPTY;
      const combo = v + t.fourOpen*1800 + t.threeLive*400 + t.fourRush*300 - oppMax*12000;
      if(combo > dBestVal){ dBestVal = combo; dBestMove = m; }
    }
    if(!done) break;
    bestMove = dBestMove; bestVal = dBestVal;
    if(Math.abs(dBestVal) > 9900000) break;
    if(d < maxDepth && Date.now() > _mmDeadline) break;
    if(dBestMove && d < maxDepth){
      const bi = moves.findIndex(x => x === dBestMove);
      if(bi > 0){ const t = moves[bi]; moves.splice(bi, 1); moves.unshift(t); }
    }
  }
  return bestMove;
}

/* ---- 复盘分析 ---- */
function threatLevel(t){
  if(t.five >= 1) return 5;
  if(t.fourOpen >= 1) return 4;
  if(t.fourRush >= 2 || (t.fourRush >= 1 && t.threeLive >= 1) || t.threeLive >= 2) return 3;
  if(t.fourRush >= 1) return 2;
  if(t.threeLive >= 1) return 1;
  return 0;
}
function nearStone2(board, r, c, d){
  for(let dr=-d;dr<=d;dr++) for(let dc=-d;dc<=d;dc++){
    const nr=r+dr, nc=c+dc;
    if(inBoard(nr,nc) && board[nr][nc]) return true;
  }
  return false;
}
function findFourThreeW(b, me){
  let best = null, bestS = 0;
  const cands = getCandidates(b, 40, me);
  for(const m of cands){
    const r = m.r, c = m.c;
    if(b[r][c]) continue;
    b[r][c] = me;
    const t = threatOf(b, r, c, me);
    b[r][c] = EMPTY;
    const s = (t.fourOpen>=1 ? 1000 : 0) + t.fourRush*100 + t.threeLive*10;
    if((t.fourOpen >= 1 || (t.fourRush >= 1 && t.threeLive >= 1)) && s > bestS){
      bestS = s; best = [r, c];
    }
  }
  return best;
}
function analyzeGame(history, me, isWin){
  const board = newBoard();
  const items = [];
  const recentThreat = [];
  const skipMiss = new Set();
  let attackStreak = 0;
  for(let i=0;i<history.length;i++){
    const h = history[i];
    if(h.color !== me){ board[h.r][h.c] = h.color; continue; }
    const n = i + 1;
    const before = board.map(row => row.slice());
    board[h.r][h.c] = h.color;
    const tm = threatOf(board, h.r, h.c, me);
    if(tm.five>=1 || tm.fourOpen>=1 || tm.fourRush>=1 || tm.threeLive>=1) attackStreak++;
    else attackStreak = 0;
    if(tm.five >= 1){
      items.push({type:'good', n, r:h.r, c:h.c, text:'连成五子，漂亮收官，直接取胜！'});
    }else if(tm.fourOpen >= 1){
      items.push({type:'good', n, r:h.r, c:h.c, text:'形成活四——对方已无法阻挡，这是必胜手。'});
    }else if(tm.fourRush >= 1 && tm.threeLive >= 1){
      items.push({type:'good', n, r:h.r, c:h.c, text:'形成四三杀形（冲四＋活三），对方只能顾一头，接近必胜。'});
    }else if(tm.fourRush >= 2){
      items.push({type:'good', n, r:h.r, c:h.c, text:'双冲四，双重威胁，对方很难兼顾。'});
    }else if(tm.threeLive >= 2){
      items.push({type:'good', n, r:h.r, c:h.c, text:'做出双活三，对方必须立刻防守，攻击效率很高。'});
    }else if(tm.fourRush >= 1){
      items.push({type:'good', n, r:h.r, c:h.c, text:'制造冲四，主动压迫对方。'});
    }else if(tm.threeLive >= 1){
      items.push({type:'good', n, r:h.r, c:h.c, text:'做出活三，持续给对手施压。'});
    }
    if(attackStreak >= 3){
      items.push({type:'good', n, r:h.r, c:h.c, text:'连续进攻第 ' + attackStreak + ' 手——持续用活三/冲四压迫，对手一直疲于防守，节奏很好。'});
    }
    const toBefore = threatOf(before, h.r, h.c, oppOf(me));
    if(toBefore.fourOpen >= 1 || (toBefore.fourRush >= 1 && toBefore.threeLive >= 1) ||
       toBefore.threeLive >= 2 || toBefore.fourRush >= 2){
      items.push({type:'good', n, r:h.r, c:h.c, text:'精准防守——这一手堵住了对方的关键进攻点（活三/冲四），防守意识很好。'});
    }
    const isLastMove = i === history.length - 1;
    const myLv = threatLevel(tm);
    let oppThreat = null, oppLv = 0;
    if(!isLastMove){
      for(const m of getCandidates(board, 30, oppOf(me))){
        const t = threatOf(board, m.r, m.c, oppOf(me));
        const lv = threatLevel(t);
        if(lv > oppLv){ oppLv = lv; oppThreat = { r:m.r, c:m.c, t }; }
      }
      const need = (oppLv >= 3 && myLv < 4) || (oppLv === 2 && myLv < 3) || (oppLv === 1 && myLv === 0);
      if(oppThreat && need){
        const t = oppThreat.t;
        let desc = "";
        if(t.fourOpen >= 1) desc = "对方已形成活四";
        else if(t.fourRush >= 2) desc = "对方已有双冲四";
        else if(t.fourRush >= 1 && t.threeLive >= 1) desc = "对方即将形成四三杀";
        else if(t.threeLive >= 2) desc = "对方已有双活三";
        else if(t.fourRush >= 1) desc = "对方已有一个冲四";
        else desc = "对方有一个活三";
        const tkey = oppThreat.r + "," + oppThreat.c;
        if(!recentThreat.includes(tkey)){
          items.push({type:'improve', n, r:h.r, c:h.c, text:'这手之后，' + desc + '（第' + (oppThreat.r+1) + '行，' + LABELS[oppThreat.c] + '列附近）。如果能先一步处理对方威胁会更稳。'});
          recentThreat.push(tkey);
          if(recentThreat.length > 3) recentThreat.shift();
        }
      }
    }
    if(i >= history.length - 12 && !skipMiss.has(n)){
      let found = false, what = "";
      const ft = findFourThreeW(before, me);
      if(ft && !(ft[0] === h.r && ft[1] === h.c)){
        found = true;
        what = '四三/活四杀（落 ' + LABELS[ft[1]] + (15-ft[0]) + ' 可直接取胜）';
      }
      if(found){
        if(!(tm.five >= 1 || tm.fourOpen >= 1)){
          items.push({type:'improve', n, r:h.r, c:h.c, text:'这手之前其实有' + what + '，错过了必胜机会。平时多练习“算杀”：看到冲四/活三的连续威胁就试着往下算三步。'});
          skipMiss.add(n);
        }
      }
    }
    if(i >= 7 && !nearStone2(board, h.r, h.c, 2) && myLv === 0){
      items.push({type:'improve', n, r:h.r, c:h.c, text:'这一手离战斗区域较远，容易把先手让给对方。中盘要贴着已有棋子落子，抢占要点。'});
    }
  }
  const seen = new Set();
  const out = [];
  for(const it of items){
    const k = it.n + ":" + it.type + ":" + it.text;
    if(seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  const goods = out.filter(i => i.type === "good").slice(0, 4);
  const bads = out.filter(i => i.type === "improve").slice(0, 3);
  const gN = goods.length, bN = bads.length;
  let stars = 3;
  if(bN === 0) stars = gN >= 2 ? 5 : 4;
  else if(gN >= 2) stars = 4;
  else if(bN >= 2) stars = gN >= 1 ? 2 : 1;
  if(!isWin) stars = Math.max(1, stars - 1);
  let summary;
  if(gN === 0 && bN === 0){
    summary = "本局子数较少，先多打几局、看看研习课，培养对棋形的感觉。";
  }else if(bN === 0){
    summary = gN >= 2 ? "攻防俱佳，几乎没有漏洞，保持这个状态！" : "防守滴水不漏，稳稳拿下。";
  }else if(gN === 0){
    summary = "这局问题集中在防守——先处理对方的活三/冲四，再谈进攻。";
  }else{
    summary = "有亮点也有漏洞：" + gN + " 处好棋值得保持，" + bN + " 处需要改进。";
  }
  const stats = {
    moves: history.filter(h => h.color === me).length,
    goods: gN, bads: bN,
    color: me === BLACK ? "黑" : "白",
  };
  return { goods, bads, all: goods.concat(bads), stars, summary, stats };
}

/* ================= 实时胜率：棋型评分 + 迭代加深 αβ 搜索（黑方视角） ================= */
const WR_MAX_DEPTH = 8;
const WR_BRANCH = 20;
const WR_MIN_HEUR = 3.0;
const WR_K = 50000;
const WR_TT_BITS = 20;
const WR_OPENING_BLACK = 0.60;
const WR_BUDGET_DEFAULT = 250;
const WR_VCF_MAX_DEPTH = 24;
const WR_VCT_MAX_DEPTH = 12;
const WR_RHYTHM_BONUS = 2500;
const WR_EXTEND_DEPTH = 2;
const _WR_TIMEOUT = {};
const _WR_TT_SIZE = 1 << WR_TT_BITS, _WR_TT_MASK = _WR_TT_SIZE - 1;
const _wrTTKey  = new Float64Array(_WR_TT_SIZE);
const _wrTTVal  = new Float64Array(_WR_TT_SIZE);
const _wrTTDep  = new Int32Array(_WR_TT_SIZE);
const _wrTTFlag = new Int32Array(_WR_TT_SIZE);
const _wrZob = (() => {
  const n = SIZE*SIZE*3, t = new Int32Array(n);
  let z = 0x9e3779b9;
  for(let i=0;i<n;i++){ z = (Math.imul(z,1664525) + 1013904223) >>> 0; t[i] = z|0; }
  return t;
})();
const _wrZobAt = (r,c,v) => _wrZob[(r*SIZE + c)*3 + (v-1)];
const _wrFlat  = new Int8Array(SIZE*SIZE);
const _wrBoard = Array.from({length:SIZE}, () => new Uint8Array(SIZE));
let _wrHash = 0, _wrHashValid = false;
let _wrCachedHash = 0, _wrCachedProb = null;
const _wrSeen = new Uint8Array(SIZE*SIZE);
const _wrHArr = new Float64Array(SIZE*SIZE);
const _wrPos  = new Int32Array(SIZE*SIZE);
const _wrCR = new Int32Array(SIZE*SIZE);
const _wrCC = new Int32Array(SIZE*SIZE);
const _wrCH = new Float64Array(SIZE*SIZE);

function _wrCopyFlat(flat){
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = flat[r*SIZE+c];
    _wrBoard[r][c] = v;
    _wrFlat[r*SIZE+c] = v;
  }
}
function _wrHashFull(){
  let h = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = _wrBoard[r][c];
    if(v) h ^= _wrZobAt(r,c,v);
  }
  return h;
}
function _wrCandidates(board, limit, me){
  const opp = 3 - me;
  _wrSeen.fill(0); _wrHArr.fill(0); _wrPos.fill(-1);
  let n = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(!v) continue;
    for(let dr=-2;dr<=2;dr++) for(let dc=-2;dc<=2;dc++){
      const nr=r+dr, nc=c+dc;
      if(!inBoard(nr,nc) || board[nr][nc]) continue;
      const idx = nr*SIZE+nc;
      let k = _wrPos[idx];
      if(k < 0){ k = n++; _wrPos[idx]=k; _wrCR[k]=nr; _wrCC[k]=nc; }
      const d = Math.max(Math.abs(dr),Math.abs(dc));
      _wrHArr[idx] += (v===me ? 3 : 2) * (d<=1 ? 4 : 1);
    }
  }
  for(let k=0;k<n;k++){
    const r=_wrCR[k], c=_wrCC[k];
    let h = _wrHArr[r*SIZE+c] + 6 - Math.max(Math.abs(r-7),Math.abs(c-7))*0.3;
    for(const [dr,dc] of DIRS){
      let op=0, nr=r+dr, nc=c+dc;
      while(inBoard(nr,nc) && board[nr][nc]===opp){ op++; nr+=dr; nc+=dc; }
      nr=r-dr; nc=c-dc;
      while(inBoard(nr,nc) && board[nr][nc]===opp){ op++; nr-=dr; nc-=dc; }
      if(op>=3){ h += 200000; break; }
    }
    for(const col of [me, opp]){
      board[r][c]=col;
      if(checkWinAt(board,r,c)){ h += col===me ? 1000000 : 500000; board[r][c]=0; break; }
      board[r][c]=0;
    }
    _wrCH[k]=h;
  }
  for(let i=1;i<n;i++){
    const hr=_wrCH[i], rr=_wrCR[i], cc=_wrCC[i];
    let j=i-1;
    while(j>=0 && _wrCH[j]<hr){ _wrCH[j+1]=_wrCH[j]; _wrCR[j+1]=_wrCR[j]; _wrCC[j+1]=_wrCC[j]; j--; }
    _wrCH[j+1]=hr; _wrCR[j+1]=rr; _wrCC[j+1]=cc;
  }
  while(n>0 && _wrCH[n-1] < WR_MIN_HEUR) n--;
  return Math.min(n, limit);
}
function _wrScanThreats(board, color){
  const t = { fourThree:0, doubleFour:0 };
  const cnt = _wrCandidates(board, 60, color);
  for(let i=0;i<cnt;i++){
    const r=_wrCR[i], c=_wrCC[i];
    board[r][c]=color;
    const th = threatOf(board, r, c, color);
    board[r][c]=0;
    if(th.fourRush >= 2) t.doubleFour = 1;
    if(th.fourRush >= 1 && th.threeLive >= 1) t.fourThree = 1;
  }
  return t;
}
function _countLiveFour(board, color){
  const opp = 3 - color;
  let cnt = 0;
  const lines = getLines(board);
  for(const l of lines){
    let s = "";
    for(const ch of l){
      const v = +ch;
      s += v===color ? "1" : (v===opp ? "2" : "0");
    }
    const re = /011110/g;
    let m;
    while((m = re.exec(s)) !== null){
      cnt++;
      s = s.slice(0, m.index) + "#".repeat(m[0].length) + s.slice(m.index + m[0].length);
      re.lastIndex = 0;
    }
  }
  return cnt;
}
function _hasFive(board, color){
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    if(board[r][c]===color && checkWinAt(board,r,c)) return true;
  }
  return false;
}

function _wrWinMoves(board, color){
  const out = [];
  const n = _wrCandidates(board, 60, color);
  for(let i=0;i<n;i++){
    const r=_wrCR[i], c=_wrCC[i];
    board[r][c]=color;
    if(checkWinAt(board,r,c)) out.push({r,c});
    board[r][c]=0;
  }
  return out;
}
function _wrVcfMoves(board, color){
  const out = [];
  const n = _wrCandidates(board, 60, color);
  for(let i=0;i<n;i++){
    const r=_wrCR[i], c=_wrCC[i];
    board[r][c]=color;
    const w = checkWinAt(board,r,c);
    const th = w ? null : threatOf(board,r,c,color);
    board[r][c]=0;
    if(w) out.push({r,c,sc:1e9});
    else if(th.fourOpen>=1) out.push({r,c,sc:1e8+th.fourOpen*1e7});
    else if(th.fourRush>=1) out.push({r,c,sc:1e7+th.fourRush*1e6});
  }
  out.sort((a,b)=>b.sc-a.sc);
  return out;
}
function _wrVctMoves(board, color){
  const out = [];
  const n = _wrCandidates(board, 60, color);
  for(let i=0;i<n;i++){
    const r=_wrCR[i], c=_wrCC[i];
    board[r][c]=color;
    const w = checkWinAt(board,r,c);
    const th = w ? null : threatOf(board,r,c,color);
    board[r][c]=0;
    if(w) out.push({r,c,sc:1e9});
    else if(th.fourOpen>=1) out.push({r,c,sc:1e8});
    else if(th.fourRush>=1) out.push({r,c,sc:1e7+th.threeLive*1e6});
    else if(th.threeLive>=1) out.push({r,c,sc:1e6});
  }
  out.sort((a,b)=>b.sc-a.sc);
  return out.slice(0, 8);
}
let _wrVcfNodes = 0, _wrVctNodes = 0;
function _wrVcfSearch(board, side, depth){
  if(depth <= 0) return false;
  if((++_wrVcfNodes & 255) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;
  const opp = 3 - side;
  const moves = _wrVcfMoves(board, side);
  for(const m of moves){
    board[m.r][m.c] = side;
    if(checkWinAt(board,m.r,m.c)){ board[m.r][m.c]=0; return true; }
    const th = threatOf(board,m.r,m.c,side);
    if(th.fourOpen >= 1){ board[m.r][m.c]=0; return true; }
    if(_wrWinMoves(board, opp).length > 0){ board[m.r][m.c]=0; continue; }
    const replies = _wrWinMoves(board, side);
    board[m.r][m.c]=0;
    if(!replies.length) continue;
    let allWin = true;
    for(const rp of replies){
      board[rp.r][rp.c] = opp;
      const sub = _wrVcfSearch(board, side, depth-1);
      board[rp.r][rp.c] = 0;
      if(!sub){ allWin = false; break; }
    }
    if(allWin) return true;
  }
  return false;
}
function _wrCanResolveAll(board, side, opp){
  const n = _wrCandidates(board, 40, opp);
  const rs = new Int32Array(40), cs = new Int32Array(40);
  for(let i=0;i<n;i++){ rs[i]=_wrCR[i]; cs[i]=_wrCC[i]; }
  for(let i=0;i<n;i++){
    board[rs[i]][cs[i]]=opp;
    const still = _wrVctMoves(board, side);
    board[rs[i]][cs[i]]=0;
    if(still.length === 0) return true;
  }
  return false;
}
function _wrVctSearch(board, side, depth){
  if(depth <= 0) return false;
  if(_wrVctNodes > 8000) return false;
  if((++_wrVctNodes & 511) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;
  const opp = 3 - side;
  const moves = _wrVctMoves(board, side);
  for(const m of moves){
    board[m.r][m.c] = side;
    if(checkWinAt(board,m.r,m.c)){ board[m.r][m.c]=0; return true; }
    const th = threatOf(board,m.r,m.c,side);
    const kill = th.fourOpen>=1 || th.fourRush>=2 || (th.fourRush>=1 && th.threeLive>=1) || th.threeLive>=2;
    if(kill && !_wrCanResolveAll(board, side, opp)){ board[m.r][m.c]=0; return true; }
    const replies = _wrCanResolveAll(board, side, opp) ? _wrVctMoves(board, opp) : [];
    board[m.r][m.c]=0;
    if(!replies.length) continue;
    let allWin = true;
    for(const rp of replies){
      board[rp.r][rp.c] = opp;
      const sub = _wrVctSearch(board, side, depth-1);
      board[rp.r][rp.c] = 0;
      if(!sub){ allWin = false; break; }
    }
    if(allWin) return true;
  }
  return false;
}
function _wrHasForcedWin(board, side, budgetMs){
  _wrVcfNodes = 0; _wrVctNodes = 0;
  if(_wrVcfSearch(board, side, WR_VCF_MAX_DEPTH)) return 1;
  if(_wrVctSearch(board, side, WR_VCT_MAX_DEPTH)) return 2;
  return 0;
}

let _wrNodes = 0, _wrDeadline = 0;
const _wrKillerR = new Int32Array(WR_MAX_DEPTH*2), _wrKillerC = new Int32Array(WR_MAX_DEPTH*2);
const _wrHist = new Int32Array(SIZE*SIZE);
const _wrLR = new Int32Array(WR_BRANCH), _wrLC = new Int32Array(WR_BRANCH);
let _wrBestR = -1, _wrBestC = -1;
function _wrEvalSeg(board, r, c, dr, dc, color){
  let cnt = 1, b1 = 0, b2 = 0;
  let nr = r+dr, nc = c+dc;
  while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr+=dr; nc+=dc; }
  if(!inBoard(nr,nc) || board[nr][nc] !== EMPTY) b1 = 1;
  nr = r-dr; nc = c-dc;
  while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr-=dr; nc-=dc; }
  if(!inBoard(nr,nc) || board[nr][nc] !== EMPTY) b2 = 1;
  const open = 2 - b1 - b2;
  if(cnt >= 5) return 10000000;
  if(cnt === 4) return open === 2 ? 100000 : 10000;
  if(cnt === 3) return open === 2 ? 8000 : 500;
  if(cnt === 2) return open === 2 ? 400 : 50;
  return 0;
}
function _wrEvalBoard(board){
  let blackSc = 0, whiteSc = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(!v) continue;
    for(const [dr,dc] of DIRS){
      const pr = r-dr, pc = c-dc;
      if(inBoard(pr,pc) && board[pr][pc]===v) continue;
      const seg = _wrEvalSeg(board, r, c, dr, dc, v);
      if(v === BLACK) blackSc += seg; else whiteSc += seg;
    }
  }
  return blackSc - whiteSc;
}
function _wrEvaluate(board, isBlackTurn){
  return _wrEvalBoard(board) + (isBlackTurn ? WR_RHYTHM_BONUS : -WR_RHYTHM_BONUS);
}
function _wrLeafHasFour(board, color, n){
  const cnt = _wrCandidates(board, n, color);
  for(let i=0;i<cnt;i++){
    const r=_wrCR[i], c=_wrCC[i];
    board[r][c]=color;
    const w = checkWinAt(board,r,c);
    const th = w ? null : threatOf(board,r,c,color);
    board[r][c]=0;
    if(w || (th && (th.fourOpen>=1 || th.fourRush>=1))) return true;
  }
  return false;
}
function _wrSearch(board, hash, depth, alpha, beta, isBlack, lr, lc){
  if(lr >= 0 && board[lr][lc]){
    const w = checkWinAt(board, lr, lc);
    if(w){
      const mul = w.color === BLACK ? 1 : -1;
      return mul * (10000000 - (WR_MAX_DEPTH - depth));
    }
  }
  const slot = hash & _WR_TT_MASK;
  if(_wrTTDep[slot] >= depth && _wrTTKey[slot] === hash){
    const v = _wrTTVal[slot], f = _wrTTFlag[slot];
    if(f === 1) return v;
    if(f === 2 && v >= beta) return v;
    if(f === 3 && v <= alpha) return v;
  }
  if(depth === 0){
    const color = isBlack ? BLACK : WHITE;
    if(_wrLeafHasFour(board, color, 8)){
      _wrVcfNodes = 0;
      try{
        if(_wrVcfSearch(board, color, WR_EXTEND_DEPTH + 2)) return (color === BLACK ? 1 : -1) * 9900000;
      }catch(e){ if(e !== _WR_TIMEOUT) throw e; }
    }
    return _wrEvaluate(board, isBlack);
  }
  if((++_wrNodes & 1023) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;
  const color = isBlack ? BLACK : WHITE;
  let cnt = _wrCandidates(board, WR_BRANCH, color);
  if(depth === WR_MAX_DEPTH){
    const ts = _wrVcfMoves(board, 3 - color);
    if(ts.length){
      cnt = _wrCandidates(board, WR_BRANCH, color);
      for(const tt of ts){
        for(let i=0;i<cnt;i++) if(_wrCR[i]===tt.r && _wrCC[i]===tt.c){ _wrCH[i] += 300000; break; }
      }
      for(let i=1;i<cnt;i++){
        const hr=_wrCH[i], rr=_wrCR[i], cc=_wrCC[i];
        let j=i-1;
        while(j>=0 && _wrCH[j]<hr){ _wrCH[j+1]=_wrCH[j]; _wrCR[j+1]=_wrCR[j]; _wrCC[j+1]=_wrCC[j]; j--; }
        _wrCH[j+1]=hr; _wrCR[j+1]=rr; _wrCC[j+1]=cc;
      }
    }
  }
  if(!cnt) return _wrEvaluate(board, isBlack);
  const kl = (depth-1)*2;
  for(let t=0;t<2;t++){
    const kr=_wrKillerR[kl+t], kc=_wrKillerC[kl+t];
    if(kr < 0) continue;
    for(let i=0;i<cnt;i++){
      if(_wrCR[i]===kr && _wrCC[i]===kc && i>0){
        const hr=_wrCH[i], rr=_wrCR[i], cc=_wrCC[i];
        _wrCH[i]=_wrCH[0]; _wrCR[i]=_wrCR[0]; _wrCC[i]=_wrCC[0];
        _wrCH[0]=hr; _wrCR[0]=rr; _wrCC[0]=cc;
        break;
      }
    }
  }
  if(depth === WR_MAX_DEPTH && _wrBestR>=0 && board[_wrBestR][_wrBestC]===0){
    for(let i=0;i<cnt;i++){
      if(_wrCR[i]===_wrBestR && _wrCC[i]===_wrBestC && i>0){
        const hr=_wrCH[i], rr=_wrCR[i], cc=_wrCC[i];
        _wrCH[i]=_wrCH[0]; _wrCR[i]=_wrCR[0]; _wrCC[i]=_wrCC[0];
        _wrCH[0]=hr; _wrCR[0]=rr; _wrCC[0]=cc;
        break;
      }
    }
  }
  for(let i=0;i<cnt;i++){ _wrLR[i]=_wrCR[i]; _wrLC[i]=_wrCC[i]; }
  const a0 = alpha, b0 = beta;
  let best, f = 1;
  if(isBlack){
    best = -Infinity;
    for(let i=0;i<cnt;i++){
      const mr=_wrLR[i], mc=_wrLC[i];
      board[mr][mc]=BLACK;
      let v, cut = false;
      try{
        v = _wrSearch(board, hash ^ _wrZobAt(mr,mc,BLACK), depth-1, alpha, beta, false, mr, mc);
        if(v > best){ best = v; if(depth === WR_MAX_DEPTH){ _wrBestR=mr; _wrBestC=mc; } }
        if(best > alpha) alpha = best;
      }finally{
        board[mr][mc]=0;
        if(beta <= alpha) cut = true;
        if(cut && depth > 1){
          if(_wrKillerR[kl] !== mr || _wrKillerC[kl] !== mc){
            _wrKillerR[kl+1]=_wrKillerR[kl]; _wrKillerC[kl+1]=_wrKillerC[kl];
            _wrKillerR[kl]=mr; _wrKillerC[kl]=mc;
          }
          _wrHist[mr*SIZE+mc] += 2;
        }
      }
      if(beta <= alpha) break;
    }
  }else{
    best = Infinity;
    for(let i=0;i<cnt;i++){
      const mr=_wrLR[i], mc=_wrLC[i];
      board[mr][mc]=WHITE;
      let v, cut = false;
      try{
        v = _wrSearch(board, hash ^ _wrZobAt(mr,mc,WHITE), depth-1, alpha, beta, true, mr, mc);
        if(v < best){ best = v; if(depth === WR_MAX_DEPTH){ _wrBestR=mr; _wrBestC=mc; } }
        if(best < beta) beta = best;
      }finally{
        board[mr][mc]=0;
        if(beta <= alpha) cut = true;
        if(cut && depth > 1){
          if(_wrKillerR[kl] !== mr || _wrKillerC[kl] !== mc){
            _wrKillerR[kl+1]=_wrKillerR[kl]; _wrKillerC[kl+1]=_wrKillerC[kl];
            _wrKillerR[kl]=mr; _wrKillerC[kl]=mc;
          }
          _wrHist[mr*SIZE+mc] += 2;
        }
      }
      if(beta <= alpha) break;
    }
  }
  if(best <= a0) f = 3; else if(best >= b0) f = 2;
  _wrTTKey[slot]=hash; _wrTTVal[slot]=best; _wrTTDep[slot]=depth; _wrTTFlag[slot]=f;
  return best;
}
function _wrSearchRoot(budgetMs, sideToMove){
  _wrDeadline = Date.now() + budgetMs;
  _wrNodes = 0;
  _wrBestR = -1; _wrBestC = -1;
  _wrKillerR.fill(0); _wrKillerC.fill(0);
  _wrHist.fill(0);
  const rootBlack = sideToMove === BLACK;
  let best = _wrEvaluate(_wrBoard, rootBlack);
  for(let d=1; d<=WR_MAX_DEPTH; d++){
    let v;
    try{
      v = _wrSearch(_wrBoard, _wrHash, d, -Infinity, Infinity, rootBlack, -1, -1);
    }catch(e){
      if(e !== _WR_TIMEOUT) throw e;
      break;
    }
    best = v;
    if(Math.abs(v) > 9900000) break;
    if(Date.now() > _wrDeadline) break;
  }
  return best;
}
function _wrWinProbBlack(budgetMs){
  const bWin = _hasFive(_wrBoard, BLACK), wWin = _hasFive(_wrBoard, WHITE);
  if(bWin && wWin) return 0.5;
  if(bWin) return 1;
  if(wWin) return 0;
  let stones = 0;
  for(let i=0;i<SIZE*SIZE;i++) if(_wrFlat[i]) stones++;
  if(stones === 0) return WR_OPENING_BLACK;
  if(_countLiveFour(_wrBoard, BLACK)) return 0.99;
  if(_countLiveFour(_wrBoard, WHITE)) return 0.01;
  _wrDeadline = Date.now() + Math.max(120, budgetMs);
  const turn = (stones % 2 === 1) ? WHITE : BLACK;
  const opp = 3 - turn;
  try{
    const tf = _wrHasForcedWin(_wrBoard, turn, budgetMs);
    if(tf) return turn === BLACK ? 0.99 : 0.01;
  }catch(e){
    if(e !== _WR_TIMEOUT) throw e;
  }
  try{
    const nf = _wrHasForcedWin(_wrBoard, opp, budgetMs);
    if(nf){
      let canBreak = false;
      const n = _wrCandidates(_wrBoard, 20, opp);
      const rs = new Int32Array(20), cs = new Int32Array(20);
      for(let i=0;i<n;i++){ rs[i]=_wrCR[i]; cs[i]=_wrCC[i]; }
      for(let i=0;i<n && !canBreak;i++){
        _wrBoard[rs[i]][cs[i]] = turn;
        try{
          if(!_wrHasForcedWin(_wrBoard, opp, 60)) canBreak = true;
        }catch(e2){ if(e2 !== _WR_TIMEOUT) throw e2; }
        _wrBoard[rs[i]][cs[i]] = 0;
      }
      if(!canBreak) return turn === BLACK ? 0.05 : 0.95;
    }
  }catch(e){
    if(e !== _WR_TIMEOUT) throw e;
  }
  const score = _wrSearchRoot(budgetMs, turn);
  const z = Math.max(-30, Math.min(30, score / WR_K));
  return 1 / (1 + Math.pow(10, -z));
}

function _hasFiveFlat(flat, color){
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    if(flat[r*SIZE+c] !== color) continue;
    for(const [dr,dc] of DIRS){
      let cnt=1;
      for(let s=1;s<5;s++){ const nr=r+dr*s,nc=c+dc*s; if(inBoard(nr,nc)&&flat[nr*SIZE+nc]===color) cnt++; else break; }
      for(let s=1;s<5;s++){ const nr=r-dr*s,nc=c-dc*s; if(inBoard(nr,nc)&&flat[nr*SIZE+nc]===color) cnt++; else break; }
      if(cnt>=5) return true;
    }
  }
  return false;
}

function wrHandleWinProb(flat, lastMove, budgetMs){
  if(flat && flat.length === SIZE*SIZE){
    const bWin = _hasFiveFlat(flat, BLACK), wWin = _hasFiveFlat(flat, WHITE);
    if(bWin || wWin) return bWin && wWin ? 0.5 : (bWin ? 1 : 0);
    let hash = 0;
    if(lastMove && lastMove.r>=0 && lastMove.c>=0 && lastMove.color &&
       _wrHashValid && _wrFlat[lastMove.r*SIZE+lastMove.c] === 0){
      hash = _wrHash ^ _wrZobAt(lastMove.r, lastMove.c, lastMove.color);
    }else{
      _wrCopyFlat(flat);
      hash = _wrHashFull();
    }
    _wrCopyFlat(flat);
    _wrHash = hash; _wrHashValid = true;
    if(_wrCachedProb !== null && _wrCachedHash === hash) return _wrCachedProb;
    const _sb = _wrBoard.map(row => row.slice());
    const _sh = _wrHash, _sv = _wrHashValid;
    try{
      _wrCachedProb = _wrWinProbBlack(budgetMs || WR_BUDGET_DEFAULT);
    }finally{
      for(let _i=0;_i<SIZE;_i++) _wrBoard[_i].set(_sb[_i]);
      _wrHash = _sh; _wrHashValid = _sv;
    }
    _wrCachedHash = hash;
    return _wrCachedProb;
  }
  return _wrWinProbBlack(budgetMs || WR_BUDGET_DEFAULT);
}

onmessage = function(e){
  const { id, type } = e.data;
  try{
    if(type === "move"){
      const { board, me, diff, history, forbid } = e.data;
      if(!history || history.length === 0) _opening = null;
      const move = aiMove(board, me, diff, history || [], forbid || 0);
      let prob = null;
      if(move){
        board[move.r][move.c] = me;
        prob = winProb(board, me);
        board[move.r][move.c] = EMPTY;
      }
      postMessage({ id, ok:true, move, prob });
    }else if(type === "winprob"){
      const { board, lastMove, budgetMs } = e.data;
      postMessage({ id, ok:true, prob: wrHandleWinProb(board, lastMove, budgetMs) });
    }else if(type === "analyze"){
      const { history, me, isWin } = e.data;
      postMessage({ id, ok:true, result: analyzeGame(history || [], me, isWin) });
    }else{
      postMessage({ id, ok:false, err:"unknown type: " + type });
    }
  }catch(err){
    postMessage({ id, ok:false, err: String((err && err.stack) || err) });
  }
};
