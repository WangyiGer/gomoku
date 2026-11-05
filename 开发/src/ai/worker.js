"use strict";
/* ================================================================
   常量（core/consts.js）与核心规则/评估（core/rules.js）由 build.py
   注入 Worker 段，本文件不再重复定义——主线程与 Worker 同源，
   杜绝镜像代码漂移。
   ================================================================ */
function newBoard(){ return Array.from({length:SIZE}, () => new Array(SIZE).fill(EMPTY)); }





function winProb(board, me){
  const score = evaluateFor(board, me);
  const K = 42000;
  const z = Math.max(-30, Math.min(30, score / K));
  return 1 / (1 + Math.exp(-z));
}


/* ---- 威胁分析 + 杀棋层 ---- */
/* threatOf（棋型识别，含跳冲四/跳活三）已移至 core/rules.js，主线程与 Worker 同源共用，
   保证残局判定与 AI 搜索口径一致。Worker 通过 WORKER_PARTS 注入的 rules.js 直接调用。 */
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
function _fastRunThreat(board, r, c, color){
  /* 轻量连续威胁等级(仅候选排序用,不含跳形;跳形由正式 threatOf 在决策层处理)。
     返回 5=成五 / 4=成四 / 3=活三 / 0=无。O(4 方向) 连续扫描,比 9 格窗口 threatOf 快得多。 */
  let best = 0;
  for(const [dr,dc] of DIRS){
    let cnt = 1, open = 0;
    let nr = r+dr, nc = c+dc;
    while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr+=dr; nc+=dc; }
    if(inBoard(nr,nc) && board[nr][nc]===EMPTY) open++;
    nr = r-dr; nc = c-dc;
    while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr-=dr; nc-=dc; }
    if(inBoard(nr,nc) && board[nr][nc]===EMPTY) open++;
    if(cnt >= 5) return 5;
    if(cnt === 4) best = Math.max(best, 4);
    else if(cnt === 3 && open === 2) best = Math.max(best, 3);
  }
  return best;
}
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
        const isMe = color === me;
        if(checkWinAt(board, r, c)){
          h += isMe ? 1000000 : 500000;
          board[r][c] = EMPTY;
          break;
        }
        const ft = _fastRunThreat(board, r, c, color);   // 威胁感知排序:四/三优先
        if(ft >= 4) h += isMe ? 100000 : 50000;           // 成四 / 堵四
        else if(ft === 3) h += isMe ? 8000 : 4000;        // 活三 / 堵活三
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
/* L5: αβ 增强——杀手着法 + 历史启发。β 剪枝时记录着法，同层优先搜索，剪枝率显著提升（等效加深）。 */
let _killer = {};    // killer[depth] = {r,c}
let _history = {};   // history["r,c"] = score
/* ---- L5c: 主走子搜索置换表（独立于胜率 _wrTT*，负责 aiMove 迭代加深）----
   Zobrist 复用 _wrZob 确定性随机表；key 用局面哈希异或行棋方常数，
   保证同一棋盘「轮到 me / 轮到 opp」两种节点不串值（minimax 为 me 视角）。 */
const _MM_TT_BITS = 16;                      // 2^16 = 65536 条（约 1.5MB，Worker 内存换剪枝命中）
const _MM_TT_SIZE = 1 << _MM_TT_BITS, _MM_TT_MASK = _MM_TT_SIZE - 1;
const _MM_SIDE = 0x2545f491;                 // 行棋方分隔常数：minimax 值随「谁走」变化
const _mmTTKey  = new Float64Array(_MM_TT_SIZE);
const _mmTTVal  = new Float64Array(_MM_TT_SIZE);
const _mmTTDep  = new Int32Array(_MM_TT_SIZE);
const _mmTTFlag = new Int32Array(_MM_TT_SIZE);   // 0=空 1=精确 2=下界(β截断) 3=上界(α截断)
let _mmNodes = 0, _mmDeadline = 0;               // 迭代加深节点/时间预算（aiMove 设置）
const _MM_TIMEOUT = {};                          // 迭代加深超时哨兵（唯一对象，throw 判等用）
const _MM_BUDGET = { easy: 150, hard: 350 };   // 迭代加深时间预算（毫秒）- 4档精简后只有 easy/hard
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
  const tkey = isMax ? hash : (hash ^ _MM_SIDE);   // me/opp 节点分开存（同局面两方视角值不同）
  const slot = tkey & _MM_TT_MASK;
  if(_mmTTDep[slot] >= depth && _mmTTKey[slot] === tkey){
    const v = _mmTTVal[slot], f = _mmTTFlag[slot];
    if(f === 1) return v;
    if(f === 2 && v >= beta) return v;
    if(f === 3 && v <= alpha) return v;
  }
  if(depth === 0){
    return evaluateFor(board, me);   // 静态评估;组合威胁由 VCF/VCT 算杀与 killerMove 处理(叶节点 evalCombo 有地平线效应,移除)
  }
  if((++_mmNodes & 1023) === 0 && Date.now() > _mmDeadline) throw _MM_TIMEOUT;  // 每 1024 节点查预算
  const limit = depth >= 2 ? 9 : 12;
  let moves = getCandidates(board, limit, me);
  if(!moves.length) return 0;
  if(forbid && me === BLACK){   // 禁手：黑棋候选排除三三/四四/长连点
    moves = moves.filter(m => !isForbidden(board, m.r, m.c));
    if(!moves.length) return 0;
  }
  {   // L5: 走法排序——杀手着法置顶 + 历史启发加分（在 getCandidates 原启发序之上）
    const k = _killer[depth];
    moves.sort((a, b) => {
      const ka = k && a.r === k.r && a.c === k.c ? 1e8 : 0;
      const kb = k && b.r === k.r && b.c === k.c ? 1e8 : 0;
      const ha = _history[a.r + "," + a.c] || 0;
      const hb = _history[b.r + "," + b.c] || 0;
      return (b.h + kb + hb) - (a.h + ka + ha);
    });
  }
  const a0 = alpha, b0 = beta;   // 初始窗口：判断存表是精确/上界/下界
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
  if(best <= a0) f = 3; else if(best >= b0) f = 2; else f = 1;   // 上界/下界/精确
  _mmTTKey[slot] = tkey; _mmTTVal[slot] = best; _mmTTDep[slot] = depth; _mmTTFlag[slot] = f;
  return best;
}

/* ---- 职业开局库（DIFF_CFG 已并入 core/rules.js）---- */
/* A1 扩容：基础 5 开局（项目已验证的直指定式）+ 天元旋转自动生成 20 个变体。
   黑3/白4/黑5 坐标由旋转函数绕天元 (7,7) 生成，保证合法；应手随形状旋转自然成立。
   黑5 禁手点由 aiMove 落点处 isForbidden 过滤（见 black5 分支）。 */
