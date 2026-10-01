/* ================================================================
   对局 UI 渲染与绑定
   ================================================================ */
function renderGameUI(){
  const dot = $("turnDot");
  dot.className = "turn-dot " + (Game.turn===BLACK ? "b" : "w");
  const thinking = Game.thinking && !Game.over;
  $("thinking").classList.toggle("on", thinking);
  if(thinking) WaitUI.show(Game.difficulty); else WaitUI.hide();
  let turnText;
  if(Game.over){
    turnText = "对局结束";
  }else if(Game.mode === "ai"){
    if(Game.turn === Game.playerColor){
      turnText = `轮到你落子（${colorName(Game.playerColor)}）`;
    }else{
      turnText = thinking
        ? (Game.difficulty==="dsp" ? "DeepSeek 思考中" : Game.difficulty==="ultra" ? "冠军引擎全力推演中" : "AI 思考中")
        : "AI 即将落子";
    }
  }else{
    turnText = `轮到 ${colorName(Game.turn)} 落子`;
  }
  $("turnLabel").textContent = turnText;
  const step = Game.history.length;
  $("stepCount").textContent = step ? `第 ${step+1} 手` : "开局";
  $("infoStep").textContent = step;
  let who = "";
  if(Game.mode === "ai"){
    who = (Game.turn===Game.playerColor ? colorName(Game.playerColor) + " · 你" : "AI");
  }else{
    who = colorName(Game.turn);
  }
  $("infoTurn").textContent = who;
  $("infoDiff").textContent = DIFF_CFG[Game.difficulty].label;
  const _sb2 = $("btnStartGame");
  if(_sb2){ _sb2.disabled = Game.started; _sb2.textContent = Game.started ? "对局中" : "开始对局"; }
  $("btnUndo").disabled = Game.thinking || !Game.history.length;
  $("btnResign").disabled = Game.over || !Game.history.length || (Game.mode==="ai" && Game.turn!==Game.playerColor && !Game.started);
  refreshWinProb();
}

const WR_BUDGET_MS = 250;
const WR_OPENING_BLACK = 0.60;
let _wpSeq = 0;
function refreshWinProb(){
  const bar = $("winProbBar");
  if(!bar) return;
  if(Game.mode === "pvp" && !Game.started){ bar.hidden = true; return; }
  bar.hidden = false;
  if(Game.over){
    if(Game.win && Game.win.color === BLACK) renderWinProb(1);
    else if(Game.win && Game.win.color === WHITE) renderWinProb(0);
    else renderWinProb(0.5);
    return;
  }
  if(Game.history.length === 0){
    renderWinProb(WR_OPENING_BLACK);
    return;
  }
  renderWinProb(winProbRaw(Game.board, BLACK));
  const seq = ++_wpSeq, session = Game._session;
  const last = Game.history[Game.history.length - 1];
  callAI("winprob", {
    board: flattenBoard(Game.board),
    lastMove: last ? { r:last.r, c:last.c, color:last.color } : null,
    budgetMs: WR_BUDGET_MS,
  }).then(res => {
    if(seq !== _wpSeq || session !== Game._session) return;
    if(res.ok && typeof res.prob === "number") renderWinProb(res.prob);
  });
}
function renderWinProb(pBlack){
  const pct = Math.max(0, Math.min(100, Math.round(pBlack * 100)));
  $("wpBlack").textContent = "黑 " + pct + "%";
  $("wpWhite").textContent = "白 " + (100 - pct) + "%";
  $("wpFill").style.width = pct + "%";
  if(Game.history.length){
    Game._probTrace = Game._probTrace || [];
    while(Game._probTrace.length >= Game.history.length) Game._probTrace.pop();
    Game._probTrace.push(pBlack);
  }
}
function flattenBoard(board){
  const f = new Int8Array(SIZE * SIZE);
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++) f[r*SIZE+c] = board[r][c];
  return f;
}

function initStarfield(){
  const sf = $("starfield"); if(!sf) return;
  if(sf._done) return; sf._done = true;
  for(let i = 0; i < 60; i++){
    const s = document.createElement("span");
    s.className = "tw";
    const size = (1 + Math.random()*2.4).toFixed(2);
    s.style.cssText = "left:" + (Math.random()*100).toFixed(2) + "%;top:" + (Math.random()*100).toFixed(2) + "%;"
      + "width:" + size + "px;height:" + size + "px;"
      + "--td:" + (3 + Math.random()*5).toFixed(2) + "s;"
      + "--lo:" + (0.12 + Math.random()*0.3).toFixed(2) + ";"
      + "--hi:" + (0.5 + Math.random()*0.5).toFixed(2) + ";"
      + "animation-delay:-" + (Math.random()*5).toFixed(2) + "s";
    sf.appendChild(s);
  }
  for(let i = 0; i < 2; i++){
    const m = document.createElement("span");
    m.className = "meteor";
    m.style.cssText = "top:" + (4 + Math.random()*26).toFixed(1) + "%;left:" + (52 + Math.random()*42).toFixed(1) + "%;--md:" + (3 + i*4.5 + Math.random()*3).toFixed(2) + "s";
    sf.appendChild(m);
  }
}
function renderGameCanvas(){
  renderCanvas($("gameCanvas"), Game.board, {
    lastMove: Game.lastMove,
    lastColor: Game.lastMove ? (Game.board[Game.lastMove.r][Game.lastMove.c]===BLACK ? "#f0c060" : "#e0b060") : null,
    winLine: Game.win && Game.win.line ? Game.win.line : null,
    winColor: Game.win && Game.win.color===BLACK ? "#c98a2e" : "#c0392b",
  });
}

