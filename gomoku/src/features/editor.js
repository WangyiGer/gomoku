/* ================================================================
   features/editor：局面编辑器（研究室）
   ----------------------------------------------------------------
   自由摆出任意 15×15 局面：切换 黑 / 白 / 橡皮 摆子，
   · 求 AI 最佳着（Worker move，ghost 标记 + 胜率）
   · 判胜负 / 黑棋禁手点（rules.checkWinAt / isForbidden）
   · 从此局面让 AI 或双人续弈（统一走 game.js 的 loadPosition）
   · FEN 风格局面码、标准 SGF 的导入导出（SGF 解析复用修好的 _parseSGF）
   · 存为自定义残局题（gomoku_custom_puzzles，残局视图运行时合并）
   渲染完全复用 ui/board_render.renderCanvas（hint=最佳点，winLine=五连），不另写绘制。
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
function _saveCustomPuzzles(list){
  try{ localStorage.setItem("gomoku_custom_puzzles", JSON.stringify(list)); }catch(e){}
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
  labRender();
  labRefreshInfo();
}
function labRender(){
  var cv = $("labCanvas"); if(!cv || !Editor.board) return;
  renderCanvas(cv, Editor.board, {
    lastMove: Editor.last,
    lastColor: Editor.last ? (Editor.board[Editor.last.r][Editor.last.c] === BLACK ? "#f0c060" : "#e0b060") : null,
    winLine: Editor.judge && Editor.judge.line ? Editor.judge.line : null,
    winColor: Editor.judge && Editor.judge.color === BLACK ? "#c98a2e" : "#c0392b",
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
    Editor.board[r][c] = col;
    Editor.stack.push({ r:r, c:c, color:col, removed:false });
    Editor.turn = oppOf(col);
  }
  Editor.last = { r:r, c:c }; Editor.best = null; Editor.judge = null;
  labRender(); labRefreshInfo();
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
  Editor.last = last; Editor.best = null; Editor.judge = null;
  labRender(); labRefreshInfo("已悔摆");
}
function labClear(){
  labNewBoard(); Editor.stack = []; Editor.turn = BLACK;
  Editor.last = null; Editor.best = null; Editor.judge = null;
  labRender(); labRefreshInfo("已清空");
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

/* ---------- 判胜负 / 禁手点 ---------- */
function labJudge(){
  var found = null;
  for(var r = 0; r < SIZE && !found; r++){
    for(var c = 0; c < SIZE; c++){
      if(Editor.board[r][c]){
        var w = checkWinAt(Editor.board, r, c);
        if(w){ found = w; break; }
      }
    }
  }
  Editor.judge = found; Editor.best = null; labRender();
  if(found){
    labRefreshInfo((found.color === BLACK ? "黑方" : "白方") + " 已成五连，"
      + labCoord(found.line[0][0], found.line[0][1]) + " 一线获胜");
    return;
  }
  var msg = "未分胜负";
  if(Editor.forbid && Editor.turn === BLACK){
    var n = 0;
    for(var rr = 0; rr < SIZE; rr++) for(var cc = 0; cc < SIZE; cc++){
      if(!Editor.board[rr][cc] && isForbidden(Editor.board, rr, cc)) n++;
    }
    msg += "；黑方当前有 " + n + " 个禁手点";
  }
  labRefreshInfo(msg);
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

/* ---------- FEN 复制 / 载入 ---------- */
function labCopyFEN(){
  var s = encodePosition(Editor.board, Editor.turn, Editor.forbid);
  var box = $("labCode"); if(box) box.value = s;
  try{
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(s); toast("局面码已复制"); return;
    }
  }catch(e){}
  toast("局面码已生成，可在文本框手动复制");
}
function labLoadFEN(){
  var box = $("labCode"); if(!box) return;
  try{
    var dec = decodePosition(box.value);
    Editor.board = dec.board; Editor.turn = dec.turn; Editor.forbid = dec.forbid;
    Editor.stack = [];   // 粘贴的静态局面无法还原摆子顺序，重建操作栈
    for(var r = 0; r < SIZE; r++) for(var c = 0; c < SIZE; c++){
      if(Editor.board[r][c]) Editor.stack.push({ r:r, c:c, color:Editor.board[r][c], removed:false });
    }
    Editor.last = null; Editor.best = null; Editor.judge = null;
    labSyncSegs(); labRender(); labRefreshInfo("已载入局面码");
  }catch(e){ toast("局面码解析失败：" + (e.message || e)); }
}

