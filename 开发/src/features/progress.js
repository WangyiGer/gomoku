/* ================================================================
   features/progress：棋力报告、本地段位、成就徽章与每日挑战
   数据源：localStorage["gomoku_games"]（本地对局记录，含 moves/winProbs/
   result/winner/forbid/difficulty/playerColor，由 game.js saveGameRecord 写入）
   - 段位：Elo + 对手强度 + 走子质量四维综合（本地估算，不联网、不做在线排行）
   - 成就徽章：首胜 / 连胜 / 高难度取胜 / 满局数等
   - 棋力报告：总览、分难度胜率、进步趋势、开局分布、五维雷达
   - 每日挑战：按日期种子从预设棋局选一题（成五 / 必堵）
   2026-10-16：残局重做期间本文件曾被整体截断，报告页 renderReport 与段位
   计算（ProgressCompute/computeSkill）全部丢失、报告页一打开即报错；现按
   基线恢复计算层与渲染层并对齐星弈 UI。名局回放 / A-B 测试 / 擂台赛已随
   挑战模块下线，不再恢复。
   ================================================================ */

const ACHIEVEMENTS = [
  { id: "first_win",   name: "初露锋芒",   desc: "赢下第一局对弈" },
  { id: "win_10",      name: "十胜在握",   desc: "累计赢得 10 局" },
  { id: "win_50",      name: "百折不挠",   desc: "累计赢得 50 局" },
  { id: "combo_five",  name: "一锤定音",   desc: "以一手连五终结获胜" },
  { id: "forbid_win",  name: "禁手高手",   desc: "在禁手规则下获胜" },
  { id: "streak_3",    name: "三连胜",     desc: "连续赢得 3 局" },
  { id: "streak_5",    name: "五战五捷",   desc: "连续赢得 5 局" },
  { id: "streak_10",   name: "十连胜",     desc: "连续赢得 10 局" },
  { id: "play_50",     name: "熟能生巧",   desc: "累计对弈满 50 局" },
  { id: "play_200",    name: "棋道常青",   desc: "累计对弈满 200 局" },
  { id: "dsp_win",     name: "智取大师",   desc: "击败大模型（大师）难度" },
  { id: "eng_win",     name: "地狱征服",   desc: "击败离线引擎（地狱）难度" },
  { id: "ultra_win",   name: "登峰造极",   desc: "击败终极引擎难度" },
];

/* ================================================================
   综合段位模型 —— 四个维度共同决定（本地估算，不联网、不做在线排行）
   1) 对局数/经验：K 因子随局数衰减，局数不足只给「见习」，高段需足够样本；
   2) 胜率与胜负：Elo 式更新（赢/负/和），天然包含胜率；
   3) 对手强度：每档 AI 有基准 Elo，击败高难度比击败入门加得多；
   4) 每局落子质量：用每手「玩家视角胜率变化 Δ」量化，抓漏防/送杀/成杀，
      作为有界微调，并真实驱动五维雷达（不使用随机分）。
   ================================================================ */
const RANK_INIT = 1000;                                   // 玩家初始 Elo
const OPP_ELO = { easy: 800, hard: 1400, dsp: 2000, eng: 2400, ultra: 2600 }; // 各档对手基准 Elo
const PVP_ELO = 1500;                                    // 人人对弈的对手按中性分处理
const FIRST_HAND_EDGE_FREE = 35;                          // 无禁手黑先手优势 → 折算到对手 Elo
const FIRST_HAND_EDGE_FORBID = 15;                        // 禁手削弱先手，折算减半
const INIT_BLACK_WINP = 0.55;                            // 空盘黑方初始胜率（与胜率模块一致）
const QUALITY_SCALE = 900;                               // 走子质量微调：avgDelta × 该值
const QUALITY_CAP = 120;                                 // 质量微调幅度上限（避免偶发局主导）
const PROVISIONAL_GAMES = 5;                             // 不足该局数 → 见习（未定级）
/* 段位档（从高到低匹配）：rating 下限 / 档名 / idx / 该段所需最少对局数 */
const RANK_STEPS = [
  { name: "大师", idx: 7, min: 2050, games: 25 },
  { name: "钻石", idx: 6, min: 1800, games: 15 },
  { name: "铂金", idx: 5, min: 1550, games: 8 },
  { name: "黄金", idx: 4, min: 1350, games: 0 },
  { name: "白银", idx: 3, min: 1150, games: 0 },
  { name: "青铜", idx: 2, min: 950,  games: 0 },
  { name: "黑铁", idx: 1, min: 0,    games: 0 },
];
function _kFactor(played){ return played < 20 ? 32 : (played < 50 ? 24 : 16); }
/* 对手等效 Elo：基准档 + 执子先手修正（执黑占先手便宜→对手等效降分，执白反之） */
function _oppElo(g){
  var base;
  if(g.mode === "pvp" || !g.difficulty) base = PVP_ELO;
  else base = Object.prototype.hasOwnProperty.call(OPP_ELO, g.difficulty) ? OPP_ELO[g.difficulty] : OPP_ELO.hard;
  var pc = g.playerColor === 2 ? 2 : 1;
  var edge = g.forbid ? FIRST_HAND_EDGE_FORBID : FIRST_HAND_EDGE_FREE;
  return base + (pc === 1 ? -edge : edge);
}
/* 单局走子质量：玩家手的玩家视角胜率变化 Δ、相邻步最大回撤、开局/中盘/残局分段 Δ */
function _gameQuality(g){
  var pc = g.playerColor === 2 ? 2 : 1;
  var wp = Array.isArray(g.winProbs) ? g.winProbs : [];
  function pview(idx){
    var v = wp[idx];
    if(v === undefined) v = INIT_BLACK_WINP;   // 缺轨迹时退回空盘基准
    return pc === 1 ? v : 1 - v;
  }
  var initP = pc === 1 ? INIT_BLACK_WINP : 1 - INIT_BLACK_WINP;
  var total = g.total || (Array.isArray(g.moves) ? g.moves.length : wp.length);
  var deltas = [];
  for(var i = (pc === 2 ? 1 : 0); i < total; i += 2){
    var before = i === 0 ? initP : pview(i - 1);
    deltas.push(pview(i) - before);            // 玩家这手导致的胜率变化
  }
  var maxDrop = 0;
  for(var k = 1; k < total; k++){
    var d = pview(k - 1) - pview(k);           // 含对手应手的单步回撤（漏防/送杀）
    if(d > maxDrop) maxDrop = d;
  }
  function seg(arr){ return arr.length ? arr.reduce(function(a,b){ return a+b; },0)/arr.length : 0; }
  return { deltas: deltas,
           avg: seg(deltas),
           maxDrop: maxDrop,
           open: seg(deltas.slice(0,2)),
           mid: seg(deltas.slice(2, Math.max(2, deltas.length - 2))),
           end: seg(deltas.slice(-2)) };
}
/* 综合评级：Elo 更新 + 走子质量微调 → rating / 段位 / 五维 */
function computeSkill(games){
  var R = RANK_INIT;
  var agg = { atkGood: 0, atkTot: 0, leakGames: 0, open: [], mid: [], end: [] };
  var qSum = 0, qN = 0;
  games.forEach(function(g, i){
    var opp = _oppElo(g);
    var E = 1 / (1 + Math.pow(10, (opp - R) / 400));
    var S = g.result === "win" ? 1 : (g.result === "draw" ? 0.5 : 0);
    R += _kFactor(i) * (S - E);
    var q = _gameQuality(g);
    qSum += q.avg; qN++;
    q.deltas.forEach(function(d){ agg.atkTot++; if(d > 0.05) agg.atkGood++; });
    if(q.maxDrop > 0.25) agg.leakGames++;
    agg.open.push(q.open); agg.mid.push(q.mid); agg.end.push(q.end);
  });
  var avgDelta = qN ? qSum / qN : 0;
  var qAdj = Math.max(-QUALITY_CAP, Math.min(QUALITY_CAP, Math.round(avgDelta * QUALITY_SCALE)));
  var rating = Math.max(200, Math.min(3200, Math.round(R + qAdj)));
  return { rating: rating, elo: Math.round(R), qAdj: qAdj, avgDelta: avgDelta,
           rank: _rankFromRating(rating, games.length),
           dims: _skillDimensions(games.length, agg) };
}
function _rankFromRating(rating, n){
  if(n < PROVISIONAL_GAMES) return { name: "见习", idx: 0, provisional: true };
  for(var i = 0; i < RANK_STEPS.length; i++){
    var s = RANK_STEPS[i];
    if(rating >= s.min && n >= s.games) return { name: s.name, idx: s.idx };
  }
  return { name: "黑铁", idx: 1 };
}
/* 五维 0..100（确定性；样本不足给中性 50 并标 low） */
function _skillDimensions(n, agg){
  function avg(a){ return a.length ? a.reduce(function(x,y){ return x+y; },0)/a.length : 0; }
  if(n < PROVISIONAL_GAMES){
    return ["开局","中盘","残局","防守","进攻"].map(function(l){
      return { key: l, label: l, score: 50, low: true };
    });
  }
  function fromDelta(d){ return Math.round(Math.max(0, Math.min(100, 50 + d * 500))); } // Δ±0.1→0..100
  var atkRate = agg.atkTot ? agg.atkGood / agg.atkTot : 0;
  var leakRate = n ? agg.leakGames / n : 0;
  var dims = [
    { key: "opening", label: "开局", score: fromDelta(avg(agg.open)) },
    { key: "midgame", label: "中盘", score: fromDelta(avg(agg.mid)) },
    { key: "endgame", label: "残局", score: fromDelta(avg(agg.end)) },
    { key: "defense", label: "防守", score: Math.round((1 - leakRate) * 100) },
    { key: "attack", label: "进攻", score: Math.round(20 + atkRate * 80) },
  ];
  dims.forEach(function(d){ d.score = Math.max(15, Math.min(100, d.score)); });
  return dims;
}

