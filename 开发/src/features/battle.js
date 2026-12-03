/* ================================================================
   十一、AI 对战实验室：大模型 vs 弈心 自动对弈 + SQLite 存档
   （独立于 Game 状态，不干扰玩家对局；对局数据存 gomoku_games.db）
   ================================================================ */
const AI_OPTIONS = { dsp: "大模型", eng: "弈心", yixin: "Rapfi别名", yixin18: "弈心2018", rapfi25: "Rapfi2025", fusion: "融合·自研", local: "本地" };
const Battle = {
  active: false, stop: false,
  black: "dsp", white: "eng",       // dsp=大模型(玩家配置) | eng/yixin/yixin18/rapfi25=离线引擎 | local=内置算法
  timeoutMs: 2000, games: 1,
  forbid: false,                    // 禁手开关：false 自由 / true 黑棋三三四四长连禁
  done: 0,
  board: null, moves: [], winProbs: [],
  lastMove: null, win: null,
  stats: { blackWin: 0, whiteWin: 0, draw: 0 },   // 按黑白方统计，同 AI 对战也能分清谁胜
};

function battleSleep(ms){ return new Promise(r => setTimeout(r, ms)); }

function battleBoardFromMoves(moves){
  const b = newBoard();
  moves.forEach((mv, i) => { b[mv[0]][mv[1]] = i % 2 === 0 ? BLACK : WHITE; });
  return b;
}

/* 按轮次调用对应 AI：黑先，偶数手轮到黑 */
function battleMoveAI(moves){
  const isBlack = moves.length % 2 === 0;
  const ai = isBlack ? Battle.black : Battle.white;
  const forbid = Battle.forbid ? 1 : 0;
  if(ai === "dsp"){
    return aiMoveDeepSeek(moves, { forbid }).then(async mv => {
      if(mv) return mv;
      // L1: 大模型异常 → 本手本地算法兜底，不再直接判负
      $("btStatus").textContent = "大模型响应异常，本手由本地算法兜底";
      const b = battleBoardFromMoves(moves);
      const res = await callAI("move", { board: b, me: isBlack ? BLACK : WHITE, diff: "hard", history: moves.slice(), forbid });
      return (res && res.ok && res.move) ? res.move : null;
    });
  }
  if(ai === "eng") return aiMoveEngine(moves, Battle.timeoutMs, { forbid });
  if(ai === "yixin") return aiMoveEngine(moves, Battle.timeoutMs, { forbid, engine: "yixin" });
  if(ai === "yixin18") return aiMoveEngine(moves, Battle.timeoutMs, { forbid, engine: "yixin18" });
  if(ai === "rapfi25") return aiMoveEngine(moves, Battle.timeoutMs, { forbid, engine: "rapfi25" });
  if(ai === "fusion") return aiMoveEngine(moves, Battle.timeoutMs, { forbid, engine: "fusion" });
  const b = battleBoardFromMoves(moves);
  return callAI("move", { board: b, me: isBlack ? BLACK : WHITE, diff: "hard", history: moves.slice(), forbid })
    .then(res => (res && res.ok && res.move) ? res.move : null);
}

function renderBattle(){
  const cv = $("battleCanvas"); if(!cv) return;
  if(!Battle.board) Battle.board = newBoard();
  renderCanvas(cv, Battle.board, {
    lastMove: Battle.lastMove,
    winLine: Battle.win && Battle.win.line ? Battle.win.line : null,
  });
}

function battleWinnerAI(){
  if(!Battle.win) return null;
  if(Battle.win.color === 0) return "draw";
  return Battle.win.color === BLACK ? Battle.black : Battle.white;
}

/* 单局：双方轮流走直到终局 */
/* 开局变体：首手从 battle_openings.js 的 81 个中心点按局序取，打破 local/引擎的
   确定性（否则批量对局逐手重复，100 局实际只有 1-7 个唯一对局，数据库被重复记录
   灌爆、战绩统计失真）。固定洗牌顺序同时服务于提示词 A/B 的按局配对。 */
