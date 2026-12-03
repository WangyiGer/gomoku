/* ================================================================
   features/editor：局面编辑器（研究室）
   ----------------------------------------------------------------
   自由摆出任意 15×15 局面：切换 黑 / 白 / 橡皮 摆子，黑白交替落子。
   · 自动判胜负：落子 / 悔摆 / 清空 / 切换规则后全盘扫描五连（rules.checkWinAt），
     命中即高亮连线并提示，无「手动判胜负」按钮。
   · 黑棋禁手点统计（rules.isForbidden，仅在禁手规则下显示）。
   · 渲染完全复用 ui/board_render.renderCanvas（winLine=五连），不另写绘制。
   研究室只做个人复盘摆子空间，不含对弈、AI 难度、局面码 / 棋谱导入导出。
   （求最佳着 labBestMove、续弈 labContinue、纯局面码 encode/decode、game.js _parseSGF
     等底层能力暂保留在文件中，但研究室已无对应按钮入口。）
   ================================================================ */
var Editor = {
  board: null,
  turn: BLACK,            // 下一手颜色（摆黑子后自动轮到白）
  forbid: false,
  tool: 1,                // 工具：1=落子（按 turn 黑白自动交替） / 0=橡皮
  stack: [],              // 摆子操作栈 {r,c,color,removed}，供悔摆
  last: null,
  best: null,             // 求最佳着点（renderCanvas 的 hint）
  judge: null,            // 判胜结果 {color,line}
  diff: "hard",           // 求最佳 / 续弈所用 AI 难度
  _mode: "ai",            // 续弈模式 ai | pvp
  _side: BLACK,           // 续弈时玩家执子
  _drillId: null,         // P2 复盘练习：当前 SRS 卡片 id
  _drillAnswer: null,     // 本题推荐落点 {r,c}
  _drillLabel: "",
  bound: false
};
function labNewBoard(){ Editor.board = newBoard(); }
labNewBoard();

/* ---------- 自定义残局题持久化（puzzle.js visiblePuzzles 运行时合并） ---------- */
function _loadCustomPuzzles(){
  try{
    var a = JSON.parse(localStorage.getItem("gomoku_custom_puzzles") || "[]");
    return Array.isArray(a) ? a : [];
  }catch(e){ return []; }
}

/* ---------- FEN 风格局面码（描述任意静态局面；x=黑 o=白，数字=连续空位，后缀 手别/禁手） ---------- */
function encodePosition(board, turn, forbid){
  var rows = [];
  for(var r = 0; r < SIZE; r++){
    var line = "", empty = 0;
    for(var c = 0; c < SIZE; c++){
      var v = board[r][c];
      if(!v){ empty++; }
      else { if(empty){ line += empty; empty = 0; } line += (v === BLACK ? "x" : "o"); }
    }
    if(empty) line += empty;
    rows.push(line);
  }
  var s = rows.join("/") + (turn === WHITE ? " o" : " x");
  if(forbid) s += " f";
  return s;
}
function decodePosition(str){
  if(!str) throw new Error("局面码为空");
  var parts = str.trim().split(/\s+/);
  var body = parts[0];
  var turn = BLACK, forbid = false;
  for(var i = 1; i < parts.length; i++){
    if(parts[i] === "o") turn = WHITE;
    else if(parts[i] === "x") turn = BLACK;
    else if(parts[i] === "f") forbid = true;
  }
  var rowStrs = body.split("/");
  if(rowStrs.length !== SIZE) throw new Error("应有 " + SIZE + " 行，实际 " + rowStrs.length + " 行");
  var board = newBoard();
  for(var r = 0; r < SIZE; r++){
    var toks = rowStrs[r].match(/\d+|[xo]/g);
    if(!toks) throw new Error("第 " + (r + 1) + " 行无法解析");
    var c = 0;
    for(var k = 0; k < toks.length; k++){
      var tk = toks[k];
      if(/^\d+$/.test(tk)){ c += parseInt(tk, 10); }
      else{
        if(c >= SIZE) throw new Error("第 " + (r + 1) + " 行超过 " + SIZE + " 列");
        board[r][c] = tk === "x" ? BLACK : WHITE; c++;
      }
    }
    if(c !== SIZE) throw new Error("第 " + (r + 1) + " 行应为 " + SIZE + " 列，实际 " + c + " 列");
  }
  return { board: board, turn: turn, forbid: forbid };
}