function _loadLocalGames(){
  try{
    var list = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    return Array.isArray(list) ? list : [];
  }catch(e){ return []; }
}

/* 成长首页一句话：本周局数 / 胜率，与上周对比；样本不足时只说明事实。 */
function _weeklyChangeLine(games){
  var WEEK = 7 * 86400000, now = Date.now();
  var cur = [], prev = [];
  (games || []).forEach(function(g){
    var ts = +g.ts || 0;
    if(!ts) return;
    var age = now - ts;
    if(age < 0 || age >= 2 * WEEK) return;
    (age < WEEK ? cur : prev).push(g);
  });
  if(!cur.length) return "本周还没有对局，下一局会更新这里。";
  var cw = cur.filter(function(g){ return g.result === "win"; }).length;
  var line = "本周 <b>" + cur.length + " 局</b>，胜率 <b>" + Math.round(cw / cur.length * 100) + "%</b>";
  if(prev.length){
    var pw = prev.filter(function(g){ return g.result === "win"; }).length;
    var d = Math.round((cw / cur.length - pw / prev.length) * 100);
    line += d === 0 ? "，与上周持平" : (d > 0 ? "，比上周 <b>+" + d + "%</b>" : "，比上周 <b>" + d + "%</b>");
  }else{
    line += "，上周样本不足，暂不做对比";
  }
  return line;
}

/* ============ P0-2 棋力分析（纯函数，可单测；复用 core/rules 的 threatOf / winProbRaw / isForbidden） ============
   决策 D4：玩家所下一手后，玩家视角胜率一步下降 ≥ MISTAKE_DROP(15%) 记为一次失误；
   再按该手前后棋盘棋型分类为 漏活三 / 不堵冲四 / 禁手失误 / 漏杀 / 其他。
   阈值与分类皆为常量，便于调参。分类为启发式近似（基于落子前后棋盘的现存棋型扫描），
   非精确求解，仅供趋势参考。 */
var MISTAKE_DROP = 0.15;
var ReportPeriod = "week";
const MISTAKE_TYPES = [
  { key:"missLiveThree", label:"漏活三" },
  { key:"missRushFour",  label:"不堵冲四" },
  { key:"forbidden",     label:"禁手失误" },
  { key:"missKill",      label:"漏杀" },
  { key:"other",         label:"其他" },
];

/* 黑方胜率 → 玩家视角胜率（玩家执白则取反；空盘基准 0.55/0.45 与 computeSkill 一致） */
function _playerWinP(blackWin, playerColor){
  return playerColor === BLACK ? blackWin : (1 - blackWin);
}
/* 重放到第 uptoExclusive 手（不含）时的棋盘 */
function _boardUpTo(moves, uptoExclusive){
  var b = newBoard();
  for(var i=0;i<uptoExclusive && i<moves.length;i++){
    var m = moves[i];
    if(inBoard(m[0], m[1])) b[m[0]][m[1]] = m[2];
  }
  return b;
}
/* 点 (r,c) 在切比雪夫距离 dist 内是否存在 color 子（color=0 表示任意非空子） */
function _nearColor(board, r, c, color, dist){
  for(var dr=-dist; dr<=dist; dr++){
    for(var dc=-dist; dc<=dist; dc++){
      var rr=r+dr, cc=c+dc;
      if(!inBoard(rr,cc)) continue;
      var v = board[rr][cc];
      if(v && (color===0 || v===color)) return true;
    }
  }
  return false;
}
/* 扫描 board 中 color 已形成的连续棋型：4 连且至少一端开放（冲四/活四威胁）→ four；
   3 连且两端皆开放（活三）→ liveThree。用于失误棋型分类。 */
