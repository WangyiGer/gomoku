/* ================================================================
   五、对局状态与流程
   ================================================================ */
const Game = {
  board: newBoard(),
  turn: BLACK,
  mode: "ai",            // ai | pvp
  playerColor: BLACK,
  difficulty: "easy",
  history: [],           // {r,c,color}
  lastMove: null,
  win: null,             // {color, line}
  over: false,
  thinking: false,
  started: false,
  _engName: "rapfi",       // 离线引擎档当前选择的引擎：rapfi | figrid
  _aiProb: null,       // 最近一步 AI 的启发式胜率估计
  _session: 0,         // 对局会话编号：新开局 +1，防止旧 AI 响应误落子
  _probTrace: [],      // 本局每步后的黑方胜率轨迹（与 history 对齐，终局时随对局一起存档）
  _hint: null,         // B1 提示：本地 AI 建议落子点（点「提示」后标记，落子/悔棋/重开清除）
  forbid: false,        // 禁手开关：false 自由规则 / true 黑棋三三、四四、长连禁手
  _timerEnabled: false,   // 限时模式开关
  _timeLimit: 180,        // 每人限时（秒）
  style: "balanced",      // AI 风格：aggressive | balanced | defensive
  handicap: 0,             // 让子数：0=不让子，1-6=让 1-6 子
  blind: 0,                // 盲棋模式：0=关闭，1=开启
  _playerTime: 180,       // 玩家剩余时间
  _aiTime: 180,           // AI 剩余时间
  _timerId: null,         // 计时器 interval id
};

function newBoard(){
  return Array.from({length:SIZE}, () => new Array(SIZE).fill(EMPTY));
}






/* ===== #5 限时/读秒 ===== */
function enableTimer(enabled, limit){
  Game._timerEnabled = enabled;
  Game._timeLimit = limit || 180;
  Game._playerTime = Game._timeLimit;
  Game._aiTime = Game._timeLimit;
  if(!enabled && Game._timerId){
    clearInterval(Game._timerId);
    Game._timerId = null;
  }
  renderTimerUI();
}

function renderTimerUI(){
  var el = $("timerDisplay");
  if(!el) return;
  if(!Game._timerEnabled){
    el.style.display = "none";
    return;
  }
  el.style.display = "flex";
  var pTime = Math.max(0, Math.floor(Game._playerTime));
  var aTime = Math.max(0, Math.floor(Game._aiTime));
  var pStr = Math.floor(pTime / 60) + ":" + (pTime % 60).toString().padStart(2, "0");
  var aStr = Math.floor(aTime / 60) + ":" + (aTime % 60).toString().padStart(2, "0");
  el.innerHTML = '<span class="timer-player">你 <b>' + pStr + '</b></span>' +
    '<span class="timer-ai">AI <b>' + aStr + '</b></span>';
  // 紧急状态（<30s）
  el.classList.toggle("urgent", pTime <= 30 || aTime <= 30);
}

function startGameTimer(){
  if(!Game._timerEnabled || Game._timerId) return;
  Game._timerId = setInterval(function(){
    if(Game.over) return;
    if(Game.turn === Game.playerColor && !Game.thinking){
      Game._playerTime--;
    } else if(Game.turn !== Game.playerColor && Game.thinking){
      Game._aiTime--;
    }
    renderTimerUI();
    // 超时判负
    if(Game._playerTime <= 0 && !Game.over){
      Game.over = true;
      endGame(Game.turn === Game.playerColor ? oppOf(Game.playerColor) : Game.playerColor, "限时判负");
    }
    if(Game._aiTime <= 0 && !Game.over){
      Game.over = true;
      endGame(Game.playerColor, "AI 超时");
    }
  }, 1000);
}

function stopGameTimer(){
  if(Game._timerId){
    clearInterval(Game._timerId);
    Game._timerId = null;
  }
}



/* ===== #12 盲棋模式 ===== */
function enableBlind(enabled){
  Game.blind = enabled ? 1 : 0;
  var card = $("boardCard");
  if(card){
    card.classList.toggle("blind-mode", enabled);
  }
  var input = $("blindInput");
  if(input){
    input.hidden = !enabled;
  }
  if(enabled){
    toast("盲棋模式：使用坐标输入落子（格式：a7 或 7a）");
  } else {
    toast("盲棋模式已关闭");
  }
}

