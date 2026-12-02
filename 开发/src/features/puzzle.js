/* ================================================================
   残局 / 杀题模式（九等难度）- 闯关模式
   题库 = 100 道网络真题（GENERATED_PUZZLES，全部黑先成五杀题，来自日本東海連珠会
   「6×6 詰連珠」官方习题与答案页，由 scripts/gen_real_puzzles.js 解析生成、
   scripts/_check_real.js 校验；离线原始答案页存档于 scripts/real_answers/）。
   - 难度：全部为官方 level-2 / level-3 高难题，按官方难度 + 攻杀手数综合评分后
     等频切为九等（1 入门档亦为 level-2，9 炼狱为最难的长连冲/VCT）。
   - kill：1 = VCF（连续冲四取胜，只列攻击方连冲点）；2 = VCT（活三/冲四混合威胁取胜）。
   - time：每题限时（秒），真题高难统一 300s；缺省回退 60s。
   - 每题带 source 溯源字段（原题号 code / 类型 / 官方 level / 攻杀手数 / 正解线）。
   旧的自生成题库脚本 gen_puzzles.js 保留作 schema 参考，不再作为题源。

   判定方式（玩家执黑，和 AI 下完整局并成五即过关）：
   - 玩家落子后 AI 自动回应（easy 档，强制杀对任意应手都成立，故防守方强弱不影响正解）
   - 玩家成五 = 过关，AI 成五 = 失败
   - 闯关进度持久化到 localStorage

   ================================================================ */

/* 九等难度名（1 入门 … 9 炼狱） */
var TIER_NAMES = ["", "入门", "初级", "中级", "进阶", "高级", "精英", "大师", "地狱", "炼狱"];

/* 人工精编题（stones 色值 1=黑 2=白；turn=解题方；solPts=正确首手 [r,c] 列表） */
var HAND_PUZZLES = [];

/* 合并题库：按难度升序，同难度人工题在前。 */
var PUZZLE_ALL = (function(){
  var hand = HAND_PUZZLES.map(function(p){ p._hand = 1; return p; });
  var gen = (typeof GENERATED_PUZZLES !== "undefined" ? GENERATED_PUZZLES : []).map(function(p){ p._hand = 0; return p; });
  return hand.concat(gen).sort(function(a,b){
    if(a.diff !== b.diff) return a.diff - b.diff;
    return b._hand - a._hand;
  });
})();

var Puzzle = {
  index: 0,          // 当前题在「可见列表」中的下标
  tier: 0,           // 难度筛选：0=全部，1..9=只看该等
  board: null,
  turn: BLACK,
  solved: false,
  wrongs: [],
  hinted: false,
  /* P0-1d/e：连续答题统计 + 错题重练 */

  _streak: 0,          // 当前连对数
  _total: 0,           // 总答题数
  _correct: 0,         // 答对数
  /* P0-1b：每题限时 */
  _timeLeft: 0,        // 剩余秒数
  _timeLimit: 60,      // 每题限时（秒）
  _timer: null,        // setInterval id
  /* 继续下棋模式（默认启用） */
  _game: null,         // 对局对象
  _aiThinking: false,  // AI 正在思考
  _aiTimeoutId: null,  // AI 超时跟踪
  /* 闯关进度 */
  _progress: null,     // 进度对象 { completed: [], current: 0 }
  _currentLevel: 0,    // 当前关卡（1-based）
  _totalLevels: 0,     // 总关卡数
  _wrongOnly: false,    // 只看错题模式
  _showSolution: false,  // 显示答案
  _queue: null,         // SRS 复习队列：{ ids:[String], label:"到期错题 / 弱项推荐" }
};