const _rot = (r, c, k) => {
  for(let i = 0; i < k; i++){ const nr = c, nc = 14 - r; r = nr; c = nc; }
  return [r, c];
};
const _BASE_OPENINGS = [
  { name:"花月", third:[6,8],
    b5:{ "7,8":[[8,6],[8,8],[8,9]], "8,9":[[8,6],[8,8],[7,8]], "9,7":[[8,8],[8,9]] } },
  { name:"浦月", third:[8,8],
    b5:{ "7,8":[[9,9],[9,8]], "6,6":[[9,9],[8,7]], "9,8":[[8,6],[8,7]] } },
  { name:"恒星", third:[7,9],
    b5:{ "7,8":[[8,8]], "8,7":[[8,8]], "8,8":[[7,8]], "9,7":[[7,8],[6,9]] } },
  { name:"寒星", third:[5,7],
    b5:{ "5,8":[[7,6],[6,6],[6,8]], "5,9":[[7,5],[6,6]], "4,7":[[8,6],[6,8]], "6,9":[[7,5],[6,6],[6,8]] } },
  { name:"残月", third:[6,9],
    b5:{ "7,9":[[8,8]], "7,6":[[5,6]], "8,10":[[8,8],[9,9]] } },
  /* P2 开局库扩容：新增 5 个专业开局（疏星/角田月/花月强变/浦月强变/禁手进攻） */
  { name:"疏星", third:[4,7],
    b5:{ "5,7":[[6,6],[6,8]], "3,7":[[5,6],[5,8]], "4,6":[[5,7],[6,7]], "4,8":[[5,7],[6,7]] } },
  { name:"角田月", third:[6,6],
    b5:{ "7,6":[[8,6],[8,7]], "6,7":[[8,6],[8,7]], "5,5":[[6,7],[7,6]], "6,8":[[5,6],[7,6]] } },
  { name:"花月强", third:[6,8],
    b5:{ "7,8":[[8,6],[8,8],[7,9]], "8,9":[[8,6],[7,8]], "9,7":[[8,8],[7,9],[9,9]] } },
  { name:"浦月强", third:[8,8],
    b5:{ "7,8":[[9,9],[8,9],[9,7]], "6,6":[[9,9],[8,7]], "9,8":[[8,6],[8,7],[9,7]] } },
  { name:"禁手攻", third:[5,9],
    b5:{ "6,9":[[8,8],[7,9]], "4,9":[[6,8],[6,10]], "5,8":[[7,8],[6,9]], "5,10":[[7,10],[6,9]] } },
];
const _ROT_SUF = ["", "·旋90", "·旋180", "·旋270"];
const OPENINGS = (() => {
  const third = [], b5 = {}, w4 = {};
  for(const base of _BASE_OPENINGS){
    for(let k = 0; k < 4; k++){
      const nm = base.name + _ROT_SUF[k];
      const [r3, c3] = _rot(base.third[0], base.third[1], k);
      third.push({ name: nm, pos: [r3, c3] });
      const b5m = {}, w4c = [];
      for(const wk in base.b5){
        const [wr, wc] = wk.split(",");
        const [nw4r, nw4c] = _rot(+wr, +wc, k);   // 解构名与数组 w4c 避开（曾遮蔽致 push 崩）
        w4c.push([nw4r, nw4c]);
        b5m[nw4r + "," + nw4c] = base.b5[wk].map(([r, c]) => _rot(r, c, k));
      }
      b5[nm] = b5m;
      const wk = r3 + "," + c3;
      w4[wk] = (w4[wk] || []).concat(w4c);
    }
  }
  /* white4 键去重（多个开局旋转后可能同黑3坐标，白4候选合并） */
  for(const k in w4){
    const seen = {}, uniq = [];
    for(const p of w4[k]){ const s = p.join(","); if(!seen[s]){ seen[s] = 1; uniq.push(p); } }
    w4[k] = uniq;
  }
  return { blackThird: third, black5: b5, white4: w4 };
})();

