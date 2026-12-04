/* ================================================================
   六、对局 UI 渲染与绑定
   ================================================================ */


function renderGameUI(){
  const dot = $("turnDot");
  dot.className = "turn-dot " + (Game.turn===BLACK ? "b" : "w");
  const thinking = Game.thinking && !Game.over;
  const thinkBar = $("aiThinkBar");
  if(thinkBar){
    thinkBar.classList.toggle("on", thinking);
    thinkBar.setAttribute("aria-hidden", thinking ? "false" : "true");
  }
  if(!thinking && typeof stopAIThinking === "function") stopAIThinking();
  let turnText;
  if(Game.over){
    turnText = "对局结束";
  }else if(Game.mode === "ai"){
    if(Game.turn === Game.playerColor){
      turnText = `轮到你落子（${colorName(Game.playerColor)}）`;
    }else{
      turnText = thinking
        ? (Game.difficulty==="dsp" ? "大模型思考中" : Game.difficulty==="ultra" ? "极限模式长考中" : "AI 思考中")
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
  const _undoDisabled = Game.thinking || !Game.history.length;
  $("btnUndo").disabled = _undoDisabled;
  const _bh = $("btnHint");                      // B1 提示按钮可用性：人机·已开始·非终局·玩家回合
  const _hintDisabled = !(Game.mode==="ai" && Game.started && !Game.over && !Game.thinking && Game.turn===Game.playerColor);
  if(_bh) _bh.disabled = _hintDisabled;
  const _resignDisabled = Game.over || !Game.history.length || (Game.mode==="ai" && Game.turn!==Game.playerColor && !Game.started);
  $("btnResign").disabled = _resignDisabled;
  _syncMobileGameBar(_undoDisabled, _hintDisabled, _resignDisabled);
  const startBtn = $("btnStartGame");
  startBtn.textContent = Game.over ? "再来一局" : (Game.started ? "对局中" : "开始对局");
  startBtn.disabled = Game.started && !Game.over;

  /* 准备 / 玩家回合 / AI 思考 / 已结束：状态与主标题始终一致。 */
  const stateBadge = $("gameStateBadge");
  if(stateBadge){
    const state = Game.over ? "over" : (thinking ? "thinking" : (Game.started ? "playing" : "ready"));
    stateBadge.dataset.state = state;
    if(state === "ready"){
      stateBadge.textContent = "未开始";
      $("turnLabel").textContent = "准备开始";
    }else if(state === "over"){
      stateBadge.textContent = "已结束";
    }else if(state === "thinking"){
      stateBadge.textContent = "AI 思考";
    }else{
      stateBadge.textContent = Game.mode === "pvp" ? "双人对弈" : (Game.turn === Game.playerColor ? "你的回合" : "等待 AI");
    }
  }
  refreshWinProb();
}

/* ---- AI 思考透明 ----
   只描述当前阶段、搜索上限与已等待时长；不臆造引擎内部深度。
   取消按钮由 game.js 绑定，这里只负责计时与文案。 */
let _aiThinkStartedAt = 0;
let _aiThinkTimer = 0;
function _aiThinkCopy(diff, phase){
  if(phase === "fallback"){
    return { stage:"本地兜底中", depth:"搜索上限 4 层" };
  }
  if(diff === "dsp"){
    return { stage:"等待大模型响应", depth:"模型推理" };
  }
  if(diff === "ultra"){
    return { stage:"深度推演中", depth:"上限 300 秒" };
  }
  const cfg = DIFF_CFG[diff] || DIFF_CFG.hard;
  return { stage:"本地搜索中", depth:"上限 " + (cfg.depth || 4) + " 层" };
}
function _renderAIThinkElapsed(){
  const el = $("aiThinkElapsed");
  if(!el) return;
  const sec = Math.max(0, (Date.now() - _aiThinkStartedAt) / 1000);
  el.textContent = (sec < 10 ? sec.toFixed(1) : String(Math.floor(sec))) + "s";
}
function startAIThinking(diff, phase){
  diff = diff || Game.difficulty;
  phase = phase || "primary";
  _aiThinkStartedAt = Date.now();
  const bar = $("aiThinkBar");
  if(bar){
    bar.classList.add("on");
    bar.setAttribute("aria-hidden", "false");
  }
  setAIThinkingPhase(diff, phase);
  if(_aiThinkTimer) clearInterval(_aiThinkTimer);
  _aiThinkTimer = setInterval(_renderAIThinkElapsed, 100);
  _renderAIThinkElapsed();
  const btn = $("btnCancelAI");
  if(btn){ btn.hidden = !(diff === "dsp" || diff === "ultra"); btn.disabled = false; btn.textContent = "取消并兜底"; }
}
function setAIThinkingPhase(diff, phase){
  const copy = _aiThinkCopy(diff || Game.difficulty, phase || "primary");
  const stage = $("aiThinkStage");
  const depth = $("aiThinkDepth");
  if(stage) stage.textContent = copy.stage;
  if(depth) depth.textContent = copy.depth;
  const btn = $("btnCancelAI");
  if(btn && phase === "fallback"){ btn.disabled = true; btn.textContent = "正在兜底…"; }
}
function stopAIThinking(){
  if(_aiThinkTimer){ clearInterval(_aiThinkTimer); _aiThinkTimer = 0; }
  const bar = $("aiThinkBar");
  if(bar){
    bar.classList.remove("on");
    bar.setAttribute("aria-hidden", "true");
  }
  const btn = $("btnCancelAI");
  if(btn){ btn.hidden = true; btn.disabled = false; btn.textContent = "取消并兜底"; }
}

/* ---- 移动端快捷操作栏 ----
   按钮本身复用桌面 toolbar 的真实处理器，这里只同步文案与可用性，
   避免两套状态各走一条逻辑。 */
function _syncMobileGameBar(undoDisabled, hintDisabled, resignDisabled){
  const primary = $("mBtnPrimary");
  if(primary){
    const label = Game.over ? "再来一局" : (Game.started ? "新开局" : "开始对局");
    const text = $("mBtnPrimaryLabel");
    if(text) text.textContent = label;
    primary.setAttribute("aria-label", label);
  }
  const undo = $("mBtnUndo"); if(undo) undo.disabled = !!undoDisabled;
  const hint = $("mBtnHint"); if(hint) hint.disabled = !!hintDisabled;
  const resign = $("mBtnResign"); if(resign) resign.disabled = !!resignDisabled;
}

/* ---- 移动端对局设置抽屉 ----
   复用同一个 #gamePanel 节点：桌面仍是右栏，手机变成底部抽屉，
   不复制表单、不产生两套 ID；关闭时移出可访问树。 */
function openGamePanel(){
  const panel = $("gamePanel");
  if(!panel) return;
  panel.classList.add("on");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "gamePanelTitle");
  document.body.classList.add("game-panel-open");
  const mask = $("gamePanelMask");
  if(mask) mask.setAttribute("aria-hidden", "false");
  const trigger = $("mBtnPanel");
  if(trigger) trigger.setAttribute("aria-expanded", "true");
  setTimeout(function(){
    const close = $("gamePanelClose");
    if(close && document.body.classList.contains("game-panel-open")){
      try{ close.focus({ preventScroll:true }); }catch(e){ close.focus(); }
    }
  }, 60);
}
function closeGamePanel(){
  const panel = $("gamePanel");
  if(!panel) return;
  const wasOpen = panel.classList.contains("on");
  panel.classList.remove("on");
  panel.removeAttribute("aria-modal");
  panel.setAttribute("aria-labelledby", "gamePanelTitle");
  document.body.classList.remove("game-panel-open");
  const mask = $("gamePanelMask");
  if(mask) mask.setAttribute("aria-hidden", "true");
  const trigger = $("mBtnPanel");
  if(trigger){
    trigger.setAttribute("aria-expanded", "false");
    if(wasOpen){
      try{ trigger.focus({ preventScroll:true }); }catch(e){ trigger.focus(); }
    }
  }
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
    /* 快速自动对局（E2E/连点）中，后几手的 Worker 结果可能被下一手 seq 丢弃，
       导致存档轨迹短于 history。终局补到 history 长度，保证「每手一条」的存档契约；
       缺失尾部用最终结果填充，不伪造中间估值。 */
    _padWinProbTrace(Game.win && Game.win.color ? Game.win.color : 0);
    if(Game.win && Game.win.color === BLACK) renderWinProb(1);
    else if(Game.win && Game.win.color === WHITE) renderWinProb(0);
    else renderWinProb(0.5);
    return;
  }
  if(Game.history.length === 0){   // 空盘：先手优势（黑 60%），同步显示
    renderWinProb(WR_OPENING_BLACK);
    return;
  }
  /* 占位改为「沿用上一手已采纳的精算值」，不再调 winProbRaw。
     原因：winProbRaw 是 K=42000 / exp 底 / pattern 表评估 / 无算杀与节奏的另一套口径，
     与 Worker 精算（K=50000 / 10 底 / 段评分 + 算杀 + 节奏）不同；
     先占位再精算会在同一手里制造一次额外的口径切换跳变。
     占位标记 provisional：只挂目标、不写 _probTrace（存档只记精算真值）。 */
  const prior = Number.isFinite(_wpApplied) ? _wpApplied : WR_OPENING_BLACK;
  renderWinProb(prior, { provisional:true });
  const seq = ++_wpSeq, session = Game._session;
  const last = Game.history[Game.history.length - 1];
  callAI("winprob", {
    board: flattenBoard(Game.board),
    lastMove: last ? { r:last.r, c:last.c, color:last.color } : null,
    budgetMs: WR_BUDGET_MS,
  }).then(res => {
    if(seq !== _wpSeq || session !== Game._session) return;   // 过期结果直接丢弃
    if(res.ok && typeof res.prob === "number"){
      /* 置信度收缩：迭代加深完成深度越浅（越可能被预算中断），越向先验拉回。
         Worker 的算杀 / 终局短路 forced=true，是确定性结论，不收缩。 */
      const w = wpConfidenceWeight(res.depth, res.forced);
      renderWinProb(wpShrinkByConfidence(res.prob, w, prior));
    }
  });
}
/* ---- 实时胜率显示平滑：数据层置信度收缩 + 显示层死区 + rAF 指数缓动 ----
   三层降噪叠加，解决「同一局面估值抖动 / 单步悬崖式跳变 / 均势微幅噪声」：
   ① 数据层：占位不再混入 winProbRaw 的另一套口径；Worker 返回迭代加深完成深度，
      浅层（预算中断）估值向先验收缩（见 ai/winprob.js）。
   ② 显示层：±1.5% 死区，均势阶段无决策意义的微变不刷新数字。
   ③ 时间层：rAF 指数缓动（等价连续时间 EMA，α = 1 - exp(-dt/WP_TAU)）。
   终局/空盘立即到位；精算真值仍入 _probTrace，存档语义不变。 ---- */