function _scanShapes(board, color){
  var four = false, liveThree = false;
  var dirs = [[0,1],[1,0],[1,1],[1,-1]];
  for(var d=0; d<4; d++){
    var dr = dirs[d][0], dc = dirs[d][1];
    for(var r=0; r<SIZE; r++){
      for(var c=0; c<SIZE; c++){
        var pr = r - dr, pc = c - dc;
        if(inBoard(pr, pc) && board[pr][pc] === color) continue;   // 非一段的起点
        var run = 0, rr = r, cc = c;
        while(inBoard(rr, cc) && board[rr][cc] === color){ run++; rr += dr; cc += dc; }
        var afterEnd = inBoard(rr, cc) && board[rr][cc] === EMPTY;
        var beforeEnd = inBoard(pr, pc) && board[pr][pc] === EMPTY;
        if(run === 4 && (beforeEnd || afterEnd)) four = true;
        if(run === 3 && beforeEnd && afterEnd) liveThree = true;
      }
    }
  }
  return { four:four, liveThree:liveThree };
}
/* 禁手攻击：禁手局且玩家执黑时，是否存在「相邻对方子 + 黑禁手点」（对方可借禁手施压） */
function _forbiddenAttack(boardAfter, opp){
  for(var r=0; r<SIZE; r++) for(var c=0; c<SIZE; c++){
    if(boardAfter[r][c]) continue;
    if(isForbidden(boardAfter, r, c) && _nearColor(boardAfter, r, c, opp, 1)) return true;
  }
  return false;
}
/* 失误类型分类（基于该手前后棋盘棋型）：漏活三 / 不堵冲四 / 禁手失误 / 漏杀 / 其他 */
function classifyMistake(boardBefore, boardAfter, playerColor, forbid){
  var opp = oppOf(playerColor);
  if(forbid && playerColor === BLACK && _forbiddenAttack(boardAfter, opp)) return "forbidden";
  var sh = _scanShapes(boardAfter, opp);
  if(sh.four) return "missRushFour";
  if(sh.liveThree) return "missLiveThree";
  if(hasFivePoint(boardBefore, playerColor)) return "missKill";
  return "other";
}
/* 跨对局聚合失误：返回各类型计数与总数（D4 阈值过滤） */
function detectMistakes(games){
  var counts = {}; MISTAKE_TYPES.forEach(function(t){ counts[t.key] = 0; });
  var total = 0;
  (games || []).forEach(function(g){
    var moves = g.moves, wp = g.winProbs, pc = (g.playerColor === WHITE) ? WHITE : BLACK;
    if(!Array.isArray(moves) || !Array.isArray(wp) || !wp.length) return;
    var forbid = !!g.forbid;
    for(var i=0;i<moves.length;i++){
      var m = moves[i];
      if(m[2] !== pc) continue;                  // 只看玩家所下
      if(i >= wp.length) continue;
      var before = _playerWinP(i === 0 ? INIT_BLACK_WINP : wp[i-1], pc);
      var after  = _playerWinP(wp[i], pc);
      if(before - after < MISTAKE_DROP) continue; // 未达失误阈值
      var bBefore = _boardUpTo(moves, i);
      var bAfter  = _boardUpTo(moves, i + 1);
      counts[classifyMistake(bBefore, bAfter, pc, forbid)]++;
      total++;
    }
  });
  return { counts: counts, total: total };
}
/* 跨对局按手数聚合玩家视角平均胜率（用于「胜率曲线」） */
function aggregateWinRateCurve(games, maxMoves){
  maxMoves = maxMoves || 40;
  var sums = [], counts = [];
  (games || []).forEach(function(g){
    var wp = g.winProbs, pc = (g.playerColor === WHITE) ? WHITE : BLACK;
    if(!Array.isArray(wp)) return;
    for(var i=0; i<Math.min(wp.length, maxMoves); i++){
      sums[i] = (sums[i] || 0) + _playerWinP(wp[i], pc);
      counts[i] = (counts[i] || 0) + 1;
    }
  });
  var out = [];
  for(var i=0; i<sums.length; i++) out.push(counts[i] ? sums[i] / counts[i] : null);
  return out;
}
/* 跨对局按周/月时间桶聚合胜率（用于「进步趋势（周/月度）」） */
function aggregateTrendByPeriod(games, period){
  var buckets = {};
  (games || []).forEach(function(g){
    var ts = g.ts || 0, d = new Date(ts), key;
    if(period === "month") key = d.getFullYear() + "-" + (d.getMonth() + 1);
    else {
      var onejan = new Date(d.getFullYear(), 0, 1);
      var wk = Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
      key = d.getFullYear() + "-W" + wk;
    }
    if(!buckets[key]) buckets[key] = { n:0, w:0 };
    buckets[key].n++; if(g.result === "win") buckets[key].w++;
  });
  return Object.keys(buckets).sort().map(function(k){
    var b = buckets[k];
    return { key:k, n:b.n, w:b.w, rate: b.n ? b.w / b.n : 0 };
  });
}
/* 失误类型分布渲染（复用 .rp-diff-row 组件类；样本不足时给友好提示） */
function _renderMistakes(el, mis){
  if(!el) return;
  if(!mis || !mis.total){
    el.innerHTML = '<p style="color:var(--sub);font-size:13px;">暂未检测到明显失误（或样本不足）。继续保持！</p>';
    return;
  }
  var colors = { missLiveThree:"#7fb069", missRushFour:"#d2644f", forbidden:"#b06bd2", missKill:"#e6b55c", other:"#8a93a8" };
  var maxN = 1;
  MISTAKE_TYPES.forEach(function(t){ if(mis.counts[t.key] > maxN) maxN = mis.counts[t.key]; });
  el.innerHTML = MISTAKE_TYPES.map(function(t){
    var n = mis.counts[t.key] || 0;
    var pct = Math.round(n / mis.total * 100);
    var color = colors[t.key];
    var w = Math.round(n / maxN * 100);
    return '<div class="rp-diff-row"><span>' + t.label + '</span>' +
      '<div class="rp-diff-bar"><div style="width:' + w + '%;background:' + color + '"></div></div>' +
      '<b style="color:' + color + '">' + n + ' 次 · ' + pct + '%</b></div>';
  }).join("");
}

/* P2 复盘练习：列出到期的关键失误卡，点「练」重放局面 */
function _renderDrills(el){
  if(!el) return;
  var list = (typeof srsDrills === "function") ? srsDrills(5) : [];
  if(!list.length){
    el.innerHTML = '<p style="color:var(--sub);font-size:13px;line-height:1.7;">' +
      '暂无到期的复盘练习。打完一局后，在复盘里点「练这一手」就会把关键失误加入这里，' +
      '按 1 → 3 → 7 天的节奏复习。</p>';
    return;
  }
  el.innerHTML = list.map(function(rec, i){
    var d = rec.data || {};
    var label = rec.label || ("第 " + (d.n || 0) + " 手");
    return '<div class="rp-drill-row">' +
      '<div><b>' + label + '</b><span>第 ' + ((rec.stage | 0) + 1) + ' 阶复习 · 已练 ' +
      ((rec.right | 0) + (rec.wrong | 0)) + ' 次</span></div>' +
      '<button type="button" class="btn rp-drill-go" data-i="' + i + '">练</button></div>';
  }).join("");
  el.querySelectorAll(".rp-drill-go").forEach(function(btn){
    btn.addEventListener("click", function(){
      var rec = list[+btn.dataset.i];
      if(rec && typeof startSrsDrill === "function") startSrsDrill(rec);
    });
  });
}