/* 闯关进度持久化到 localStorage */
function _pzLoadProgress(){
  try{ return JSON.parse(localStorage.getItem("gomoku_puzzle_progress") || "{}"); }catch(e){ return {}; }
}
function _pzSaveProgress(p){
  try{ localStorage.setItem("gomoku_puzzle_progress", JSON.stringify(p)); }catch(e){}
}
function _pzGetCurrentLevel(){
  var prog = _pzLoadProgress();
  return (prog.current || 0) + 1;
}
function _pzMarkLevelComplete(level){
  var prog = _pzLoadProgress();
  if(!prog.completed) prog.completed = [];
  if(prog.completed.indexOf(level) < 0) prog.completed.push(level);
  prog.current = level;
  _pzSaveProgress(prog);
}
function _pzIsLevelComplete(level){
  var prog = _pzLoadProgress();
  return prog.completed && prog.completed.indexOf(level) >= 0;
}

/* P0-1e：错题重练模式切换 */
function toggleWrongOnly(){
  Puzzle._wrongOnly = !Puzzle._wrongOnly;
  Puzzle._queue = null;            // 切「只看错题」视为退出复习队列
  var btn = $("pzWrongOnlyBtn");
  if(btn){
    btn.classList.toggle("on", Puzzle._wrongOnly);
    btn.textContent = Puzzle._wrongOnly ? "✓ 只看错题" : "只看错题";
  }
  Puzzle.index = 0;
  renderPuzzle();
}

/* 错题 id 持久化到 localStorage（P0-1e） */
function _pzLoadWrong(){
  try{ return JSON.parse(localStorage.getItem("gomoku_puzzle_wrong") || "[]"); }catch(e){ return []; }
}
function _pzSaveWrong(ids){
  try{ localStorage.setItem("gomoku_puzzle_wrong", JSON.stringify(ids)); }catch(e){}
}
function _pzIsWrong(p){
  return _pzLoadWrong().indexOf(p.id) >= 0;
}
/* 统计持久化（连对/总数/答对） */
function _pzLoadStats(){
  try{ return JSON.parse(localStorage.getItem("gomoku_puzzle_stats") || "{}"); }catch(e){ return {}; }
}
function _pzSaveStats(s){
  try{ localStorage.setItem("gomoku_puzzle_stats", JSON.stringify(s)); }catch(e){}
}

/* P0-1b：每题限时（倒计时 → 超时判错） */
function PuzzleStartTimer(){
  PuzzleStopTimer();
  var p = curPuzzle();
  if(!p || Puzzle.solved) return;
  Puzzle._timeLimit = (p.time | 0) > 0 ? p.time : 60;   // 真题高难 300s/题，缺省 60s
  Puzzle._timeLeft = Puzzle._timeLimit;
  _renderTimer();
  Puzzle._timer = setInterval(function(){
    Puzzle._timeLeft--;
    _renderTimer();
    if(Puzzle._timeLeft <= 0){
      PuzzleStopTimer();
      Puzzle.solved = true;
      drawPuzzleSolved(-1, -1);
      var pr = $("pzResult");
      if(pr){ pr.textContent = "⏰ 时间到！"; pr.className = "pz-prompt wrong"; }
      trackPuzzle(false, p.id);
    }
  }, 1000);
}
function PuzzleStopTimer(){
  if(Puzzle._timer){ clearInterval(Puzzle._timer); Puzzle._timer = null; }
}
function _renderTimer(){
  var el = $("pzTimer");
  if(el){
    el.textContent = Puzzle._timeLeft + "s";
    el.className = Puzzle._timeLeft <= 10 ? "pz-timer urgent" : "pz-timer";
  }
}