/* ---- AI 落子（history 由主线程传入，开局状态在 worker 内维护） ---- */
let _opening = null;
function aiMove(board, me, diff, history, forbid){
  _killer = {}; _history = {};      // L5: 每次根搜索重置，防止跨局/跨调用污染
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
        const ps = picks.slice();               // A1: 黑5 候选循环随机，跳过已被占位/成禁手的点
        while(ps.length){
          const p = ps[Math.floor(Math.random()*ps.length)];
          ps.splice(ps.indexOf(p), 1);
          if(board[p[0]][p[1]] === EMPTY && !(forbid && me === BLACK && isForbidden(board, p[0], p[1]))){
            return { r:p[0], c:p[1] };
          }
        }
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
  /* 算法升级：算杀（复用胜率模块成熟实现）——VCF 连续冲四优先（24 层），VCT 连续威胁兜底（12 层，活三+冲四组合杀）。
     deadline 150ms + 节点预算防卡死；禁手下黑棋命中点先滤禁手（_wr 算杀本身不查禁手）。 */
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
  if(forbid && me === BLACK) moves = moves.filter(m => !isForbidden(board, m.r, m.c));   // 禁手根层过滤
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

  /* L5c: 迭代加深 + 时间预算。浅层快速回退（预算内尽量加深），置换表跨层复用；
     超时用上一层结果（仿 _wrSearchRoot），jitter 保留随机性。 */
  if(cfg.depth === 1){                       // 防御分支（当前无 depth=1 档）：静态评估 + 随机 top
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
  const rootHash = _mmHashFull(board);       // 根局面 Zobrist 哈希（落子时增量异或）
  let bestMove = moves[0], bestVal = -Infinity;
  const maxDepth = cfg.depth;                // 根层 + minimax 共 cfg.depth 层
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
        done = false;                        // 本层超时：回退到上一层结果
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
    if(!done) break;                         // 本层超时：用上一层最佳
    bestMove = dBestMove; bestVal = dBestVal;
    if(Math.abs(dBestVal) > 9900000) break;  // 必胜/必败已定，无需加深
    if(d < maxDepth && Date.now() > _mmDeadline) break;   // 预算耗尽，停在当前深度
    /* PV move ordering：下一层把最佳着法排到最前（剪枝效率更高） */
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
  // === 最佳着法比对：对关键位置调用 aiMove 找推荐着法 ===
  // 只分析"improve"标记的位置 + 最后 3 手，控制计算量
  const bestItems = [];
  const improveSet = new Set();
  for(const it of items) if(it.type === "improve") improveSet.add(it.n);
  for(let i = Math.max(0, history.length - 5); i < history.length; i++){
    const h = history[i];
    if(h.color !== me) continue;
    if(!improveSet.has(i+1) && i < history.length - 3) continue;
    const b2 = newBoard();
    const h2 = [];
    for(let j = 0; j < i; j++){
      b2[history[j].r][history[j].c] = history[j].color;
      h2.push({r: history[j].r, c: history[j].c});
    }
    let best;
    try { best = aiMove(b2, me, "hard", h2, 0); } catch(e){ continue; }
    if(!best || (best.r === h.r && best.c === h.c)) continue;
    bestItems.push({
      type: 'best', n: i+1, r: h.r, c: h.c,
      bestR: best.r, bestC: best.c,
      text: '此处 AI 推荐走 ' + LABELS[best.c] + (15-best.r) + '，你走了 ' + LABELS[h.c] + (15-h.r) + '。'
    });
  }
  items.push(...bestItems);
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
  const bests = out.filter(i => i.type === "best").slice(0, 3);
  const gN = goods.length, bN = bads.length;
  let stars = 3;
  if(bN === 0) stars = gN >= 2 ? 5 : 4;
  else if(gN >= 2) stars = 4;
  else if(bN >= 2) stars = gN >= 1 ? 2 : 1;
  if(!isWin) stars = Math.max(1, stars - 1);
  let summary;
  if(gN === 0 && bN === 0){
    summary = bests.length ? "本局有几处可以对照参考——看看 AI 推荐的不同走法，体会思路差异。"
      : "本局子数较少，先多打几局、看看研习课，培养对棋形的感觉。";
  }else if(bN === 0){
    summary = gN >= 2 ? "攻防俱佳，几乎没有漏洞，保持这个状态！" : "防守滴水不漏，稳稳拿下。";
  }else if(gN === 0){
    summary = "这局问题集中在防守——先处理对方的活三/冲四，再谈进攻。";
  }else{
    summary = "有亮点也有漏洞：" + gN + " 处好棋值得保持，" + bN + " 处需要改进。";
  }
  const stats = {
    moves: history.filter(h => h.color === me).length,
    goods: gN, bads: bN, bests: bests.length,
    color: me === BLACK ? "黑" : "白",
  };
  return { goods, bads, bests, all: goods.concat(bads, bests), stars, summary, stats };
}

/* ================= 实时胜率：棋型评分 + 迭代加深 αβ 搜索（黑方视角） =================
   复用现有 threatOf / evaluateFor / checkWinAt（棋型线扫描，不重写）。
   新增：Zobrist 置换表、2 格邻域候选（不遍历全盘空点）、时间预算、增量棋盘、可取消。
   可调参数集中在下方 WR_* 常量。 */
const WR_MAX_DEPTH = 12;        // P3: 迭代加深最大深度 8→12（配 aspiration windows 省时间）
const WR_BRANCH = 20;           // 每层候选分支上限（启发分低于阈值的弱邻域点直接丢弃）
const WR_BRANCH_MID = 16;       // 动态 Top-K：迭代加深第 4~6 层的分支上限
const WR_BRANCH_DEEP = 12;      // 动态 Top-K：迭代加深第 7 层起的分支上限
                                //   浅层保留完整候选防漏关键点，深层收敛分支降低预算中断概率，
                                //   让同一局面更稳定地完成相同深度，减少「同局面不同估值」的波动。
const WR_MIN_HEUR = 3.0;        // 候选启发分阈值：低于此值的邻域点不参与搜索（省预算）
const WR_K = 50000;             // 胜率 sigmoid 的 K：winrate = 1/(1+10^(-score/K))。
                                //   棋型分尺度：活三≈1e4、冲四≈6e4、活四≈1e6。
                                //   调大 K → 胜率更保守（向 50% 收敛）；调小 → 更激进（更快 0/100%）。
const WR_TT_BITS = 20;          // 置换表大小 = 2^20 条（约 24MB，Worker 内存换剪枝命中率）
const WR_OPENING_BLACK = 0.60;  // 空盘黑方胜率（无禁手先手优势约 60%；有禁手 Renju 才接近 55%）
const WR_BUDGET_DEFAULT = 250;  // 默认时间预算（毫秒），主线程可传不同值
const WR_VCF_MAX_DEPTH = 32;    // P4: VCF 连续冲四深度 24→32
const WR_VCT_MAX_DEPTH = 20;    // P4: VCT 连续威胁深度 12→20
const WR_RHYTHM_BONUS = 2500;   // 行棋方节奏奖励：评估时轮到谁走给谁加分（先手节奏价值）
const WR_EXTEND_DEPTH = 2;      // 威胁延伸层数：叶节点存在四威胁时再延伸的强制搜索深度
/* 算杀短路端点收敛：原先 0.99/0.01/0.95/0.05 四档硬阈值会在相邻手制造近 98pp 阶跃。
   按「杀的确定性」并为两档且收敛端点，减小阶跃幅度：VCF 为强（连续冲四，数学可靠），
   VCT 与「对方不可一手解除」为弱（启发式 / 需枚举验证）。 */
const WR_KILL_STRONG = 0.97;
const WR_KILL_WEAK   = 0.90;
const _WR_TIMEOUT = {};         // 时间预算超时哨兵（唯一对象，throw 判等用）
const _WR_TT_SIZE = 1 << WR_TT_BITS, _WR_TT_MASK = _WR_TT_SIZE - 1;
const _wrTTKey  = new Float64Array(_WR_TT_SIZE);   // 局面 Zobrist 哈希
const _wrTTVal  = new Float64Array(_WR_TT_SIZE);   // 评估值
const _wrTTDep  = new Int32Array(_WR_TT_SIZE);     // 存表深度
const _wrTTFlag = new Int32Array(_WR_TT_SIZE);     // 0=空 1=精确 2=下界(β截断) 3=上界(α截断)
/* Zobrist 随机表：确定性 LCG（不依赖 crypto，测试可复现） */
const _wrZob = (() => {
  const n = SIZE*SIZE*3, t = new Int32Array(n);
  let z = 0x9e3779b9;
  for(let i=0;i<n;i++){ z = (Math.imul(z,1664525) + 1013904223) >>> 0; t[i] = z|0; }
  return t;
})();
const _wrZobAt = (r,c,v) => _wrZob[(r*SIZE + c)*3 + (v-1)];
/* 持久棋盘（扁平快照 + 二维工作板）与增量哈希：落子只更新受影响的格 */
const _wrFlat  = new Int8Array(SIZE*SIZE);          // 上一份棋盘扁平快照（增量校验用）
const _wrBoard = Array.from({length:SIZE}, () => new Uint8Array(SIZE));
let _wrHash = 0, _wrHashValid = false;
let _wrCachedHash = 0, _wrCachedProb = null;        // 同局面缓存（防重复请求）
let _wrCachedDepth = 0, _wrCachedForced = false;    // 同局面缓存的置信度元数据
/* 本轮胜率计算的元数据：迭代加深实际完成的完整层数、是否确定性短路。
   depth 由主线程用作 Minimax 版置信度（对应提示词里 MCTS 的访问次数口径）。 */
let _wrCompletedDepth = 0;
let _wrLastForced = false;
/* 候选收集复用 buffer（TypedArray，避免每节点分配对象） */
const _wrSeen = new Uint8Array(SIZE*SIZE);          // 空点是否已入候选
const _wrHArr = new Float64Array(SIZE*SIZE);        // 按格索引的启发分（邻域棋子加权）
const _wrPos  = new Int32Array(SIZE*SIZE);          // 格索引 → 候选下标
const _wrCR = new Int32Array(SIZE*SIZE);            // 候选行
const _wrCC = new Int32Array(SIZE*SIZE);            // 候选列
const _wrCH = new Float64Array(SIZE*SIZE);          // 候选启发分（降序）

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
/* 只收集已有棋子 2 格邻域内的空点（从棋子出发扩散，不遍历全盘空点），启发分降序。
   返回候选数量；坐标/启发分别写入 _wrCR/_wrCC/_wrCH（预分配 buffer 复用）。 */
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
    /* 对方连子威胁（全节点，廉价 4 方向扫描）：候选点落在对方 ≥3 连的延长线上
       （活三/冲四的必堵点），高权防止被己方邻域高分点挤出候选。
       例：黑堵 9,9 后白 5,5 冲四，黑防守点 4,4 靠普通启发分会被挤出 → 白胜误判。 */
    for(const [dr,dc] of DIRS){
      let op=0, nr=r+dr, nc=c+dc;
      while(inBoard(nr,nc) && board[nr][nc]===opp){ op++; nr+=dr; nc+=dc; }
      nr=r-dr; nc=c-dc;
      while(inBoard(nr,nc) && board[nr][nc]===opp){ op++; nr-=dr; nc-=dc; }
      if(op>=3){ h += 200000; break; }
    }
    for(const col of [me, opp]){                       // 成五/堵五直接置顶
      board[r][c]=col;
      if(checkWinAt(board,r,c)){ h += col===me ? 1000000 : 500000; board[r][c]=0; break; }
      board[r][c]=0;
    }
    _wrCH[k]=h;
  }
  for(let i=1;i<n;i++){                                // 插入排序（n 通常 <80，原地无分配）
    const hr=_wrCH[i], rr=_wrCR[i], cc=_wrCC[i];
    let j=i-1;
    while(j>=0 && _wrCH[j]<hr){ _wrCH[j+1]=_wrCH[j]; _wrCR[j+1]=_wrCR[j]; _wrCC[j+1]=_wrCC[j]; j--; }
    _wrCH[j+1]=hr; _wrCR[j+1]=rr; _wrCC[j+1]=cc;
  }
  while(n>0 && _wrCH[n-1] < WR_MIN_HEUR) n--;           // 分数阈值：弱邻域点直接丢弃（省预算）
  return Math.min(n, limit);
}
/* 全盘（2 格邻域候选）威胁扫描：快判「一手成四三 / 一手双冲四」用。
   注意：候选点落子后形成活四 ≠ 已有活四（活三变活四仍可被堵），故不计入快判。 */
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
/* 已有活四（已成型的 011110 型四连两端空）：对方无法一步挡完，必胜级。线扫描计数。 */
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
/* ================= VCF / VCT：连续冲四 / 连续威胁算杀（准强制序列） =================
   放在 αβ 之前：命中直接短路（VCF 命中 ≈ 必胜/必败，直接 95%~99%），不命中才进 αβ。
   VCF：候选只取「落子后能形成四」的点，对方基本唯一应手（堵四），可搜到 20+ 层。
   VCT：候选扩到「活三/冲四」，抓四三/双三组合杀，深度 10~12。 */

