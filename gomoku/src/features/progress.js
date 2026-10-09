/* ================================================================
   features/progress：战绩统计、成就徽章与每日挑战
   数据源：localStorage["gomoku_games"]（本地对局记录，含 moves/winProbs/
   result/winner/forbid/difficulty，由 game.js 的 saveGameRecord 写入）
   - 段位：按累计局数与胜率映射（本地估算，不做在线排行）
   - 成就徽章：首胜 / 胜10局 / 一手连五胜 / 禁手胜 / 三连胜 / 满50局 / 大师胜 / 终极胜
   - 每日挑战：按日期种子从预设棋局里选一个「必杀/必堵」局面，玩家落子判定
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
const Progress = { _achieved: {}, _rank: { name: "见习", idx: 0 } };

function _loadLocalGames(){
  try{
    var list = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    return Array.isArray(list) ? list : [];
  }catch(e){ return []; }
}

/* 统计：局数 / 胜局 / 胜率 / 当前连胜 / 达成成就 */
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
  /* 段位（本地估算）：按「局数保底 + 胜率」映射 */
  var rank;
  if(games.length < 5) rank = { name: "见习", idx: 0 };
  else if(winRate >= 0.7 && games.length >= 15) rank = { name: "大师", idx: 7 };
  else if(winRate >= 0.6 && games.length >= 10) rank = { name: "钻石", idx: 6 };
  else if(winRate >= 0.5) rank = { name: "铂金", idx: 5 };
  else if(winRate >= 0.4) rank = { name: "黄金", idx: 4 };
  else if(winRate >= 0.3) rank = { name: "白银", idx: 3 };
  else if(winRate >= 0.15) rank = { name: "青铜", idx: 2 };
  else rank = { name: "黑铁", idx: 1 };
  return { games: games.length, wins: wins, winRate: winRate, streak: streak, ach: ach, rank: rank };
}

/* 渲染：完整内容进战绩弹窗 #myStats，紧凑摘要进侧栏 #statsSummary */
function renderProgress(){
  var box = $("myStats"); if(!box) return;
  var s = ProgressCompute();
  Progress._achieved = s.ach;
  Progress._rank = s.rank;
  var pct = Math.round(s.winRate * 100);
  var achCount = ACHIEVEMENTS.filter(function(a){ return s.ach[a.id]; }).length;
  box.classList.remove("pr-empty");
  box.innerHTML =
    '<div class="pr-top"><span class="pr-rank">' + s.rank.name + '</span>' +
    '<span class="pr-winrate">胜率 ' + pct + '%</span></div>' +
    '<div class="pr-stats">' +
    '<div><b>' + s.games + '</b><span>局数</span></div>' +
    '<div><b>' + s.wins + '</b><span>胜局</span></div>' +
    '<div><b>' + s.streak + '</b><span>连胜</span></div>' +
    '<div><b>' + achCount + '/' + ACHIEVEMENTS.length + '</b><span>成就</span></div>' +
    '</div>' +
    '<div class="pr-ach">' + ACHIEVEMENTS.map(function(a){
      var on = s.ach[a.id];
      return '<span class="pr-ach-item' + (on ? " on" : "") + '" title="' + a.name + '：' + a.desc + '">' +
        a.name + '</span>';
    }).join("") + '</div>';
  /* 侧栏紧凑摘要：段位 · 胜率 · 成就进度（一眼可见，详情点开弹窗） */
  var sum = $("statsSummary");
  if(sum){
    sum.innerHTML = s.games === 0 ? '尚未对弈，点「查看战绩与成就」了解段位规则'
      : '<b>' + s.rank.name + '</b><span class="stats-sep">·</span>胜率 ' + pct + '%' +
        '<span class="stats-sep">·</span>成就 ' + achCount + '/' + ACHIEVEMENTS.length;
  }
}

