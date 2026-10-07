/* ================================================================
   残局 / 杀题模式（九等难度）
   题库 = 人工精编 10 题（HAND_PUZZLES）+ 自动生成 36 题（GENERATED_PUZZLES，
   来自 scripts/gen_puzzles.js，经 worker VCF 搜索逐点 fixed 验证）。

   判定方式（玩家只需找出"必胜的第一手"即过关）：
   - kill=0 一手杀：落子成五 / 达到 need 棋型（threatShapeView=threatOf，识别跳四/跳活三，
     与 AI 同源，天然接受等价好手）；再以完备解集合 solPts 兜底。
   - kill=1 连续冲四（VCF）：落子命中 solPts。solPts 是该局面"所有能开启强制
     连杀的首手"的完备集合（VCF 第一手必为冲四，生成时已穷举全部冲四候选并
     逐一 fixed 验证），因此不会漏掉正确手，也不会把错手判对。过关后展示连杀
     手数，不要求玩家走完整个强制序列。
   提示：一手杀枚举空点找达标点；VCF 题直接给一个 solPts 点。
   本模块不新增任何搜索；多步杀的正确性在题库生成阶段离线保证。
   ================================================================ */

/* 九等难度名（1 入门 … 9 炼狱） */
var TIER_NAMES = ["", "入门", "初级", "中级", "进阶", "高级", "精英", "大师", "地狱", "炼狱"];

