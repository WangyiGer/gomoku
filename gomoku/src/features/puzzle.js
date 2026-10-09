/* ================================================================
   残局 / 杀题模式（九等难度）- 闯关模式
   题库 = 自动生成题（GENERATED_PUZZLES，当前 33 题，来自 scripts/gen_puzzles.js，
   经 worker VCF 搜索逐点 fixed 验证）+ 人工精编题（HAND_PUZZLES，当前为空、预留）。
   高难度题库（VCT / 8-9 等、rapfi25 交叉验证）正在重构，见 scripts/gen_puzzles_hard.js
   与根目录《残局模式重做计划.md》；题数与分级一律以 scripts/check_docs.js 实测为准。

   判定方式（玩家需和 AI 下完整局并获胜即过关）：
   - 默认启用继续下棋模式，玩家落子后 AI 自动回应
   - AI 难度：hard（深度 4 层）
   - 玩家获胜 = 过关，AI 获胜 = 失败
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

/* 获取当前可见题列表（根据 tier 筛选） */
function visiblePuzzles(){
  var all = PUZZLE_ALL.slice();
  // 合并研究室保存的自定义残局题（运行时拼接，不改变内置题库数量口径）
  if(typeof _loadCustomPuzzles === "function") all = all.concat(_loadCustomPuzzles());

  if(Puzzle.tier > 0){
    all = all.filter(function(p){ return p.diff === Puzzle.tier; });
  }
  return all;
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
  var de = $("pzDesc");  if(de){ de.textContent = p.desc; de.className = "board-foot" + (p.kill===1 ? " vcf" : ""); }
  var s = $("pzStep");   if(s) s.textContent = "第 " + Puzzle._currentLevel + " / " + Puzzle._totalLevels + " 关";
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
/* 提示点：一手杀枚举达标空点；VCF 题直接取一个正确首手 */
function killingPoints(){
  var p = curPuzzle();
  if(p.kill===1) return (p.solPts||[]).map(function(s){ return { r:s[0], c:s[1] }; });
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
  anim.style.border = color === BLACK ? "2px solid #e6b55c" : "2px solid #b98950";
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
    opts.marks.push({ r:rr, c:cc, type:"ring", color:"#7cab87" });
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

/* 追踪答题（连对 + 统计） */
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
  _pzSaveStats({ streak:Puzzle._streak, total:Puzzle._total, correct:Puzzle._correct });
  renderPuzzleStats();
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




  /* 初始化统计显示 */
  var st = _pzLoadStats();
  Puzzle._streak = st.streak || 0; Puzzle._total = st.total || 0; Puzzle._correct = st.correct || 0;
  renderPuzzleStats();
}

/* 向后兼容别名：旧测试/文档检查/e2e 仍引用 PUZZLE_SET 表示"当前全部残局题"。 */
var PUZZLE_SET = PUZZLE_ALL;