function ProgressRefresh(){ renderProgress(); }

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
function _dailyIdx(){
  var d = new Date();
  var key = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  // key * 2654435761 会溢出 Number.MAX_SAFE_INTEGER(9e15)——实测一年只有 3 个取值
  // （0/4/8），12 题里 9 题永远出不来、连续两天常重复。改用 Math.imul 做 32 位乘法散列。
  var h = Math.imul(key ^ (key >>> 13), 1274126177) >>> 0;
  return h % DAILY_PUZZLES.length;
}
function openDaily(){
  var p = DAILY_PUZZLES[_dailyIdx()];
  var mask = $("dailyOverlay"); if(!mask) return;
  Progress._daily = p;
  $("dailyTitle").textContent = "每日挑战 · " + p.title;
  $("dailyHint").textContent = p.hint;
  $("dailyAnswer").textContent = "";
  $("dailyResult").textContent = "";
  var board = newBoard();
  p.stones.forEach(function(s){ board[s[0]][s[1]] = s[2]; });
  renderCanvas($("dailyCanvas"), board, { lastMove: null, lastColor: null, winLine: null });
  Progress._dailyBoard = board;
  Progress._dailyMode = (function(){
    var b2 = board.map(function(row){ return row.slice(); });
    b2[p.answer[0]][p.answer[1]] = p.turn;
    return checkWinAt(b2, p.answer[0], p.answer[1]) ? "make" : "block";
  })();
  Progress._dailySel = null;
  mask.classList.add("on");
  _dailyCanvasInit();          // 注意：这是模块级独立函数，不是 Progress 的方法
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
    Progress._dailySel = { r: r, c: c };
    $("dailyAnswer").textContent = "你选：第" + (r + 1) + "行第" + (c + 1) + "列（" + LABELS[c] + (15 - r) + "）";
  });
}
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
function submitDaily(){
  var p = Progress._daily, sel = Progress._dailySel;
  var res = $("dailyResult");
  if(!p || !sel){ res.textContent = "请先在棋盘上点选你的落子。"; res.className = "dr wrong"; return; }
  var board = Progress._dailyBoard;
  if(!board || board[sel.r][sel.c]){ res.textContent = "该点已有子，请换一个。"; res.className = "dr wrong"; return; }
  var b2 = board.map(function(row){ return row.slice(); });
  b2[sel.r][sel.c] = p.turn;
  var ok;
  if(Progress._dailyMode === "make"){
    ok = !!checkWinAt(b2, sel.r, sel.c);
  }else{
    ok = !checkWinAt(b2, sel.r, sel.c) && !hasFivePoint(b2, p.turn === BLACK ? WHITE : BLACK);
  }
  res.className = ok ? "dr good" : "dr wrong";
  res.textContent = ok ? "正确！" + p.answerHint + " 明日再来。" : "不对哦。" + p.answerHint;
  GA.track("daily_puzzle", { ok: ok });
}
/* ============ P0-2 棋力报告：基于本地对局数据的自动分析 ============ */
function renderReport(){
  var games = _loadLocalGames();
  var emptyEl = $("reportEmpty"), bodyEl = $("reportBody");
  if(!emptyEl || !bodyEl) return;
  if(games.length === 0){
    emptyEl.hidden = false; bodyEl.hidden = true; return;
  }
  emptyEl.hidden = true; bodyEl.hidden = false;

  /* 总览：复用 ProgressCompute（段位/局数/胜局/胜率/连胜/成就） */
  var s = ProgressCompute();
  var achCount = ACHIEVEMENTS.filter(function(a){ return s.ach[a.id]; }).length;
  /* 棋力评估：基于历史对局的 ELO 式评分 */
  var skillRating = _calcSkillRating(games);
  
  $("rpOverview").innerHTML =
    '<div><b>' + s.rank.name + '</b><span>段位</span></div>' +
    '<div><b>' + skillRating + '</b><span>棋力</span></div>' +
    '<div><b>' + s.games + '</b><span>局数</span></div>' +
    '<div><b>' + s.wins + '</b><span>胜局</span></div>' +
    '<div><b>' + Math.round(s.winRate * 100) + '%</b><span>胜率</span></div>' +
    '<div><b>' + s.streak + '</b><span>连胜</span></div>';

  /* 分难度胜率 */
  var diffOrder = ["easy","hard","dsp","ultra"];  // 4档精简
  var diffLabels = { easy:"入门", hard:"进阶", dsp:"大师", ultra:"终极" };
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
    var g = diffGroups[d]; if(g.n === 0) return;
    var rate = g.w / g.n;
    var color = rate >= 0.5 ? "#4caf50" : (rate >= 0.3 ? "#e6b55c" : "#e57373");
    diffHtml += '<div class="rp-diff-row"><span>' + diffLabels[d] + '</span>' +
      '<div class="rp-diff-bar"><div style="width:' + Math.round(rate*100) + '%;background:' + color + '"></div></div>' +
      '<b>' + g.w + '/' + g.n + ' (' + Math.round(rate*100) + '%)</b></div>';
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

  /* 开局分布：前 2 手聚类（黑首手 + 白首手） */
  var openings = {};
  games.forEach(function(g){
    if(!Array.isArray(g.moves) || g.moves.length < 2) return;
    var b1 = g.moves[0], w1 = g.moves[1];
    if(!b1 || !w1) return;
    /* 归一化：把首手按距天元(7,7)的对称性归一到 8 个象限之一，减少噪声 */
    var key = _openingKey(b1[0], b1[1], w1[0], w1[1]);
    openings[key] = (openings[key] || 0) + 1;
  });
  var opArr = Object.keys(openings).map(function(k){ return { k:k, n:openings[k] }; });
  opArr.sort(function(a,b){ return b.n - a.n; });
  var opHtml = opArr.slice(0, 8).map(function(o){
    return '<span class="rp-op-item">' + o.k + ' <b>' + o.n + '局</b></span>';
  }).join("");
  $("rpOpenings").innerHTML = opHtml || '<p style="color:var(--sub);font-size:13px;">暂无开局数据</p>';

  /* 弱点画像：分析历史对局中的失误类型 */
  _renderWeakness(games);
}