/* 统计：局数 / 胜局 / 胜率 / 当前连胜 / 达成成就 / 段位 / 五维 */
function ProgressCompute(){
  var games = _loadLocalGames();
  var wins = 0, streak = 0;
  for(var i = 0; i < games.length; i++){
    if(games[i].result === "win") wins++;
  }
  for(var j = games.length - 1; j >= 0; j--){
    if(games[j].result === "win") streak++;
    else break;
  }
  var winRate = games.length ? wins / games.length : 0;
  var ach = {};
  ACHIEVEMENTS.forEach(function(a){ ach[a.id] = false; });
  for(var k = 0; k < games.length; k++){
    var g = games[k];
    if(!ach.first_win && g.result === "win") ach.first_win = true;
    if(!ach.win_10 && wins >= 10) ach.win_10 = true;
    if(!ach.win_50 && wins >= 50) ach.win_50 = true;
    if(!ach.forbid_win && g.forbid && g.result === "win") ach.forbid_win = true;
    if(!ach.play_50 && games.length >= 50) ach.play_50 = true;
    if(!ach.play_200 && games.length >= 200) ach.play_200 = true;
    if(!ach.dsp_win && g.difficulty === "dsp" && g.result === "win") ach.dsp_win = true;
    if(!ach.eng_win && g.difficulty === "eng" && g.result === "win") ach.eng_win = true;
    if(!ach.ultra_win && g.difficulty === "ultra" && g.result === "win") ach.ultra_win = true;
    if(!ach.combo_five && g.result === "win" && Array.isArray(g.winProbs)
       && g.winProbs.length && g.winProbs[g.winProbs.length - 1] >= 0.999){
      ach.combo_five = true;
    }
  }
  if(!ach.streak_3 && streak >= 3) ach.streak_3 = true;
  if(!ach.streak_5 && streak >= 5) ach.streak_5 = true;
  if(!ach.streak_10 && streak >= 10) ach.streak_10 = true;
  var skill = computeSkill(games);
  return { games: games.length, wins: wins, winRate: winRate, streak: streak,
           ach: ach, rank: skill.rank, rating: skill.rating, dims: skill.dims, skill: skill };
}

/* ============ 每日挑战：按日期种子选一个必杀/必堵局面 ============ */
var DAILY_PUZZLES = [
  { title: "一步成五", stones: [[7,7,1],[7,8,1],[7,9,1],[7,10,1],[7,6,2],[8,7,2],[6,8,2]],
    turn: BLACK, answer: [7,11], hint: "黑棋四连，白棋一子未挡——找出黑方成五的一手。", answerHint: "黑方在第7行已连四，只需再补一格成五。" },
  { title: "必须堵五", stones: [[6,6,2],[6,7,2],[6,8,2],[6,9,2],[6,5,1],[7,7,1],[8,8,1],[5,5,1]],
    turn: BLACK, answer: [6,10], hint: "白棋冲四（左端已被黑堵），黑必须堵住右端开口。", answerHint: "堵住 6,10，白方冲四即被化解。" },
  { title: "活四必胜", stones: [[8,6,1],[8,7,1],[8,8,1],[8,9,1],[7,7,2],[9,7,2]],
    turn: BLACK, answer: [8,10], hint: "黑方已有活四，白方挡了一端，找另一端成五。", answerHint: "黑方在第8行是活四，下到另一端的 8,10 即成五。" },
  { title: "冲四成活", stones: [[5,5,2],[6,6,2],[7,7,2],[8,8,2],[6,7,1],[7,6,1],[8,7,1]],
    turn: WHITE, answer: [9,9], hint: "白方斜线四连，黑方未堵——白补一端即胜。", answerHint: "白方斜线连四，下 9,9 成五。" },
  { title: "斜活四补五", stones: [[7,6,1],[8,7,1],[9,8,1],[10,9,1],[9,6,2],[10,7,2],[8,8,2]],
    turn: BLACK, answer: [6,5], hint: "黑方斜线四连（活四），两端皆空——找出成五的一手。", answerHint: "斜线 6,5-10,9 补上 6,5 即五连。" },
  { title: "白斜冲四必堵", stones: [[6,4,2],[7,5,2],[8,6,2],[9,7,2],[10,8,1],[7,6,1],[8,5,1],[7,8,1]],
    turn: BLACK, answer: [5,3], hint: "白方斜线冲四（右端已被黑堵），黑必须堵住左端开口。", answerHint: "堵住 5,3，白方冲四即被化解。" },
  { title: "跳四补断", stones: [[7,5,1],[7,6,1],[7,8,1],[7,9,1],[8,6,2],[8,7,2],[6,7,2]],
    turn: BLACK, answer: [7,7], hint: "黑方跳四（中间缺一格），补上断点即五连。", answerHint: "下 7,7 补断，黑方 7,5-7,9 五连。" },
  { title: "白冲四必堵", stones: [[8,3,2],[8,4,2],[8,5,2],[8,6,2],[8,2,1],[9,5,1],[7,5,1],[9,6,1]],
    turn: BLACK, answer: [8,7], hint: "白方第8行四连且一端已被黑堵，黑必须堵开口端。", answerHint: "下 8,7 堵死白方冲四。" },
  { title: "横四补五", stones: [[4,4,1],[4,5,1],[4,6,1],[4,7,1],[4,8,2],[5,5,2],[5,6,2]],
    turn: BLACK, answer: [4,3], hint: "黑方横四连，一端被白堵，另一端的成五点是哪？", answerHint: "下 4,3，黑方 4,3-4,7 五连。" },
  { title: "竖活四补五", stones: [[8,8,1],[9,8,1],[10,8,1],[11,8,1],[9,7,2],[10,7,2],[9,9,2]],
    turn: BLACK, answer: [7,8], hint: "黑方竖线四连（活四），两端皆空——成五的一手。", answerHint: "下 7,8，黑方 7,8-11,8 五连。" },
  { title: "白竖冲四必堵", stones: [[7,7,2],[8,7,2],[9,7,2],[10,7,2],[11,7,1],[8,6,1],[9,6,1],[7,8,1]],
    turn: BLACK, answer: [6,7], hint: "白方竖线四连（上端开口，下端已被黑堵），黑必须堵死开口。", answerHint: "下 6,7 堵死白方冲四。" },
  { title: "斜四补五", stones: [[8,4,1],[9,5,1],[10,6,1],[11,7,1],[9,4,2],[10,5,2],[8,7,2]],
    turn: BLACK, answer: [7,3], hint: "黑方斜线四连，一端空——找出成五的一手。", answerHint: "下 7,3，黑方 7,3-11,7 五连。" },
];

/* 单色是否有任意成五点（堵防型判定用） */
function hasFivePoint(board, color){
  for(var r=0;r<15;r++) for(var c=0;c<15;c++){
    if(board[r][c]) continue;
    board[r][c] = color;
    var w = checkWinAt(board, r, c);
    board[r][c] = 0;
    if(w) return true;
  }
  return false;
}

/* 日期散列 → 题号（Math.imul 32 位，避免大数溢出导致全年只出 3 题） */
function _dailyIdx(){
  var d = new Date();
  var key = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  var h = Math.imul(key ^ (key >>> 13), 1274126177) >>> 0;
  return h % DAILY_PUZZLES.length;
}

/* 每日挑战运行时状态（自包含） */
var _dailyState = { p: null, board: null, mode: null, sel: null };

