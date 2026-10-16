/* ================================================================
   六、对局 UI 渲染与绑定
   ================================================================ */


function renderGameUI(){
  const dot = $("turnDot");
  dot.className = "turn-dot " + (Game.turn===BLACK ? "b" : "w");
  const thinking = Game.thinking && !Game.over;
  $("thinking").classList.toggle("on", thinking);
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
  const _ir = $("infoRule");
  if(_ir){
    const _fb = Game.forbid ? "禁手" : "无禁";
    const _tl = Game._timerEnabled ? Math.round(Game._timeLimit / 60) + "分" : "不限";
    _ir.textContent = _fb + "·" + _tl;
  }
  const _sb2 = $("btnStartGame");
  if(_sb2){ _sb2.disabled = Game.started; _sb2.textContent = Game.started ? "对局中" : "开始对局"; }
  $("btnUndo").disabled = Game.thinking || !Game.history.length;
  const _bh = $("btnHint");                      // B1 提示按钮可用性：人机·已开始·非终局·玩家回合
  if(_bh) _bh.disabled = !(Game.mode==="ai" && Game.started && !Game.over && !Game.thinking && Game.turn===Game.playerColor);
  $("btnResign").disabled = Game.over || !Game.history.length || (Game.mode==="ai" && Game.turn!==Game.playerColor && !Game.started);
  refreshWinProb();
}

/* ---- 实时胜率（黑方视角）----
   优先走 Worker 搜索（棋型+αβ，异步不卡 UI，见 Worker 内 WR_* 常量）；
   Worker 不可用/失败时回退轻量 winProbRaw(board, BLACK)（纯棋型，同步 ~1ms）。
   覆盖场景：玩家落子 / AI 落子 / 悔棋 / 重开（全部经 renderGameUI → refreshWinProb）。 */
const WR_BUDGET_MS = 250;          // 胜率搜索时间预算（毫秒）：越大越准、CPU 占用越高
const WR_OPENING_BLACK = 0.60;     // 空盘黑方胜率（无禁手先手优势约 60%）
let _wpSeq = 0;                    // 胜率请求版本号：快速连下/悔棋/重开时丢弃过期结果
function refreshWinProb(){
  const bar = $("winProbBar");
  if(!bar) return;
  if(Game.mode === "pvp" && !Game.started){ bar.hidden = true; return; }  // 双人未开局不显示
  bar.hidden = false;
  if(Game.over){                   // 终局：五连/和棋直接给确定值，不走计算
    if(Game.win && Game.win.color === BLACK) renderWinProb(1);
    else if(Game.win && Game.win.color === WHITE) renderWinProb(0);
    else renderWinProb(0.5);
    return;
  }
  if(Game.history.length === 0){   // 空盘：先手优势（黑 55%），同步显示
    renderWinProb(WR_OPENING_BLACK);
    return;
  }
  renderWinProb(winProbRaw(Game.board, BLACK));          // 先给近似值防闪烁，再异步精算
  const seq = ++_wpSeq, session = Game._session;
  const last = Game.history[Game.history.length - 1];
  callAI("winprob", {
    board: flattenBoard(Game.board),
    lastMove: last ? { r:last.r, c:last.c, color:last.color } : null,
    budgetMs: WR_BUDGET_MS,
  }).then(res => {
    if(seq !== _wpSeq || session !== Game._session) return;   // 过期结果直接丢弃
    if(res.ok && typeof res.prob === "number") renderWinProb(res.prob);
  });
}
function renderWinProb(pBlack){
  const pct = Math.max(0, Math.min(100, Math.round(pBlack * 100)));
  $("wpBlack").textContent = "黑 " + pct + "%";
  $("wpWhite").textContent = "白 " + (100 - pct) + "%";
  $("wpFill").style.width = pct + "%";                    // 0.2s transition 平滑过渡
  /* 对局记录：每步（玩家/AI/悔棋/重开）后的黑方胜率入轨迹。
     用长度对齐策略：history 变短（悔棋）时 pop 到对齐再 push，保证 trace[i] = 第 i+1 手后的胜率。 */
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

/* 动态星空层初始化：生成闪烁星点与流星（随机位置/节奏，纯 DOM + CSS 动画） */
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
  var blind = Game.blind ? 1 : 0;
  renderCanvas($("gameCanvas"), Game.board, {
    lastMove: blind ? null : Game.lastMove,   // 盲棋不标记最后一手，避免直接暴露刚落子的归属
    lastColor: Game.lastMove ? (Game.board[Game.lastMove.r][Game.lastMove.c]===BLACK ? "#e8c584" : "#6fd6e8") : null,
    winLine: Game.win && Game.win.line ? Game.win.line : null,
    winColor: Game.win && Game.win.color===BLACK ? "#e8c584" : "#6fd6e8",
    hint: Game._hint && !Game.over ? Game._hint : null,
    blindColor: blind ? 1 : 0,  // 盲棋：棋子统一显示为全黑(1)
  });
}