/* 获取当前可见题列表（根据 tier 筛选；SRS 复习队列优先） */
function visiblePuzzles(){
  var all = PUZZLE_ALL.slice();
  // 合并研究室保存的自定义残局题（运行时拼接，不改变内置题库数量口径）
  if(typeof _loadCustomPuzzles === "function") all = all.concat(_loadCustomPuzzles());

  /* 复习队列模式：按队列顺序出题，忽略难度筛选（队列本身就是乱序精选） */
  if(Puzzle._queue && Puzzle._queue.ids.length){
    var byId = {};
    for(var i = 0; i < all.length; i++) byId[String(all[i].id)] = all[i];
    var q = [];
    for(var j = 0; j < Puzzle._queue.ids.length; j++){
      var hit = byId[String(Puzzle._queue.ids[j])];
      if(hit) q.push(hit);
    }
    if(q.length) return q;
    Puzzle._queue = null;          // 队列里的题都不存在了（题库变动），静默退出
  }
  if(Puzzle.tier > 0){
    all = all.filter(function(p){ return p.diff === Puzzle.tier; });
  }
  return all;
}

/* ===== SRS 复习队列（功能 2） ===== */
function pzQueueActive(){ return !!(Puzzle._queue && Puzzle._queue.ids.length); }

/* 进入复习队列：ids 为题目 id 数组，source 用于提示文案（due / weak / new） */
function pzStartReviewQueue(ids, label){
  if(!ids || !ids.length){ toast("暂无到期错题"); return false; }
  Puzzle._queue = { ids: ids.map(function(x){ return String(x); }), label: label || "今日复习" };
  Puzzle.tier = 0;
  Puzzle._wrongOnly = false;
  var wb = $("pzWrongOnlyBtn");
  if(wb){ wb.classList.remove("on"); wb.textContent = "只看错题"; }
  Puzzle.index = 0;
  if(typeof showView === "function" && typeof ViewRouter !== "undefined" && ViewRouter.current !== "puzzle") showView("puzzle");
  renderPuzzle();
  return true;
}
function pzExitReviewQueue(){
  Puzzle._queue = null;
  Puzzle.index = 0;
  renderPuzzle();
}

/* 打开自适应复习：到期错题 → 弱项推荐 → 新题（srs.js 负责排序口径） */
function pzOpenAdaptiveReview(){
  if(typeof srsAdaptiveQueue !== "function"){ toast("复习模块未加载"); return; }
  var dims = null;
  if(typeof ProgressCompute === "function"){
    try{ dims = ProgressCompute().dims; }catch(e){ dims = null; }
  }
  var q = srsAdaptiveQueue(SRS_QUEUE_DEFAULT, dims);
  if(!q.items.length){ toast("题库为空，无法生成复习队列"); return; }
  var label = "今日复习 · 到期 " + q.due + " / 弱项 " + q.weak + " / 新题 " + q.fresh;
  pzStartReviewQueue(q.items.map(function(x){ return x.id; }), label);
  toast(label);
}

/* 刷新「今日复习」按钮上的到期数量（残局页 + 报告页共用） */
function pzRenderReviewBadges(){
  var due = (typeof srsDueCount === "function") ? srsDueCount() : 0;
  var a = $("pzReviewBtn"), b = $("rpReviewBtn");
  if(a) a.textContent = "今日复习 (" + due + ")";
  if(b) b.textContent = "今日复习 (" + due + ")";
  return due;
}
function curPuzzle(){
  var list = visiblePuzzles();
  return list[Math.min(Puzzle.index, list.length - 1)];
}
function buildPuzzleBoard(p){
  var b = newBoard();
  p.stones.forEach(function(s){ b[s[0]][s[1]] = s[2]; });
  return b;
}