function toast(msg){
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("on"), 2200);
}

function bindGameUI(){
  $("gameCanvas").addEventListener("click", onBoardClick);

  document.querySelectorAll(".tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
      $("view-" + tab.dataset.view).classList.add("active");
      if(tab.dataset.view === "game"){ renderGameCanvas(); }
      else if(tab.dataset.view === "battle"){ renderBattle(); }
      else { renderLesson(); }
    });
  });

  $("forbidSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换禁手规则将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#forbidSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    Game.forbid = b.dataset.forbid === "1";
    resetGame();
    toast(Game.forbid ? "禁手已开启：黑棋三三/四四/长连禁手" : "禁手已关闭：自由规则");
  });

  $("modeSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换对战模式将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#modeSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    Game.mode = b.dataset.mode;
    $("sideSeg").style.display = Game.mode==="ai" ? "" : "none";
    $("sideLabel").style.display = Game.mode==="ai" ? "" : "none";
    $("diffSeg").style.display = Game.mode==="ai" ? "" : "none";
    $("diffLabel").style.display = Game.mode==="ai" ? "" : "none";
    $("gameHint").textContent = Game.mode==="ai"
      ? (Game.forbid
        ? "禁手规则：黑白轮流落子，先连成五子获胜；黑棋禁止三三、四四与长连（白棋不受限）。"
        : "五子棋规则：黑白双方轮流落子，先连成五子（横、竖、斜）者获胜。本局为自由规则，不限禁手。")
      : (Game.forbid
        ? "双人模式（禁手）：黑棋禁止三三、四四与长连，白棋不受限；先连成五子者获胜。"
        : "双人模式：黑方与白方轮流点击落子，先连成五子者获胜。");
    resetGame();
  });

  $("sideSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换执子将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#sideSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    Game.playerColor = +b.dataset.side;
    resetGame();
  });

  $("diffSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换 AI 难度将在新对局生效，当前对局将作废。确认？")) return;
    updateDiffSeg(b.dataset.diff);
    toast("AI 难度已切换为「" + DIFF_CFG[Game.difficulty].label + "」，将在新对局生效");
    resetGame();
    if(Game.difficulty === "dsp"){
      checkLLMProxy().then(info => {
        toast(info.ok ? "大模型服务已连接" : info.text);
      });
    }
  });
  const engSub = $("engSub");
  if(engSub){
    engSub.addEventListener("click", ev => {
      const b = ev.target.closest(".eng-sub-item"); if(!b) return;
      if(Game.started && !Game.over && !confirm("切换离线引擎将在新对局生效，当前对局将作废。确认？")) return;
      switchEngine(b.dataset.eng);
      resetGame();
    });
  }

  $("btnStartGame").addEventListener("click", () => {
    if(Game.started) return;
    Game.started = true;
    $("btnStartGame").textContent = "对局中";
    $("btnStartGame").disabled = true;
    $("gameHint").textContent = Game.mode === "ai"
      ? (Game.forbid
        ? "禁手规则：黑白轮流落子，先连成五子获胜；黑棋禁止三三、四四与长连（白棋不受限）。"
        : "五子棋规则：黑白双方轮流落子，先连成五子（横、竖、斜）者获胜。本局为自由规则，不限禁手。")
      : (Game.forbid
        ? "双人模式（禁手）：黑棋禁止三三、四四与长连，白棋不受限；先连成五子者获胜。"
        : "双人模式：黑方与白方轮流点击落子，先连成五子者获胜。");
    renderGameUI();
    renderGameCanvas();
    if(Game.mode==="ai" && Game.turn !== Game.playerColor) scheduleAI();
  });
  $("btnRestart").addEventListener("click", () => resetGame());
  $("overlayRestart").addEventListener("click", () => resetGame());
  $("btnUndo").addEventListener("click", undo);
  const btnExport = $("btnExport");
  if(btnExport) btnExport.addEventListener("click", exportGames);
  const btnExportSGF = $("btnExportSGF");
  if(btnExportSGF) btnExportSGF.addEventListener("click", exportSGF);

  $("reviewAgain").addEventListener("click", () => { $("reviewOverlay").classList.remove("on"); resetGame(); });
  $("reviewClose").addEventListener("click", closeReview);
  $("reviewSnapRestore").addEventListener("click", () => {
    Review._snapN = null;
    renderReviewBoard();
    updateSnapbar();
    document.querySelectorAll("#reviewList .review-item").forEach(x => x.classList.remove("active"));
  });
  document.addEventListener("keydown", e => {
    if(e.key === "Escape"){
      if($("reviewOverlay").classList.contains("on")) closeReview();
      else hideOverlay();
    }
  });

  $("btnResign").addEventListener("click", () => {
    if(Game.over || !Game.history.length) return;
    if(Game.mode === "ai"){
      Game.over = true;
      endGame(oppOf(Game.playerColor), "你认输了。");
      renderGameUI(); renderGameCanvas();
    }else{
      const loser = Game.turn;
      Game.over = true;
      endGame(oppOf(loser), colorName(loser) + " 认输。");
      renderGameUI(); renderGameCanvas();
    }
  });

  $("llmRetryBtn").addEventListener("click", () => {
    Game._llmFail = 0;
    checkLLMStatusUI();
  });

  $("soundSwitch").addEventListener("click", ev => {
    soundOn = !soundOn;
    ev.currentTarget.classList.toggle("on", soundOn);
    ev.currentTarget.setAttribute("aria-checked", soundOn);
  });
}