function openDaily(){
  var p = DAILY_PUZZLES[_dailyIdx()];
  var mask = $("dailyOverlay"); if(!mask) return;
  _dailyState.p = p;
  $("dailyTitle").textContent = "每日挑战 · " + p.title;
  $("dailyHint").textContent = p.hint;
  $("dailyAnswer").textContent = "";
  $("dailyResult").textContent = "";
  $("dailyResult").className = "dr";
  var board = newBoard();
  p.stones.forEach(function(s){ board[s[0]][s[1]] = s[2]; });
  renderCanvas($("dailyCanvas"), board, { lastMove: null, lastColor: null, winLine: null });
  _dailyState.board = board;
  _dailyState.mode = (function(){
    var b2 = board.map(function(row){ return row.slice(); });
    b2[p.answer[0]][p.answer[1]] = p.turn;
    return checkWinAt(b2, p.answer[0], p.answer[1]) ? "make" : "block";
  })();
  _dailyState.sel = null;
  mask.classList.add("on");
  _dailyCanvasInit();
}

function submitDaily(){
  var p = _dailyState.p, sel = _dailyState.sel;
  var res = $("dailyResult");
  if(!res) return;
  if(!p || !sel){ res.textContent = "请先在棋盘上点选你的落子。"; res.className = "dr wrong"; return; }
  var board = _dailyState.board;
  if(!board || board[sel.r][sel.c]){ res.textContent = "该点已有子，请换一个。"; res.className = "dr wrong"; return; }
  var b2 = board.map(function(row){ return row.slice(); });
  b2[sel.r][sel.c] = p.turn;
  var ok;
  if(_dailyState.mode === "make"){
    ok = !!checkWinAt(b2, sel.r, sel.c);
  }else{
    ok = !checkWinAt(b2, sel.r, sel.c) && !hasFivePoint(b2, p.turn === BLACK ? WHITE : BLACK);
  }
  res.className = ok ? "dr good" : "dr wrong";
  res.textContent = ok ? "正确！" + p.answerHint + " 明日再来。" : "不对哦。" + p.answerHint;
  if(typeof GA !== "undefined" && GA && GA.track) GA.track("daily_puzzle", { ok: ok });
  /* 每日题同样进 SRS（kind=daily），到期后并入「今日复习」队列 */
  if(typeof srsReview === "function"){
    try{ srsReview("daily:" + _dailyIdx(), !!ok, { kind: "daily", tags: ["daily"], label: "每日挑战 · " + p.title }); }catch(e){}
  }
  if(typeof pzRenderReviewBadges === "function") pzRenderReviewBadges();
  if(ok && typeof trainingMarkDone === "function"){
    trainingMarkDone("daily");
    var tq = (typeof _trainingLoad === "function") ? _trainingLoad() : null;
    if(tq && tq.done.lesson && tq.done.review) toast("今日训练 3 项完成，明天再来");
    else toast("每日挑战完成，今日训练已推进");
  }
}

function _dailyCanvasInit(){
  var cv = $("dailyCanvas");
  if(!cv || cv._bound) return;
  cv._bound = true;
  cv.addEventListener("click", function(ev){
    var rect = cv.getBoundingClientRect();
    var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    var W = rect.width, _bm = boardMetrics(W), pad = _bm.pad, cell = _bm.cell;
    var c = Math.round((x - pad) / cell), r = Math.round((y - pad) / cell);
    if(!inBoard(r, c)) return;
    _dailyState.sel = { r: r, c: c };
    var ans = $("dailyAnswer");
    if(ans) ans.textContent = "你选：第" + (r + 1) + "行第" + (c + 1) + "列";
  });
}