function toast(msg){
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("on"), 2200);
}

/* 棋盘主题：星夜(默认) / 榧木 / 紫宸(10胜) / 霓虹(50胜) / 翡翠(100胜)。
   设置弹窗 #boardThemePick 与对局卡 #boardSkin 共用同一套切换逻辑，记忆到 localStorage。 */
var BOARD_THEMES_OK = ["ink","wood","star","neon","jade"];
function bindBoardTheme(){
  var saved = null;
  try { saved = localStorage.getItem("gomoku_board_theme"); } catch(e){}
  window.BOARD_THEME = (BOARD_THEMES_OK.indexOf(saved) >= 0) ? saved : "ink";
  var pick = $("boardThemePick");
  var skin = $("boardSkin");

  function repaint(){
    if(typeof renderGameCanvas === "function") renderGameCanvas();
    if(typeof renderBattle === "function" && $("view-battle") && $("view-battle").classList.contains("active")) renderBattle();
    if(typeof renderLesson === "function" && $("view-learn") && $("view-learn").classList.contains("active")) renderLesson();
    if(window.Lab && typeof Lab.render === "function") Lab.render();
  }
  function sync(t){
    if(pick) pick.querySelectorAll(".tp").forEach(function(b){ b.classList.toggle("active", b.dataset.theme === t); });
    if(skin) skin.querySelectorAll(".skin-item").forEach(function(b){ b.classList.toggle("active", b.dataset.skin === t); });
  }
  function bindOne(btn, t){
    btn.addEventListener("click", function(){
      if(btn.classList.contains("locked")){
        var req = btn.dataset.req || "10";
        if(typeof showToast === "function") showToast("该棋盘需累计 " + req + " 场胜利解锁");
        return;
      }
      window.BOARD_THEME = t;
      try { localStorage.setItem("gomoku_board_theme", t); } catch(e){}
      sync(t); repaint();
    });
  }
  if(pick) pick.querySelectorAll(".tp").forEach(function(b){ bindOne(b, b.dataset.theme); });
  if(skin) skin.querySelectorAll(".skin-item").forEach(function(b){ bindOne(b, b.dataset.skin); });
  sync(window.BOARD_THEME);
  repaint();
}