/* ---------- 视图挂载（幂等）与渲染 ---------- */
function renderLab(){
  if(!$("labCanvas")) return;
  if(!Editor.board) labNewBoard();
  if(!Editor.bound) labBind();
  labAutoJudge();   // 进入研究视图时按当前局面自动识别一次五连
}
function labRender(){
  var cv = $("labCanvas"); if(!cv || !Editor.board) return;
  renderCanvas(cv, Editor.board, {
    lastMove: Editor.last,
    lastColor: Editor.last ? (Editor.board[Editor.last.r][Editor.last.c] === BLACK ? UIC.gold : UIC.cyan) : null,
    winLine: Editor.judge && Editor.judge.line ? Editor.judge.line : null,
    winColor: Editor.judge && Editor.judge.color === BLACK ? UIC.gold : UIC.cyan,
    hint: Editor.best ? Editor.best : null
  });
}
function labCoord(r, c){ return LABELS[c] + (SIZE - r); }
function labCount(){
  var nb = 0, nw = 0;
  for(var r = 0; r < SIZE; r++) for(var c = 0; c < SIZE; c++){
    if(Editor.board[r][c] === BLACK) nb++;
    else if(Editor.board[r][c] === WHITE) nw++;
  }
  return { nb: nb, nw: nw };
}
function labRefreshInfo(msg){
  var el = $("labInfo"); if(!el) return;
  var cnt = labCount();
  var base = "黑子 " + cnt.nb + " · 白子 " + cnt.nw + " · 下一手：" + (Editor.turn === BLACK ? "黑" : "白")
           + (Editor.forbid ? " · 禁手" : " · 自由规则");
  el.textContent = msg ? (base + "　｜　" + msg) : base;
}

/* ---------- 摆子 / 橡皮 / 悔摆 / 清空 ---------- */
function onLabClick(ev){
  var cv = $("labCanvas"), rect = cv.getBoundingClientRect();
  var x = ev.clientX - rect.left, y = ev.clientY - rect.top, W = rect.width;
  var bm = boardMetrics(W), c = Math.round((x - bm.pad) / bm.cell), r = Math.round((y - bm.pad) / bm.cell);
  if(!inBoard(r, c)) return;
  var cur = Editor.board[r][c];
  if(Editor.tool === 0){                  // 橡皮
    if(!cur) return;
    Editor.board[r][c] = EMPTY;
    Editor.stack.push({ r:r, c:c, color:cur, removed:true });
    Editor.turn = cur;                    // 删掉谁的子，就轮到谁重下
  }else{
    if(cur) return;
    var col = Editor.turn;             // 落子模式：按当前手别放子，随后黑白自动交替
    /* 禁手规则：黑棋三三 / 四四 / 长连点拦截——不落子、不换手，并提示禁手类型 */
    if(col === BLACK && Editor.forbid){
      var kind = forbiddenKind(Editor.board, r, c);  // 临时放子判定后自动还原
      if(kind){
        labRefreshInfo("黑棋「" + kind + "」属禁手点，禁手规则下不可落子，请另选合法点");
        toast("黑棋" + kind + "禁手，该点不能落子");
        return;
      }
    }
    Editor.board[r][c] = col;
    Editor.stack.push({ r:r, c:c, color:col, removed:false });
    Editor.turn = oppOf(col);
    /* P2 复盘练习：落点命中推荐点即算答对，推进 SRS（同一题只记一次） */
    if(Editor._drillId && Editor._drillAnswer &&
       r === Editor._drillAnswer.r && c === Editor._drillAnswer.c){
      var rec = (typeof srsReview === "function")
        ? srsReview(Editor._drillId, true, { kind:"drill", label:Editor._drillLabel }) : null;
      toast("答对了！复盘练习已记录" + (rec ? "，下次复习 " + new Date(rec.due).toLocaleDateString() : ""));
      Editor._drillId = null; Editor._drillAnswer = null;
    } else if(Editor._drillId){
      toast("不是本题推荐点；可「悔摆」后重试，或点「求最佳」对照");
    }
  }
  Editor.last = { r:r, c:c }; Editor.best = null;
  labAutoJudge();
}
function labUndo(){
  var op = Editor.stack.pop();
  if(!op){ toast("没有可撤销的摆子"); return; }
  if(op.removed){ Editor.board[op.r][op.c] = op.color; Editor.turn = op.color; }
  else { Editor.board[op.r][op.c] = EMPTY; Editor.turn = op.color; }
  var last = null;
  for(var i = Editor.stack.length - 1; i >= 0; i--){
    var o = Editor.stack[i];
    if(!o.removed){ last = { r:o.r, c:o.c }; break; }
  }
  Editor.last = last; Editor.best = null;
  labAutoJudge("已悔摆");
}
function labClear(){
  labNewBoard(); Editor.stack = []; Editor.turn = BLACK;
  Editor.last = null; Editor.best = null;
  Editor._drillId = null; Editor._drillAnswer = null; Editor._drillLabel = "";
  labAutoJudge("已清空");
}