function submitBlindMove(){
  var coordInput = $("blindCoord");
  if(!coordInput) return;
  var coord = coordInput.value.trim().toLowerCase();
  if(!coord || coord.length < 2) return;
  
  // 解析坐标：支持 a7 或 7a 格式
  var r, c;
  var colMatch = coord.match(/[a-o]/);
  var rowMatch = coord.match(/[1-9][0-4]/);
  if(!colMatch || !rowMatch) return;
  
  c = colMatch[0].charCodeAt(0) - 97;  // a=0, b=1, ..., o=14
  r = parseInt(rowMatch[0]) - 1;        // 1=0, 2=1, ..., 15=14
  
  if(r < 0 || r > 14 || c < 0 || c > 14) return;
  
  // 验证坐标是否合法
  var log = $("blindLog");
  if(log){
    var moveEl = document.createElement('div');
    moveEl.className = 'move-wrong';
    moveEl.textContent = '⚠ 坐标 ' + coord.toUpperCase() + ' 无效或已占';
    log.insertBefore(moveEl, log.firstChild);
  }
  coordInput.value = '';
  
  if(Game.board[r][c] !== 0) return;
  
  // 执行落子
  var color = Game.turn;
  placeStone(r, c);
  
  // 记录到日志
  if(log){
    var moveEl = document.createElement('div');
    moveEl.className = color === 1 ? 'move-black' : 'move-white';
    moveEl.textContent = '● 第 ' + (Game.history.length) + ' 手：' + coord.toUpperCase() + ' (' + (color === 1 ? '黑' : '白') + ')';
    log.insertBefore(moveEl, log.firstChild);
  }
  coordInput.value = '';
}

function parseBlindCoord(coord){
  coord = coord.trim().toLowerCase();
  var colMatch = coord.match(/[a-o]/);
  var rowMatch = coord.match(/[1-9][0-4]/);
  if(!colMatch || !rowMatch) return null;
  
  var c = colMatch[0].charCodeAt(0) - 97;
  var r = parseInt(rowMatch[0]) - 1;
  
  if(r < 0 || r > 14 || c < 0 || c > 14) return null;
  return { r: r, c: c };
}

/* ===== #4 让子棋 ===== */
function setHandicap(n){
  Game.handicap = n;
  if(n > 0){
    // 预设黑棋让子（标准让子位置）
    var positions = [
      [3,3], [3,11], [11,3], [11,11],  // 四角星位
      [7,3], [3,7], [11,7], [7,11]      // 边星位
    ];
    for(var i = 0; i < n && i < positions.length; i++){
      var r = positions[i][0], c = positions[i][1];
      if(!Game.board[r][c]){
        Game.board[r][c] = BLACK;
        Game.history.push({r: r, c: c, color: BLACK, handicap: true});
      }
    }
    toast("让子棋：黑棋预设 " + n + " 子");
  } else {
    toast("让子棋已关闭");
  }
  renderGameCanvas();
}

/* 方案4：设置切换不再锁定，改为「进行中切换→确认弹窗→作废重开」；见各 seg 点击监听。 */
function resetGame(){
  Game.board = newBoard();
  Game._session = (Game._session || 0) + 1;
  Game.turn = BLACK;                    // 五子棋黑先；执白时由 AI（黑）先行
  Game.history = [];
  Game.lastMove = null;
  Game.win = null;
  Game.over = false;
  Game.thinking = false;
  Game.started = false;
  Game._opening = null;                 // 本局开局库状态（AI 黑3 所选开局）
  Game._reviewType = null;              // 本局复盘类型（win/lose/draw）
  Game._reviewSub = "";
  Game._probTrace = [];                // 清空胜率轨迹
  Game._hint = null;                   // 清空 AI 提示建议点
  Game._gaStart = false;               // 对局时长计时开关（首次落子开始计时）
  stopGameTimer();                       // 停止限时计时器
  Game._playerTime = Game._timeLimit;
  Game._aiTime = Game._timeLimit;
  renderTimerUI();
  // 让子棋：重置后重新预设
  if(Game.handicap > 0){ setHandicap(Game.handicap); }
  clearTimeout(endGame._t);
  hideOverlay();
  $("reviewOverlay").classList.remove("on");
  const _sb = $("btnStartGame");
  if(_sb){ _sb.textContent = "开始对局"; _sb.disabled = false; }
  $("gameHint").textContent = "请先点击「开始对局」再落子。";
  renderGameUI();
  renderGameCanvas();
}
/* ================================================================
   从任意局面初始化一局 —— 局面编辑器 / What-if 分支 / SGF 复现 / 续盘 的统一入口
   cfg: { board?, history?, turn, mode, playerColor, difficulty, engName?,
          forbid?, handicap?, style?, whatif? }
   · 传 board：以给定静态棋盘为准（自由摆局；history 可选，仅供开局库/展示）
   · 不传 board：由 history 逐手重放
   · 置 started=true；人机局若轮到 AI 会自动 scheduleAI()
   ================================================================ */