/* ---------- SGF 导出 / 导入 ---------- */
function labBuildSGFText(){
  var cols = "abcdefghijklmno";
  var s = "(;GM[4]FF[4]CA[UTF-8]SZ[15]" + (Editor.forbid ? "RU[Renju]" : "RU[Gomoku]") + "\n";
  labHistory().forEach(function(m){
    s += ";" + (m.color === BLACK ? "B" : "W") + "[" + cols[m.c] + cols[m.r] + "]";
  });
  return s + ")";
}
function labExportSGF(){
  if(!labHistory().length){ toast("棋盘为空"); return; }
  var text = labBuildSGFText();
  var box = $("labCode"); if(box) box.value = text;
  try{
    var blob = new Blob([text], { type: "application/x-sgf;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "gomoku-position.sgf";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 3000);
  }catch(e){}
  toast("已导出 SGF，同时写入文本框");
}
function labLoadMoves(moves, forbid){
  var b = newBoard(), stack = [];
  moves.forEach(function(m){
    if(inBoard(m.r, m.c) && !b[m.r][m.c]){
      b[m.r][m.c] = m.color;
      stack.push({ r:m.r, c:m.c, color:m.color, removed:false });
    }
  });
  Editor.board = b; Editor.stack = stack; Editor.forbid = !!forbid;
  var last = moves.length ? moves[moves.length - 1] : null;
  Editor.last = last ? { r:last.r, c:last.c } : null;
  Editor.turn = last ? oppOf(last.color) : BLACK;
  Editor.best = null; Editor.judge = null;
  labSyncSegs(); labRender(); labRefreshInfo("已导入棋谱 " + moves.length + " 手");
}
function labImportSGF(){
  var inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".sgf,.txt";
  inp.addEventListener("change", function(e){
    var f = e.target.files[0]; if(!f) return;
    var rd = new FileReader();
    rd.onload = function(ev){
      var rec = _parseSGF(ev.target.result);
      if(!rec || !rec.moves.length){ toast("SGF 解析失败或不含着法"); return; }
      labLoadMoves(rec.moves, rec.forbid);
    };
    rd.readAsText(f);
  });
  inp.click();
}

/* ---------- 存为自定义残局题 ---------- */
function labSavePuzzle(){
  if(!Editor.best){ toast("请先点「求最佳着」确定本题关键手，再存为残局题"); return; }
  var title = ($("labPzTitle") && $("labPzTitle").value.trim())
           || ("自定义残局 " + new Date().toLocaleString());
  var tier = parseInt(($("labPzTier") && $("labPzTier").value) || "5", 10);
  var stones = [];
  for(var r = 0; r < SIZE; r++) for(var c = 0; c < SIZE; c++){
    if(Editor.board[r][c]) stones.push([r, c, Editor.board[r][c]]);
  }
  var p = {
    id: "cus-" + Date.now(), title: title, diff: tier, cat: "自定义",
    turn: Editor.turn, kill: 1, moves: stones.length, need: null,
    stones: stones, solPts: [[Editor.best.r, Editor.best.c]],
    desc: "研究室保存的自定义局面", from: "editor"
  };
  var list = _loadCustomPuzzles(); list.push(p); _saveCustomPuzzles(list);
  toast("已存为残局题（" + tier + " 等），可在残局视图对应难度找到");
}

/* ---------- 分段控件 ---------- */
function labSyncSegs(){
  _labSegSet("labToolSeg", "tool", Editor.tool);
  _labSegSet("labForbidSeg", "forbid", Editor.forbid ? 1 : 0);
  _labSegSet("labModeSeg", "lmode", Editor._mode || "ai");
  _labSegSet("labSideSeg", "lside", Editor._side || BLACK);
  _labSegSet("labDiffSeg", "ldiff", Editor.diff);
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
    Editor.best = null; Editor.judge = null; labRender(); labRefreshInfo();
  });
  $("labModeSeg").addEventListener("click", function(e){
    var b = e.target.closest(".seg-item"); if(!b) return;
    Editor._mode = b.dataset.lmode; _labSegSet("labModeSeg", "lmode", Editor._mode);
    var sideBox = $("labSideSeg"), sideLabel = $("labSideLabel");
    if(sideBox) sideBox.style.display = (Editor._mode === "pvp") ? "none" : "";
    if(sideLabel) sideLabel.style.display = (Editor._mode === "pvp") ? "none" : "";
  });
  $("labSideSeg").addEventListener("click", function(e){
    var b = e.target.closest(".seg-item"); if(!b) return;
    Editor._side = parseInt(b.dataset.lside, 10); _labSegSet("labSideSeg", "lside", Editor._side);
  });
  $("labDiffSeg").addEventListener("click", function(e){
    var b = e.target.closest(".seg-item"); if(!b) return;
    Editor.diff = b.dataset.ldiff; _labSegSet("labDiffSeg", "ldiff", Editor.diff);
  });

  $("labBest").addEventListener("click", labBestMove);
  $("labJudge").addEventListener("click", labJudge);
  $("labContinue").addEventListener("click", labContinue);
  $("labUndo").addEventListener("click", labUndo);
  $("labClear").addEventListener("click", labClear);
  $("labFenCopy").addEventListener("click", labCopyFEN);
  $("labFenLoad").addEventListener("click", labLoadFEN);
  $("labSgfExport").addEventListener("click", labExportSGF);
  $("labSgfImport").addEventListener("click", labImportSGF);
  $("labPzSave").addEventListener("click", labSavePuzzle);

  Editor._mode = "ai"; Editor._side = BLACK;
  labSyncSegs();
}