async function battleRunOne(){
  Battle.moves = []; Battle.winProbs = [];
  Battle.board = newBoard(); Battle.lastMove = null; Battle.win = null;
  Battle.opening = Battle.games > 1 ? battleOpeningFor(Battle.done) : null;
  renderBattle();
  const maxMoves = SIZE * SIZE;
  for(let step = 0; step < maxMoves; step++){
    if(Battle.stop) return "stopped";
    const isBlack = step % 2 === 0;
    const ai = isBlack ? Battle.black : Battle.white;
    const whoName = (isBlack ? "黑·" : "白·") + AI_OPTIONS[ai];
    $("btStep").textContent = "第 " + (Battle.done + 1) + "/" + Battle.games + " 局 · 第 " + (step + 1) + " 手";
    $("btStatus").textContent = whoName + " 思考中…"
      + (ai === "yixin18" ? "（该引擎每手约 2-4 秒，请耐心等待）" : (ai === "dsp" ? "（大模型思考约 5-30 秒）" : ""));
    let mv = null;
    try{ mv = await battleMoveAI(Battle.moves); }catch(e){ mv = null; }
    /* 开局采样：黑第一手用本局配对点，保证批量对局的首手不同 */
    if(step === 0 && Battle.opening){
      mv = { r: Battle.opening[0], c: Battle.opening[1] };
    }
    if(Battle.stop) return "stopped";
    if(!mv || !inBoard(mv.r, mv.c) || Battle.board[mv.r][mv.c]){
      /* 判负前重试 1 次：引擎偶发返回禁手点/超时、大模型偶发掉线，不应一次失误就判整局 */
      $("btStatus").textContent = whoName + " 返回异常，重试一次…";
      await battleSleep(400);
      try{ mv = await battleMoveAI(Battle.moves); }catch(e){ mv = null; }
      if(step === 0 && Battle.opening){
        mv = mv || { r: Battle.opening[0], c: Battle.opening[1] };
      }
      if(Battle.stop) return "stopped";
      if(!mv || !inBoard(mv.r, mv.c) || Battle.board[mv.r][mv.c]){
        $("btStatus").textContent = whoName + " 连续异常，本局判负";
        Battle.win = { color: isBlack ? WHITE : BLACK, line: null, illegal: true };
        break;
      }
    }
    Battle.board[mv.r][mv.c] = isBlack ? BLACK : WHITE;
    Battle.moves.push([mv.r, mv.c]);          // 2 元组：/ask 与 /ask_engine 的 moves 协议
    Battle.lastMove = { r: mv.r, c: mv.c };
    renderBattle();
    /* 每步后记录黑方胜率（供后期对局分析/胜率校准）。
       批量模式（>1 局）降预算提速：仍记录数据，但搜索预算 150→60ms，整体快 2-3 倍 */
    try{
      const res = await callAI("winprob", {
        board: flattenBoard(Battle.board),
        lastMove: { r: mv.r, c: mv.c, color: isBlack ? BLACK : WHITE },
        budgetMs: Battle.games > 1 ? 60 : 150,
      });
      Battle.winProbs.push(res.ok && typeof res.prob === "number" ? res.prob : null);
    }catch(e){ Battle.winProbs.push(null); }
    const w = checkWinAt(Battle.board, mv.r, mv.c);
    if(w){ Battle.win = w; break; }
    if(Battle.board.every(row => row.every(v => v))){ Battle.win = { color: 0, line: null }; break; }
    if(Battle.games <= 1) await battleSleep(120);   // 单局保留观看节奏；批量模式直接连下
  }
  return Battle.win ? "finished" : "stopped";
}

/* 终局存档到 SQLite（经代理 /save_game） */
async function battleSaveGame(){
  try{
    const wn = battleWinnerAI();
    const result = wn === "draw" ? "draw" : (wn === Battle.black ? "win" : "lose");
    const resp = await fetch(LLM_PROXY + "/save_game", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        moves: Battle.moves.map((mv, i) => [mv[0], mv[1], i % 2 === 0 ? BLACK : WHITE]),  // 存库带颜色
        win_probs: Battle.winProbs,
        black_ai: Battle.black, white_ai: Battle.white,
        timeout_ms: Battle.timeoutMs,
        forbid: Battle.forbid ? 1 : 0,
        result: result,
        winner: Battle.win && Battle.win.color ? Battle.win.color : 0,
        meta: Battle.opening ? { opening: Battle.opening.slice() } : {},
      }),
    });
    const data = await resp.json();
    if(data && data.ok) $("btStatus").textContent = "本局已存档（id=" + data.id + "）";
    return !!(data && data.ok);
  }catch(e){ return false; }
}