/* 人工精编题（stones 色值 1=黑 2=白；turn=解题方；solPts=正确首手 [r,c] 列表） */
var HAND_PUZZLES = [
  { id:"k1", title:"活四成五",   diff:1, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{five:1},
    stones:[[8,6,1],[8,7,1],[8,8,1],[8,9,1],[7,7,2],[9,7,2]],
    solPts:[[8,5],[8,10]],
    desc:"黑已有活四（两端皆空）。走出成五的一手。",
    hint:"活四两端任一落子即成五——先找哪条线是四连。",
    solText:"c8 行黑已四连，补 8,5 或 8,10 任一端口即成五。" },
  { id:"k2", title:"横跳四补五", diff:1, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{five:1},
    stones:[[7,6,1],[7,7,1],[7,8,1],[7,10,1],[7,11,1],[8,8,2],[9,9,2]],
    solPts:[[7,9]],
    desc:"黑在第 7 行有跳形四连（XX.XX）。补上断点即成五。",
    hint:"中间缺一格——落在缺口上，五子横贯。",
    solText:"落下 (7,9) 把 7,6-7,11 接成五连。" },
  { id:"k3", title:"竖跳四补五", diff:1, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{five:1},
    stones:[[7,6,1],[7,7,1],[7,9,1],[7,10,1],[8,7,2],[6,7,2],[9,6,2]],
    solPts:[[7,8]],
    desc:"黑在第 7 行有跳形四连（X.XXX 形，缺 7,8）。补断成五。",
    hint:"四子在同一条线上，找中间的空位。",
    solText:"落下 (7,8) 把 7,6-7,10 接成五连。" },
  { id:"k4", title:"横四补五", diff:1, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{five:1},
    stones:[[7,8,1],[7,9,1],[7,10,1],[7,11,1],[7,12,2],[6,9,2],[5,5,2]],
    solPts:[[7,7]],
    desc:"黑已有四连，一端被白挡。补另一端成五。",
    hint:"四连只有一端是空口。",
    solText:"黑 7,8-7,11 四连，右端被白挡，落 (7,7) 成五。" },
  { id:"k9", title:"白先活四", diff:1, cat:"进攻", turn:WHITE, kill:0, moves:1, need:{five:1},
    stones:[[4,4,2],[4,5,2],[4,6,2],[4,7,2],[5,5,1],[6,5,1],[3,6,1]],
    solPts:[[4,3],[4,8]],
    desc:"白先。白在第 4 行有四连，补端点成五。",
    hint:"白方四连在 4,4-4,7，两端口补一个。",
    solText:"白 4,4-4,7 四连，落 4,3 或 4,8 皆成五。" },
  { id:"k7", title:"斜活四补五", diff:1, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{five:1},
    stones:[[7,6,1],[8,7,1],[9,8,1],[10,9,1],[9,6,2],[10,7,2],[8,8,2]],
    solPts:[[6,5],[11,10]],
    desc:"黑沿右下斜线四连。补端点成五。",
    hint:"斜线上的四连，缺口在左下或右上端。",
    solText:"斜线 7,6→10,9 四连，两端皆空，落 6,5 或 11,10 成五。" },
  { id:"k10", title:"斜四一端堵", diff:1, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{five:1},
    stones:[[4,4,1],[5,5,1],[6,6,1],[7,7,1],[8,8,2],[5,6,2],[6,3,2]],
    solPts:[[3,3]],
    desc:"黑沿主对角线四连，右端被白挡。补另一端成五。",
    hint:"主对角线 4,4→7,7，堵的是右下端，补左上端。",
    solText:"黑 4,4,5,5,6,6,7,7 四连，(8,8) 被白堵，落 (3,3) 成五。" },
  { id:"k5", title:"四三组合杀", diff:2, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{four:1, openThree:1},
    stones:[[7,8,1],[7,9,1],[7,10,1],[5,7,1],[6,7,1],[7,11,2],[4,4,2],[10,3,2]],
    solPts:[[7,7]],
    desc:"一手同时做出「冲四 + 活三」（四三杀）。",
    hint:"这一手要同时点亮两条线：一条成四、一条成三。",
    solText:"落 (7,7)：横向成冲四、竖向成活三——白顾及不暇，四三必胜。" },
  { id:"k6", title:"双活三", diff:3, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{openThree:2},
    stones:[[7,7,1],[7,8,1],[6,9,1],[8,9,1],[10,9,2],[9,7,2],[8,8,2]],
    solPts:[[7,9]],
    desc:"一手同时造出两个活三——白无法双防，必败。",
    hint:"两个活三的交汇点，就是这一手。",
    solText:"落 (7,9)：横向与竖向同时成活三，白只能堵一个。" },
  { id:"k8", title:"双冲四", diff:3, cat:"进攻", turn:BLACK, kill:0, moves:1, need:{four:2},
    stones:[[7,8,1],[7,9,1],[7,10,1],[5,7,1],[6,7,1],[8,7,1],[7,11,2],[4,7,2]],
    solPts:[[7,7]],
    desc:"一手同时做出两个冲四——白只能堵一个，另一路必成五。",
    hint:"横、竖各差一子成四，交汇点即解。",
    solText:"落 (7,7)：横向、竖向同时成冲四——双杀。" },
];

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
  _wrongMode: false,   // 是否「只练错题」模式
  _streak: 0,          // 当前连对数
  _total: 0,           // 总答题数
  _correct: 0,         // 答对数
  /* P0-1b：每题限时 */
  _timeLeft: 0,        // 剩余秒数
  _timeLimit: 60,      // 每题限时（秒）
  _timer: null,        // setInterval id
  /* 继续下棋模式 */
  _continueMode: false,  // 是否启用继续下棋模式
  _continueGame: null,   // 继续下棋的对局对象
  _aiThinking: false,    // AI 正在思考
};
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
      if(!Puzzle.solved){
        var pr = $("pzResult");
        if(pr){ pr.textContent = "⏰ 超时！这题记入错题。"; pr.className = "pz-result wrong"; }
        trackPuzzle(false, curPuzzle().id);
      }
    }
  }, 1000);
}
function PuzzleStopTimer(){
  if(Puzzle._timer){ clearInterval(Puzzle._timer); Puzzle._timer = null; }
  Puzzle._timeLeft = 0;
}
function _renderTimer(){
  var el = $("pzTimer");
  if(!el) return;
  if(!Puzzle._timer){ el.textContent = ""; return; }
  var m = Math.floor(Puzzle._timeLeft / 60), s = Puzzle._timeLeft % 60;
  el.textContent = "⏱ " + m + ":" + (s < 10 ? "0" : "") + s;
  el.style.color = Puzzle._timeLeft <= 10 ? "#e57373" : "var(--sub)";
}

function puzzleMeets(need, sh){
  if(!need) return false;
  return (!need.five || sh.five >= need.five)
      && (!need.four || sh.four >= need.four)
      && (!need.openThree || sh.openThree >= need.openThree);
}
function buildPuzzleBoard(p){
  var b = newBoard();
  for(var i=0;i<p.stones.length;i++){
    var s = p.stones[i];
    b[s[0]][s[1]] = s[2] === 1 ? BLACK : WHITE;
  }
  return b;
}
function visiblePuzzles(){
  var list = Puzzle.tier === 0 ? PUZZLE_ALL : PUZZLE_ALL.filter(function(p){ return p.diff === Puzzle.tier; });
  if(Puzzle._wrongMode) list = list.filter(_pzIsWrong);
  return list;
}
function curPuzzle(){ var v = visiblePuzzles(); return v[Puzzle.index] || v[0]; }