/* ============ 棋力报告：基于本地对局数据的自动分析 ============ */
function renderReport(){
  if(typeof pzRenderReviewBadges === "function") pzRenderReviewBadges();
  var games = _loadLocalGames();
  var emptyEl = $("reportEmpty"), bodyEl = $("reportBody");
  if(!emptyEl || !bodyEl) return;
  var libraryMode = typeof ViewRouter !== "undefined" && ViewRouter.current === "library";
  var reportView = $("view-report");
  if(reportView) reportView.classList.toggle("library-route", libraryMode);
  if($("reportTitle")) $("reportTitle").textContent = libraryMode ? "棋谱与研究" : "成长报告";
  if($("reportSub")) $("reportSub").textContent = libraryMode
    ? "本地棋谱、逐手回放与局面研究；没有历史对局时也可以直接摆局。"
    : "只回答三件事：当前水平、主要弱项、下一步练什么。";
  /* 复盘练习卡独立于统计：无对局记录时也展示已入库的练习 */
  _renderDrills($("rpDrills"));
  if(games.length === 0){
    emptyEl.hidden = libraryMode;
    bodyEl.hidden = !libraryMode;
    if(libraryMode && typeof renderGameLibrary === "function") renderGameLibrary();
    return;
  }
  emptyEl.hidden = true; bodyEl.hidden = false;
  if($("rpWeekLine")) $("rpWeekLine").innerHTML = _weeklyChangeLine(games);

  /* 总览：复用 ProgressCompute（段位/局数/胜局/胜率/连胜/成就） */
  var s = ProgressCompute();
  $("rpOverview").innerHTML =
    '<div><b>' + s.rank.name + '</b><span>段位</span></div>' +
    '<div><b>' + s.rating + '</b><span>棋力</span></div>' +
    '<div><b>' + s.games + '</b><span>局数</span></div>' +
    '<div><b>' + s.wins + '</b><span>胜局</span></div>' +
    '<div><b>' + Math.round(s.winRate * 100) + '%</b><span>胜率</span></div>' +
    '<div><b>' + s.streak + '</b><span>连胜</span></div>';

  /* 成长首页三问：水平 / 弱项 / 下一步。低样本只给方向，不制造精确幻觉。 */
  var focusDims = (s.dims || []).slice().sort(function(a,b){ return a.score - b.score; });
  var focusWeak = focusDims.length ? focusDims[0] : null;
  var dueNow = (typeof srsPuzzleDueCount === "function") ? srsPuzzleDueCount() : 0;
  $("rpFocusLevel").textContent = s.rank.name + " · " + s.rating;
  $("rpFocusSample").textContent = s.games < PROVISIONAL_GAMES
    ? "已完成 " + s.games + " / " + PROVISIONAL_GAMES + " 局，暂未定级"
    : (s.games < 20 ? "当前 " + s.games + " 局，结论仍会随对局调整" : "基于本机已完成对局估算");
  if(!focusWeak || s.games < PROVISIONAL_GAMES){
    $("rpFocusWeak").textContent = "等待更多对局";
    $("rpFocusReason").textContent = "先完成对局与复盘，再判断弱项";
  }else{
    $("rpFocusWeak").textContent = focusWeak.label + "相对偏弱";
    $("rpFocusReason").textContent = focusWeak.low ? "样本偏少，仅作训练方向" : "五维画像中当前最低的一项";
  }
  var nextAction = $("rpNextAction");
  if(dueNow > 0){
    $("rpFocusNext").textContent = "先清理 " + dueNow + " 道到期复习";
    nextAction.textContent = "开始复习";
    nextAction.dataset.action = "review";
  }else if(s.games < PROVISIONAL_GAMES){
    $("rpFocusNext").textContent = "再完成 " + (PROVISIONAL_GAMES - s.games) + " 局，建立初始画像";
    nextAction.textContent = "开始一局";
    nextAction.dataset.action = "game";
  }else{
    $("rpFocusNext").textContent = "围绕" + (focusWeak ? focusWeak.label : "关键棋型") + "练一组题";
    nextAction.textContent = "针对训练";
    nextAction.dataset.action = "review";
  }
  if(nextAction && !nextAction._bound){
    nextAction._bound = true;
    nextAction.addEventListener("click", function(){
      if(nextAction.dataset.action === "game") showView("game");
      else if(typeof pzOpenAdaptiveReview === "function") pzOpenAdaptiveReview();
    });
  }

  /* 等级分（P2f）：Elo / 不确定度 / 执色战绩 / 见习提示 */
  if(typeof eloPlayerSummary === "function" && $("rpElo")){
    var es = eloPlayerSummary(_loadLocalGames());
    var bN = es.byColor["1"].n, bW = es.byColor["1"].w;
    var wN = es.byColor["2"].n, wW = es.byColor["2"].w;
    var conf = es.provisional
      ? "见习中：已完成 " + es.n + " / " + PROVISIONAL_GAMES + " 局，评级仅供参照。"
      : (es.rd > 120 ? "样本仍偏少，误差约 ±" + es.rd + " 分。" : "评级已趋于稳定（±" + es.rd + " 分）。");
    $("rpElo").innerHTML =
      '<div><b>' + es.elo + '</b><span>Elo 等级分</span></div>' +
      '<div><b>±' + es.rd + '</b><span>不确定度 RD</span></div>' +
      '<div><b>' + (bN ? Math.round(bW / bN * 100) + "%" : "—") + '</b><span>执黑 ' + bW + "/" + bN + '</span></div>' +
      '<div><b>' + (wN ? Math.round(wW / wN * 100) + "%" : "—") + '</b><span>执白 ' + wW + "/" + wN + '</span></div>' +
      '<div class="rp-elo-bar"><div style="width:' + Math.max(4, Math.min(100, (es.elo - 600) / 20)) + '%"></div></div>' +
      '<div class="rp-elo-note">' + conf + ' 自适应对手按此分数匹配，默认只在入门 / 进阶 / 终极间选择。</div>';
  }

  /* 分难度胜率（覆盖对局页全部可能档位，缺数据自动跳过） */
  var diffOrder = ["easy","hard","dsp","eng","ultra"];
  var diffLabels = { easy:"入门", hard:"进阶", dsp:"大师", eng:"地狱", ultra:"终极" };
  var diffGroups = {};
  diffOrder.forEach(function(d){ diffGroups[d] = { n:0, w:0 }; });
  games.forEach(function(g){
    var d = g.difficulty;
    if(d && diffGroups[d]){
      diffGroups[d].n++;
      if(g.result === "win") diffGroups[d].w++;
    }
  });
  var diffHtml = "";
  diffOrder.forEach(function(d){
    var gg = diffGroups[d]; if(gg.n === 0) return;
    var rate = gg.w / gg.n;
    var color = rate >= 0.5 ? UIC.green : (rate >= 0.3 ? UIC.gold : UIC.red);
    diffHtml += '<div class="rp-diff-row"><span>' + diffLabels[d] + '</span>' +
      '<div class="rp-diff-bar"><div style="width:' + Math.round(rate*100) + '%;background:' + color + '"></div></div>' +
      '<b>' + gg.w + '/' + gg.n + ' (' + Math.round(rate*100) + '%)</b></div>';
  });
  $("rpDiff").innerHTML = diffHtml || '<p style="color:var(--sub);font-size:13px;">暂无 AI 对局数据</p>';

  /* 进步趋势：最近 20 局的累计胜率曲线 */
  var recent = games.slice(-20);
  var cum = 0, trend = [];
  recent.forEach(function(g, i){
    if(g.result === "win") cum++;
    trend.push(cum / (i + 1));
  });
  _drawTrendChart($("rpTrend"), trend);

  /* 开局分布：前 2 手聚类（黑首手 + 白首手，按天元对称归一） */
  var openings = {};
  games.forEach(function(g){
    if(!Array.isArray(g.moves) || g.moves.length < 2) return;
    var b1 = g.moves[0], w1 = g.moves[1];
    if(!b1 || !w1) return;
    var key = _openingKey(b1[0], b1[1], w1[0], w1[1]);
    openings[key] = (openings[key] || 0) + 1;
  });
  var opArr = Object.keys(openings).map(function(k){ return { k:k, n:openings[k] }; });
  opArr.sort(function(a,b){ return b.n - a.n; });
  var opHtml = opArr.slice(0, 8).map(function(o){
    return '<span class="rp-op-item">' + o.k + ' <b>' + o.n + '局</b></span>';
  }).join("");
  $("rpOpenings").innerHTML = opHtml || '<p style="color:var(--sub);font-size:13px;">暂无开局数据</p>';

  /* 胜率曲线：跨对局按手数聚合的玩家视角平均胜率（数据集无关曲线，沿用 drawReviewChart 视觉） */
  var curve = aggregateWinRateCurve(games, 40);
  drawReportWinCurve($("rpWinCurve"), curve);

  /* 失误类型分布：D4 阈值 + 棋型分类（漏活三 / 不堵冲四 / 禁手失误 / 漏杀 / 其他） */
  var mis = detectMistakes(games);
  _renderMistakes($("rpMistakes"), mis);

  /* 进步趋势（周/月度）：时间桶聚合胜率，seg 切换周/月 */
  ReportPeriod = ReportPeriod || "week";
  var segEl = $("rpTrendSeg");
  if(segEl){
    renderSeg(segEl, [{ value:"week", label:"周" }, { value:"month", label:"月" }], {
      value: ReportPeriod,
      onChange: function(v){
        ReportPeriod = v;
        drawReportTrend($("rpPeriodTrend"), aggregateTrendByPeriod(games, v));
      }
    });
  }
  drawReportTrend($("rpPeriodTrend"), aggregateTrendByPeriod(games, ReportPeriod));

  /* 我的棋谱库：最近 100 局列表 + 逐手回放（数据源同 _loadLocalGames） */
  if(typeof renderGameLibrary === "function") renderGameLibrary();

  /* 五维画像：由真实对局的走子质量聚合（确定性，不使用随机分） */
  _renderWeakness(s.dims);
}