/* color 一步能成五的所有空点（对方堵 / 我方杀共用） */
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
/* VCF 候选：落子后形成五/活四/冲四/断四 的点，按威胁强度降序（五 > 活四 > 冲四） */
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
/* VCT 候选：落子后形成活三/活四/冲四 的点 */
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
  return out.slice(0, 8);   // VCT 分支限 8，控节点
}
let _wrVcfNodes = 0, _wrVctNodes = 0;
/* 连续冲四：我方每手都是冲四，对方只能堵；对方有成五/我方死活四 → 立即定胜负 */
function _wrVcfSearch(board, side, depth){
  if(depth <= 0) return false;
  if((++_wrVcfNodes & 255) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;   // VCF 深而窄，256 节点查一次
  const opp = 3 - side;
  const moves = _wrVcfMoves(board, side);
  for(const m of moves){
    board[m.r][m.c] = side;
    if(checkWinAt(board,m.r,m.c)){ board[m.r][m.c]=0; return true; }
    const th = threatOf(board,m.r,m.c,side);
    if(th.fourOpen >= 1){ board[m.r][m.c]=0; return true; }   // 活四：对方堵一端、我方另一端成五，必胜
    if(_wrWinMoves(board, opp).length > 0){ board[m.r][m.c]=0; continue; }  // 对方可先成五 → 此路不通
    const replies = _wrWinMoves(board, side);                 // 我方冲四的成五端点 = 对方唯一堵点集
    board[m.r][m.c]=0;
    if(!replies.length) continue;
    let allWin = true;
    for(const rp of replies){
      board[rp.r][rp.c] = opp;
      const sub = _wrVcfSearch(board, side, depth-1);
      board[rp.r][rp.c] = 0;
      if(!sub){ allWin = false; break; }                      // 对方有应手能防住
    }
    if(allWin) return true;
  }
  return false;
}
/* 对方是否有一步能同时解除 side 当前全部活三/四威胁 */
function _wrCanResolveAll(board, side, opp){
  const n = _wrCandidates(board, 40, opp);
  const rs = new Int32Array(40), cs = new Int32Array(40);     // 局部快照：避免循环内 _wrVctMoves 覆盖共享 buffer
  for(let i=0;i<n;i++){ rs[i]=_wrCR[i]; cs[i]=_wrCC[i]; }
  for(let i=0;i<n;i++){
    board[rs[i]][cs[i]]=opp;
    const still = _wrVctMoves(board, side);                   // side 还有威胁吗
    board[rs[i]][cs[i]]=0;
    if(still.length === 0) return true;
  }
  return false;
}
/* 连续威胁：我方制造活三/四，对方解威胁；我方最终形成一手杀（活四/四三/双四/双三）且对方无法全解 */
function _wrVctSearch(board, side, depth){
  if(depth <= 0) return false;
  if(_wrVctNodes > 8000) return false;                        // VCT 节点预算：超限视为未命中（交给 αβ）
  if((++_wrVctNodes & 511) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;
  const opp = 3 - side;
  const moves = _wrVctMoves(board, side);
  for(const m of moves){
    board[m.r][m.c] = side;
    if(checkWinAt(board,m.r,m.c)){ board[m.r][m.c]=0; return true; }
    const th = threatOf(board,m.r,m.c,side);
    const kill = th.fourOpen>=1 || th.fourRush>=2 || (th.fourRush>=1 && th.threeLive>=1) || th.threeLive>=2;
    if(kill && !_wrCanResolveAll(board, side, opp)){ board[m.r][m.c]=0; return true; }   // 一手杀且对方无解
    const replies = _wrCanResolveAll(board, side, opp) ? _wrVctMoves(board, opp) : [];
    board[m.r][m.c]=0;
    if(!replies.length) continue;                             // 对方无解（已被上面杀判断覆盖）或我方无威胁续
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
/* 快判+算杀统一入口：side 是否有强制杀（VCF 优先，VCT 兜底），带节点计数复位 */
function _wrHasForcedWin(board, side, budgetMs){
  _wrVcfNodes = 0; _wrVctNodes = 0;
  if(_wrVcfSearch(board, side, WR_VCF_MAX_DEPTH)) return 1;   // VCF：连续冲四
  if(_wrVctSearch(board, side, WR_VCT_MAX_DEPTH)) return 2;   // VCT：连续威胁
  return 0;
}

/* 迭代加深 αβ：黑为 max 方（固定黑方视角）。last 传 (lr,lc)。
   增强：Killer/History 启发、PV move ordering（上一层最佳着法置顶）、威胁延伸（叶节点四威胁优先算杀）。 */
let _wrNodes = 0, _wrDeadline = 0;
/* 本轮迭代加深的根层深度与分支上限。
   历史缺陷：代码用 depth === WR_MAX_DEPTH 识别根层，但迭代加深传入的 d 是 1..12，
   250ms 预算通常只完成 4~6 层 → 根层 PV move ordering 与威胁偏置几乎从不生效，
   「复用上一层最优着法排序」形同虚设。改用本轮实际 d 识别根层。 */
let _wrRootDepth = 0;
let _wrCurBranch = WR_BRANCH;
function _wrBranchFor(d){
  if(d <= 3) return WR_BRANCH;        // 浅层：完整候选，保证关键点不被裁掉
  if(d <= 6) return WR_BRANCH_MID;
  return WR_BRANCH_DEEP;              // 深层：收敛分支，降低超时中断概率
}
const _wrKillerR = new Int32Array(WR_MAX_DEPTH*2), _wrKillerC = new Int32Array(WR_MAX_DEPTH*2); // 每层 2 个杀手着法
const _wrHist = new Int32Array(SIZE*SIZE);                  // 历史启发：截断着法加分（引导排序）
const _wrLR = new Int32Array(WR_BRANCH), _wrLC = new Int32Array(WR_BRANCH); // 节点候选局部快照（叶节点威胁延伸会覆盖共享 _wrCR/_wrCC，必须隔离）
let _wrBestR = -1, _wrBestC = -1;                           // 上一层迭代最佳着法（PV move ordering）
/* ---- 位置权重表（弈心开局哲学：中心 > 边缘）---- */
const _POS_W = (() => {
  const w = new Float32Array(SIZE*SIZE);
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const d = Math.max(Math.abs(r-7), Math.abs(c-7));
    w[r*SIZE+c] = Math.max(1, 10 - d*1.2);
  }
  return w;
})();
const _posW = (r, c) => _POS_W[r*SIZE+c];
/* ---- 机动性评分：己方 2 格邻域空点数差 × 权重（空间控制）---- */
function _mobilityScore(board, me){
  const opp = 3 - me;
  let myEmpty = 0, oppEmpty = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(!v) continue;
    for(let dr=-2;dr<=2;dr++) for(let dc=-2;dc<=2;dc++){
      const nr=r+dr, nc=c+dc;
      if(!inBoard(nr,nc) || board[nr][nc]) continue;
      if(v === me) myEmpty++; else oppEmpty++;
    }
  }
  return (myEmpty - oppEmpty) * 15;
}
/* 带行棋方的评估：base(黑-白棋型分差) + 行棋方节奏奖励（轮到谁走谁有先手节奏价值）。
   sigmoid 的 score 因此有物理意义：正值=黑方优势局面（且行棋方节奏已被计入）。 */
function _wrEvalSeg(board, r, c, dr, dc, color){
  /* 连续段棋型权重（用户指南分值）：五连/活四/冲四/活三/眠三/活二/眠二。
     连续段计数天然免疫模式表重叠坑；跳型（断三/断四）价值低对胜率影响小，暂不细分。 */
  let cnt = 1, b1 = 0, b2 = 0;
  let nr = r+dr, nc = c+dc;
  while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr+=dr; nc+=dc; }
  if(!inBoard(nr,nc) || board[nr][nc] !== EMPTY) b1 = 1;
  nr = r-dr; nc = c-dc;
  while(inBoard(nr,nc) && board[nr][nc]===color){ cnt++; nr-=dr; nc-=dc; }
  if(!inBoard(nr,nc) || board[nr][nc] !== EMPTY) b2 = 1;
  const open = 2 - b1 - b2;
  if(cnt >= 5) return 10000000;
  if(cnt === 4) return open === 2 ? 100000 : 10000;   // 活四 vs 冲四
  if(cnt === 3) return open === 2 ? 8000 : 500;       // 活三 vs 眠三
  if(cnt === 2) return open === 2 ? 400 : 50;         // 活二 vs 眠二
  return 0;
}
function _wrEvalBoard(board){
  /* 全盘棋型计数 + 位置权重 + 机动性评分 */
  let blackSc = 0, whiteSc = 0;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    const v = board[r][c];
    if(!v) continue;
    const pw = _posW(r, c);  // 位置权重
    for(const [dr,dc] of DIRS){
      const pr = r-dr, pc = c-dc;
      if(inBoard(pr,pc) && board[pr][pc]===v) continue;   // 段起点才数，防重复计数
      const seg = _wrEvalSeg(board, r, c, dr, dc, v);
      // 棋型分 × 位置权重（中心棋型价值更高）
      const weighted = seg * (0.5 + pw * 0.05);  // 权重范围 0.55~1.0
      if(v === BLACK) blackSc += weighted; else whiteSc += weighted;
    }
  }
  // 机动性评分（空位差）
  const mob = _mobilityScore(board, BLACK);
  return blackSc - whiteSc + mob;
}
function _wrEvaluate(board, isBlackTurn){
  return _wrEvalBoard(board) + (isBlackTurn ? WR_RHYTHM_BONUS : -WR_RHYTHM_BONUS);
}
/* 叶节点四威胁快检：启发分最高的 n 个候选里有无「落子即成五/成四」的点（威胁延伸入口，n 小控成本） */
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
      return mul * (10000000 - (WR_MAX_DEPTH - depth));   // 先胜者值更大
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
    /* 威胁延伸：当前方有一步成四/成五的威胁时，往下做强制算杀，不静态截断（修复地平线效应）。
       仅查启发前 8 的候选控成本；算杀超时则退回静态评估。 */
    if(_wrLeafHasFour(board, color, 8)){
      _wrVcfNodes = 0;
      try{
        if(_wrVcfSearch(board, color, WR_EXTEND_DEPTH + 2)) return (color === BLACK ? 1 : -1) * 9900000;
      }catch(e){ if(e !== _WR_TIMEOUT) throw e; }
    }
    return _wrEvaluate(board, isBlack);
  }
  if((++_wrNodes & 1023) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;  // 每 1024 节点查预算（64→1024，浅层查太勤反而慢）
  const color = isBlack ? BLACK : WHITE;
  let cnt = _wrCandidates(board, _wrCurBranch, color);
  if(depth === _wrRootDepth){
    /* 根层威胁偏置：对方「落子能成四」的点（活三端点/冲四延伸）是我方必堵点，
       加权重排，避免被己方邻域高分点挤出候选（树内保持轻量省预算，主变靠根层保证）。
       _wrVcfMoves 会覆盖共享 buffer，故先取结果再重新收集候选。 */
    const ts = _wrVcfMoves(board, 3 - color);
    if(ts.length){
      cnt = _wrCandidates(board, _wrCurBranch, color);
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
  /* Killer 强制置顶 */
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
  /* PV move ordering：根层把上一层最佳着法置顶 */
  if(depth === _wrRootDepth && _wrBestR>=0 && board[_wrBestR][_wrBestC]===0){
    for(let i=0;i<cnt;i++){
      if(_wrCR[i]===_wrBestR && _wrCC[i]===_wrBestC && i>0){
        const hr=_wrCH[i], rr=_wrCR[i], cc=_wrCC[i];
        _wrCH[i]=_wrCH[0]; _wrCR[i]=_wrCR[0]; _wrCC[i]=_wrCC[0];
        _wrCH[0]=hr; _wrCR[0]=rr; _wrCC[0]=cc;
        break;
      }
    }
  }
  /* 拷贝到局部快照：此后 _wrCandidates 的共享 buffer 可被子节点/叶节点自由覆盖 */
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
        if(v > best){ best = v; if(depth === _wrRootDepth){ _wrBestR=mr; _wrBestC=mc; } }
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
        if(v < best){ best = v; if(depth === _wrRootDepth){ _wrBestR=mr; _wrBestC=mc; } }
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
  _wrCompletedDepth = 0;
  _wrBestR = -1; _wrBestC = -1;              // 清 PV 着法：残留会引导本次搜索走上一局面的主变（结果不稳定）
  _wrKillerR.fill(0); _wrKillerC.fill(0);    // 清杀手着法（跨局面残留错误引导排序）
  _wrHist.fill(0);                           // 清历史启发（同上）
  const rootBlack = sideToMove === BLACK;               // 根层按真实行棋方走（轮白时白先走，黑为 min 方）
  let best = _wrEvaluate(_wrBoard, rootBlack);
  let prevBest = 0;
  for(let d=1; d<=WR_MAX_DEPTH; d++){
    /* 本轮根层深度 + 动态 Top-K：浅层多留候选、深层收敛分支。
       既保证关键点不漏，也让预算内更可能完成一个完整深度 → 输出连续、置信度可量化。 */
    _wrRootDepth = d;
    _wrCurBranch = _wrBranchFor(d);
    /* P3: Aspiration windows——用上层的 best 做窄窗口，失败则展宽重试 */
    let delta = Math.max(200, Math.abs(prevBest) * 0.1);
    let alpha = prevBest - delta, beta = prevBest + delta;
    let v, retries = 0, timedOut = false;
    while(true){
      try{
        v = _wrSearch(_wrBoard, _wrHash, d, alpha, beta, rootBlack, -1, -1);
      }catch(e){
        if(e !== _WR_TIMEOUT) throw e;
        v = prevBest; timedOut = true; break;          // 超时：回退上一层完整结果
      }
      if(v > beta){ alpha = v; retries++; }
      else if(v < alpha){ beta = v; retries++; }
      else break;                                       // 窗口内命中
      if(retries > 5 || Date.now() > _wrDeadline){ v = prevBest; timedOut = true; break; }  // 防死循环
      if(retries > 0){
        const w = delta * retries;
        alpha = -Infinity; beta = Infinity;
      }
    }
    prevBest = v; best = v;
    if(timedOut) break;                                // 本层未完成，不计入置信深度
    _wrCompletedDepth = d;                            // 本层是一个「完整深度」的结果
    if(Math.abs(v) > 9900000) break;                    // 必胜/必败已定
    if(Date.now() > _wrDeadline) break;
  }
  return best;
}
/* 黑方胜率入口：五连 → 空盘 → 活四 → VCF/VCT 强制杀（行棋方优先）→ αβ sigmoid */
function _wrForced(p){
  _wrLastForced = true;      // 确定性短路（终局/算杀）：置信度恒满，不参与收缩
  return p;
}
function _wrWinProbBlack(budgetMs){
  _wrLastForced = false;
  _wrCompletedDepth = 0;
  const bWin = _hasFive(_wrBoard, BLACK), wWin = _hasFive(_wrBoard, WHITE);
  if(bWin && wWin) return _wrForced(0.5);
  if(bWin) return _wrForced(1);
  if(wWin) return _wrForced(0);
  let stones = 0;
  for(let i=0;i<SIZE*SIZE;i++) if(_wrFlat[i]) stones++;
  if(stones === 0) return _wrForced(WR_OPENING_BLACK);  // 空盘：先手优势
  if(_countLiveFour(_wrBoard, BLACK)) return _wrForced(WR_KILL_STRONG);        // 黑已有活四：白无法一步挡完
  if(_countLiveFour(_wrBoard, WHITE)) return _wrForced(1 - WR_KILL_STRONG);
  _wrDeadline = Date.now() + Math.max(120, budgetMs);   // 算杀与 αβ 共享预算（VCF 命中通常几十 ms 内）
  const turn = (stones % 2 === 1) ? WHITE : BLACK;      // 黑先手：已有子数奇数是白刚走（轮黑）、偶数是黑刚走（轮白）
  const opp = 3 - turn;
  /* 行棋方强制杀：不再走 sigmoid（强制杀与局面领先语义不同），
     但端点按确定性分级收敛：VCF 0.97 > VCT 0.90，避免相邻手从常态直接跳到 0.99/0.01。 */
  try{
    const tf = _wrHasForcedWin(_wrBoard, turn, budgetMs);
    if(tf){
      const p = tf === 1 ? WR_KILL_STRONG : WR_KILL_WEAK;
      return _wrForced(turn === BLACK ? p : 1 - p);
    }
  }catch(e){
    if(e !== _WR_TIMEOUT) throw e;                      // 算杀超时 → 交给 αβ
  }
  /* 非行棋方强制杀：须行棋方「走任意一手都无法解除」才判必败。
     例如对方双活三/四三杀（黑堵一个、白用另一个杀），行棋方一手解不掉 → 必败。
     白只有一个活三时黑可一手堵掉 → 不判死，交给 αβ 评估。 */
  try{
    const nf = _wrHasForcedWin(_wrBoard, opp, budgetMs);
    if(nf){
      let canBreak = false;
      /* 解除点必须落在「对方威胁线」附近：用 opp 视角候选（对方棋子 2 格邻域）枚举，
         否则堵对方活三端点的关键点在己方棋子远处会漏掉。 */
      const n = _wrCandidates(_wrBoard, 20, opp);
      const rs = new Int32Array(20), cs = new Int32Array(20);
      for(let i=0;i<n;i++){ rs[i]=_wrCR[i]; cs[i]=_wrCC[i]; }
      for(let i=0;i<n && !canBreak;i++){
        _wrBoard[rs[i]][cs[i]] = turn;
        try{
          if(!_wrHasForcedWin(_wrBoard, opp, 60)) canBreak = true;   // 走一手后对方杀消失
        }catch(e2){ if(e2 !== _WR_TIMEOUT) throw e2; }
        _wrBoard[rs[i]][cs[i]] = 0;
      }
      if(!canBreak) return _wrForced(turn === BLACK ? 1 - WR_KILL_WEAK : WR_KILL_WEAK);
    }
  }catch(e){
    if(e !== _WR_TIMEOUT) throw e;                      // 算杀超时 → 交给 αβ
  }
  const score = _wrSearchRoot(budgetMs, turn);
  const z = Math.max(-30, Math.min(30, score / WR_K));
  return 1 / (1 + Math.pow(10, -z));                    // 用户指定公式 1/(1+10^(-score/K))
}

/* 直接基于输入 flat 做五连检测（不依赖可能被搜索超时污染的 _wrBoard）：
   修复「白方已五连但胜率仍报黑方 0.99」的终局方向错误 */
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

/* Worker 消息入口：增量棋盘 + 同局面缓存命中。
   返回 {prob, depth, forced}：depth 是本轮迭代加深完成的完整层数，主线程据此做
   置信度收缩；forced 表示确定性短路（终局 / 算杀），置信度恒满不收缩。 */
function _wrPackResult(){
  return { prob:_wrCachedProb, depth:_wrCachedDepth, forced:_wrCachedForced };
}
function wrHandleWinProb(flat, lastMove, budgetMs){
  if(flat && flat.length === SIZE*SIZE){
    /* 五连快检：用输入棋盘直接判定，先于一切搜索（避免搜索超时污染后的误报）。
       此路径不写同局面缓存（hash 尚未计算），避免污染后续命中。 */
    const bWin = _hasFiveFlat(flat, BLACK), wWin = _hasFiveFlat(flat, WHITE);
    if(bWin || wWin){
      return { prob: bWin && wWin ? 0.5 : (bWin ? 1 : 0), depth: 0, forced: true };
    }
    let hash = 0;
    if(lastMove && lastMove.r>=0 && lastMove.c>=0 && lastMove.color &&
       _wrHashValid && _wrFlat[lastMove.r*SIZE+lastMove.c] === 0){
      hash = _wrHash ^ _wrZobAt(lastMove.r, lastMove.c, lastMove.color);   // 增量：只 xor 新落子
    }else{
      _wrCopyFlat(flat);
      hash = _wrHashFull();                                                // 悔棋/重开/首帧：全量
    }
    _wrCopyFlat(flat);
    _wrHash = hash; _wrHashValid = true;
    if(_wrCachedProb !== null && _wrCachedHash === hash) return _wrPackResult();  // 同局面缓存
    /* 搜索会临时改动共享 _wrBoard，且超时(throw)路径不撤销落子 → 计算前后保护棋盘/哈希
       （修复：搜索超时污染导致后续 _hasFive 五连检测错误、胜率方向翻转） */
    const _sb = _wrBoard.map(row => row.slice());
    const _sh = _wrHash, _sv = _wrHashValid;
    try{
      _wrCachedProb = _wrWinProbBlack(budgetMs || WR_BUDGET_DEFAULT);
      _wrCachedDepth = _wrCompletedDepth;
      _wrCachedForced = _wrLastForced;
    }finally{
      for(let _i=0;_i<SIZE;_i++) _wrBoard[_i].set(_sb[_i]);
      _wrHash = _sh; _wrHashValid = _sv;
    }
    _wrCachedHash = hash;
    return _wrPackResult();
  }
  const p = _wrWinProbBlack(budgetMs || WR_BUDGET_DEFAULT);
  return { prob:p, depth:_wrCompletedDepth, forced:_wrLastForced };
}

/* ---- 消息分发 ---- */
/* =====================================================================
   残局（Puzzle）强制杀探测——专供残局/杀题模式，不参与对弈与胜率，独立于上方逻辑
    ---------------------------------------------------------------------
   与对弈用 _wrVcf/_wrVct 的区别：
   1) 返回 principal variation：杀型 kill(1=VCF 连续冲四 / 2=VCT 连续威胁)、
      推荐首手 (r,c)、攻击手数 moves（解题方从当前局面到成五的连续威胁手数，一手杀=1）；
   2) fixed 非空时「只验证玩家指定的这一首手」是否进入必胜（用于残局判卷）；
   3) 难度取对方最强应手分支下的最长手数；
   4) VCT 节点预算比对弈版放宽，降低「玩家其实杀对、却因预算搜不到」的假阴性。
   正确性约定：VCF 为准强制序列（每手冲四、对方堵点显式枚举），数学上可靠；
   VCT 为启发式（节点预算有限），故所有 VCT 题入库前另经 rapfi25 引擎交叉验证，
   且题库预存「全部正确首手集合」，前端判卷优先命中集合、worker 实时搜仅作等价好手兜底。
   ===================================================================== */
const _PZ_VCF_DEPTH = 26;    // 残局 VCF 搜索深度（攻击手数上限）
const _PZ_VCT_DEPTH = 16;    // 残局 VCT 搜索深度
let _pzVctBudget = 0;        // VCT 节点预算（每次 probe 重置）

/* VCF 路线搜索：fixed 非空只验证该首手；返回 {r,c,n} 或 null（n=攻击手数） */
function _pzVcf(board, side, depth, fixed){
  if(depth <= 0) return null;
  const opp = 3 - side;
  let moves = _wrVcfMoves(board, side);
  if(fixed) moves = moves.filter(function(m){ return m.r===fixed.r && m.c===fixed.c; });
  for(let i=0;i<moves.length;i++){
    const m = moves[i];
    board[m.r][m.c] = side;
    if(checkWinAt(board,m.r,m.c)){ board[m.r][m.c]=0; return {r:m.r,c:m.c,n:1}; }
    const th = threatOf(board,m.r,m.c,side);
    if(th.fourOpen >= 1){ board[m.r][m.c]=0; return {r:m.r,c:m.c,n:1}; }       // 活四：对方堵一端我方另一端成五
    if(_wrWinMoves(board, opp).length > 0){ board[m.r][m.c]=0; continue; }    // 对方可先成五，此路不通
    const replies = _wrWinMoves(board, side);                                 // 冲四成五端点=对方必堵点集
    if(!replies.length){ board[m.r][m.c]=0; continue; }
    let worst = 1, allWin = true;
    for(let k=0;k<replies.length;k++){
      const rp = replies[k];
      board[rp.r][rp.c] = opp;
      const sub = _pzVcf(board, side, depth-1, null);
      board[rp.r][rp.c] = 0;
      if(!sub){ allWin = false; break; }
      if(sub.n + 1 > worst) worst = sub.n + 1;
    }
    board[m.r][m.c] = 0;
    if(allWin) return {r:m.r,c:m.c,n:worst};
  }
  return null;
}

/* 攻击方是否存在「一步必杀」：成五 / 活四 / 对方无法一子双防的四三·双四·双三。
   供 VCT 判断「对方这手是否真把威胁解干净」。 */
function _pzMating(board, side){
  const opp = 3 - side;
  if(_wrWinMoves(board, side).length > 0) return true;          // 直接成五
  const cands = _wrVctMoves(board, side);
  for(let i=0;i<cands.length;i++){
    const m = cands[i];
    board[m.r][m.c] = side;
    const th = threatOf(board,m.r,m.c,side);
    const mating = th.fourOpen>=1 || th.fourRush>=2 || (th.fourRush>=1 && th.threeLive>=1) || th.threeLive>=2;
    let canStop = false;
    if(mating){
      if(_wrWinMoves(board, opp).length > 0) canStop = false;  // 对方虽能成五，但 side 成五手在先（side 胜）
      else canStop = _wrCanResolveAll(board, side, opp);       // 对方能否一子解尽
    }
    board[m.r][m.c] = 0;
    if(mating && !canStop) return true;
  }
  return false;
}
/* VCT 防守应手枚举：只保留两类合理应手——
   ①直接防守点：刚落下的威胁手 (mr,mc) 四条线前后 4 格内、能阻挡该威胁发展的空点；
   ②反先点：对方落下后能为自己造出活三/四（迫使攻击方回防）的点。
   再过滤「落下后攻击方仍一步必杀」的无效应手。相比枚举全盘，分支可控、搜索更深。 */
const _PZ_DIRS = [[0,1],[1,0],[1,1],[1,-1]];
function _pzReplies(board, side, opp, mr, mc){
  const cand = new Map();
  for(let d=0; d<4; d++){
    const dr=_PZ_DIRS[d][0], dc=_PZ_DIRS[d][1];
    for(let k=1;k<=4;k++){
      let r1=mr+dr*k, c1=mc+dc*k, r2=mr-dr*k, c2=mc-dc*k;
      if(r1>=0&&r1<15&&c1>=0&&c1<15&&!board[r1][c1]) cand.set(r1+","+c1,{r:r1,c:c1});
      if(r2>=0&&r2<15&&c2>=0&&c2<15&&!board[r2][c2]) cand.set(r2+","+c2,{r:r2,c:c2});
    }
  }
  const atk = _wrVctMoves(board, opp);           // 反先点
  for(let i=0;i<atk.length;i++) cand.set(atk[i].r+","+atk[i].c,{r:atk[i].r,c:atk[i].c});
  const out = [];
  cand.forEach(function(p){
    board[p.r][p.c] = opp;
    const still = _pzMating(board, side);
    board[p.r][p.c] = 0;
    if(!still) out.push(p);
  });
  return out;
}
/* VCT 路线搜索：fixed 非空只验证该首手；返回 {r,c,n} 或 null。
   递归子局面保留我方威胁手 m；每拍枚举对方全部真实化解点，要求对每个应手都能续杀。 */
function _pzVct(board, side, depth, fixed){
  if(depth <= 0) return null;
  if(_pzVctBudget <= 0) throw _WR_TIMEOUT;
  if((++_pzVctBudget & 1023) === 0 && Date.now() > _wrDeadline) throw _WR_TIMEOUT;
  const opp = 3 - side;
  let moves = _wrVctMoves(board, side);
  if(fixed) moves = moves.filter(function(m){ return m.r===fixed.r && m.c===fixed.c; });
  for(let i=0;i<moves.length;i++){
    const m = moves[i];
    board[m.r][m.c] = side;
    if(checkWinAt(board,m.r,m.c)){ board[m.r][m.c]=0; return {r:m.r,c:m.c,n:1}; }
    if(_wrWinMoves(board, opp).length > 0){ board[m.r][m.c]=0; continue; }   // 对方可先成五反杀
    const th = threatOf(board,m.r,m.c,side);
    const mating = th.fourOpen>=1 || th.fourRush>=2 || (th.fourRush>=1 && th.threeLive>=1) || th.threeLive>=2;
    const replies = _pzReplies(board, side, opp, m.r, m.c);            // m 在盘上，枚举直接堵点+反先点
    if(mating && replies.length === 0){ board[m.r][m.c]=0; return {r:m.r,c:m.c,n:1}; } // 一步必杀，无解
    if(replies.length === 0){ board[m.r][m.c]=0; continue; }                 // 非杀且无后续，废手
    let worst = 1, allWin = true;
    for(let k=0;k<replies.length;k++){
      const rp = replies[k];
      board[rp.r][rp.c] = opp;
      let sub = null;
      try{
        if(_wrWinMoves(board, opp).length > 0) sub = null;                   // 对方反造成五，攻击方节奏被破
        else sub = _pzVct(board, side, depth-1, null);
      }finally{ board[rp.r][rp.c] = 0; }
      if(!sub){ allWin = false; break; }
      if(sub.n + 1 > worst) worst = sub.n + 1;
    }
    board[m.r][m.c] = 0;
    if(allWin) return {r:m.r,c:m.c,n:worst};
  }
  return null;
}

/* 残局探测统一入口。
   board 为二维 0/1/2 数组（会被临时改写后还原）；side=解题方（轮到 side）；
   fixed={r,c} 时只判该首手，否则返回搜索到的最优强制杀首手。
   返回 {ok,kill,r,c,moves}：kill 1=VCF 2=VCT 0=无；moves=攻击手数。 */
function puzzleProbe(board, side, fixed){
  _pzVctBudget = 60000;
  _wrVcfNodes = 0; _wrVctNodes = 0;
  let v = null;
  try{ v = _pzVcf(board, side, _PZ_VCF_DEPTH, fixed || null); }
  catch(e){ if(e !== _WR_TIMEOUT) throw e; v = null; }
  if(v) return { ok:true, kill:1, r:v.r, c:v.c, moves:v.n };
  let t = null;
  try{ t = _pzVct(board, side, _PZ_VCT_DEPTH, fixed || null); }
  catch(e){ if(e !== _WR_TIMEOUT) throw e; t = null; }
  if(t) return { ok:true, kill:2, r:t.r, c:t.c, moves:t.n };
  return { ok:false, kill:0, r:-1, c:-1, moves:0 };
}

/* 枚举某局面解题方全部「强制杀正确首手」（题库生成用，离线 Node 也可调）。
   只在候选点上试，VCF/VCT 任一成立即收录，去重返回 [{r,c,kill,moves}]。 */
function puzzleSolutions(board, side, budgetMs){
  _wrDeadline = Date.now() + (budgetMs || 4000);
  const n = _wrCandidates(board, 60, side);
  const pts = [];
  for(let i=0;i<n;i++){
    const r=_wrCR[i], c=_wrCC[i];
    if(!board[r][c]) pts.push({r:r,c:c});
  }
  const out = [];
  for(let i=0;i<pts.length;i++){
    const p = pts[i];
    const res = puzzleProbe(board, side, p);
    if(res.ok) out.push({ r:p.r, c:p.c, kill:res.kill, moves:res.moves });
  }
  return out;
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
      const wr = wrHandleWinProb(board, lastMove, budgetMs);
      postMessage({ id, ok:true, prob:wr.prob, depth:wr.depth, forced:wr.forced });
    }else if(type === "analyze"){
      const { history, me, isWin } = e.data;
      postMessage({ id, ok:true, result: analyzeGame(history || [], me, isWin) });
    }else if(type === "puzzlekill"){
      const { board, side, fr, fc, budgetMs } = e.data;
      _wrDeadline = Date.now() + (budgetMs || 4000);
      const fixed = (fr===undefined||fr===null) ? null : { r:fr, c:fc };
      const res = puzzleProbe(board, side, fixed);
      postMessage(Object.assign({ id, ok:true }, res));
    }else{
      postMessage({ id, ok:false, err:"unknown type: " + type });
    }
  }catch(err){
    postMessage({ id, ok:false, err: String((err && err.stack) || err) });
  }
};