function loadPosition(cfg){
  cfg = cfg || {};
  resetGame();
  var board;
  if(cfg.board){
    board = cfg.board.map(function(row){ return row.slice(); });
  }else if(cfg.history && cfg.history.length){
    board = newBoard();
    cfg.history.forEach(function(m){ if(inBoard(m.r, m.c)) board[m.r][m.c] = m.color; });
  }else{
    board = newBoard();
  }
  Game.board = board;
  Game.history = (cfg.history || []).map(function(m){ return { r:m.r, c:m.c, color:m.color }; });
  Game.turn = cfg.turn === WHITE ? WHITE : BLACK;
  Game.mode = cfg.mode === "pvp" ? "pvp" : "ai";
  Game.playerColor = cfg.playerColor === WHITE ? WHITE : BLACK;
  if(cfg.difficulty) Game.difficulty = cfg.difficulty;
  if(cfg.engName) Game._engName = cfg.engName;
  Game.forbid = !!cfg.forbid;
  Game.handicap = cfg.handicap || 0;
  Game.style = cfg.style || Game.style;
  Game._whatif = cfg.whatif || null;
  var last = Game.history.length ? Game.history[Game.history.length - 1] : null;
  Game.lastMove = last ? { r:last.r, c:last.c } : null;
  Game.win = null; Game.over = false; Game.thinking = false; Game.started = true;
  Game._probTrace = []; Game._hint = null; Game._reviewType = null; Game._reviewSub = "";
  stopGameTimer();
  Game._playerTime = Game._timeLimit; Game._aiTime = Game._timeLimit; renderTimerUI();
  /* 同步右侧分段控件，避免面板显示与实际局面不符 */
  _syncSegActive("modeSeg", "mode", Game.mode);
  _syncSegActive("sideSeg", "side", Game.playerColor);
  _syncSegActive("diffSeg", "diff", Game.difficulty);
  _syncSegActive("forbidSeg", "forbid", Game.forbid ? 1 : 0);
  var isAI = Game.mode === "ai";
  var sideSeg = $("sideSeg"), sideLabel = $("sideLabel"), diffSeg = $("diffSeg"), diffLabel = $("diffLabel");
  if(sideSeg) sideSeg.style.display = isAI ? "" : "none";
  if(sideLabel) sideLabel.style.display = isAI ? "" : "none";
  if(diffSeg) diffSeg.style.display = isAI ? "" : "none";
  if(diffLabel) diffLabel.style.display = isAI ? "" : "none";
  var engSub = $("engSub"); if(engSub) engSub.style.display = (Game.difficulty === "eng") ? "" : "none";
  var sb = $("btnStartGame"); if(sb){ sb.textContent = "对局中"; sb.disabled = true; }
  hideOverlay();
  var rv = $("reviewOverlay"); if(rv) rv.classList.remove("on");
  $("gameHint").textContent = Game._whatif
    ? "推演模式：从第 " + (Game._whatif.basePly || 0) + " 手分叉，本局结果不计入战绩。"
    : "已载入研究室局面，继续对弈。";
  if(typeof renderGameUI === "function") renderGameUI();
  renderGameCanvas();
  if(Game.mode === "ai" && Game.turn !== Game.playerColor) scheduleAI();
  return true;
}
/* 同步某个 .seg 分段控件的高亮（按 data-* 值匹配） */
function _syncSegActive(containerId, dataKey, val){
  var box = $(containerId); if(!box) return;
  var items = box.querySelectorAll(".seg-item");
  for(var i = 0; i < items.length; i++){
    items[i].classList.toggle("active", String(items[i].dataset[dataKey]) === String(val));
  }
}

function isPlayerTurn(){
  if(Game.mode === "pvp") return !Game.over && !Game.thinking;
  return Game.turn === Game.playerColor && !Game.over && !Game.thinking;
}

function placeStone(r, c, color){
  if(!Game.started){ toast("请先点击「开始对局」再落子"); return; }
  if(!Game._gaStart){ Game._gaStart = true; if(typeof GA !== "undefined" && GA.startSession) GA.startSession(); }
  Game.board[r][c] = color;
  Game.history.push({r, c, color});
  Game.lastMove = {r, c};
  if(Game._timerEnabled && !Game._timerId) startGameTimer();  // 首子后启动限时
  Game._hint = null;                   // 落子后清除 AI 提示
  playStoneSound();
  const w = checkWinAt(Game.board, r, c);
  if(w){ Game.win = w; Game.over = true; }
  else if(boardFull(Game.board)){ Game.over = true; Game.win = {color:0, line:null}; }
  else{ Game.turn = oppOf(color); }
  // 盲棋模式日志
  if(Game.blind && color){
    var log = $("blindLog");
    if(log){
      var moveEl = document.createElement('div');
      var coord = String.fromCharCode(97 + c) + (r + 1);
      if(color === Game.playerColor && Game.mode === "ai"){
        moveEl.className = 'move-white';
        moveEl.textContent = '● 你：' + coord.toUpperCase() + ' (第 ' + Game.history.length + ' 手)';
      } else if(color !== Game.playerColor && Game.mode === "ai"){
        moveEl.className = 'move-ai';
        moveEl.textContent = '○ AI：' + coord.toUpperCase() + ' (第 ' + Game.history.length + ' 手)';
      } else {
        moveEl.className = color === 1 ? 'move-black' : 'move-white';
        moveEl.textContent = '● ' + coord.toUpperCase() + ' (第 ' + Game.history.length + ' 手)';
      }
      log.insertBefore(moveEl, log.firstChild);
    }
  }
  // 终局日志
  if(Game.blind && Game.win){
    var log = $("blindLog");
    if(log){
      var winEl = document.createElement('div');
      winEl.className = 'move-win';
      winEl.textContent = '🏆 对局结束！' + (Game.win.color === Game.playerColor ? ' 你赢了' : ' AI 获胜');
      log.insertBefore(winEl, log.firstChild);
    }
  }

}