/* 九等难度点（9 颗）+ 难度名 */
function dotsOf(n){
  var out = "";
  for(var i=1;i<=9;i++) out += '<i class="' + (i<=n?"on":"") + '"></i>';
  return out;
}

function renderPuzzle(){
  var list = visiblePuzzles();
  if(Puzzle.index >= list.length) Puzzle.index = Math.max(0, list.length-1);
  var p = curPuzzle();
  Puzzle.board = buildPuzzleBoard(p);
  Puzzle.turn = p.turn;
  Puzzle.solved = false;
  Puzzle.wrongs = [];
  Puzzle.hinted = false;
  var t = $("pzTitle");  if(t) t.textContent = "残局 · " + p.title;
  var d = $("pzDiff");   if(d) d.innerHTML = dotsOf(p.diff) + '<em class="tier-name">' + TIER_NAMES[p.diff] + " · 第" + p.diff + "等</em>";
  var de = $("pzDesc");  if(de){ de.textContent = p.desc; de.className = "board-foot" + (p.kill===1 ? " vcf" : ""); }
  var s = $("pzStep");   if(s) s.textContent = "第 " + (Puzzle.index + 1) + " / " + list.length + " 题";
  var dot = $("pzDot");  if(dot) dot.className = "turn-dot " + (p.turn===BLACK?"b":"w");
  var pr = $("pzResult");
  if(pr){
    pr.textContent = (Puzzle.turn === BLACK ? "黑先" : "白先") + "：找出必胜的一手。" + (p.kill===1 ? "（连续冲四 " + p.moves + " 手连杀）" : "");
    pr.className = "pz-result";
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
    opts.marks = (opts.marks || []).concat(ks.slice(0,1).map(function(k){ return { r:k.r, c:k.c, type:"ring", color:"rgba(217,171,87,.95)" }; }));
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
function onPuzzleClick(ev){
  if(Puzzle.solved) return;
  var cv = $("puzzleCanvas"), rect = cv.getBoundingClientRect();
  var x = ev.clientX - rect.left, y = ev.clientY - rect.top, W = rect.width;
  var m = boardMetrics(W), pad = m.pad, cell = m.cell;
  var c = Math.round((x - pad) / cell), r = Math.round((y - pad) / cell);
  if(r<0||r>=15||c<0||c>=15) return;
  if(Puzzle.board[r][c]) return;
  var p = curPuzzle();
  Puzzle.board[r][c] = Puzzle.turn;
  // 正确判定：一手杀看棋型（接受等价好手）；多步杀看完备 solPts 集合。
  var byShape = false;
  if(p.kill===0){
    byShape = !!checkWinAt(Puzzle.board, r, c)
           || puzzleMeets(p.need, threatShapeView(Puzzle.board, r, c, Puzzle.turn));
  }
  var bySol = (p.solPts||[]).some(function(s){ return s[0]===r && s[1]===c; });
  var ok = byShape || bySol;
  if(ok){
    Puzzle.solved = true;
    drawPuzzleSolved(r, c);
    var pr = $("pzResult");
    if(pr){
      var head = p.kill===1 ? "✓ 关键手！你找到了开启连杀的第一手。" : "✓ 正确！";
      if(Puzzle._continueMode){
        head += " 继续下棋模式已开启，AI 将回应你的走法。";
      }
      pr.textContent = head + p.solText;
      pr.className = "pz-result good";
    }
    PuzzleStopTimer();
    trackPuzzle(true, p.id);
    // 继续下棋模式：找到关键手后启动 AI 对弈
    if(Puzzle._continueMode && !p.kill){
      _startContinueGame(r, c);
    }
  }else{
    Puzzle.board[r][c] = 0;
    Puzzle.wrongs.push({ r:r, c:c });
    drawPuzzle();
    var pe = $("pzResult");
    if(pe){ pe.textContent = "这手不是必胜手，再想想。" + (Puzzle.hinted ? "" : "（可点「提示」）"); pe.className = "pz-result wrong"; }
    trackPuzzle(false, p.id);
  }
}
function drawPuzzleSolved(rr, cc){
  var opts = { marks:[{ r:rr, c:cc, type:"ring", color:"#7cab87" }] };
  renderCanvas($("puzzleCanvas"), Puzzle.board, opts);
}
/* 继续下棋：从残局位置启动 AI 对弈（默认 hard 难度） */
function _startContinueGame(lastR, lastC){
  try{
    var p = curPuzzle();
    // 创建游戏对象
    var game = {
      board: Puzzle.board.map(function(row){ return row.slice(); }),
      history: [],
      turn: oppOf(p.turn),  // AI 走另一手
      difficulty: "hard",  // 默认中级难度
      mode: "ai",
      playerColor: p.turn,  // 玩家执解题方的颜色
      started: true,
      over: false
    };
    
    // 将已走的棋子加入历史
    var moveNum = 1;
    for(var r=0;r<15;r++){
      for(var c=0;c<15;c++){
        if(game.board[r][c]){
          game.history.push({ r:r, c:c, color:game.board[r][c], num:moveNum++ });
        }
      }
    }
    
    Puzzle._continueGame = game;
    Puzzle._aiThinking = true;
    
    var pr = $("pzResult");
    if(pr){
      pr.textContent = "✓ 关键手！AI 正在思考下一手...（默认 hard 难度）";
      pr.className = "pz-result good";
    }
    
    // 延迟执行 AI 思考，让 UI 更新
    setTimeout(function(){
      _aiContinueMove();
    }, 500);
    
  }catch(e){
    console.error("继续下棋启动失败:", e);
    toast("继续下棋启动失败：" + (e.message || e));
  }
}

/* AI 继续走子 */
function _aiContinueMove(){
  if(!Puzzle._continueGame || Puzzle._continueGame.over) return;
  if(!Puzzle._aiThinking) return;
  
  var game = Puzzle._continueGame;
  var board = game.board;
  
  // 使用 Worker 进行 AI 搜索（hard 难度 = depth 4）
  var searchResult = null;
  try{
    // 调用本地 AI 引擎
    if(typeof AIWorker !== "undefined" && AIWorker){
      AIWorker.postMessage({
        type: "search",
        board: board,
        turn: game.turn,
        depth: 4,  // hard 难度
        root: 15
      });
      AIWorker.onmessage = function(ev){
        if(ev.data.type === "result"){
          searchResult = ev.data;
          _applyAIMove(searchResult);
        }
      };
    }else{
      // 兜底：使用简单启发式
      var move = _simpleAIMove(board, game.turn);
      _applyAIMove({ r:move[0], c:move[1] });
    }
  }catch(e){
    console.error("AI 搜索失败:", e);
    // 使用简单启发式
    var move = _simpleAIMove(board, game.turn);
    _applyAIMove({ r:move[0], c:move[1] });
  }
}

/* 应用 AI 走子 */
function _applyAIMove(move){
  if(!Puzzle._continueGame || Puzzle._continueGame.over) return;
  if(!move) return;
  
  var game = Puzzle._continueGame;
  var board = game.board;
  var r = move.r, c = move.c;
  
  if(board[r][c]){
    // 如果位置已有棋子，跳过
    setTimeout(_aiContinueMove, 100);
    return;
  }
  
  // 落子
  board[r][c] = game.turn;
  game.history.push({ r:r, c:c, color:game.turn, num:game.history.length + 1 });
  
  // 检查胜负
  var winner = checkWin(board, r, c) ? game.turn : 0;
  if(winner){
    game.over = true;
    var pr = $("pzResult");
    if(pr){
      var resultText = winner === game.playerColor ? "🎉 你赢了！" : "🤖 AI 获胜！";
      pr.textContent = resultText + " 继续下棋模式结束。点击「重试」重新开始。";
      pr.className = "pz-result " + (winner === game.playerColor ? "good" : "bad");
    }
  }else{
    // 切换回合
    game.turn = oppOf(game.turn);
    var pr = $("pzResult");
    if(pr){
      pr.textContent = "AI 落子 (" + (r+1) + "," + (c+1) + ")。轮到你走...";
      pr.className = "pz-result";
    }
  }
  
  // 重绘棋盘
  drawPuzzle();
  Puzzle._aiThinking = false;
}

/* 简单 AI 启发式（兜底） */
function _simpleAIMove(board, turn){
  var best = null, bestScore = -Infinity;
  for(var r=0;r<15;r++){
    for(var c=0;c<15;c++){
      if(board[r][c]) continue;
      board[r][c] = turn;
      var score = 0;
      // 简单评估：检查周围威胁
      for(var dr=-2;dr<=2;dr++){
        for(var dc=-2;dc<=2;dc++){
          if(dr===0 && dc===0) continue;
          var nr=r+dr, nc=c+dc;
          if(nr<0||nr>=15||nc<0||nc>=15) continue;
          if(board[nr][nc] === turn) score += 10;
          else if(board[nr][nc] === oppOf(turn)) score -= 10;
        }
      }
      board[r][c] = 0;
      if(score > bestScore){
        bestScore = score;
        best = [r, c];
      }
    }
  }
  return best || [7, 7];
}

function trackPuzzle(ok, pid){
  try{ if(typeof GA !== "undefined" && GA && GA.track) GA.track("puzzle", { ok: ok }); }catch(e){}
  /* P0-1d：连续答题统计 */
  var st = _pzLoadStats();
  st.total = (st.total || 0) + 1;
  if(ok){ st.correct = (st.correct || 0) + 1; st.streak = (st.streak || 0) + 1; }
  else{ st.streak = 0; }
  Puzzle._streak = st.streak; Puzzle._total = st.total; Puzzle._correct = st.correct;
  _pzSaveStats(st);
  /* P0-1e：错题 id 记录/清除 */
  if(pid){
    var wrong = _pzLoadWrong();
    if(ok){ var i = wrong.indexOf(pid); if(i >= 0) wrong.splice(i, 1); }
    else if(wrong.indexOf(pid) < 0) wrong.push(pid);
    _pzSaveWrong(wrong);
  }
  renderPuzzleStats();
}
/* P0-1d：渲染连续答题统计 */
function renderPuzzleStats(){
  var el = $("pzStats"); if(!el) return;
  var st = _pzLoadStats();
  var wrongCount = _pzLoadWrong().length;
  var total = st.total || 0, correct = st.correct || 0, streak = st.streak || 0;
  var rate = total > 0 ? Math.round(correct / total * 100) + "%" : "—";
  el.textContent = "连对 " + streak + " · 正确率 " + rate + (wrongCount > 0 ? " · 错题 " + wrongCount : "");
}
function bindPuzzleUI(){
  buildTierBar();
  var cv = $("puzzleCanvas");
  if(cv && !cv._pzBound){ cv._pzBound = true; cv.addEventListener("click", onPuzzleClick); }
  var h = $("pzHintBtn");  if(h)  h.addEventListener("click", function(){ if(Puzzle.solved) return; Puzzle.hinted = true; drawPuzzle(); });
  var r = $("pzRetry");    if(r)  r.addEventListener("click", renderPuzzle);
  var pv = $("pzPrev");    if(pv) pv.addEventListener("click", function(){ if(Puzzle.index > 0){ Puzzle.index--; renderPuzzle(); } });
  var nx = $("pzNext");    if(nx) nx.addEventListener("click", function(){ if(Puzzle.index < visiblePuzzles().length - 1){ Puzzle.index++; renderPuzzle(); } });
  /* P0-1e：错题重练模式切换 */
  var wm = $("pzWrongMode");
  if(wm) wm.addEventListener("click", function(){
    var wrong = _pzLoadWrong();
    if(wrong.length === 0 && !Puzzle._wrongMode){ toast("暂无错题，先答错几题再回来练"); return; }
    Puzzle._wrongMode = !Puzzle._wrongMode;
    wm.classList.toggle("primary", Puzzle._wrongMode);
    wm.textContent = Puzzle._wrongMode ? "返回全部" : "只练错题";
    Puzzle.index = 0;
    renderPuzzle();
  });
  
  /* 继续下棋模式切换 */
  var cm = $("pzContinueMode");
  if(cm) cm.addEventListener("click", function(){
    Puzzle._continueMode = !Puzzle._continueMode;
    cm.classList.toggle("primary", Puzzle._continueMode);
    cm.textContent = Puzzle._continueMode ? "继续下棋" : "继续下棋";
    toast(Puzzle._continueMode ? "继续下棋模式：找到关键手后可继续与 AI 对弈" : "继续下棋模式：关闭");
  });
  /* 初始化统计显示 */
  var st = _pzLoadStats();
  Puzzle._streak = st.streak || 0; Puzzle._total = st.total || 0; Puzzle._correct = st.correct || 0;
  renderPuzzleStats();
}

/* 向后兼容别名：旧测试/文档检查/e2e 仍引用 PUZZLE_SET 表示"当前全部残局题"。 */
var PUZZLE_SET = PUZZLE_ALL;