function renderPuzzle(){
  var list = visiblePuzzles();
  if(list.length === 0){
    // 没有题目时显示提示信息
    var pr = $("pzResult");
    if(pr){ pr.textContent = "暂无题目，请切换难度或关闭错题模式。"; pr.className = "pz-prompt"; }
    var nb = $("pzNext"); if(nb) nb.disabled = true;
    var pb = $("pzPrev"); if(pb) pb.disabled = true;
    var pf = $("pzProgressFill"); if(pf) pf.style.width = "0%";
    var pt = $("pzProgressText"); if(pt) pt.textContent = "";
    return;
  }
  if(Puzzle.index >= list.length) Puzzle.index = Math.max(0, list.length-1);
  var p = curPuzzle();
  Puzzle.board = buildPuzzleBoard(p);
  Puzzle.turn = p.turn;
  Puzzle.solved = false;
  Puzzle.wrongs = [];
  Puzzle.hinted = false;
  Puzzle._game = null;
  Puzzle._aiThinking = false;
  Puzzle._moveCount = 0;
  if(Puzzle._aiTimeoutId){ clearTimeout(Puzzle._aiTimeoutId); Puzzle._aiTimeoutId = null; }
  
  // 闯关进度（按当前筛选可见总数，含研究室自定义题）
  Puzzle._totalLevels = list.length;
  Puzzle._currentLevel = Puzzle.index + 1;
  
  var t = $("pzTitle");  if(t) t.textContent = "残局 · " + p.title;
  var d = $("pzDiff");   if(d) d.innerHTML = dotsOf(p.diff) + '<em class="tier-name">' + TIER_NAMES[p.diff] + "</em>";
  var cat = $("pzCat");  if(cat) cat.textContent = p.cat || "—";
  var de = $("pzDesc");  if(de){ de.textContent = p.desc; de.className = "board-foot" + (p.kill===1 ? " vcf" : (p.kill===2 ? " vct" : "")); }
  var s = $("pzStep");   if(s) s.textContent = "第 " + Puzzle._currentLevel + " / " + Puzzle._totalLevels + " 关";
  /* 复习队列提示条（只在队列模式显示） */
  var qt = $("pzQueueTip"), qtx = $("pzQueueText");
  if(qt){
    qt.hidden = !pzQueueActive();
    if(pzQueueActive() && qtx){
      qtx.textContent = Puzzle._queue.label + " · " + (Puzzle.index + 1) + "/" + list.length;
    }
  }
  var dot = $("pzDot");  if(dot) dot.className = "turn-dot " + (p.turn===BLACK?"b":"w");
  
  // 进度条
  var pf = $("pzProgressFill");
  var pt = $("pzProgressText");
  if(pf){
    var pct = Math.round(Puzzle._currentLevel / Puzzle._totalLevels * 100);
    pf.style.width = pct + "%";
  }
  if(pt){
    pt.textContent = Puzzle._currentLevel + "/" + Puzzle._totalLevels;
  }
  
  // 状态栏
  var mv = $("pzMoves"); if(mv) mv.textContent = "0";
  var st = $("pzStreak"); if(st) st.textContent = Puzzle._streak || 0;
  
  var pr = $("pzResult");
  if(pr){
    var levelStatus = _pzIsLevelComplete(Puzzle._currentLevel) ? " ✅ 已通关" : "";
    pr.textContent = (Puzzle.turn === BLACK ? "🌑 黑先" : "⚪ 白先") + "：与 AI 对弈，获胜即可过关！" + levelStatus;
    pr.className = "pz-prompt";
  }
  var nb = $("pzNext"); if(nb) nb.disabled = Puzzle.index >= list.length - 1;
  var pb = $("pzPrev"); if(pb) pb.disabled = Puzzle.index <= 0;
  drawPuzzle();
  PuzzleStartTimer();
  renderPuzzleStats();
  pzRenderReviewBadges();
}
/* 难度筛选条：全部 + 九等 */
function buildTierBar(){
  var bar = $("pzTierBar");
  if(!bar || bar._built) return;
  bar._built = true;
  var html = '<button class="tier-chip' + (Puzzle.tier===0?" sel":"") + '" data-tier="0">全部</button>';
  for(var i=1;i<=9;i++){
    html += '<button class="tier-chip' + (Puzzle.tier===i?" sel":"") + '" data-tier="'+i+'" title="'+TIER_NAMES[i]+'">'+i+'</button>';
  }
  bar.innerHTML = html;
  var chips = bar.querySelectorAll(".tier-chip");
  for(var k=0;k<chips.length;k++){
    chips[k].addEventListener("click", function(){
      Puzzle.tier = parseInt(this.getAttribute("data-tier"),10);
      Puzzle.index = 0;
      Puzzle._queue = null;          // 按难度筛选 = 退出复习队列
      var all = bar.querySelectorAll(".tier-chip");
      for(var j=0;j<all.length;j++) all[j].classList.toggle("sel", parseInt(all[j].getAttribute("data-tier"),10)===Puzzle.tier);
      renderPuzzle();
    });
  }
}