/* ---------- 求最佳着 ---------- */
function labHistory(){
  return Editor.stack.filter(function(o){ return !o.removed; })
    .map(function(o){ return { r:o.r, c:o.c, color:o.color }; });
}
function labBestMove(){
  if(hasWin(Editor.board)){ toast("当前局面已有五连，无需再算"); return; }
  var me = Editor.turn;
  Editor.best = null; Editor.judge = null; labRender();
  labRefreshInfo("AI 计算最佳着中…");
  var boardCopy = Editor.board.map(function(row){ return row.slice(); });
  callAI("move", {
    board: boardCopy, me: me, diff: Editor.diff,
    history: labHistory(), forbid: Editor.forbid ? 1 : 0
  }, { timeout: 8000 }).then(function(res){
    if(res.ok && res.move && inBoard(res.move.r, res.move.c) && !Editor.board[res.move.r][res.move.c]){
      Editor.best = { r:res.move.r, c:res.move.c };
      var pct = (res.prob !== null && res.prob !== undefined) ? ("，黑方胜率约 " + Math.round(res.prob * 100) + "%") : "";
      labRender();
      labRefreshInfo("推荐 " + (me === BLACK ? "黑" : "白") + " 落 " + labCoord(res.move.r, res.move.c) + pct);
    }else{
      labRefreshInfo("本地 AI 暂不可用，请稍后再试");
      toast("本地 AI 暂不可用");
    }
  }).catch(function(){ labRefreshInfo("求最佳着失败"); });
}