function endGame(winner, sub){
  saveGameRecord(winner);                               // 终局自动存档（localStorage）
  if(typeof GA !== "undefined" && GA.endSession) GA.endSession();   // 结算本局对弈时长（防沉迷）
  if(typeof GA !== "undefined" && GA.track) GA.track("game_end", {      // 运营埋点
    mode: Game.mode, difficulty: Game.difficulty, forbid: Game.forbid ? 1 : 0,
    result: Game.win ? (Game.win.color === Game.playerColor ? "win" : "lose") : "draw",
    total: Game.history.length,
  });
  if(typeof ProgressRefresh === "function") ProgressRefresh();          // 刷新战绩/成就/段位
  // 擂台赛结算
  if(typeof tournamentRecord === "function" && Game.mode === "ai"){
    tournamentRecord(winner === Game.playerColor ? "win" : "lose");
  }
  verifyGameRemote();                                      // 服务端二次裁决（旁路校验）
  const title = $("overlayTitle"), box = $("gameOverlay");
  const who = winner===BLACK ? "黑方" : (winner===WHITE ? "白方" : "");
  if(Game.mode === "ai"){
    if(winner === Game.playerColor){ title.textContent = "你赢了"; title.className = "overlay-title win"; }
    else if(winner === 0){ title.textContent = "和棋"; title.className = "overlay-title draw"; }
    else { title.textContent = "AI 获胜"; title.className = "overlay-title lose"; }
    $("overlaySub").textContent = sub || (winner===Game.playerColor ? "漂亮的胜利！试着提高难度再战。" : "再接再厉，去学习区看看新技巧。");
  }else{
    title.textContent = (winner===0 ? "和棋" : who + "获胜");
    title.className = "overlay-title " + (winner===0 ? "draw" : "win");
    $("overlaySub").textContent = sub || "";
  }
  box.classList.add("on");
  // —— 记录复盘类型，稍后自动弹出图文复盘 ——
  Game._reviewType = Game.mode === "ai"
    ? (winner === Game.playerColor ? "win" : (winner === 0 ? "draw" : "lose"))
    : (winner === 0 ? "draw" : "win");
  Game._reviewSub = sub || "";
  clearTimeout(endGame._t);
  endGame._t = setTimeout(() => {
    if(Game.over && Game._reviewType) openReview(Game._reviewType, Game._reviewSub);
  }, 900);
}
/* ---- 对局记录：自动存档到 localStorage，可导出 JSON 供复盘/后期棋力优化分析 ---- */
function saveGameRecord(winner){
  try{
    // 双重门控：用户须同意合规协议（agreed）且开启采集（collect）才写库。
    // 只查 collect() 会在用户点「暂不同意」后仍继续存档，绕过 consent。
    if(typeof GA !== "undefined" && GA && !(GA.collect() && GA.agreed())) return;
    if(!Game.history.length) return;                     // 未落子不存
    let result;
    // 以「棋盘结局 Game.win」而非「Game.over」分流：认输路径会先置 Game.over=true 再调
    // endGame(oppOf(playerColor))，那一刻 Game.win 仍是 null —— 若按 Game.over 分流，
    // 就会走进「没有 win 就判和棋」的分支，把认输记成 draw，连带胜率/连胜/
    // dsp_win·forbid_win·ultra_win 成就全部失真。
    if(Game.win){
      // 正常终局：成五，或棋盘下满（color=0 为和棋）
      result = Game.win.color === 0 ? "draw" : (Game.win.color === Game.playerColor ? "win" : "lose");
    }else{
      // 认输 / 主动结束：胜负由 winner 参数决定
      result = !winner ? "draw" : (winner === Game.playerColor ? "win" : "lose");
    }
    const rec = {
      id: "g" + Date.now(),
      ts: Date.now(),
      mode: Game.mode,                                   // ai | pvp
      difficulty: Game.mode === "ai" ? Game.difficulty : null,
      playerColor: Game.playerColor,
      result,                                            // win | lose | draw
      winner: Game.win ? Game.win.color : (winner || 0),
      total: Game.history.length,
      forbid: Game.forbid ? 1 : 0,                         // 禁手：0 自由 / 1 黑棋三三四四长连禁
      moves: Game.history.map(m => [m.r, m.c, m.color]), // 双方完整落子序列（r,c,color: 1黑/2白）
      winProbs: (Game._probTrace || []).slice(),          // 每步后黑方胜率轨迹（供胜率模块优化）
    };
    let list = [];
    try{ list = JSON.parse(localStorage.getItem("gomoku_games") || "[]"); }catch(e){ list = []; }
    if(!Array.isArray(list)) list = [];
    list.push(rec);
    if(list.length > 100) list = list.slice(-100);        // 只保留最近 100 局
    localStorage.setItem("gomoku_games", JSON.stringify(list));
    saveGameRemote(rec);   // 人机局异步归档到本地 SQLite（离线/异常静默，localStorage 已兜底）
  }catch(e){ /* localStorage 不可用（隐私模式等）时静默，不影响对局 */ }
}