function drawPuzzle(){
  var p = curPuzzle();
  var opts = {};
  if(Puzzle.wrongs.length){
    opts.marks = Puzzle.wrongs.map(function(w){ return { r:w.r, c:w.c, type:"tri", color:"rgba(207,87,67,.55)" }; });
  }
  if(Puzzle.hinted && !Puzzle.solved){
    var ks = killingPoints();
    opts.marks = (opts.marks || []).concat(ks.slice(0,1).map(function(k){ return { r:k.r, c:k.c, type:"ring", color:"rgb(124,171,135,.7)" }; }));
  }
  if(Puzzle._showSolution && p.solPts && p.solPts.length > 0){
    var sol = p.solPts[0];
    opts.marks = (opts.marks || []).concat([{ r:sol[0], c:sol[1], type:"ring", color:"rgb(124,171,135,.9)" }]);
  }
  renderCanvas($("puzzleCanvas"), Puzzle.board, opts);
}
/* 提示点：真题（kill=1 VCF / kill=2 VCT）均为对任意应手成立的强制杀，首手由官方答案
   给定，直接高亮 solPts（不得走全盘枚举——真题 need=null，枚举会把全盘空点误判为达标）；
   仅旧的一手杀自生成题（kill=0 且带 need）才按棋型枚举。 */
function killingPoints(){
  var p = curPuzzle();
  if(p.kill===1 || p.kill===2) return (p.solPts||[]).map(function(s){ return { r:s[0], c:s[1] }; });
  var out = [];
  for(var r=0;r<15;r++) for(var c=0;c<15;c++){
    if(Puzzle.board[r][c]) continue;
    Puzzle.board[r][c] = Puzzle.turn;
    var sh = threatShapeView(Puzzle.board, r, c, Puzzle.turn);
    Puzzle.board[r][c] = 0;
    if(puzzleMeets(p.need, sh)) out.push({ r:r, c:c });
  }
  return out;
}

/* P0-1f：题面动画 - 落子弹跳 + 获胜闪光 */
function _animateStonePlace(canvas, r, c, color){
  if(!canvas) return;
  var rect = canvas.getBoundingClientRect();
  var m = boardMetrics(rect.width);
  var x = rect.left + m.pad + c * m.cell;
  var y = rect.top + m.pad + r * m.cell;
  // 创建弹跳动画元素
  var anim = document.createElement("div");
  anim.className = "pz-stone-anim";
  anim.style.left = (x - 12) + "px";
  anim.style.top = (y - 12) + "px";
  anim.style.width = "24px";
  anim.style.height = "24px";
  anim.style.background = color === BLACK ? "#1a1a1a" : "#f5f1e6";
  anim.style.border = color === BLACK ? "2px solid " + UIC.gold : "2px solid #b98950";
  document.body.appendChild(anim);
  setTimeout(function(){ anim.remove(); }, 400);
}

function _animateWinFlash(canvas){
  if(!canvas) return;
  var flash = document.createElement("div");
  flash.className = "pz-win-flash";
  flash.style.left = canvas.getBoundingClientRect().left + "px";
  flash.style.top = canvas.getBoundingClientRect().top + "px";
  flash.style.width = canvas.getBoundingClientRect().width + "px";
  flash.style.height = canvas.getBoundingClientRect().height + "px";
  document.body.appendChild(flash);
  setTimeout(function(){ flash.remove(); }, 600);
}

