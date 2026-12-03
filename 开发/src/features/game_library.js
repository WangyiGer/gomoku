/* ================================================================
   game_library.js — 我的棋谱库 + 逐手回放（报告页）
   数据源：localStorage["gomoku_games"]，最多 100 局（saveGameRecord 写入）
   能力：胜负/难度/执色筛选、逐手/拖动回放、收藏、SGF 导出、
         批量删除、载入对局页复盘
   ================================================================ */
var GameLib = {
  games: [],
  selectedId: null,
  step: 0,
  filter: "all",
  diffFilter: "all",
  colorFilter: "all",
  manage: false,
  checked: {},
  timer: null,
  bound: false,
  resizeBound: false
};

function glEsc(s){
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function glDate(ts){
  var d = new Date(ts);
  if(isNaN(d.getTime())) return "—";
  function p(n){ return (n < 10 ? "0" : "") + n; }
  return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

function glResultLabel(r){
  return r === "win" ? "胜" : (r === "lose" ? "负" : (r === "draw" ? "和" : "—"));
}

function glDiffLabel(rec){
  if(!rec || !rec.mode || rec.mode === "pvp") return "双人";
  var d = rec.difficulty;
  if(typeof DIFF_CFG !== "undefined" && d && DIFF_CFG[d]) return DIFF_CFG[d].label;
  return d ? String(d) : "人机";
}

function glFilterGames(games, filter, diff, color){
  if(!Array.isArray(games)) return [];
  diff = diff || "all";
  color = color || "all";
  return games.filter(function(g){
    if(!g) return false;
    if((filter === "win" || filter === "lose" || filter === "draw") && g.result !== filter) return false;
    if(diff !== "all"){
      if(diff === "pvp"){
        if(g.mode !== "pvp") return false;
      }else if(g.mode === "pvp" || g.difficulty !== diff) return false;
    }
    if(color !== "all" && String(g.playerColor) !== String(color)) return false;
    return true;
  });
}

function glColorLabel(rec){
  if(!rec) return "—";
  return rec.playerColor === 2 ? "执白" : "执黑";
}

function glRemoveGames(games, ids){
  if(!Array.isArray(games)) return [];
  var drop = {};
  (ids || []).forEach(function(id){ drop[String(id)] = true; });
  return games.filter(function(g){ return g && !drop[String(g.id)]; });
}

function glSgfEsc(s){
  return String(s === null || s === undefined ? "" : s)
    .replace(/\\/g, "\\\\").replace(/\]/g, "\\]");
}

function glSgfForGame(rec){
  if(!rec || !Array.isArray(rec.moves) || !rec.moves.length) return "";
  var winner = Number(rec.winner) || 0;
  var re = winner === 1 ? "B+" : (winner === 2 ? "W+" : (rec.result === "draw" ? "0" : "?"));
  var d = new Date(Number(rec.ts));
  function p(n){ return (n < 10 ? "0" : "") + n; }
  var dt = isNaN(d.getTime()) ? "" :
    d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  var pvp = rec.mode === "pvp";
  var pb = pvp ? "黑方" : (rec.playerColor === 2 ? "AI" : "玩家");
  var pw = pvp ? "白方" : (rec.playerColor === 2 ? "玩家" : "AI");
  var moves = rec.moves.map(function(m){
    if(!m || !inBoard(m[0], m[1])) return "";
    return ";" + (m[2] === WHITE ? "W" : "B") + "[" +
      String.fromCharCode(97 + m[1]) + String.fromCharCode(97 + m[0]) + "]";
  }).join("");
  return "(;GM[4]FF[4]CA[UTF-8]AP[Gomoku:2.0]SZ[15]" +
    "RU[" + (rec.forbid ? "Renju" : "Gomoku") + "]" +
    (dt ? "DT[" + dt + "]" : "") +
    "PB[" + glSgfEsc(pb) + "]PW[" + glSgfEsc(pw) + "]" +
    "RE[" + re + "]GN[" + glSgfEsc(glDate(rec.ts) + " " + glResultLabel(rec.result)) + "]" +
    "C[" + glSgfEsc(glDiffLabel(rec) + " · " + glColorLabel(rec) + " · " +
      (Number(rec.total) || rec.moves.length) + " 手 · " + (rec.forbid ? "禁手" : "自由")) + "]" +
    moves + ")";
}

function glSgfCollection(games){
  if(!Array.isArray(games)) return "";
  return games.map(glSgfForGame).filter(Boolean).join("\n");
}

function glVisibleGames(){
  return glFilterGames(GameLib.games, GameLib.filter, GameLib.diffFilter, GameLib.colorFilter);
}

function glFindGame(id){
  if(id === null || id === undefined) return null;
  for(var i = 0; i < GameLib.games.length; i++){
    if(String(GameLib.games[i].id) === String(id)) return GameLib.games[i];
  }
  return null;
}

/* 只重放前 n 手；越界/坏坐标忽略，不污染棋盘 */
function glBoardAt(moves, n){
  var b = Array.from({ length:SIZE }, function(){ return new Array(SIZE).fill(EMPTY); });
  if(!Array.isArray(moves)) return b;
  var max = Math.max(0, Math.min(Number(n) || 0, moves.length));
  for(var i = 0; i < max; i++){
    var m = moves[i];
    if(!m || !inBoard(m[0], m[1])) continue;
    b[m[0]][m[1]] = m[2];
  }
  return b;
}

function _glReadRaw(){
  try{
    var raw = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    return Array.isArray(raw) ? raw : [];
  }catch(e){ return []; }
}

function _glLoadGames(){
  var arr = _glReadRaw().filter(function(g){
    return g && Array.isArray(g.moves) && g.moves.length;
  });
  arr.sort(function(a, b){ return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
  GameLib.games = arr;
}

function _glItemHtml(g){
  var id = String(g.id);
  var active = id === String(GameLib.selectedId) ? " active" : "";
  var checked = GameLib.manage && GameLib.checked[id] ? " checked" : "";
  var total = Number(g.total) || (g.moves ? g.moves.length : 0);
  var side = g.mode === "pvp" ? "双人" : glColorLabel(g);
  var box = GameLib.manage ?
    '<input type="checkbox" class="gl-check" data-glid="' + glEsc(id) + '"' +
      (GameLib.checked[id] ? " checked" : "") +
      ' aria-label="选择 ' + glEsc(glDate(g.ts)) + ' 的对局">' : "";
  return '<div class="gl-item' + active + checked + '" data-glid="' + glEsc(id) + '">' +
    box +
    '<button type="button" class="gl-pick" data-glid="' + glEsc(id) + '">' +
      '<span class="gl-res ' + glEsc(g.result || "") + '">' + glResultLabel(g.result) + '</span>' +
      '<span class="gl-main"><b>' + glDate(g.ts) + '</b>' +
      '<em>' + glEsc(glDiffLabel(g)) + ' · ' + side + ' · ' + total + ' 手</em></span>' +
      (g.favorite ? '<span class="gl-star" aria-label="已收藏">★</span>' : '') +
    '</button>' +
  '</div>';
}

function _glMarkActive(){
  var items = document.querySelectorAll("#glList .gl-item");
  for(var i = 0; i < items.length; i++){
    items[i].classList.toggle("active", String(items[i].dataset.glid) === String(GameLib.selectedId));
  }
}

function _glRenderDetail(){
  var rec = glFindGame(GameLib.selectedId);
  var title = $("glTitle"), meta = $("glMeta"), stepEl = $("glStep");
  var scrub = $("glScrub"), fav = $("glFav"), review = $("glReview");
  if(!rec){
    if(title) title.textContent = "选择一局棋谱";
    if(meta) meta.textContent = "暂无记录";
    if(stepEl) stepEl.textContent = "0 / 0 手";
    if(scrub){ scrub.max = 0; scrub.value = 0; scrub.disabled = true; }
    if(fav){ fav.disabled = true; fav.textContent = "☆ 收藏"; }
    if(review) review.disabled = true;
    return;
  }
  var total = Number(rec.total) || rec.moves.length;
  GameLib.step = Math.max(0, Math.min(GameLib.step, total));
  if(title) title.textContent = glResultLabel(rec.result) + " · " + glDate(rec.ts);
  if(meta){
    meta.textContent = glDiffLabel(rec) + " · " + (rec.mode === "pvp" ? "双人" : (rec.playerColor === 2 ? "执白" : "执黑")) +
      " · " + total + " 手" + (rec.forbid ? " · 禁手" : " · 自由");
  }
  if(stepEl) stepEl.textContent = GameLib.step + " / " + total + " 手";
  if(scrub){ scrub.max = total; scrub.value = GameLib.step; scrub.disabled = false; }
  if(fav){ fav.disabled = false; fav.textContent = rec.favorite ? "★ 已收藏" : "☆ 收藏"; }
  if(review) review.disabled = false;
  if(GameLib.resizeBound) _glRenderBoard();
}

function _glRenderBoard(){
  var rec = glFindGame(GameLib.selectedId);
  var cv = $("glCanvas");
  if(!rec || !cv) return;
  var moves = rec.moves || [];
  var n = GameLib.step;
  var board = glBoardAt(moves, n);
  var last = n > 0 ? moves[n - 1] : null;
  var winLine = null;
  if(n === moves.length && rec.winner && last && inBoard(last[0], last[1])){
    var w = checkWinAt(board, last[0], last[1]);
    if(w && w.color === rec.winner) winLine = w.line;
  }
  renderCanvas(cv, board, {
    lastMove: last ? { r:last[0], c:last[1] } : null,
    lastColor: last ? (last[2] === WHITE ? UIC.cyan : UIC.gold) : null,
    winLine: winLine,
    winColor: UIC.red,
    labels: last ? [{ r:last[0], c:last[1], n:n }] : null
  });
}

function glStop(){
  if(GameLib.timer){ clearInterval(GameLib.timer); GameLib.timer = null; }
  var btn = $("glPlay");
  if(btn) btn.textContent = "▶ 播放";
}

function glSetStep(n){
  var rec = glFindGame(GameLib.selectedId);
  if(!rec) return;
  var total = Number(rec.total) || rec.moves.length;
  GameLib.step = Math.max(0, Math.min(Number(n) || 0, total));
  _glRenderDetail();
}

function glSelect(id){
  var rec = glFindGame(id);
  if(!rec) return;
  glStop();
  GameLib.selectedId = rec.id;
  GameLib.step = Number(rec.total) || rec.moves.length;
  _glMarkActive();
  _glRenderDetail();
}

function glPlay(){
  if(GameLib.timer){ glStop(); return; }
  var rec = glFindGame(GameLib.selectedId);
  if(!rec) return;
  var total = Number(rec.total) || rec.moves.length;
  if(total <= 0) return;
  if(GameLib.step >= total) GameLib.step = 0;
  var btn = $("glPlay");
  if(btn) btn.textContent = "⏸ 暂停";
  GameLib.timer = setInterval(function(){
    if(GameLib.step >= total){ glStop(); return; }
    GameLib.step++;
    _glRenderDetail();
  }, 420);
}

function glToggleFavorite(){
  var rec = glFindGame(GameLib.selectedId);
  if(!rec) return;
  var arr = [];
  try{ arr = JSON.parse(localStorage.getItem("gomoku_games") || "[]"); }catch(e){ arr = []; }
  if(!Array.isArray(arr)) arr = [];
  for(var i = 0; i < arr.length; i++){
    if(String(arr[i].id) === String(rec.id)){
      arr[i].favorite = !arr[i].favorite;
      rec.favorite = !!arr[i].favorite;
      break;
    }
  }
  try{ localStorage.setItem("gomoku_games", JSON.stringify(arr)); }catch(e){}
  _glRenderDetail();
  var listEl = $("glList");
  if(listEl) listEl.innerHTML = glVisibleGames().map(_glItemHtml).join("");
  _glSyncBatchUI();
}

function _glCheckedIds(){
  return Object.keys(GameLib.checked).filter(function(k){ return !!GameLib.checked[k]; });
}

function _glCheckedGames(){
  var ids = _glCheckedIds();
  if(!ids.length) return [];
  return GameLib.games.filter(function(g){ return ids.indexOf(String(g.id)) >= 0; });
}

function _glPruneChecked(list){
  var keep = {};
  (list || []).forEach(function(g){ keep[String(g.id)] = true; });
  Object.keys(GameLib.checked).forEach(function(k){
    if(!keep[k]) delete GameLib.checked[k];
  });
}

function _glSyncBatchUI(){
  var visible = glVisibleGames();
  var checked = _glCheckedIds();
  var count = $("glCount"), manage = $("glManage"), exportBtn = $("glExport");
  var bar = $("glBatchBar"), info = $("glBatchInfo"), selectAll = $("glSelectAll"), del = $("glDelete");
  if(count) count.textContent = "显示 " + visible.length + " / 共 " + GameLib.games.length + " 局";
  if(manage) manage.textContent = GameLib.manage ? "完成" : "管理";
  if(exportBtn) exportBtn.textContent = GameLib.manage ?
    (checked.length ? "导出所选" : "导出筛选") : "导出 SGF";
  if(bar) bar.hidden = !GameLib.manage;
  if(info) info.textContent = "已选 " + checked.length + " 局";
  if(del) del.disabled = checked.length === 0;
  if(selectAll){
    var all = visible.length > 0 && visible.every(function(g){ return !!GameLib.checked[String(g.id)]; });
    selectAll.textContent = all ? "取消全选" : "全选";
  }
}

function glToggleManage(){
  GameLib.manage = !GameLib.manage;
  if(!GameLib.manage) GameLib.checked = {};
  renderGameLibrary();
}

function glToggleCheck(id){
  var key = String(id);
  if(GameLib.checked[key]) delete GameLib.checked[key];
  else GameLib.checked[key] = true;
  var items = document.querySelectorAll("#glList .gl-item");
  for(var i = 0; i < items.length; i++){
    if(String(items[i].dataset.glid) !== key) continue;
    items[i].classList.toggle("checked", !!GameLib.checked[key]);
    var box = items[i].querySelector(".gl-check");
    if(box) box.checked = !!GameLib.checked[key];
    break;
  }
  _glSyncBatchUI();
}

function glSelectAll(){
  var list = glVisibleGames();
  var all = list.length > 0 && list.every(function(g){ return !!GameLib.checked[String(g.id)]; });
  for(var i = 0; i < list.length; i++){
    var key = String(list[i].id);
    if(all) delete GameLib.checked[key];
    else GameLib.checked[key] = true;
  }
  renderGameLibrary();
}

function _glDownload(filename, content, mime){
  var blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = filename || "gomoku.sgf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
}

function glExportSgf(){
  var checked = _glCheckedGames();
  var list = (GameLib.manage && checked.length) ? checked : glVisibleGames();
  if(!list.length){ toast("没有可导出的棋谱"); return; }
  var text = glSgfCollection(list);
  if(!text){ toast("棋谱内容为空，无法导出"); return; }
  var d = new Date();
  function p(n){ return (n < 10 ? "0" : "") + n; }
  var name = "gomoku_library_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
    "_" + list.length + "games.sgf";
  try{
    _glDownload(name, text, "application/x-go-sgf;charset=utf-8");
    toast("已导出 " + list.length + " 局 SGF");
  }catch(e){ toast("导出失败：" + (e.message || e)); }
}

function glDeleteChecked(){
  var ids = _glCheckedIds();
  if(!ids.length){ toast("请先选择要删除的棋谱"); return; }
  if(!window.confirm("删除已选 " + ids.length + " 局棋谱？此操作不可撤销。")) return;
  var raw = _glReadRaw();
  var next = glRemoveGames(raw, ids);
  var removed = raw.length - next.length;
  try{
    localStorage.setItem("gomoku_games", JSON.stringify(next));
  }catch(e){ toast("删除失败：" + (e.message || e)); return; }
  var selected = String(GameLib.selectedId);
  if(ids.indexOf(selected) >= 0){ GameLib.selectedId = null; GameLib.step = 0; }
  GameLib.checked = {};
  GameLib.manage = false;
  _glLoadGames();
  if(typeof renderReport === "function") renderReport();
  else renderGameLibrary();
  toast("已删除 " + removed + " 局棋谱");
}

/* 载入对局页并打开复盘；会覆盖当前未结束对局，先确认 */
function glReviewSelected(){
  var rec = glFindGame(GameLib.selectedId);
  if(!rec || !rec.moves || !rec.moves.length) return;
  if(Game.history && Game.history.length && !Game.over){
    if(!window.confirm("当前有未结束的对局，载入棋谱会覆盖它。继续？")) return;
  }
  glStop();
  var history = rec.moves.map(function(m){ return { r:m[0], c:m[1], color:m[2] }; });
  loadPosition({
    history: history,
    mode: rec.mode === "pvp" ? "pvp" : "ai",
    playerColor: rec.playerColor === 2 ? WHITE : BLACK,
    difficulty: rec.difficulty || "hard",
    forbid: !!rec.forbid,
    turn: rec.playerColor === 2 ? WHITE : BLACK
  });
  Game._probTrace = Array.isArray(rec.winProbs) ? rec.winProbs.slice() : [];
  Game.over = true;
  Game.win = rec.winner ? { color:rec.winner, line:null } : { color:0, line:null };
  if(typeof renderGameUI === "function") renderGameUI();
  if(typeof showView === "function") showView("game");
  openReview(rec.result, "从「我的棋谱」复盘");
}

function renderGameLibrary(){
  if(!$("rpGameLib")) return;
  bindGameLibrary();
  _glLoadGames();
  var list = glVisibleGames();
  _glPruneChecked(list);
  var listEl = $("glList");
  if(!listEl) return;
  if(!list.length){
    GameLib.selectedId = null;
    listEl.innerHTML = '<div class="gl-empty">暂无' +
      (GameLib.filter === "all" && GameLib.diffFilter === "all" && GameLib.colorFilter === "all"
        ? "棋谱，先去下一局吧" : "符合条件的棋谱") + '</div>';
    _glRenderDetail();
    _glSyncBatchUI();
    return;
  }
  var keep = glFindGame(GameLib.selectedId);
  var inList = keep && list.some(function(g){ return String(g.id) === String(keep.id); });
  if(!inList){
    GameLib.selectedId = list[0].id;
    GameLib.step = Number(list[0].total) || list[0].moves.length;
  }
  listEl.innerHTML = list.map(_glItemHtml).join("");
  _glRenderDetail();
  _glSyncBatchUI();
}

function bindGameLibrary(){
  if(GameLib.bound) return;
  GameLib.bound = true;

  var seg = $("glFilterSeg");
  if(seg){
    seg.addEventListener("click", function(ev){
      var b = ev.target.closest(".seg-item");
      if(!b) return;
      GameLib.filter = b.dataset.glfilter || "all";
      var all = seg.querySelectorAll(".seg-item");
      for(var i = 0; i < all.length; i++) all[i].classList.toggle("active", all[i] === b);
      renderGameLibrary();
    });
  }

  function bindSelect(id, key){
    var el = $(id);
    if(el) el.addEventListener("change", function(){
      GameLib[key] = el.value || "all";
      renderGameLibrary();
    });
  }
  bindSelect("glDiffFilter", "diffFilter");
  bindSelect("glColorFilter", "colorFilter");

  var listEl = $("glList");
  if(listEl){
    listEl.addEventListener("click", function(ev){
      var item = ev.target.closest(".gl-item");
      if(!item) return;
      if(GameLib.manage){ glToggleCheck(item.dataset.glid); return; }
      if(ev.target.closest(".gl-pick")) glSelect(item.dataset.glid);
    });
  }

  function on(id, fn){
    var el = $(id);
    if(el) el.addEventListener("click", fn);
  }
  on("glManage", glToggleManage);
  on("glExport", glExportSgf);
  on("glSelectAll", glSelectAll);
  on("glDelete", glDeleteChecked);
  on("glFirst", function(){ glStop(); glSetStep(0); });
  on("glPrev", function(){ glStop(); glSetStep(GameLib.step - 1); });
  on("glPlay", glPlay);
  on("glNext", function(){ glStop(); glSetStep(GameLib.step + 1); });
  on("glLast", function(){ glStop(); var r = glFindGame(GameLib.selectedId); if(r) glSetStep(Number(r.total) || r.moves.length); });
  on("glFav", glToggleFavorite);
  on("glReview", glReviewSelected);

  var scrub = $("glScrub");
  if(scrub) scrub.addEventListener("input", function(){ glStop(); glSetStep(scrub.value); });

  var wrap = $("glBoardWrap"), cv = $("glCanvas");
  if(wrap && cv){
    bindResize(cv, wrap, _glRenderBoard);
    GameLib.resizeBound = true;
  }
}