/* 五维画像：渲染 computeSkill 产出的真实维度（样本不足时 dims 已标 low） */
function _renderWeakness(dims){
  var canvas = $("rpRadar");
  var listEl = $("rpWeaknessList");
  if(!canvas || !listEl) return;
  if(!Array.isArray(dims) || !dims.length){
    listEl.innerHTML = '<p style="color:var(--sub);font-size:13px;">完成对局后生成能力画像</p>';
    return;
  }
  _drawRadar(canvas, dims);
  var sorted = dims.slice().sort(function(a,b){ return a.score - b.score; });
  var html = sorted.map(function(m){
    var cls = m.score >= 70 ? "wp-good" : (m.score >= 50 ? "wp-mid" : "wp-bad");
    var label = m.score >= 70 ? "强" : (m.score >= 50 ? "中" : "弱");
    var tag = m.low ? ' <span style="color:var(--sub);font-size:11px;">样本少</span>' : "";
    return '<div class="wp-item">' +
      '<span class="wp-label">' + m.label + tag + '</span>' +
      '<div class="wp-bar"><div class="wp-fill ' + cls + '" style="width:' + m.score + '%"></div></div>' +
      '<span class="wp-score" style="color:' + (m.score >= 70 ? UIC.green : (m.score >= 50 ? UIC.gold : UIC.red)) + '">' + m.score + ' ' + label + '</span>' +
      '</div>';
  }).join("");
  listEl.innerHTML = html;
  /* 弱项 → 训练入口：把五维低于阈值的维度映射到题库/开局标签（口径见 srs.js SRS_DIM_TAGS） */
  var weak = [];
  for(var i = 0; i < dims.length; i++){
    var m = dims[i];
    if(m.low || !(m.score < 60)) continue;
    weak.push(m);
  }
  if(weak.length){
    var dimNames = { opening:"开局", midgame:"中盘", endgame:"残局", defense:"防守", attack:"进攻" };
    var tips = weak.map(function(w){ return dimNames[w.key] || w.label; }).join(" / ");
    var due = (typeof srsPuzzleDueCount === "function") ? srsPuzzleDueCount() : 0;
    var box = document.createElement("div");
    box.className = "rp-weak-review";
    box.innerHTML = '<span>弱项：' + tips + ' · 到期错题 ' + due + ' 题</span>' +
      '<button class="btn" id="rpReviewFromWeak" type="button">按弱项开始复习</button>';
    listEl.appendChild(box);
    var b = document.getElementById("rpReviewFromWeak");
    if(b && !b._bound){
      b._bound = true;
      b.addEventListener("click", function(){
        if(typeof pzOpenAdaptiveReview === "function") pzOpenAdaptiveReview();
      });
    }
  }
}