function battleUpdateStats(){
  const s = Battle.stats;
  $("btStats").innerHTML = ""
    + '<div class="bt-stat"><span>黑方·' + (AI_OPTIONS[Battle.black] || Battle.black) + '</span><b>' + s.blackWin + ' 胜</b></div>'
    + '<div class="bt-stat"><span>白方·' + (AI_OPTIONS[Battle.white] || Battle.white) + '</span><b>' + s.whiteWin + ' 胜</b></div>'
    + '<div class="bt-stat"><span>和棋</span><b>' + s.draw + '</b></div>';
}

/* 循环跑 N 局 */
/* 该 AI 是否依赖本地代理（云端大模型 / 离线引擎都依赖；内置 local 算法不依赖） */
function battleNeedsProxy(ai){ return !!ai && ai !== "local"; }

async function battleRun(){
  if(Battle.active) return;
  // 开局预检：任一方是大模型/离线引擎都依赖本地代理。代理未启动时直接拦下，
  // 不开始批量、不产生「引擎连续异常→判负」的废局污染数据库（历史痛点）。
  // 仅「本地 vs 本地」不依赖代理，可直接开战。
  if(battleNeedsProxy(Battle.black) || battleNeedsProxy(Battle.white)){
    $("btStatus").textContent = "正在连接本地引擎 / 大模型代理…";
    const h = await ProxyHealth.waitReady(9000);
    if(h.state !== "online"){
      $("btStatus").textContent = "本地代理未启动，已取消开始：请用桌面「五子棋」快捷方式启动后再战（仅「本地 vs 本地」无需代理）。";
      if(typeof toast === "function") toast("本地代理未启动，引擎/大模型对战无法开始");
      return;
    }
  }
  Battle.active = true; Battle.stop = false;
  $("btnBattleStart").disabled = true;
  $("btnBattleStop").disabled = false;
  $("btProgress").textContent = "第 0 / " + Battle.games + " 局";
  if(Battle.games > 1) $("btStatus").textContent = "批量模式已提速（自动连下，每局仍完整记录胜率存档）…";
  for(let g = 0; g < Battle.games; g++){
    if(Battle.stop) break;
    Battle.done = g;
    $("btProgress").textContent = "第 " + (g + 1) + " / " + Battle.games + " 局";
    const res = await battleRunOne();
    if(res === "stopped") break;
    const wn = battleWinnerAI();
    if(wn === "draw") Battle.stats.draw++;
    else if(Battle.win && Battle.win.color === BLACK) Battle.stats.blackWin++;
    else if(Battle.win && Battle.win.color === WHITE) Battle.stats.whiteWin++;
    else if(wn !== null) Battle.stats.blackWin++;   // 兜底：非法落点判负归属对方
    battleUpdateStats();
    const saved = await battleSaveGame();
    if(!saved) $("btStatus").textContent = "注意：本局存档失败（代理未连接？）";
    await battleSleep(Battle.games > 1 ? 120 : 400);   // 批量模式缩短局间停顿
  }
  Battle.active = false;
  $("btnBattleStart").disabled = false;
  $("btnBattleStop").disabled = true;
  $("btProgress").textContent = Battle.stop ? "已停止（" + (Battle.done + 1) + " 局完成）" : "全部完成（" + Battle.games + " 局）";
  Battle.stop = false;
  refreshBattleGames();
}

function battleStop(){
  Battle.stop = true;
  $("btStatus").textContent = "正在停止…";
}