/* ---------- 自动判胜（研究室只做复盘识别：当前规则下五连即胜，无需手动按钮） ---------- */
function labDetectWin(){
  for(var r = 0; r < SIZE; r++){
    for(var c = 0; c < SIZE; c++){
      var color = Editor.board[r][c];
      if(!color) continue;
      if(color === WHITE || !Editor.forbid){
        var w = checkWinAt(Editor.board, r, c);   // 白棋 / 自由规则：≥5 即胜（白不受禁手限制）
        if(w) return w;
      }else{
        var line5 = labExactFive(r, c);           // 禁手规则黑棋：仅恰好五连胜，长连属禁手不算
        if(line5) return { color:BLACK, line:line5 };
      }
    }
  }
  return null;
}
/* 禁手规则下黑棋：某方向连续黑子恰好为 5 才返回这 5 点；长连(≥6)返回 null */
function labExactFive(r, c){
  for(var d = 0; d < DIRS.length; d++){
    var dr = DIRS[d][0], dc = DIRS[d][1], cnt = 1, line = [[r,c]];
    var rr = r + dr, cc = c + dc;
    while(inBoard(rr,cc) && Editor.board[rr][cc] === BLACK){ cnt++; line.push([rr,cc]); rr += dr; cc += dc; }
    rr = r - dr; cc = c - dc;
    while(inBoard(rr,cc) && Editor.board[rr][cc] === BLACK){ cnt++; line.unshift([rr,cc]); rr -= dr; cc -= dc; }
    if(cnt === 5) return line;
  }
  return null;
}
/* 禁手规则下扫描是否已存在黑棋长连（多为无禁手摆好后切换规则所致）；
   返回最长连子数，无则 0。用于在信息栏提示这是禁手局面、不判胜。 */
function labExistingLong(){
  var best = 0;
  for(var r = 0; r < SIZE; r++) for(var c = 0; c < SIZE; c++){
    if(Editor.board[r][c] !== BLACK) continue;
    for(var d = 0; d < DIRS.length; d++){
      var dr = DIRS[d][0], dc = DIRS[d][1], cnt = 1;
      var rr = r + dr, cc = c + dc;
      while(inBoard(rr,cc) && Editor.board[rr][cc] === BLACK){ cnt++; rr += dr; cc += dc; }
      rr = r - dr; cc = c - dc;
      while(inBoard(rr,cc) && Editor.board[rr][cc] === BLACK){ cnt++; rr -= dr; cc -= dc; }
      if(cnt >= 6 && cnt > best) best = cnt;
    }
  }
  return best;
}
/* 每次摆子 / 悔摆 / 清空 / 载入 / 切换规则后调用：有五连则高亮获胜一线并提示；
   禁手规则下若已存在黑长连（非法历史局面）则提示、不判胜；否则安静刷新 */
function labAutoJudge(extraMsg){
  var found = labDetectWin();
  Editor.judge = found; Editor.best = null;
  labRender();
  if(found){
    labRefreshInfo((found.color === BLACK ? "黑方" : "白方") + " 已成五连，"
      + labCoord(found.line[0][0], found.line[0][1]) + " 一线获胜");
    return;
  }
  var note = extraMsg || null;
  if(Editor.forbid){
    var longN = labExistingLong();
    if(longN) note = "当前局面黑棋已有 " + longN + " 连长连，禁手规则下属禁手、不判胜"
                  + (note ? "　｜　" + note : "");
  }
  labRefreshInfo(note);
}

/* ---------- 从此局面续弈 ---------- */
function labContinue(){
  var cnt = labCount();
  var mode = Editor._mode === "pvp" ? "pvp" : "ai";
  var side = Editor._side === WHITE ? WHITE : BLACK;
  var diff = Editor.diff || "easy";
  /* 空盘等价于新开一局：人机玩家执白时由 AI 执黑自动下第一手，其余由玩家（或黑方）先手 */
  if(cnt.nb + cnt.nw === 0){
    loadPosition({
      board: null, history: [], turn: BLACK,
      mode: mode, playerColor: side, difficulty: diff, forbid: Editor.forbid
    });
    if(typeof showView === "function") showView("game");
    return;
  }
  if(hasWin(Editor.board)){ toast("该局面已有五连，无法续弈"); return; }
  var legal = (cnt.nb === cnt.nw && Editor.turn === BLACK)
           || (cnt.nb === cnt.nw + 1 && Editor.turn === WHITE);
  if(!legal && !confirm("当前棋子数与手别不一致（黑 " + cnt.nb + " / 白 " + cnt.nw + "），仍要从此局面续弈吗？")) return;
  loadPosition({
    board: Editor.board,
    history: labHistory(),
    turn: Editor.turn,
    mode: mode,
    playerColor: side,
    difficulty: diff,
    forbid: Editor.forbid
  });
  if(typeof showView === "function") showView("game");
}