let _wpTarget = null;   // 目标真实胜率（黑方，已过置信度收缩）
let _wpShown = null;    // 当前显示值
let _wpApplied = null;  // 上一次「已采纳」的目标（死区累积判定基准）
let _wpRaf = 0;
let _wpLast = 0;
const WP_TAU = 320;     // 缓动时间常数（毫秒）：越小越跟手、越大越平滑

/* 存档轨迹对齐：仅在终局发现尾部缺失时补齐（快速连下导致旧请求被 seq 丢弃）。
   只补尾部，不覆盖已有的真实精算值；缺失值取最终胜负（黑视角）。 */
function _padWinProbTrace(winner){
  if(!Game.history.length) return;
  Game._probTrace = Game._probTrace || [];
  const final = winner === BLACK ? 1 : (winner === WHITE ? 0 : 0.5);
  while(Game._probTrace.length < Game.history.length) Game._probTrace.push(final);
}
function _applyWinProbShown(){
  const p = Math.max(0, Math.min(1, _wpShown));
  const pct = Math.round(p * 100);
  $("wpBlack").textContent = "黑 " + pct + "%";
  $("wpWhite").textContent = "白 " + (100 - pct) + "%";
  $("wpFill").style.width = pct + "%";
}
function _stopWinProbRaf(){
  if(_wpRaf){ cancelAnimationFrame(_wpRaf); _wpRaf = 0; }
}
function _winProbFrame(now){
  if(!_wpRaf) return;
  const dt = now - _wpLast; _wpLast = now;
  const k = 1 - Math.exp(-dt / WP_TAU);
  _wpShown += (_wpTarget - _wpShown) * k;
  if(Math.abs(_wpTarget - _wpShown) < 0.0008){
    _wpShown = _wpTarget;
    _applyWinProbShown();
    _stopWinProbRaf();
    return;
  }
  _applyWinProbShown();
  _wpRaf = requestAnimationFrame(_winProbFrame);
}
function _startWinProbRaf(){
  _stopWinProbRaf();
  _wpLast = performance.now();
  _wpRaf = requestAnimationFrame(_winProbFrame);
}
/* 统一目标入口。provisional 为占位：只把目标挂回上一手真值，
   不消耗死区基准、不启动动画、不写 trace（见 renderWinProb）。 */