/* 人机对局额外归档到本地 SQLite（经代理 /save_game），供后期棋力 / 提示词分析。
   到达此处时已通过 saveGameRecord 的采集门控（GA.collect && GA.agreed）；
   玩家侧记 "player"、AI 侧记档位或引擎名，以区别于 AI 对战(battle)数据。
   代理离线 / 未启动 / 任何异常一律静默，绝不阻塞终局与复盘（localStorage 已完整兜底）。 */
function saveGameRemote(rec){
  try{
    if(rec.mode !== "ai") return;                        // 双人对战(pvp)不入 SQLite
    var diff = rec.difficulty || "hard";
    var engName = (diff === "ultra") ? (Game._engName || "rapfi") : null;
    var aiLabel = diff === "ultra" ? (engName || "rapfi") : diff;  // 终极=具体引擎；大师=dsp；入门/进阶=档位
    var playerIsBlack = rec.playerColor === BLACK;
    var body = {
      ts: rec.ts,
      moves: rec.moves,                                  // [[r,c,color],...]
      win_probs: rec.winProbs || [],
      black_ai: playerIsBlack ? "player" : aiLabel,
      white_ai: playerIsBlack ? aiLabel : "player",
      timeout_ms: 0,
      forbid: rec.forbid ? 1 : 0,
      result: rec.result,                                // 玩家视角 win/lose/draw
      winner: rec.winner || 0,                           // 1黑 2白 0和（引擎榜按颜色聚合）
      total: rec.total,
      meta: { source: "player", mode: "ai", playerColor: rec.playerColor, difficulty: diff, engineName: engName, client: "web" }
    };
    var base = (typeof LLM_PROXY !== "undefined" ? LLM_PROXY : "http://127.0.0.0.1:8766");
    fetch(base + "/save_game", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function(r){ return (r && r.ok) ? r.json() : null; }).catch(function(){});
  }catch(e){ /* 任何异常静默：localStorage 已完整兜底 */ }
}
function exportGames(){
  try{
    const list = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    if(!Array.isArray(list)) list = [];
    if(!list.length){ toast("还没有对局记录，先下一局吧"); return; }
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gomoku-games.json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast("已导出 " + list.length + " 局对局记录（含落子序列与胜率轨迹）");
  }catch(e){ toast("导出失败：" + (e && e.message ? e.message : e)); }
}