function bindGameUI(){
  $("gameCanvas").addEventListener("click", onBoardClick);
  bindBoardTheme();

  // 高级设置折叠卡（默认收起，点开显风格/盲棋/引擎）
  var _advT = $("advToggle"), _advC = $("advCard");
  if(_advT && _advC){
    _advT.addEventListener("click", function(){
      var open = _advC.classList.toggle("open");
      _advT.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  // 视图切换：统一走 app/views.js 的注册表（加视图 = 往 VIEWS 加一条记录）
  bindViewRouter();

  // 设置面板开关（齿轮按钮 → 打开；关闭按钮/点击遮罩/ESC → 关闭）
  var _sBtn = $("settingsBtn"), _sMask = $("settingsOverlay");
  if(_sBtn && _sMask){
    // 统一走 settings.js 的具名入口 openSettings/closeSettings（打开时会刷新主题解锁状态）
    _sBtn.addEventListener("click", function(){ if(typeof openSettings === "function") openSettings(); else _sMask.classList.add("on"); });
    var _sClose = $("settingsClose");
    if(_sClose) _sClose.addEventListener("click", function(){ if(typeof closeSettings === "function") closeSettings(); else _sMask.classList.remove("on"); });
    _sMask.addEventListener("click", function(ev){ if(ev.target === _sMask){ if(typeof closeSettings === "function") closeSettings(); else _sMask.classList.remove("on"); } });
    document.addEventListener("keydown", function(ev){
      if(ev.key === "Escape" && _sMask.classList.contains("on")){ if(typeof closeSettings === "function") closeSettings(); else _sMask.classList.remove("on"); }
    });
  }

  // 禁手开关
  $("forbidSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换禁手规则将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#forbidSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    Game.forbid = b.dataset.forbid === "1";
    resetGame();                       // 方案4：切换禁手作废当前对局，需重新点「开始对局」
    toast(Game.forbid ? "禁手已开启：黑棋三三/四四/长连禁手" : "禁手已关闭：自由规则");
  });

  // #5 限时模式
  $("timerSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换限时模式将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#timerSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    var limit = parseInt(b.dataset.timer);
    enableTimer(limit > 0, limit);
    if(limit > 0){
      toast("限时模式：每人 " + (limit/60) + " 分钟");
    } else {
      toast("限时模式已关闭");
    }
  });

  // #6 AI 风格
  $("styleSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    document.querySelectorAll("#styleSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    Game.style = b.dataset.style;
    var styleNames = { aggressive: "进攻型", balanced: "均衡型", defensive: "防守型" };
    toast("AI 风格：" + (styleNames[Game.style] || "均衡型"));
  });

  // 让子模式已下线：UI 控件与绑定一并移除（setHandicap 保留仅为兼容旧存档，恒为不让子）

  // #12 盲棋模式
  $("blindSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换盲棋模式将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#blindSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    var blind = b.dataset.blind === "1";
    enableBlind(blind);
    if(Game.started) resetGame();
  });

  // 盲棋提交
  var blindSubmit = $("blindSubmit");
  if(blindSubmit) blindSubmit.addEventListener("click", submitBlindMove);
  var blindCoord = $("blindCoord");
  if(blindCoord) blindCoord.addEventListener("keydown", function(e){ if(e.key === "Enter") submitBlindMove(); });

  // 盲棋棋子统一颜色：全黑 / 全白（只改显示，落子与底层数据仍按真实手别）




  // 模式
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

  // 执子
  $("sideSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换执子将在新对局生效，当前对局将作废。确认？")) return;
    document.querySelectorAll("#sideSeg .seg-item").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    Game.playerColor = +b.dataset.side;
    resetGame();
  });

  // 难度
  $("diffSeg").addEventListener("click", ev => {
    const b = ev.target.closest(".seg-item"); if(!b) return;
    if(Game.started && !Game.over && !confirm("切换 AI 难度将在新对局生效，当前对局将作废。确认？")) return;
    updateDiffSeg(b.dataset.diff);
    toast("AI 难度已切换为「" + DIFF_CFG[Game.difficulty].label + "」，将在新对局生效");
    resetGame();
    // resetGame() 会把提示重置成「请先点击开始对局」；这里补回档位说明，
    // 否则用户切完之后看不出自己选了哪一档（6 档之后更容易混）。
    if(Game.mode === "ai") $("gameHint").textContent = diffHintText(Game.difficulty);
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
  const btnHint = $("btnHint");
  if(btnHint) btnHint.addEventListener("click", hintMove);
  const btnExportPDF = $("btnExportPDF");
  if(btnExportPDF) btnExportPDF.addEventListener("click", exportReviewPDF);
  const btnFavorite = $("btnFavorite");
  if(btnFavorite) btnFavorite.addEventListener("click", toggleFavorite);

  // 复盘面板
  $("reviewAgain").addEventListener("click", () => { $("reviewOverlay").classList.remove("on"); resetGame(); });
  $("reviewClose").addEventListener("click", closeReview);
  // 每日挑战面板（2026-10-14 恢复）
  const _dailyOpen = $("dailyOpen");
  if(_dailyOpen) _dailyOpen.addEventListener("click", () => { if(typeof openDaily === "function") openDaily(); });
  const _dailySubmit = $("dailySubmit");
  if(_dailySubmit) _dailySubmit.addEventListener("click", () => { if(typeof submitDaily === "function") submitDaily(); });
  const _dailyClose = $("dailyClose");
  if(_dailyClose) _dailyClose.addEventListener("click", () => { $("dailyOverlay").classList.remove("on"); });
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

  // 认输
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

  // 大模型服务重测
  $("llmRetryBtn").addEventListener("click", () => {
    Game._llmFail = 0;
    checkLLMStatusUI();
  });

  // 音效
  $("soundSwitch").addEventListener("click", ev => {
    soundOn = !soundOn;
    ev.currentTarget.classList.toggle("on", soundOn);
    ev.currentTarget.setAttribute("aria-checked", soundOn);
  });

  // 复盘导出 PNG
  $("reviewExport").addEventListener("click", exportReviewPNG);
  
  // 复盘倍速控制
  var reviewSpeed = 1;
  document.querySelectorAll(".review-speed-btn").forEach(function(btn){
    btn.addEventListener("click", function(){
      document.querySelectorAll(".review-speed-btn").forEach(function(b){ b.classList.remove("active"); });
      btn.classList.add("active");
      reviewSpeed = parseInt(btn.dataset.speed);
      // 如果有正在播放的复盘，更新定时器
      if(typeof Review !== "undefined" && Review && Review._timer){
        clearInterval(Review._timer);
        Review._timer = null;
      }
      toast("复盘倍速：" + reviewSpeed + "x");
    });
  });


}