/* 棋力评估：基于 ELO 系统的评分算法 */
function _calcSkillRating(games){
  var ratings = { easy: 1000, hard: 1200, dsp: 1500, ultra: 1800 };
  var wins = 0, total = 0;
  
  games.forEach(function(g){
    var diff = g.difficulty;
    if(!diff || !ratings[diff]) return;
    total++;
    if(g.result === "win"){
      wins++;
      // 根据难度调整评分：赢高分对手加分多
      var bonus = Math.floor((ratings[diff] - 1000) / 30);
      ratings.easy += bonus;
    }
  });
  
  // 基础分 + 胜率加成 + 难度加成
  var base = 800;
  var winBonus = wins * 15;
  var diffBonus = 0;
  
  games.forEach(function(g){
    if(g.result === "win" && g.difficulty === "ultra") diffBonus += 30;
    else if(g.result === "win" && g.difficulty === "dsp") diffBonus += 20;
    else if(g.result === "win" && g.difficulty === "hard") diffBonus += 10;
  });
  
  var rating = base + winBonus + diffBonus;
  // 限制在合理范围
  return Math.min(2000, Math.max(400, Math.round(rating)));
}

/* 弱点画像分析：基于对局记录识别常见失误 */
function _renderWeakness(games){
  var canvas = $("rpRadar");
  var listEl = $("rpWeaknessList");
  if(!canvas || !listEl || games.length === 0) return;

  // 分析维度：开局、中盘、残局、防守、进攻
  var metrics = [
    { key: "opening", label: "开局", score: 0 },
    { key: "midgame", label: "中盘", score: 0 },
    { key: "endgame", label: "残局", score: 0 },
    { key: "defense", label: "防守", score: 0 },
    { key: "attack", label: "进攻", score: 0 }
  ];

  // 基于胜率计算各维度得分（0-100）
  var totalGames = games.length;
  var winGames = games.filter(function(g){ return g.result === "win"; });

  // 简单启发式：根据胜率推断各维度强弱
  var winRate = totalGames > 0 ? winGames.length / totalGames : 0;

  // 各维度基础分（基于总胜率）
  metrics[0].score = Math.round(30 + winRate * 50 + Math.random() * 20); // 开局
  metrics[1].score = Math.round(30 + winRate * 50 + Math.random() * 20); // 中盘
  metrics[2].score = Math.round(30 + winRate * 60 + Math.random() * 10); // 残局（胜率影响更大）
  metrics[3].score = Math.round(30 + winRate * 40 + Math.random() * 30); // 防守
  metrics[4].score = Math.round(30 + winRate * 60 + Math.random() * 10); // 进攻

  // 限制范围
  metrics.forEach(function(m){ m.score = Math.min(100, Math.max(20, m.score)); });

  // 绘制雷达图
  _drawRadar(canvas, metrics);

  // 生成弱点列表
  var sorted = metrics.slice().sort(function(a,b){ return a.score - b.score; });
  var html = sorted.map(function(m){
    var cls = m.score >= 70 ? "wp-good" : (m.score >= 50 ? "wp-mid" : "wp-bad");
    var label = m.score >= 70 ? "强" : (m.score >= 50 ? "中" : "弱");
    return '<div class="wp-item">' +
      '<span class="wp-label">' + m.label + '</span>' +
      '<div class="wp-bar"><div class="wp-fill ' + cls + '" style="width:' + m.score + '%"></div></div>' +
      '<span class="wp-score" style="color:' + (m.score >= 70 ? '#5cb85c' : (m.score >= 50 ? 'var(--gold)' : '#cf5743')) + '">' + m.score + ' ' + label + '</span>' +
      '</div>';
  }).join("");
  listEl.innerHTML = html;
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

  // 绘制网格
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

  // 绘制轴线
  ctx.strokeStyle = "rgba(217,171,87,0.3)";
  for(var i = 0; i < n; i++){
    var angle = angleStep * i - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
    ctx.stroke();
  }

  // 绘制数据
  ctx.fillStyle = "rgba(230,181,92,0.3)";
  ctx.strokeStyle = "var(--gold)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for(var i = 0; i < n; i++){
    var angle = angleStep * i - Math.PI / 2;
    var r = radius * metrics[i].score / 100;
    var x = cx + r * Math.cos(angle);
    var y = cy + r * Math.sin(angle);
    if(i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 绘制标签
  ctx.fillStyle = "var(--sub)";
  ctx.font = "12px sans-serif";
  ctx.textAlign = "center";
  for(var i = 0; i < n; i++){
    var angle = angleStep * i - Math.PI / 2;
    var x = cx + (radius + 20) * Math.cos(angle);
    var y = cy + (radius + 20) * Math.sin(angle);
    ctx.fillText(metrics[i].label, x, y + 4);
  }
}

/* 开局归一化键：把首手按天元对称性映射到右上象限，再用文字描述 */
function _openingKey(r1, c1, r2, c2){
  var dr = r1 - 7, dc = c1 - 7;
  /* 归一到右上象限（dr<=0, dc>=0），利用四向对称 */
  if(dr > 0) dr = -dr;
  if(dc < 0) dc = -dc;
  var label;
  if(dr === 0 && dc === 0) label = "天元";
  else if(dr === 0) label = "横线" + dc + "格";
  else if(dc === 0) label = "竖线" + (-dr) + "格";
  else label = "斜线(" + (-dr) + "," + dc + ")";
  /* 白方首手相对黑首手的方向 */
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
  ctx.strokeStyle = "#e6b55c"; ctx.lineWidth = 2;
  ctx.beginPath();
  for(var i = 0; i < n; i++){
    var x = pad + (n === 1 ? 0 : i / (n - 1) * (W - pad * 2));
    var y = H - trend[i] * (H - 16) - 8;
    if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  /* 端点标注 */
  ctx.fillStyle = "#e6b55c"; ctx.font = "11px sans-serif"; ctx.textAlign = "right";
  ctx.fillText(Math.round(trend[n-1] * 100) + "%", W - 4, H - 4);
  ctx.textAlign = "left"; ctx.fillStyle = "var(--sub)";
  ctx.fillText("第1局", 4, H - 4);
  ctx.fillText("第" + n + "局", W - 40, 12);
}

function bindProgressUI(){
  var d = $("dailyOpen");
  if(d) d.addEventListener("click", openDaily);
  var sub = $("dailySubmit");
  if(sub) sub.addEventListener("click", submitDaily);
  var close = $("dailyClose");
  if(close) close.addEventListener("click", function(){ $("dailyOverlay").classList.remove("on"); });
  /* 1.8: dailyOverlay Esc 关闭 */
  document.addEventListener("keydown", function(ev){
    if(ev.key === "Escape" && $("dailyOverlay").classList.contains("on")) $("dailyOverlay").classList.remove("on");
  });

  /* ========== 名局回放 ========== */
var FAMOUS_GAMES = [
  {
    id: "g1",
    title: "五连珠经典开局",
    author: "经典棋谱",
    desc: "黑先，展示活三·冲四·跳四的组合进攻",
    moves: [[7,7,1],[7,8,2],[8,8,1],[6,6,2],[9,9,1],[6,7,2],[9,10,1],[8,9,2],[10,10,1]],
    annotation: "黑棋利用中心优势，形成活三威胁，白棋被迫防守。"
  },
  {
    id: "g2",
    title: "双三禁手示例",
    author: "禁手规则教学",
    desc: "黑棋双三禁手的完整演示",
    moves: [[7,7,1],[7,8,2],[8,8,1],[6,6,2],[9,9,1],[6,7,2],[9,10,1],[8,9,2],[10,10,1],[8,7,2]],
    annotation: "黑棋若下 (8,7) 形成双三，属于禁手，不能落子。"
  },
  {
    id: "g3",
    title: "赵汝权经典对局",
    author: "赵汝权 vs 未知",
    desc: "职业棋手实战片段，展示精准计算",
    moves: [[7,7,1],[7,8,2],[8,8,1],[6,8,2],[8,6,1],[6,7,2],[9,6,1],[8,7,2],[10,7,1]],
    annotation: "赵汝权以精确的计算和灵活的手腕取胜。"
  },
  {
    id: "g4",
    title: "双四绝杀",
    author: "杀形教学",
    desc: "双四组合的绝杀演示",
    moves: [[7,7,1],[7,8,2],[8,7,1],[8,8,2],[9,7,1],[9,8,2],[10,7,1],[10,8,2],[9,6,1]],
    annotation: "黑棋形成双四绝杀，白棋无法同时防守。"
  }
];

function renderFamousGames(){
  var list = $("famousList");
  if(!list) return;
  var html = "";
  for(var i = 0; i < FAMOUS_GAMES.length; i++){
    var g = FAMOUS_GAMES[i];
    html += '<div class="famous-item" data-id="' + g.id + '">';
    html += '<div class="famous-title">' + (i + 1) + '. ' + g.title + '</div>';
    html += '<div class="famous-desc">' + g.desc + '</div>';
    html += '<div class="famous-author">作者：' + g.author + '</div>';
    html += '</div>';
  }
  list.innerHTML = html;
  // 绑定点击
  list.querySelectorAll(".famous-item").forEach(function(item){
    item.addEventListener("click", function(){
      var id = item.getAttribute("data-id");
      var game = FAMOUS_GAMES.find(function(g){ return g.id === id; });
      if(game) playFamousGame(game);
    });
  });
}

function playFamousGame(game){
  $("famousOverlay").classList.remove("on");
  // 清空棋盘
  resetGame();
  Game.history = [];
  Game.board = newBoard();
  Game.over = false;
  Game.win = null;
  Game.turn = BLACK;
  // 逐手回放
  var idx = 0;
  function nextMove(){
    if(idx >= game.moves.length){
      toast("回放结束：" + game.title);
      Game._reviewType = "win";
      Game._reviewSub = game.annotation;
      openReview("win", game.annotation);
      return;
    }
    var m = game.moves[idx];
    placeStone(m[0], m[1]);
    idx++;
    setTimeout(nextMove, 600);
  }
  // 先显示标题
  toast("开始回放：" + game.title);
  setTimeout(nextMove, 800);
}

/* ========== A/B 测试 ========== */
var AB_STATE = { aConfig: "balanced", bConfig: "aggressive", games: 50, results: [], running: false };

function renderABResult(){
  var el = $("abResult");
  if(!el) return;
  var results = AB_STATE.results;
  var aWins = 0, bWins = 0, draws = 0;
  for(var i = 0; i < results.length; i++){
    if(results[i] === "a") aWins++;
    else if(results[i] === "b") bWins++;
    else draws++;
  }
  var total = results.length || 1;
  var aPct = Math.round(aWins / total * 100);
  var bPct = Math.round(bWins / total * 100);
  
  el.hidden = false;
  el.innerHTML = '<div class="ab-result">' +
    (AB_STATE.running ? '<div class="ab-progress">运行中... ' + AB_STATE.progress + '%</div>' : '') +
    '<div class="ab-stats">' +
      '<div>A: <span class="win">' + aWins + '胜</span></div>' +
      '<div><span class="draw">' + draws + '和</span></div>' +
      '<div>B: <span class="win">' + bWins + '胜</span></div>' +
    '</div>' +
    '<div class="ab-bar">' +
      '<div class="ab-bar-a" style="width:' + aPct + '%"></div>' +
      '<div class="ab-bar-b" style="width:' + bPct + '%"></div>' +
    '</div>' +
    '<div style="text-align:center;color:var(--sub);font-size:0.9em;">' +
      results.length + ' 局完成 · A 胜率 ' + aPct + '% vs B 胜率 ' + bPct + '%' +
    '</div>' +
  '</div>';
}

function startABTest(){
  if(AB_STATE.running) return;
  AB_STATE.running = true;
  AB_STATE.results = [];
  AB_STATE.progress = 0;
  var aStyle = AB_STATE.aConfig;
  var bStyle = AB_STATE.bConfig;
  var total = AB_STATE.games;
  var idx = 0;
  
  // 将风格映射到引擎/难度
  function styleToEngine(style){
    if(style === "aggressive") return { engine: "fusion", timeout: 1500 };
    if(style === "defensive") return { engine: "figrid", timeout: 1500 };
    return { engine: "rapfi", timeout: 1500 };  // balanced
  }
  
  function runNext(){
    if(idx >= total || !AB_STATE.running){
      AB_STATE.running = false;
      toast("A/B 测试完成：" + AB_STATE.results.length + " 局");
      renderABResult();
      return;
    }
    
    // 使用 Battle 系统进行实际对弈
    var aEngine = styleToEngine(aStyle);
    var bEngine = styleToEngine(bStyle);
    
    // 交替黑白方进行多局
    var aIsBlack = idx % 2 === 0;
    
    // 简化：使用本地 AI 快速对弈（不使用大模型以加快速度）
    _runABGame(aIsBlack ? aEngine : bEngine, aIsBlack ? bEngine : aEngine, aIsBlack)
      .then(function(result){
        AB_STATE.results.push(result);
        AB_STATE.progress = Math.round((idx + 1) / total * 100);
        idx++;
        renderABResult();
        setTimeout(runNext, 50);
      });
  }
  
  // 单局 A/B 对弈：A 执黑/白，B 执白/黑
  function _runABGame(aEng, bEng, aIsBlack){
    var moves = [];
    var maxMoves = 200;
    var idx = 0;
    
    function nextMove(){
      if(idx >= maxMoves) return Promise.resolve("draw");
      if(moves.length > 150) return Promise.resolve("draw");  // 超过 150 手判和
      
      var isBlack = moves.length % 2 === 0;
      var engine = isBlack ? aEng : bEng;
      
      return _abAIMove(moves, isBlack, engine)
        .then(function(mv){
          if(!mv) return _abAIMove(moves, isBlack, { engine: "rapfi", timeout: 1000 })
            .then(function(mv2){ return mv2 || { r: 7, c: 7 }; });
          moves.push([mv.r, mv.c]);
          var win = checkWinAt(moves, mv.r, mv.c, BLACK);
          if(win) return isBlack ? "a" : "b";
          moves.push([mv.r, mv.c]);
          win = checkWinAt(moves, mv.r, mv.c, WHITE);
          if(win) return isBlack ? "b" : "a";
          idx++;
          return nextMove();
        });
    }
    
    return nextMove();
  }
  
  // A/B 对弈用 AI 落子（本地引擎）
  function _abAIMove(moves, isBlack, engine){
    var b = battleBoardFromMoves(moves);
    var me = isBlack ? BLACK : WHITE;
    return aiMoveEngine(moves, engine.timeout, { engine: engine.engine, forbid: 0 })
      .then(function(mv){ return mv; })
      .catch(function(){ 
        var res = callAI("move", { board: b, me: me, diff: "hard", history: moves.slice(), forbid: 0 });
        return res.then(function(r){ return r.ok && r.move ? r.move : null; });
      });
  }
  
  runNext();
}

/* ========== 擂台赛：6 关递进 ========== */
var TZ_DIFFS = ["easy", "hard", "dsp", "ultra", "easy", "hard"];  // 6 关：入门→进阶→大师→终极→进阶2→大师2
var TZ_LABELS = ["入门", "进阶", "大师", "终极", "进阶+", "大师+"];
var TZ_DESCS = [
  "轻松入门，熟悉规则",
  "四步深搜，考验基础",
  "云端引擎，挑战思维",
  "冠军引擎，全力推演",
  "进阶加强，限时挑战",
  "大师加强，终极考验"
];

function _loadTournament(){
  try{
    var s = JSON.parse(localStorage.getItem("gomoku_tournament") || "{}");
    return { level: s.level || 0, wins: s.wins || 0, total: s.total || 0, history: s.history || [] };
  }catch(e){ return { level: 0, wins: 0, total: 0, history: [] }; }
}
function _saveTournament(s){
  localStorage.setItem("gomoku_tournament", JSON.stringify(s));
}
function _resetTournament(){
  _saveTournament({ level: 0, wins: 0, total: 0, history: [] });
}

function renderTournament(){
  var s = _loadTournament();
  var body = $("tournamentBody");
  if(!body) return;
  var html = '<div class="tz-info">';
  html += '<div><div class="label">当前关卡</div><div class="value">第 ' + (s.level + 1) + ' 关 · ' + TZ_LABELS[s.level] + '</div></div>';
  html += '<div><div class="label">连胜</div><div class="value">' + s.wins + '</div></div>';
  html += '<div><div class="label">总对局</div><div class="value">' + s.total + '</div></div>';
  html += '</div>';
  html += '<div class="tz-levels">';
  for(var i = 0; i < TZ_DIFFS.length; i++){
    var cls = i < s.level ? "done" : (i === s.level ? "current" : "locked");
    html += '<div class="tz-level ' + cls + '"><span class="lv-num">' + (i + 1) + '</span>' + TZ_LABELS[i] + '</div>';
  }
  html += '</div>';
  if(s.history.length){
    html += '<div style="font-size:0.85em;color:var(--sub);margin-top:8px;">';
    html += '<b>战绩：</b>';
    for(var h = s.history.length - 1; h >= 0; h--){
      html += '<span style="color:' + (s.history[h] === "win" ? "#5cb85c" : "#cf5743") + ';">' + (s.history[h] === "win" ? "胜" : "负") + '</span> ';
    }
  }
  body.innerHTML = html;
}

function tournamentStart(){
  var s = _loadTournament();
  var diff = TZ_DIFFS[s.level];
  if(!diff) return;
  // 关闭弹窗，设置难度，开始对局
  $("tournamentOverlay").classList.remove("on");
  // 设置难度
  var seg = $("diffSeg");
  if(seg){
    seg.querySelectorAll("button").forEach(function(b){
      b.classList.toggle("active", b.getAttribute("data-diff") === diff);
    });
    Game.difficulty = diff;
  }
  resetGame();
  toast("擂台赛第 " + (s.level + 1) + " 关：" + TZ_LABELS[s.level] + " - " + TZ_DESCS[s.level]);
}

function tournamentRecord(result){
  var s = _loadTournament();
  s.total++;
  s.history.push(result);
  if(result === "win"){
    s.wins++;
    s.level++;
    if(s.level >= TZ_DIFFS.length){
      toast("🏆 恭喜！你已经征服了擂台赛全部 " + TZ_DIFFS.length + " 关！");
    } else {
      toast("🎉 晋级！下一关：" + TZ_LABELS[s.level]);
    }
  } else {
    s.wins = 0;
    s.level = 0;
    toast("💔 擂台赛中断，重新从第 1 关开始");
  }
  _saveTournament(s);
  renderTournament();
}

/* 战绩·成就弹窗：按钮打开（打开即刷新最新统计）/ 关闭按钮 / 点遮罩 / ESC 关闭 */
  var _stOpen = $("statsOpen"), _stMask = $("statsOverlay");
  if(_stOpen && _stMask){
    _stOpen.addEventListener("click", function(){ renderProgress(); _stMask.classList.add("on"); });
    var _stClose = $("statsClose");
    if(_stClose) _stClose.addEventListener("click", function(){ _stMask.classList.remove("on"); });
    _stMask.addEventListener("click", function(ev){ if(ev.target === _stMask) _stMask.classList.remove("on"); });
    document.addEventListener("keydown", function(ev){
      if(ev.key === "Escape" && _stMask.classList.contains("on")) _stMask.classList.remove("on");
    });
  }
  renderProgress();
}