function exportSGF(){
  try{
    let list = [];
    try{ list = JSON.parse(localStorage.getItem("gomoku_games") || "[]"); }catch(e){ list = []; }
    if(!Array.isArray(list)) list = [];
    if(!list.length){ toast("还没有对局记录，先下一局吧"); return; }
    const rec = list[list.length - 1];
    const blob = new Blob([buildSGF(rec)], { type: "application/x-go-sgf" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gomoku-" + new Date(rec.ts).toISOString().slice(0, 10) + ".sgf";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast("已导出最近一局 SGF（" + rec.total + " 手）");
  }catch(e){ toast("导出失败：" + (e && e.message ? e.message : e)); }
}
/* 导出棋谱文本：生成人类可读的棋谱，方便分享和记录 */
function exportGameText(){
  try{
    let list = [];
    try{ list = JSON.parse(localStorage.getItem("gomoku_games") || "[]"); }catch(e){ list = []; }
    if(!Array.isArray(list)) list = [];
    if(!list.length){ toast("还没有对局记录，先下一局吧"); return; }
    const rec = list[list.length - 1];
    if(!rec || !rec.moves){ toast("最近一局数据不完整"); return; }
    
    // 生成人类可读的棋谱
    var letters = "ABCDEFGHIJKLMNO";
    var lines = [];
    lines.push("五子棋棋谱 - " + new Date(rec.ts).toLocaleString());
    lines.push("难度: " + (rec.difficulty || "unknown") + " | 执子: " + (rec.playerColor === 1 ? "黑" : "白"));
    lines.push("结果: " + (rec.result === "win" ? "胜" : (rec.result === "lose" ? "负" : "和")) + " | 总手数: " + rec.total);
    lines.push("");
    lines.push("手数  坐标      颜色");
    lines.push("----  -----     ----");
    
    rec.moves.forEach(function(m, i){
      var coord = letters[m.c] + (15 - m.r);
      var color = m.color === 1 ? "黑" : "白";
      lines.push(String(i+1).padStart(4) + "  " + coord.padEnd(6) + "  " + color);
    });
    
    lines.push("");
    lines.push("复制此文本即可分享棋谱。");
    
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gomoku-" + new Date(rec.ts).toISOString().slice(0, 10) + ".txt";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast("已导出最近一局棋谱文本（" + rec.total + " 手）");
  }catch(e){ toast("导出失败：" + (e && e.message ? e.message : e)); }
}

/* 导入棋谱：从 SGF 文件导入对局记录 */
function importSGF(){
  var input = document.createElement("input");
  input.type = "file";
  input.accept = ".sgf";
  input.addEventListener("change", function(e){
    var file = e.target.files[0];
    if(!file) return;
    var reader = new FileReader();
    reader.onload = function(ev){
      try{
        var text = ev.target.result;
        var rec = _parseSGF(text);
        if(!rec){ toast("SGF 解析失败，文件格式不正确"); return; }
        // 保存到本地记录
        var list = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
        if(!Array.isArray(list)) list = [];
        list.push(rec);
        localStorage.setItem("gomoku_games", JSON.stringify(list));
        toast("已导入 " + rec.total + " 手棋谱");
        if(typeof renderStatsSummary === "function") renderStatsSummary();
        if(typeof renderReport === "function") renderReport();
      }catch(err){
        toast("导入失败：" + (err.message || err));
      }
    };
    reader.readAsText(file);
  });
  input.click();
}

/* 解析 SGF 棋谱（Gomoku/Renju：B[xy]/W[xy]，x=列字母 a-o，y=行字母 a-o，均 0 起）
   兼容 AB[]/AW[] 预置子（摆局/让子棋谱）。返回 { moves:[{r,c,color}], forbid, playerColor } 或 null。 */
function _parseSGF(text){
  if(!text) return null;
  var moves = [];
  var pushPt = function(cx, cy, color){
    if(!cx || !cy) return;
    var c = cx.charCodeAt(0) - 97, r = cy.charCodeAt(0) - 97;   // 第一字母=列=c，第二字母=行=r
    if(r >= 0 && r < SIZE && c >= 0 && c < SIZE) moves.push({ r:r, c:c, color:color });
  };
  /* 1) 预置子 AB[...] / AW[...]（一个属性可含多个 [xy]），排在最前 */
  var setupRe = /A([BW])((?:\s*\[[a-o]?[a-o]?\])+)/g, sm;
  var setup = [];
  while((sm = setupRe.exec(text)) !== null){
    var color = sm[1] === "B" ? BLACK : WHITE;
    var ptRe = /\[([a-o]?)([a-o]?)\]/g, pm;
    while((pm = ptRe.exec(sm[2])) !== null) setup.push({ c:pm[1], r:pm[2], color:color });
  }
  setup.forEach(function(s){ pushPt(s.c, s.r, s.color); });
  /* 2) 顺序着法 ;B[xy] / ;W[xy] */
  var moveRe = /;([BW])\s*\[\s*([a-o]?)\s*([a-o]?)\s*\]/g, mm;
  while((mm = moveRe.exec(text)) !== null){
    pushPt(mm[2], mm[3], mm[1] === "B" ? BLACK : WHITE);
  }
  if(moves.length === 0) return null;
  var forbid = /RU\s*\[\s*(Renju|RENJU|renju)\s*\]/.test(text);
  var firstColor = moves[0].color;
  return {
    ts: Date.now(),
    difficulty: "imported",
    playerColor: firstColor,
    forbid: forbid,
    result: "import",
    total: moves.length,
    moves: moves
  };
}

/* 收藏棋局：标记/取消标记最近一局为收藏 */
function toggleFavorite(){
  try{
    var list = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    if(!Array.isArray(list) || list.length === 0){ toast("没有对局记录"); return; }
    var rec = list[list.length - 1];
    rec.favorite = !rec.favorite;
    localStorage.setItem("gomoku_games", JSON.stringify(list));
    toast(rec.favorite ? "已收藏本局棋谱" : "已取消收藏");
  }catch(e){ toast("操作失败：" + (e.message || e)); }
}

/* 导出收藏棋局：只导出标记为收藏的对局 */
function exportFavorites(){
  try{
    var list = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    if(!Array.isArray(list)) list = [];
    var favs = list.filter(function(g){ return g.favorite; });
    if(favs.length === 0){ toast("没有收藏的棋局"); return; }
    var blob = new Blob([JSON.stringify(favs, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gomoku-favorites.json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 3000);
    toast("已导出 " + favs.length + " 局收藏棋谱");
  }catch(e){ toast("导出失败：" + (e.message || e)); }
}

/* 服务端二次裁决：终局后把本局发送给代理 /verify_game 复核胜负/禁手/合法性。
   仅作旁路校验（只读、不写库、失败静默），用于发现引擎非法落点/裁决不一致等问题。 */
function verifyGameRemote(){
  if(!Game.history.length) return;
  try{
    fetch((typeof LLM_PROXY !== 'undefined' ? LLM_PROXY : 'http://127.0.0.1:8766') + '/verify_game', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        moves: Game.history.map(function(m){ return [m.r, m.c, m.color]; }),
        forbid: Game.forbid ? 1 : 0
      })
    }).then(function(r){ return r.json(); }).then(function(res){
      if(res && res.ok && res.five){
        var serverWin = res.winner || 0;
        var localWin = Game.win ? (Game.win.color || 0) : 0;
        if(serverWin !== localWin){
          toast('服务端裁决为 ' + (serverWin === 1 ? '黑胜' : (serverWin === 2 ? '白胜' : '和棋')) + '，与本局记录不一致');
        }
      }else if(res && res.ok && res.forbid_violations && res.forbid_violations.length){
        toast('服务端检测到 ' + res.forbid_violations.length + ' 处违规（如重复落子/禁手）');
      }
    }).catch(function(){});
  }catch(e){}
}
/* 最近一局 → SGF 棋谱（Gomoku/Renju 标准：列 a-o，行 a-o，先列后行） */
function buildSGF(rec){
  const cols = "abcdefghijklmno";
  const PB = rec.playerColor === 1 ? "玩家" : "AI";
  const PW = rec.playerColor === 2 ? "玩家" : "AI";
  let out = "(;GM[4]FF[4]CA[UTF-8]SZ[15]PB[" + PB + "]PW[" + PW + "]";
  out += rec.forbid ? "RU[Renju]" : "RU[Gomoku]";
  const w = rec.winner;
  out += "RE[" + (w === 0 ? "Draw" : (w === 1 ? "B+" : "W+")) + "]" + "\n";
  for(const mv of (rec.moves || [])){
    out += ";" + (mv[2] === 1 ? "B" : "W") + "[" + cols[mv[1]] + cols[mv[0]] + "]";
  }
  out += ")";
  return out;
}

function hideOverlay(){ $("gameOverlay").classList.remove("on"); }

function doWinFlow(){
  if(Game.over && Game.win && Game.win.color){
    const playerWon = Game.mode==="ai" ? Game.win.color===Game.playerColor : true;
    endGame(Game.win.color, "");
    renderGameCanvas();
    return true;
  }
  if(Game.over && Game.win && Game.win.color===0){
    endGame(0, "棋盘已满，势均力敌。");
    renderGameCanvas();
    return true;
  }
  return false;
}

/* 玩家落子入口（canvas 点击） */
function onBoardClick(ev){
  const canvas = $("gameCanvas");
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
  const W = rect.width;
  var _bm = boardMetrics(W), pad = _bm.pad, cell = _bm.cell;
  const c = Math.round((x - pad)/cell);
  const r = Math.round((y - pad)/cell);
  // AI 思考中：不响应落子点击
  if(Game.thinking) return;
  if(!isPlayerTurn()) return;
  if(!inBoard(r,c) || Game.board[r][c]) return;
  if(Game.forbid && Game.turn === BLACK && isForbidden(Game.board, r, c)){
    toast("该点是禁手（三三 / 四四 / 长连），请另选落点");
    return;
  }
  placeStone(r, c, Game.turn);
  renderGameUI();
  renderGameCanvas();
  if(doWinFlow()) return;
  if(Game.mode === "ai") scheduleAI();
}

/* AI 回合：延迟思考，避免阻塞界面 */
let aiTimer = null;
async function scheduleAI(){
  if(Game.over || Game.mode!=="ai" || Game.turn===Game.playerColor) return;
  const session = Game._session;
  Game.thinking = true;
  renderGameUI();
  renderGameCanvas();
  clearTimeout(aiTimer);
  // 显示取消按钮
  var cancelBtn = $("btnCancelAI");
  if(cancelBtn) cancelBtn.hidden = false;
  Game._aiAbort = new AbortController();
  aiTimer = setTimeout(async () => {
    let move = null;
    if(Game.difficulty === "dsp"){
      $("gameHint").textContent = "DeepSeek 思考中（约 3-15 秒）…请稍候";
      move = await aiMoveDeepSeek();
      if(move){
        Game._llmFail = 0;
      }else{
        // 智能回退：单次失败用本地 AI 兜底，连续失败 2 次才正式回退
        Game._llmFail = (Game._llmFail || 0) + 1;
        if(Game._llmFail >= 2){
          Game.difficulty = "easy";
          updateDiffSeg("easy");
          toast("大模型服务异常，已自动切换为本地算法");
          renderGameUI();
        }else{
          updateLLMStatus("off", "响应异常，本手由本地 AI 兜底");
          toast("大模型响应异常，本手使用本地 AI 兜底");
        }
      }
    }else if(Game.difficulty === "eng"){
      $("gameHint").textContent = (ENGINE_LABELS[Game._engName] || "离线引擎") + " 思考中…" + (Game._engName === "yixin18" ? "（弈心2018 每手约 2-4 秒，请耐心等待）" : "请稍候");
      move = await aiMoveEngine();
      if(!move){
        toast("离线引擎异常，本手使用本地 AI 兜底");
      }
    }else if(Game.difficulty === "ultra"){
      // 终极档：固定 Rapfi 2025 冠军引擎，不限时长全力深度推演
      $("gameHint").textContent = "Rapfi 2025 冠军引擎全力推演中（不限时长，通常数十秒）…请稍候";
      move = await aiMoveEngine(undefined, ULTRA_TIMEOUT_MS, { engine:"rapfi25", ultra:true });
      if(!move){
        toast("终极引擎异常，本手使用本地 AI 兜底");
      }
    }
    if(!move){
      // 本地 AI：异步走 Worker，深搜不阻塞界面
      const res = await callAI("move", {
        board: Game.board, me: Game.turn,
        diff: (Game.difficulty === "dsp" || Game.difficulty === "ultra") ? "hard" : Game.difficulty,
        history: Game.history.slice(),
        forbid: Game.forbid ? 1 : 0,
      });
      if(res.ok && res.move){
        move = res.move;
        Game._aiProb = res.prob;
      }else{
        move = fallbackMove(Game.board, Game.turn);
        toast("AI 计算异常，已使用兜底策略");
      }
    }
    if(session !== Game._session) return;   // 新对局已开始，丢弃旧响应
    if(Game.over){ Game.thinking = false; return; }
    placeStone(move.r, move.c, Game.turn);
    if(move && move.think){
      $("gameHint").textContent = "AI 这手（" + LABELS[move.c] + (15 - move.r) + "）的思考：" + move.think;
    }else{
      $("gameHint").textContent = Game.difficulty === "dsp"
        ? "大师·大模型模式：请先启动本地代理服务（五子棋.bat）；未连接时本局自动兜底本地算法。"
        : "五子棋规则：黑白双方轮流落子，先连成五子（横、竖、斜）者获胜。本局为自由规则，不限禁手。";
    }
    Game.thinking = false;
    // 隐藏取消按钮
    var cancelBtn = $("btnCancelAI");
    if(cancelBtn) cancelBtn.hidden = true;
    Game._aiAbort = null;
    renderGameUI();
    renderGameCanvas();
    doWinFlow();
  }, 260);
}

/* 提示：玩家回合请求本地 AI 最佳手，标记建议点（不自动落子，可用性见 play_ui renderGameUI） */
async function hintMove(){
  if(Game.mode !== "ai"){ toast("双人模式没有提示"); return; }
  if(!Game.started || Game.over || Game.thinking){ toast("对局未开始或已结束"); return; }
  if(Game.turn !== Game.playerColor){ toast("AI 思考中，稍后再试"); return; }
  const btn = $("btnHint"); if(btn) btn.disabled = true;
  toast("AI 思考建议中…");
  try{
    const res = await callAI("move", {
      board: Game.board, me: Game.turn,
      diff: (Game.difficulty === "dsp" || Game.difficulty === "ultra") ? "hard" : Game.difficulty,
      history: Game.history.slice(),
      forbid: Game.forbid ? 1 : 0,
    });
    if(res.ok && res.move){
      Game._hint = res.move;
      toast("AI 建议落子：" + LABELS[res.move.c] + (15 - res.move.r));
      renderGameCanvas();
    }else{
      toast("本地 AI 不可用，无法提示");
    }
  }catch(e){ toast("提示失败"); }
  const btn2 = $("btnHint"); if(btn2) btn2.disabled = false;
}

/* 悔棋 */
function undo(){
  if(Game.over || Game.thinking) return;
  if(!Game.history.length) { toast("还没有落子"); return; }
  if(Game.mode === "ai"){
    // 撤回玩家与 AI 各一手；若 AI 先手则撤回 AI 与玩家
    for(let i=0;i<2 && Game.history.length;i++){
      const mv = Game.history.pop();
      Game.board[mv.r][mv.c] = EMPTY;
    }
    Game.turn = Game.playerColor;
  }else{
    const mv = Game.history.pop();
    Game.board[mv.r][mv.c] = EMPTY;
    Game.turn = mv.color;
  }
  Game.lastMove = Game.history.length ? Game.history[Game.history.length-1] : null;
  Game._hint = null;                   // 悔棋后清除 AI 提示
  Game.win = null;
  Game.over = false;
  hideOverlay();
  renderGameUI();
  renderGameCanvas();
}

/* 取消 AI 思考：中断当前请求，使用本地算法兜底 */
(function(){
  var btn = document.getElementById("btnCancelAI");
  if(!btn) return;
  btn.addEventListener("click", function(){
    if(Game._aiAbort){
      Game._aiAbort.abort();
      toast("已取消 AI 思考，使用本地算法兜底");
    }
    var cancelBtn = $("btnCancelAI");
    if(cancelBtn) cancelBtn.hidden = true;
  });
})();