function _setWinProbTarget(target, provisional){
  _wpTarget = target;
  /* 终局 / 空盘（含重开、悔到空盘）立即到位，保证终局语义与新局干净；
     无显示起点时也立即定位并确立死区基准。 */
  const instant = Game.over || Game.history.length === 0;
  if(instant || _wpShown === null){
    _stopWinProbRaf();
    _wpShown = target;
    _wpApplied = target;
    _applyWinProbShown();
    return;
  }
  if(provisional) return;
  /* 死区：相对上一次已采纳目标判定（可累积，不会永久滞后）。
     命中时保持显示值；_wpTarget 已更新，若缓动仍在运行会自然趋向最新目标。 */
  if(wpInDeadzone(target, _wpApplied)) return;
  _wpApplied = target;
  if(!_wpRaf) _startWinProbRaf();
}
function renderWinProb(pBlack, opts){
  const target = Math.max(0, Math.min(1, pBlack));
  const provisional = !!(opts && opts.provisional);
  /* 对局记录：每步（玩家/AI/悔棋/重开）后的精算真值入轨迹。
     长度对齐策略：history 变短（悔棋）时 pop 到对齐再 push，保证 trace[i] = 第 i+1 手后的胜率。
     占位不是本手估值，跳过写入，避免污染存档与复盘曲线。 */
  if(!provisional && Game.history.length){
    Game._probTrace = Game._probTrace || [];
    while(Game._probTrace.length >= Game.history.length) Game._probTrace.pop();
    Game._probTrace.push(target);
  }
  _setWinProbTarget(target, provisional);
  /* 推演局：精算结果一落地就刷新「原线 vs 分支」对比（不依赖下一次落子） */
  if(!provisional && Game._whatif && typeof whatifRefresh === "function") whatifRefresh();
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
    animate: true,                           // 仅对局页开启落子微动效（复盘/研究室等不传）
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

/* 触控落子：按下预览、拖动微调、抬起确认；阻止随后合成的 click 造成双重落子。 */
var TouchBoard = { active:false, id:null, savedHint:null, suppressUntil:0 };
function bindTouchBoardInput(){
  const cv = $("gameCanvas");
  if(!cv) return;
  cv.addEventListener("click", function(ev){
    if(Date.now() < TouchBoard.suppressUntil){ ev.preventDefault(); ev.stopPropagation(); return; }
    onBoardClick(ev);
  });
  function coord(ev){
    const rect = cv.getBoundingClientRect();
    const bm = boardMetrics(rect.width);
    return {
      r: Math.round((ev.clientY - rect.top - bm.pad) / bm.cell),
      c: Math.round((ev.clientX - rect.left - bm.pad) / bm.cell)
    };
  }
  function preview(ev){
    const p = coord(ev);
    if(!inBoard(p.r, p.c) || Game.board[p.r][p.c]) return;
    Game._hint = { r:p.r, c:p.c };
    renderGameCanvas();
  }
  function finish(cancel){
    if(!TouchBoard.active) return;
    const saved = TouchBoard.savedHint;
    TouchBoard.active = false;
    TouchBoard.id = null;
    TouchBoard.savedHint = null;
    Game._hint = saved || null;
    if(cancel) renderGameCanvas();
  }
  cv.addEventListener("pointerdown", function(ev){
    if(ev.pointerType !== "touch" || Game.thinking || !Game.started || !isPlayerTurn()) return;
    ev.preventDefault();
    TouchBoard.active = true;
    TouchBoard.id = ev.pointerId;
    TouchBoard.savedHint = Game._hint ? { r:Game._hint.r, c:Game._hint.c } : null;
    try{ cv.setPointerCapture(ev.pointerId); }catch(e){}
    preview(ev);
  });
  cv.addEventListener("pointermove", function(ev){
    if(!TouchBoard.active || ev.pointerId !== TouchBoard.id) return;
    ev.preventDefault();
    preview(ev);
  });
  cv.addEventListener("pointerup", function(ev){
    if(!TouchBoard.active || ev.pointerId !== TouchBoard.id) return;
    ev.preventDefault();
    TouchBoard.suppressUntil = Date.now() + 450;
    finish(false);
    try{ cv.releasePointerCapture(ev.pointerId); }catch(e){}
    onBoardClick(ev);
  });
  cv.addEventListener("pointercancel", function(ev){
    if(ev.pointerId === TouchBoard.id) finish(true);
  });
}

function bindGameUI(){
  bindTouchBoardInput();
  bindBoardTheme();
  // 自适应对手开关（P2f）：幂等绑定 + 同步提示
  if(typeof bindEloUI === "function") bindEloUI();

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
    if(Game.started && !Game.over && !confirm("切换对手强度将在新对局生效，当前对局将作废。确认？")) return;
    // 手动点档位即视为放弃自适应，避免「开关显示开、实际按手动档」的歧义
    if(typeof eloDisableAdaptive === "function") eloDisableAdaptive();
    updateDiffSeg(b.dataset.diff);
    toast("对手强度已切换为「" + DIFF_CFG[Game.difficulty].label + "」，将在新对局生效");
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
    if(Game.started && !Game.over) return;
    if(Game.over) resetGame();
    // 自适应对手：开局前按玩家 Elo 选档（关闭时返回 null，不改动手动档位）
    const adapt = (typeof eloApplyAdaptive === "function") ? eloApplyAdaptive() : null;
    if(adapt && typeof toast === "function") toast(adapt.reason);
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
  const overlayReview = $("overlayReview");
  if(overlayReview) overlayReview.addEventListener("click", () => {
    clearTimeout(endGame._t);
    if(Game._reviewType) openReview(Game._reviewType, Game._reviewSub);
  });
  const overlayTraining = $("overlayTraining");
  if(overlayTraining) overlayTraining.addEventListener("click", () => {
    clearTimeout(endGame._t);
    hideOverlay();
    showView("learn");
  });
  $("btnUndo").addEventListener("click", undo);
  const btnHint = $("btnHint");
  if(btnHint) btnHint.addEventListener("click", hintMove);
  const btnExportPDF = $("btnExportPDF");
  if(btnExportPDF) btnExportPDF.addEventListener("click", exportReviewPDF);
  const btnFavorite = $("btnFavorite");
  if(btnFavorite) btnFavorite.addEventListener("click", toggleFavorite);

  /* 移动端快捷栏：复用桌面按钮的真实处理器，不复制业务逻辑 */
  const mBtnPrimary = $("mBtnPrimary");
  if(mBtnPrimary) mBtnPrimary.addEventListener("click", () => {
    if(Game.started && !Game.over){
      resetGame();                       // 对局中：主按钮语义为“新开局”
      return;
    }
    const start = $("btnStartGame");
    if(start) start.click();            // 未开始 / 已结束：开始或再来一局
  });
  const _bindMobileAction = (mobileId, desktopId) => {
    const mb = $(mobileId), db = $(desktopId);
    if(!mb) return;
    mb.addEventListener("click", () => { if(db) db.click(); });
  };
  _bindMobileAction("mBtnUndo", "btnUndo");
  _bindMobileAction("mBtnHint", "btnHint");
  _bindMobileAction("mBtnFavorite", "btnFavorite");
  _bindMobileAction("mBtnResign", "btnResign");

  const mBtnPanel = $("mBtnPanel");
  if(mBtnPanel) mBtnPanel.addEventListener("click", () => {
    const panel = $("gamePanel");
    if(panel && panel.classList.contains("on")) closeGamePanel();
    else openGamePanel();
  });
  const gamePanelMask = $("gamePanelMask");
  if(gamePanelMask) gamePanelMask.addEventListener("click", closeGamePanel);
  const gamePanelClose = $("gamePanelClose");
  if(gamePanelClose) gamePanelClose.addEventListener("click", closeGamePanel);
  try{
    const desktopMq = window.matchMedia("(min-width:761px)");
    const onDesktop = e => { if(e.matches) closeGamePanel(); };
    if(desktopMq.addEventListener) desktopMq.addEventListener("change", onDesktop);
    else if(desktopMq.addListener) desktopMq.addListener(onDesktop);
  }catch(e){}

  // 复盘面板
  $("reviewAgain").addEventListener("click", () => { $("reviewOverlay").classList.remove("on"); resetGame(); });
  $("reviewClose").addEventListener("click", closeReview);
  const reviewDrillTop = $("reviewDrillTop");
  if(reviewDrillTop) reviewDrillTop.addEventListener("click", () => {
    if(Review._primaryDrill){
      startReviewDrill(Review._primaryDrill, Game.mode === "ai" ? Game.playerColor : BLACK);
    }else{
      $("reviewOverlay").classList.remove("on");
      showView("puzzle");
    }
  });

  /* 训练中心三个高频动作复用原课程、SRS 与每日挑战，不新增任务系统。 */
  const trainingContinue = $("trainingContinue");
  if(trainingContinue) trainingContinue.addEventListener("click", () => {
    showView("learn");
    const detail = $("lessonDetail");
    if(detail) detail.scrollIntoView({ block:"start", behavior:"auto" });
  });
  const trainingReview = $("trainingReviewBtn");
  if(trainingReview) trainingReview.addEventListener("click", () => {
    if(typeof pzOpenAdaptiveReview === "function") pzOpenAdaptiveReview();
  });
  const trainingDaily = $("trainingDailyBtn");
  if(trainingDaily) trainingDaily.addEventListener("click", () => {
    if(typeof openDaily === "function") openDaily();
  });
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
      if($("gamePanel") && $("gamePanel").classList.contains("on")) closeGamePanel();
      else if($("reviewOverlay").classList.contains("on")) closeReview();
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