function onPuzzleClick(ev){
  if(Puzzle.solved) return;
  if(Puzzle._aiThinking) return;
  if(!Puzzle.board) return;
  var cv = $("puzzleCanvas"), rect = cv.getBoundingClientRect();
  var x = ev.clientX - rect.left, y = ev.clientY - rect.top, W = rect.width;
  var m = boardMetrics(W), pad = m.pad, cell = m.cell;
  var c = Math.round((x - pad) / cell), r = Math.round((y - pad) / cell);
  if(r<0||r>=15||c<0||c>=15) return;
  if(Puzzle.board[r][c]) return;

  var p = curPuzzle();
  Puzzle.board[r][c] = Puzzle.turn;
  Puzzle._moveCount = (Puzzle._moveCount || 0) + 1;

  // 更新手数显示
  var mv = $("pzMoves"); if(mv) mv.textContent = Puzzle._moveCount;

  // 检查玩家是否获胜
  var playerWon = !!checkWinAt(Puzzle.board, r, c);
  if(playerWon){
    Puzzle.solved = true;
    drawPuzzleSolved(r, c);
    var pr = $("pzResult");
    if(pr){
      pr.textContent = "🎉 恭喜你！第 " + Puzzle._currentLevel + " 关通关！";
      pr.className = "pz-prompt success";
    }
    PuzzleStopTimer();
    _pzMarkLevelComplete(Puzzle._currentLevel);
    trackPuzzle(true, p.id);
    return;
  }

  // 检查 AI 是否获胜（玩家落子后 AI 不会赢，但检查以防万一）
  // 切换回合，触发 AI
  Puzzle.turn = oppOf(Puzzle.turn);
  drawPuzzle();

  // 启动 AI 思考
  Puzzle._aiThinking = true;
  var pr = $("pzResult");
  if(pr){
    pr.textContent = "AI 思考中...";
    pr.className = "pz-prompt ai-thinking";
  }

  // 延迟执行 AI，让 UI 更新
  Puzzle._aiTimeoutId = setTimeout(function(){
    Puzzle._aiTimeoutId = null;
    _aiContinueMove();
  }, 500);
}

function drawPuzzleSolved(rr, cc){
  var opts = { marks:[] };
  if(rr >= 0){
    opts.marks.push({ r:rr, c:cc, type:"ring", color:UIC.green });
  }
  renderCanvas($("puzzleCanvas"), Puzzle.board, opts);
}

/* 继续下棋：从残局位置启动 AI 对弈（默认 hard 难度） */
function _startContinueGame(r, c){
  // 此函数不再使用，保留向后兼容
  // 现在默认就是继续下棋模式
}

/* AI 继续走子 */
function _aiContinueMove(){
  if(Puzzle.solved || Puzzle._aiThinking) return;

  var board = Puzzle.board;

  // 使用 Worker 进行 AI 搜索（easy 难度 = depth 3，快速响应）
  callAI("move", { board: board, me: Puzzle.turn, diff: "easy", history: Puzzle._game ? Puzzle._game.history : [] }, { timeout: 3000 }).then(function(res){
    if(res.ok && res.r !== undefined && res.c !== undefined){
      _applyAIMove({ r:res.r, c:res.c });
    }else{
      var move = _simpleAIMove(board, Puzzle.turn);
      _applyAIMove({ r:move[0], c:move[1] });
    }
  }).catch(function(e){
    console.error("AI 搜索失败:", e);
    var move = _simpleAIMove(board, Puzzle.turn);
    _applyAIMove({ r:move[0], c:move[1] });
  });
}

