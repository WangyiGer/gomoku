/* ================================================================
   对局状态与流程
   ================================================================ */
const Game = {
  board: newBoard(),
  turn: BLACK,
  mode: "ai",
  playerColor: BLACK,
  difficulty: "easy",
  history: [],
  lastMove: null,
  win: null,
  over: false,
  thinking: false,
  started: false,
  _engName: "rapfi",
  _aiProb: null,
  _session: 0,
  _probTrace: [],
  forbid: false,
};

function newBoard(){
  return Array.from({length:SIZE}, () => new Array(SIZE).fill(EMPTY));
}
function resetGame(){
  Game.board = newBoard();
  Game._session = (Game._session || 0) + 1;
  Game.turn = BLACK;
  Game.history = [];
  Game.lastMove = null;
  Game.win = null;
  Game.over = false;
  Game.thinking = false;
  Game.started = false;
  Game._opening = null;
  Game._reviewType = null;
  Game._reviewSub = "";
  Game._probTrace = [];
  clearTimeout(endGame._t);
  hideOverlay();
  $("reviewOverlay").classList.remove("on");
  const _sb = $("btnStartGame");
  if(_sb){ _sb.textContent = "开始对局"; _sb.disabled = false; }
  $("gameHint").textContent = "请先点击「开始对局」再落子。";
  renderGameUI();
  renderGameCanvas();
}
function isPlayerTurn(){
  if(Game.mode === "pvp") return !Game.over && !Game.thinking;
  return Game.turn === Game.playerColor && !Game.over && !Game.thinking;
}

function placeStone(r, c, color){
  if(!Game.started){ toast("请先点击「开始对局」再落子"); return; }
  Game.board[r][c] = color;
  Game.history.push({r, c, color});
  Game.lastMove = {r, c};
  playStoneSound();
  const w = checkWinAt(Game.board, r, c);
  if(w){ Game.win = w; Game.over = true; }
  else if(boardFull(Game.board)){ Game.over = true; Game.win = {color:0, line:null}; }
  else{ Game.turn = oppOf(color); }
}

function endGame(winner, sub){
  saveGameRecord(winner);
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
  Game._reviewType = Game.mode === "ai"
    ? (winner === Game.playerColor ? "win" : (winner === 0 ? "draw" : "lose"))
    : (winner === 0 ? "draw" : "win");
  Game._reviewSub = sub || "";
  clearTimeout(endGame._t);
  endGame._t = setTimeout(() => {
    if(Game.over && Game._reviewType) openReview(Game._reviewType, Game._reviewSub);
  }, 900);
}
function saveGameRecord(winner){
  try{
    if(!Game.history.length) return;
    let result;
    if(!Game.over) result = winner === 0 ? "draw" : (winner === Game.playerColor ? "win" : "lose");
    else result = Game.win ? (Game.win.color === Game.playerColor ? "win" : (Game.win.color === 0 ? "draw" : "lose")) : "draw";
    const rec = {
      id: "g" + Date.now(),
      ts: Date.now(),
      mode: Game.mode,
      difficulty: Game.mode === "ai" ? Game.difficulty : null,
      playerColor: Game.playerColor,
      result,
      winner: Game.win ? Game.win.color : (winner || 0),
      total: Game.history.length,
      forbid: Game.forbid ? 1 : 0,
      moves: Game.history.map(m => [m.r, m.c, m.color]),
      winProbs: (Game._probTrace || []).slice(),
    };
    let list = [];
    try{ list = JSON.parse(localStorage.getItem("gomoku_games") || "[]"); }catch(e){ list = []; }
    if(!Array.isArray(list)) list = [];
    list.push(rec);
    if(list.length > 100) list = list.slice(-100);
    localStorage.setItem("gomoku_games", JSON.stringify(list));
  }catch(e){}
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

function onBoardClick(ev){
  const canvas = $("gameCanvas");
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
  const W = rect.width;
  const pad = W*0.045;
  const cell = (W - pad*2)/(SIZE-1);
  const c = Math.round((x - pad)/cell);
  const r = Math.round((y - pad)/cell);
  if(Game.thinking){ WaitUI.handleBoardClick(r, c); return; }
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

let aiTimer = null;
async function scheduleAI(){
  if(Game.over || Game.mode!=="ai" || Game.turn===Game.playerColor) return;
  const session = Game._session;
  Game.thinking = true;
  renderGameUI();
  renderGameCanvas();
  clearTimeout(aiTimer);
  aiTimer = setTimeout(async () => {
    let move = null;
    if(Game.difficulty === "dsp"){
      $("gameHint").textContent = "DeepSeek 思考中（约 3-15 秒）…请稍候";
      move = await aiMoveDeepSeek();
      if(move){
        Game._llmFail = 0;
      }else{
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
      $("gameHint").textContent = (ENGINE_LABELS[Game._engName] || "离线引擎") + " 思考中…请稍候";
      move = await aiMoveEngine();
      if(!move){
        toast("离线引擎异常，本手使用本地 AI 兜底");
      }
    }else if(Game.difficulty === "ultra"){
      $("gameHint").textContent = "Rapfi 2025 冠军引擎全力推演中（不限时长，通常数十秒）…可在等待面板猜点";
      move = await aiMoveEngine(undefined, ULTRA_TIMEOUT_MS, { engine:"rapfi25", ultra:true });
      if(!move){
        toast("终极引擎异常，本手使用本地 AI 兜底");
      }
    }
    if(!move){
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
    if(session !== Game._session) return;
    if(Game.over){ Game.thinking = false; return; }
    placeStone(move.r, move.c, Game.turn);
    const _guessTxt = WaitUI.reveal(move.r, move.c);
    if(_guessTxt) toast(_guessTxt);
    if(move && move.think){
      $("gameHint").textContent = "AI 这手（" + LABELS[move.c] + (15 - move.r) + "）的思考：" + move.think;
    }else{
      $("gameHint").textContent = Game.difficulty === "dsp"
        ? "大师·大模型模式：请先启动本地代理服务（五子棋.bat）；未连接时本局自动兜底本地算法。"
        : "五子棋规则：黑白双方轮流落子，先连成五子（横、竖、斜）者获胜。本局为自由规则，不限禁手。";
    }
    Game.thinking = false;
    renderGameUI();
    renderGameCanvas();
    doWinFlow();
  }, 260);
}

function undo(){
  if(Game.over || Game.thinking) return;
  if(!Game.history.length) { toast("还没有落子"); return; }
  if(Game.mode === "ai"){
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
  Game.win = null;
  Game.over = false;
  hideOverlay();
  renderGameUI();
  renderGameCanvas();
}