/* 从 SQLite 拉最近对局列表 */
async function refreshBattleGames(){
  const box = $("btGames"); if(!box) return;
  const bb = Battle.black, bw = Battle.white;   // 当前黑白 AI 组合
  refreshPromptAB();                            // A/B 是全局报表，不随当前组合过滤
  try{
    const resp = await fetch(LLM_PROXY + "/list_games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: 50 }),
    });
    const data = await resp.json();
    if(!data || !data.ok || !data.list || !data.list.length){ box.textContent = "暂无对局记录（SQLite）"; return; }
    // 只显示当前所选黑白 AI 组合的对局（切换 AI 后战报跟随变化）
    const mine = data.list.filter(g => g.black_ai === bb && g.white_ai === bw);
    const head = '<div class="bt-item dim">「' + (AI_OPTIONS[bb] || bb) + "(黑) vs " + (AI_OPTIONS[bw] || bw) + "(白)」" + mine.length + " 局</div>";
    if(!mine.length){
      box.innerHTML = head + '<div class="bt-item dim">该组合暂无对局记录，点「开始对战」生成</div>';
      renderBattleRank(data.list);   // 当前组合无对局也要渲染全部组合排行
      return;
    }
    box.innerHTML = head + mine.map(g => {
      const d = new Date(g.ts);
      const tm = (d.getMonth() + 1) + "/" + d.getDate() + " " +
        String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
      const w = g.winner === 1 ? "黑胜" : (g.winner === 2 ? "白胜" : "和棋");
      return '<div class="bt-item"><span>' + tm + "</span><span>" +
        (AI_OPTIONS[g.black_ai] || g.black_ai) + "(黑) vs " + (AI_OPTIONS[g.white_ai] || g.white_ai) + "(白)" +
        "</span><span>" + w + (g.forbid ? "·禁" : "") + "</span><span>" + g.total + "手</span></div>";
    }).join("");
    renderBattleRank(data.list);
  }catch(e){ box.textContent = "读取失败（代理未连接）"; }
}
/* 大模型提示词 A/B：按 prompt_version 聚合「dsp vs 非 dsp」的对局。
   分数口径为 dsp 视角得分率（胜 1 / 和 0.5 / 负 0），样本 <20 明确标注「样本少」。 */