/* 局面码 / SGF 导入导出、存为残局题的「界面入口」已随研究室精简移除
   （研究室只保留个人复盘摆子空间）。为不破坏既有能力，本文件上方仍保留纯局面
   编解码工具 encodePosition / decodePosition；game.js 的 _parseSGF 仍可解析 SGF 文本，
   将来若恢复棋谱互通可直接复用，无需重写。 */

/* ---------- P2 复盘练习：从复盘/报告载入「犯错前」局面 ---------- */
function labLoadFromReview(history, turn, opts){
  opts = opts || {};
  history = Array.isArray(history) ? history : [];
  Editor.board = newBoard();
  history.forEach(function(m){ if(inBoard(m.r, m.c)) Editor.board[m.r][m.c] = m.color; });
  Editor.stack = history.map(function(m){ return { r:m.r, c:m.c, color:m.color, removed:false }; });
  Editor.turn = turn === WHITE ? WHITE : BLACK;
  var last = history.length ? history[history.length - 1] : null;
  Editor.last = last ? { r:last.r, c:last.c } : null;
  Editor.best = null; Editor.judge = null;
  Editor._drillId = opts.drillId || null;
  Editor._drillAnswer = opts.answer ? { r:opts.answer.r, c:opts.answer.c } : null;
  Editor._drillLabel = opts.drillLabel || "";
  if(opts.diff) Editor.diff = opts.diff;
  if(opts.forbid !== undefined) Editor.forbid = !!opts.forbid;
  if(typeof labSyncSegs === "function") labSyncSegs();
  if(typeof showView === "function") showView("lab");
  labAutoJudge();
  labRefreshInfo(opts.note || "从复盘载入的练习局面");
}

/* 报告页「复盘练习」入口：按 SRS 记录重放一题 */
function startSrsDrill(rec){
  if(!rec || !rec.data) return;
  var d = rec.data;
  labLoadFromReview(d.history || [], d.turn, {
    diff: d.diff, forbid: !!d.forbid,
    note: "复盘练习 · " + (rec.label || "第 " + (d.n || 0) + " 手") +
          "：在棋盘上找出更好的点（点「求最佳」可对照）",
    drillId: rec.id, drillLabel: rec.label || "", answer: d.answer
  });
}

/* ---------- 分段控件 ---------- */
function labSyncSegs(){
  _labSegSet("labToolSeg", "tool", Editor.tool);
  _labSegSet("labForbidSeg", "forbid", Editor.forbid ? 1 : 0);
}
function _labSegSet(id, key, val){
  var box = $(id); if(!box) return;
  box.querySelectorAll(".seg-item").forEach(function(x){
    x.classList.toggle("active", String(x.dataset[key]) === String(val));
  });
}
function labBind(){
  if(Editor.bound) return; Editor.bound = true;
  var cv = $("labCanvas"), wrap = $("labBoardWrap");
  cv.addEventListener("click", onLabClick);
  bindResize(cv, wrap, labRender);

  $("labToolSeg").addEventListener("click", function(e){
    var b = e.target.closest(".seg-item"); if(!b) return;
    Editor.tool = parseInt(b.dataset.tool, 10); _labSegSet("labToolSeg", "tool", Editor.tool);
  });
  $("labForbidSeg").addEventListener("click", function(e){
    var b = e.target.closest(".seg-item"); if(!b) return;
    Editor.forbid = b.dataset.forbid === "1"; _labSegSet("labForbidSeg", "forbid", Editor.forbid ? 1 : 0);
    Editor.best = null;
    labAutoJudge();   // 切换规则后按新规则重新识别五连
  });

  $("labUndo").addEventListener("click", labUndo);
  $("labClear").addEventListener("click", labClear);

  labSyncSegs();
}