/* 绘制雷达图 */
function _drawRadar(canvas, metrics){
  var ctx = canvas.getContext("2d");
  var w = canvas.width, h = canvas.height;
  var cx = w / 2, cy = h / 2;
  var radius = Math.min(w, h) / 2 - 40;
  var n = metrics.length;
  var angleStep = (Math.PI * 2) / n;

  ctx.clearRect(0, 0, w, h);

  // 网格
  ctx.strokeStyle = "rgba(217,171,87,0.2)";
  ctx.lineWidth = 1;
  for(var ring = 1; ring <= 4; ring++){
    ctx.beginPath();
    for(var i = 0; i < n; i++){
      var angle = angleStep * i - Math.PI / 2;
      var r = radius * ring / 4;
      var x = cx + r * Math.cos(angle);
      var y = cy + r * Math.sin(angle);
      if(i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  // 轴线
  ctx.strokeStyle = "rgba(217,171,87,0.3)";
  for(var a = 0; a < n; a++){
    var ang = angleStep * a - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + radius * Math.cos(ang), cy + radius * Math.sin(ang));
    ctx.stroke();
  }
  // 数据面
  ctx.fillStyle = "rgba(232,197,132,0.3)";
  ctx.strokeStyle = UIC.gold;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for(var d = 0; d < n; d++){
    var ang2 = angleStep * d - Math.PI / 2;
    var rr = radius * metrics[d].score / 100;
    var xd = cx + rr * Math.cos(ang2);
    var yd = cy + rr * Math.sin(ang2);
    if(d === 0) ctx.moveTo(xd, yd);
    else ctx.lineTo(xd, yd);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 标签
  ctx.fillStyle = "#b8c0d0";   // canvas 不识别 CSS 变量，用具体色
  ctx.font = "12px sans-serif";
  ctx.textAlign = "center";
  for(var t = 0; t < n; t++){
    var ang3 = angleStep * t - Math.PI / 2;
    var xt = cx + (radius + 20) * Math.cos(ang3);
    var yt = cy + (radius + 20) * Math.sin(ang3);
    ctx.fillText(metrics[t].label, xt, yt + 4);
  }
}

/* 开局归一化键：把首手按天元对称性映射到右上象限，再用文字描述 */
function _openingKey(r1, c1, r2, c2){
  var dr = r1 - 7, dc = c1 - 7;
  if(dr > 0) dr = -dr;
  if(dc < 0) dc = -dc;
  var label;
  if(dr === 0 && dc === 0) label = "天元";
  else if(dr === 0) label = "横线" + dc + "格";
  else if(dc === 0) label = "竖线" + (-dr) + "格";
  else label = "斜线(" + (-dr) + "," + dc + ")";
  var wr = r2 - r1, wc = c2 - c1;
  var dir = (wr < 0 ? "上" : wr > 0 ? "下" : "") + (wc > 0 ? "右" : wc < 0 ? "左" : "");
  return label + "·白" + (dir || "同点");
}

/* 趋势图：累计胜率折线（Canvas，高 DPI） */
function _drawTrendChart(cv, trend){
  if(!cv || !trend.length) return;
  var ctx = cv.getContext("2d");
  var dpr = window.devicePixelRatio || 1;
  var W = cv.clientWidth || 640, H = cv.clientHeight || 120;
  cv.width = W * dpr; cv.height = H * dpr;
  ctx.setTransform(1,0,0,1,0,0);
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);
  /* 背景网格 + 50% 基准线 */
  ctx.strokeStyle = "rgba(255,255,255,.08)"; ctx.lineWidth = 1;
  for(var gy = 0; gy <= 1.01; gy += 0.25){
    var y = H - gy * (H - 16) - 8;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(230,181,92,.3)"; ctx.setLineDash([4,4]);
  var y50 = H - 0.5 * (H - 16) - 8;
  ctx.beginPath(); ctx.moveTo(0, y50); ctx.lineTo(W, y50); ctx.stroke();
  ctx.setLineDash([]);
  /* 胜率折线 */
  var n = trend.length;
  var pad = 8;
  ctx.strokeStyle = UIC.gold; ctx.lineWidth = 2;
  ctx.beginPath();
  for(var i = 0; i < n; i++){
    var x = pad + (n === 1 ? 0 : i / (n - 1) * (W - pad * 2));
    var yy = H - trend[i] * (H - 16) - 8;
    if(i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
  }
  ctx.stroke();
  /* 端点标注 */
  ctx.fillStyle = UIC.gold; ctx.font = "11px sans-serif"; ctx.textAlign = "right";
  ctx.fillText(Math.round(trend[n-1] * 100) + "%", W - 4, H - 4);
  ctx.textAlign = "left"; ctx.fillStyle = "#8a93a8";
  ctx.fillText("第1局", 4, H - 4);
  ctx.fillText("第" + n + "局", W - 40, 12);
}

/* P0-2 胜率曲线：跨对局按手数聚合的玩家视角平均胜率（参数化为指定 canvas，沿用 drawReviewChart 视觉） */
function drawReportWinCurve(cv, curve){
  if(!cv) return;
  if(!Array.isArray(curve) || !curve.length){
    var c0 = cv.getContext && cv.getContext("2d");
    if(c0) c0.clearRect(0, 0, cv.width || 640, cv.height || 150);
    return;
  }
  var dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
  var W = 640, H = 150;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  var ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  var padL = 40, padR = 22, padT = 12, padB = 22;
  var iw = W - padL - padR, ih = H - padT - padB;
  var n = curve.length;
  var maxX = Math.max(1, n - 1);
  function xAt(i){ return padL + (i / maxX) * iw; }
  function yAt(p){ return padT + (1 - p) * ih; }
  /* Y 轴网格 + 0/25/50/75/100 刻度 */
  ctx.font = "9px sans-serif";
  for(var g = 0; g <= 1.0001; g += 0.25){
    var y = yAt(g);
    ctx.strokeStyle = (g === 0.5) ? "rgba(95,168,224,.5)" : "rgba(255,255,255,.10)";
    ctx.setLineDash(g === 0.5 ? [5, 4] : []);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.textAlign = "left";
    ctx.fillText(Math.round(g * 100) + "%", W - padR + 3, y + 3);
  }
  /* X 轴：首/末手标签 */
  ctx.textAlign = "center"; ctx.fillStyle = "rgba(255,255,255,.5)";
  ctx.fillText("第1手", xAt(0), H - 6);
  ctx.fillText("第" + n + "手", xAt(n - 1), H - 6);
  /* 面积（淡金） */
  ctx.beginPath();
  var started = false;
  for(var i = 0; i < n; i++){
    if(curve[i] === null || curve[i] === undefined) continue;
    var xx = xAt(i), yy = yAt(curve[i]);
    if(!started){ ctx.moveTo(xx, padT + ih); ctx.lineTo(xx, yy); started = true; }
    else ctx.lineTo(xx, yy);
  }
  if(started){ ctx.lineTo(xAt(n - 1), padT + ih); ctx.closePath(); ctx.fillStyle = "rgba(232,197,132,.12)"; ctx.fill(); }
  /* 主曲线 + 端点 */
  ctx.beginPath();
  started = false;
  for(var j = 0; j < n; j++){
    if(curve[j] === null || curve[j] === undefined) continue;
    var xj = xAt(j), yj = yAt(curve[j]);
    if(!started){ ctx.moveTo(xj, yj); started = true; } else ctx.lineTo(xj, yj);
  }
  ctx.strokeStyle = UIC.gold; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.stroke();
  ctx.fillStyle = UIC.gold;
  for(var k = 0; k < n; k++){
    if(curve[k] === null || curve[k] === undefined) continue;
    ctx.beginPath(); ctx.arc(xAt(k), yAt(curve[k]), 2.4, 0, Math.PI * 2); ctx.fill();
  }
}

/* P0-2 进步趋势（周/月度）：时间桶胜率柱状图（参数化为指定 canvas） */
function drawReportTrend(cv, buckets){
  if(!cv) return;
  if(!Array.isArray(buckets) || !buckets.length){
    var c1 = cv.getContext && cv.getContext("2d");
    if(c1) c1.clearRect(0, 0, cv.width || 640, cv.height || 160);
    return;
  }
  var dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
  var W = 640, H = 160;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  var ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  var padL = 40, padR = 12, padT = 12, padB = 28;
  var iw = W - padL - padR, ih = H - padT - padB;
  var n = buckets.length;
  /* 50% 基准线 */
  var y50 = padT + (1 - 0.5) * ih;
  ctx.strokeStyle = "rgba(95,168,224,.5)"; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, y50); ctx.lineTo(W - padR, y50); ctx.stroke(); ctx.setLineDash([]);
  ctx.font = "9px sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.fillText("50%", W - padR + 3, y50 + 3);
  /* 柱 */
  var bw = (iw / n) * 0.6;
  for(var i = 0; i < n; i++){
    var b = buckets[i];
    var x = padL + (i + 0.2) * (iw / n);
    var y = padT + (1 - b.rate) * ih;
    var color = b.rate >= 0.5 ? UIC.green : (b.rate >= 0.3 ? UIC.gold : UIC.red);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, bw, (padT + ih) - y);
    ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.textAlign = "center";
    ctx.fillText(Math.round(b.rate * 100) + "%", x + bw / 2, y - 4);
    ctx.fillStyle = "rgba(255,255,255,.45)";
    var key = b.key.length > 8 ? b.key.slice(0, 8) : b.key;
    ctx.fillText(key, x + bw / 2, H - 10);
  }
}

/* ============ 事件绑定：段位规则弹窗 + 每日挑战提交/关闭 ============ */
function bindProgressUI(){
  /* 段位判定规则弹窗：按钮 / 关闭 / 点击遮罩 / Esc 均可关闭 */
  (function(){
    var btn = $("rankRuleBtn"), ov = $("rankRuleOverlay"), close = $("rankRuleClose");
    if(!btn || !ov) return;
    if(btn._bound) return;
    btn._bound = true;
    btn.addEventListener("click", function(){ ov.classList.add("on"); });
    if(close) close.addEventListener("click", function(){ ov.classList.remove("on"); });
    ov.addEventListener("click", function(e){ if(e.target === ov) ov.classList.remove("on"); });
    document.addEventListener("keydown", function(e){
      if(e.key === "Escape" && ov.classList.contains("on")) ov.classList.remove("on");
    });
  })();

  /* 每日挑战：提交 / 关闭 / Esc（入口按钮 dailyOpen 由 play_ui 绑定 openDaily） */
  var sub = $("dailySubmit");
  if(sub && !sub._bound){ sub._bound = true; sub.addEventListener("click", submitDaily); }
  var dClose = $("dailyClose");
  var dOv = $("dailyOverlay");
  if(dClose && dOv) dClose.addEventListener("click", function(){ dOv.classList.remove("on"); });
  if(dOv){
    dOv.addEventListener("click", function(e){ if(e.target === dOv) dOv.classList.remove("on"); });
    document.addEventListener("keydown", function(ev){
      if(ev.key === "Escape" && dOv.classList.contains("on")) dOv.classList.remove("on");
    });
  }
  /* 每日挑战弹窗里的「先复习到期错题」入口 */
  var dRev = $("dailyReview");
  if(dRev && !dRev._bound){
    dRev._bound = true;
    dRev.addEventListener("click", function(){
      var ov = $("dailyOverlay"); if(ov) ov.classList.remove("on");
      if(typeof pzOpenAdaptiveReview === "function") pzOpenAdaptiveReview();
    });
  }
  /* 报告页「今日复习」入口（与残局页共用同一队列） */
  var rRev = $("rpReviewBtn");
  if(rRev && !rRev._bound){
    rRev._bound = true;
    rRev.addEventListener("click", function(){
      if(typeof pzOpenAdaptiveReview === "function") pzOpenAdaptiveReview();
    });
  }
}

/* 测试 / 全局兼容（主线程拼接时挂到 window；Node vm 测试同作用域直接引用） */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { ACHIEVEMENTS: ACHIEVEMENTS, ProgressCompute: ProgressCompute,
                     computeSkill: computeSkill, RANK_STEPS: RANK_STEPS, DAILY_PUZZLES: DAILY_PUZZLES };
} else if (typeof window !== "undefined") {
  window.ACHIEVEMENTS = ACHIEVEMENTS;
}