async function refreshPromptAB(){
  const el = $("btPromptAB"); if(!el) return;
  try{
    const resp = await fetch(LLM_PROXY + "/game_stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = await resp.json();
    renderPromptAB(data && data.ok ? data.stats : null);
  }catch(e){
    el.textContent = "读取失败（代理未连接）";
  }
}

function _btEsc(s){
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function renderPromptAB(stats){
  const el = $("btPromptAB"); if(!el) return;
  const list = (stats && stats.by_prompt) || [];
  if(!list.length){
    el.innerHTML = '<div class="bt-ab-empty">暂无「大模型 vs 引擎」的 A/B 样本。<br>'
      + '用大模型对任一引擎批量对战；换一版 <code>llm_prompts.json</code> 再跑一批即可对比。</div>';
    return;
  }
  el.innerHTML = list.slice(0, 6).map(p => {
    const n = p.n || 0;
    const rate = Math.max(0, Math.min(100, Math.round((p.score_rate || 0) * 100)));
    const low = n < 20;
    return '<div class="bt-ab-row">'
      + '<div class="bt-ab-top"><span class="bt-ab-ver">' + _btEsc(p.version) + '</span>'
      + '<span class="bt-ab-n">' + n + ' 局' + (low ? ' · 样本少' : '') + '</span></div>'
      + '<div class="bt-ab-bar"><i style="width:' + rate + '%"></i></div>'
      + '<div class="bt-ab-meta"><b>' + rate + '%</b> 得分率 · '
      + (p.wins || 0) + ' 胜 ' + (p.losses || 0) + ' 负 ' + (p.draws || 0) + ' 和'
      + ' · 均 ' + (p.avg_total || 0) + ' 手'
      + (p.forbid ? ' · 禁手局 ' + p.forbid : '') + '</div>'
      + '</div>';
  }).join("") + '<div class="bt-ab-foot">得分率 = 胜 1 / 和 0.5 / 负 0；批量对局按局序配对 81 个开局。'
    + '跨版本对比请保持同一对手/禁手/思考时间，混跑样本只作趋势。</div>';
}

/* 引擎胜率排行：聚合全部组合的局数/黑胜率，按局数降序 */
function renderBattleRank(list){
  const rankEl = $("btRank"); if(!rankEl) return;
  const agg = {};
  for(const g of list){
    const k = (AI_OPTIONS[g.black_ai] || g.black_ai) + " vs " + (AI_OPTIONS[g.white_ai] || g.white_ai);
    const a = agg[k] || (agg[k] = { n:0, bw:0, ww:0, f:0 });
    a.n++;
    if(g.winner === 1) a.bw++; else if(g.winner === 2) a.ww++;
    if(g.forbid) a.f++;
  }
  const rows = Object.entries(agg).sort((x, y) => y[1].n - x[1].n);
  if(!rows.length){ rankEl.textContent = "暂无数据"; return; }
  rankEl.innerHTML = rows.slice(0, 12).map(([k, a]) => {
    const rate = a.n ? Math.round(a.bw / a.n * 100) : 0;
    return '<div class="row"><span>' + k + '</span><span><b>' + a.n +
      '</b>局 · 黑胜率<span class="rate"><b>' + rate + '%</b></span>' +
      (a.f ? ' · 禁手' + a.f : '') + '</span></div>';
  }).join("");
}

function bindBattleUI(){
  const b = $("btnBattleStart");
  if(!b) return;
  b.addEventListener("click", () => {
    // 立即反馈：禁用按钮 + 状态提示，避免“点了没反应”
    b.disabled = true;
    $("btStatus").textContent = "准备中（检查服务）…";
    checkLLMProxy().then(info => {
      if(!info.ok){
        b.disabled = false;
        if(confirm("代理服务未连接（" + info.text + "）。\n请先运行 五子棋.bat 或启动 gomoku_llm_server.py。\n仍然尝试开始对战吗？")) battleRun();
      }else{
        battleRun();
      }
    });
  });
  $("btnBattleStop").addEventListener("click", battleStop);
  document.querySelectorAll("#battleBlackSeg .seg-item").forEach(x => x.addEventListener("click", () => {
    if(Battle.active && !confirm("停止当前对战并应用新设置？当前进行中的局将作废，已完成的局保留。")) return;
    if(Battle.active) battleStop();
    document.querySelectorAll("#battleBlackSeg .seg-item").forEach(t2 => t2.classList.remove("active"));
    x.classList.add("active");
    Battle.black = x.dataset.ai;
    refreshBattleGames();   // 切换黑方 AI：战报跟随当前组合刷新
  }));
  document.querySelectorAll("#battleWhiteSeg .seg-item").forEach(x => x.addEventListener("click", () => {
    if(Battle.active && !confirm("停止当前对战并应用新设置？当前进行中的局将作废，已完成的局保留。")) return;
    if(Battle.active) battleStop();
    document.querySelectorAll("#battleWhiteSeg .seg-item").forEach(t2 => t2.classList.remove("active"));
    x.classList.add("active");
    Battle.white = x.dataset.ai;
    refreshBattleGames();   // 切换白方 AI：战报跟随当前组合刷新
  }));
  document.querySelectorAll("#battleForbidSeg .seg-item").forEach(x => x.addEventListener("click", () => {
    if(Battle.active && !confirm("停止当前对战并应用新设置？当前进行中的局将作废，已完成的局保留。")) return;
    if(Battle.active) battleStop();
    document.querySelectorAll("#battleForbidSeg .seg-item").forEach(t2 => t2.classList.remove("active"));
    x.classList.add("active");
    Battle.forbid = x.dataset.forbid === "1";
  }));
  document.querySelectorAll("#battleTimeSeg .seg-item").forEach(x => x.addEventListener("click", () => {
    if(Battle.active && !confirm("停止当前对战并应用新设置？当前进行中的局将作废，已完成的局保留。")) return;
    if(Battle.active) battleStop();
    document.querySelectorAll("#battleTimeSeg .seg-item").forEach(t2 => t2.classList.remove("active"));
    x.classList.add("active");
    Battle.timeoutMs = +x.dataset.ms;
  }));
  document.querySelectorAll("#battleNumSeg .seg-item").forEach(x => x.addEventListener("click", () => {
    if(Battle.active && !confirm("停止当前对战并应用新设置？当前进行中的局将作废，已完成的局保留。")) return;
    if(Battle.active) battleStop();
    document.querySelectorAll("#battleNumSeg .seg-item").forEach(t2 => t2.classList.remove("active"));
    x.classList.add("active");
    Battle.games = +x.dataset.n;
  }));
  refreshBattleGames();
  checkLLMProxy();   // 预热：页面加载即后台探测，点击开始对战时可命中缓存秒回
}