/* 应用 AI 走子 */
function _applyAIMove(move){
  if(Puzzle.solved) return;
  if(!move) return;

  var board = Puzzle.board;
  var r = move.r, c = move.c;

  if(board[r][c]){
    // 如果位置已有棋子，跳过
    Puzzle._aiTimeoutId = setTimeout(_aiContinueMove, 100);
    return;
  }

  // 落子
  board[r][c] = Puzzle.turn;
  Puzzle._moveCount = (Puzzle._moveCount || 0) + 1;

  // 更新手数显示
  var mv = $("pzMoves"); if(mv) mv.textContent = Puzzle._moveCount;

  // 检查 AI 是否获胜
  var aiWon = !!checkWinAt(board, r, c);
  if(aiWon){
    Puzzle.solved = true;
    var pr = $("pzResult");
    if(pr){
      pr.textContent = "🤖 AI 获胜！第 " + Puzzle._currentLevel + " 关失败，点击「重试」重新开始。";
      pr.className = "pz-prompt bad";
    }
    PuzzleStopTimer();
    trackPuzzle(false, curPuzzle().id);
  }else{
    // 切换回合
    Puzzle.turn = oppOf(Puzzle.turn);
    var pr = $("pzResult");
    if(pr){
      pr.textContent = "AI 落子 (" + (r+1) + "," + (c+1) + ")。轮到你走...";
      pr.className = "pz-prompt";
    }
  }

  // 重绘棋盘
  drawPuzzle();
  Puzzle._aiThinking = false;
  if(Puzzle._aiTimeoutId){ clearTimeout(Puzzle._aiTimeoutId); Puzzle._aiTimeoutId = null; }
}

/* 简单 AI 启发式（兜底） */
function _simpleAIMove(board, turn){
  var best = null, bestScore = -Infinity;
  // 优先检查有子的点周围
  var candidates = [];
  var hasNeighbor = function(r, c){
    for(var dr=-2;dr<=2;dr++) for(var dc=-2;dc<=2;dc++){
      if(dr===0 && dc===0) continue;
      var nr=r+dr, nc=c+dc;
      if(nr>=0 && nr<15 && nc>=0 && nc<15 && board[nr][nc]) return true;
    }
    return false;
  };
  for(var r=0;r<15;r++) for(var c=0;c<15;c++){
    if(!board[r][c] && hasNeighbor(r, c)) candidates.push([r, c]);
  }
  // 如果没有候选点，选中心
  if(!candidates.length) candidates.push([7, 7]);
  for(var i=0;i<candidates.length;i++){
    var r=candidates[i][0], c=candidates[i][1];
    board[r][c] = turn;
    var score = 0;
    // 使用威胁评估
    try{
      var sh = threatShapeView(board, r, c, turn);
      if(sh.five) score += 1000000;
      if(sh.four) score += 10000;
      if(sh.openThree) score += 1000;
    }catch(e){}
    board[r][c] = 0;
    if(score > bestScore){
      bestScore = score;
      best = [r, c];
    }
  }
  return best || [7, 7];
}

/* 棋型满足判定：need={five:1} / {four:1,openThree:1} / {openThree:2} / {four:2} */
function puzzleMeets(need, sh){
  for(var k in need){
    if((sh[k]||0) < need[k]) return false;
  }
  return true;
}

/* 点状难度点：1 绿 2 蓝 3 黄 4 橙 5 红 */
function dotsOf(n){
  var colors = ["", "#7cab87", "#6e92b8", "#d9ab57", "#e08b4f", "#cf5743"];
  var col = colors[Math.min(5, n)];
  var html = "";
  for(var i=0;i<n;i++) html += '<span class="pd" style="background:'+col+'"></span>';
  return html;
}

/* P0-1：显示正确答案（答错后） */
function showSolution(){
  var p = curPuzzle();
  if(!p || !p.solPts || p.solPts.length === 0) return;
  var pr = $("pzResult");
  if(!pr) return;
  var sol = p.solPts[0];
  pr.innerHTML = '<span>💡 参考答案：第 ' + (sol[0]+1) + ' 行第 ' + (sol[1]+1) + ' 列</span> ' +
    '<button class="btn pz-btn-small" id="pzShowSolBtn">显示</button> ' +
    '<button class="btn pz-btn-small" id="pzHideSolBtn">隐藏</button>';
  var sb = $("pzShowSolBtn"), hb = $("pzHideSolBtn");
  if(sb) sb.addEventListener("click", function(){ Puzzle._showSolution = true; drawPuzzle(); });
  if(hb) hb.addEventListener("click", function(){ Puzzle._showSolution = false; drawPuzzle(); renderPuzzle(); });
}

/* 追踪答题（连对 + 统计 + SRS 间隔复习） */
function trackPuzzle(correct, id){
  Puzzle._total++;
  if(correct){
    Puzzle._correct++;
    Puzzle._streak++;
    // 从错题列表移除
    var wrong = _pzLoadWrong();
    var idx = wrong.indexOf(id);
    if(idx >= 0){ wrong.splice(idx, 1); _pzSaveWrong(wrong); }
  }else{
    Puzzle._streak = 0;
    // 加入错题列表
    var wrong = _pzLoadWrong();
    if(wrong.indexOf(id) < 0){ wrong.push(id); _pzSaveWrong(wrong); }
  }
  /* SRS：同一份记录驱动到期复习与弱项加权（题目元信息用于打标签） */
  if(typeof srsReview === "function"){
    var p = null;
    try{
      var all = srsAllPuzzles ? srsAllPuzzles() : [];
      for(var i = 0; i < all.length; i++){ if(String(all[i].id) === String(id)){ p = all[i]; break; } }
    }catch(e){ p = null; }
    try{
      srsReview(id, !!correct, {
        kind: "puzzle",
        tier: p ? (p.diff | 0) : 0,
        tags: (typeof srsPuzzleTags === "function") ? srsPuzzleTags(p) : ["puzzle"],
        label: p ? p.title : "",
      });
    }catch(e){}
  }
  _pzSaveStats({ streak:Puzzle._streak, total:Puzzle._total, correct:Puzzle._correct });
  renderPuzzleStats();
  pzRenderReviewBadges();
}

function renderPuzzleStats(){
  var st = _pzLoadStats();
  var streak = st.streak || 0;
  var streakEl = $("pzStreak"); if(streakEl) streakEl.textContent = streak;
}

function bindPuzzleUI(){
  buildTierBar();
  var cv = $("puzzleCanvas");
  if(cv && !cv._pzBound){ cv._pzBound = true; cv.addEventListener("click", onPuzzleClick); }
  var h = $("pzHintBtn");  if(h && !h._pzBound){ h._pzBound = true; h.addEventListener("click", function(){ if(Puzzle.solved) return; Puzzle.hinted = true; drawPuzzle(); }); }
  var r = $("pzRetry");    if(r && !r._pzBound){ r._pzBound = true; r.addEventListener("click", renderPuzzle); }
  var pv = $("pzPrev");    if(pv && !pv._pzBound){ pv._pzBound = true; pv.addEventListener("click", function(){ if(Puzzle.index > 0){ Puzzle.index--; renderPuzzle(); } }); }
  var nx = $("pzNext");    if(nx && !nx._pzBound){ nx._pzBound = true; nx.addEventListener("click", function(){ if(Puzzle.index < visiblePuzzles().length - 1){ Puzzle.index++; renderPuzzle(); } }); }
  /* SRS 复习入口 + 队列退出（按钮在 template.html，绑定幂等） */
  var rb = $("pzReviewBtn"); if(rb && !rb._pzBound){ rb._pzBound = true; rb.addEventListener("click", pzOpenAdaptiveReview); }
  var qe = $("pzQueueExit"); if(qe && !qe._pzBound){ qe._pzBound = true; qe.addEventListener("click", pzExitReviewQueue); }




  /* 初始化统计显示 */
  var st = _pzLoadStats();
  Puzzle._streak = st.streak || 0; Puzzle._total = st.total || 0; Puzzle._correct = st.correct || 0;
  renderPuzzleStats();
  pzRenderReviewBadges();
}

/* 向后兼容别名：旧测试/文档检查/e2e 仍引用 PUZZLE_SET 表示"当前全部残局题"。 */
var PUZZLE_SET = PUZZLE_ALL;