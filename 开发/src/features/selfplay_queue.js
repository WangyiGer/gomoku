/* ================================================================
   后台自对弈队列（P2-9 v3）：把 /selfplay/* 从“只有 API”变成可用界面
   ----------------------------------------------------------------
   设计边界：
   1. 只调度离线引擎（rapfi / rapfi25 / yixin18 / fusion / figrid），
      不把 dsp / local 塞进后台队列，避免与玩家对局抢 Worker；
   2. 任务在本地代理进程里跑，页面关闭后继续；本模块只负责启动、
      轮询进度、取消与展示最近任务，不复制引擎协议；
   3. 保存训练样本默认关闭；开启后由服务端生成 line-eval 轨迹并写库，
      完成后自动刷新训练卡统计。
   ================================================================ */
const SPQ = { timer: 0, busy: false, jobs: [], activeId: 0, starting: false, pollMs: 1600, lastConfig: null };
const SPQ_POLL_MS = 1600;
const SPQ_POLL_MAX_MS = 8000;
const SPQ_FETCH_MS = 8000;

const SPQ_ENGINES = [
  { id: "rapfi", label: "Rapfi" },
  { id: "rapfi25", label: "Rapfi 2025" },
  { id: "yixin18", label: "弈心 2018" },
  { id: "fusion", label: "融合·自研" },
  { id: "figrid", label: "FIGRID" },
];

const SPQ_STATUS = {
  queued: "排队中",
  running: "运行中",
  done: "已完成",
  cancelled: "已取消",
  failed: "失败",
};

function spqEngineLabel(id){
  for(let i = 0; i < SPQ_ENGINES.length; i++){
    if(SPQ_ENGINES[i].id === id) return SPQ_ENGINES[i].label;
  }
  return String(id || "—");
}

function spqStatusLabel(status){
  return SPQ_STATUS[status] || String(status || "未知");
}

function spqClampInt(value, fallback, lo, hi){
  const n = parseInt(value, 10);
  if(!isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

/* 纯函数：把界面/接口原始值收敛成 /selfplay/start 的合法入参。
   服务端仍会二次校验；这里只保证用户不会因为少填一项而吃到 400。 */
function spqNormalizeConfig(raw){
  raw = raw || {};
  const save = !!raw.save_games;
  return {
    black_ai: raw.black_ai || "rapfi",
    white_ai: raw.white_ai || "yixin18",
    games: spqClampInt(raw.games, 1, 1, 50),
    timeout_ms: spqClampInt(raw.timeout_ms, 2000, 100, 300000),
    forbid: !!raw.forbid,
    save_games: save,
    trace: save ? "line" : "none",
  };
}

function spqConfigFromUI(){
  const val = function(id, fallback){
    const el = $(id);
    return el ? el.value : fallback;
  };
  const checked = function(id){
    const el = $(id);
    return !!(el && el.checked);
  };
  return spqNormalizeConfig({
    black_ai: val("spqBlack", "rapfi"),
    white_ai: val("spqWhite", "yixin18"),
    games: val("spqGames", 1),
    timeout_ms: val("spqTime", 2000),
    forbid: checked("spqForbid"),
    save_games: checked("spqSave"),
  });
}

/* 任务结果摘要：只展示能判断样本质量的数字，不拼接服务端自由文本。 */
function spqSummary(job){
  const stats = job && job.result && job.result.stats;
  if(!stats) return "";
  const parts = [
    "黑 " + (stats.black_wins || 0),
    "白 " + (stats.white_wins || 0),
    "和 " + (stats.draws || 0),
  ];
  if(stats.illegal) parts.push("异常 " + stats.illegal);
  if(stats.saved) parts.push("入库 " + stats.saved);
  if(stats.duplicates) parts.push("重复 " + stats.duplicates);
  if(stats.save_errors) parts.push("写库失败 " + stats.save_errors);
  return parts.join(" · ");
}

function spqProgress(job){
  const total = Math.max(1, parseInt(job && job.total, 10) || 1);
  const done = Math.max(0, Math.min(total, parseInt(job && job.done, 10) || 0));
  return { done: done, total: total, pct: Math.round(done * 100 / total) };
}

function spqActiveJob(jobs){
  const list = jobs || [];
  for(let i = 0; i < list.length; i++){
    if(list[i] && list[i].status === "running") return list[i];
  }
  for(let i = 0; i < list.length; i++){
    if(list[i] && list[i].status === "queued") return list[i];
  }
  return null;
}

/* 所有 /selfplay/* 请求统一走这里：8 秒超时 + HTTP 错误归一化。
   队列轮询在页面切后台时不能被一个挂起的 fetch 永久卡住。 */
async function spqPost(path, body, timeoutMs){
  const ms = Math.max(100, parseInt(timeoutMs, 10) || SPQ_FETCH_MS);
  const ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
  let timer = 0;
  if(ctrl){
    timer = setTimeout(function(){ try{ ctrl.abort(); }catch(e){} }, ms);
  }
  try{
    const resp = await fetch(LLM_PROXY + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      signal: ctrl ? ctrl.signal : undefined,
    });
    let data = null;
    try{ data = await resp.json(); }catch(e){ data = null; }
    if(!resp.ok){
      const err = new Error((data && data.err) || ("HTTP " + resp.status));
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    if(!data || typeof data !== "object"){
      const err = new Error("代理响应不是 JSON");
      err.status = resp.status;
      throw err;
    }
    return data;
  }finally{
    if(timer) clearTimeout(timer);
  }
}

function spqErrorText(err){
  if(!err) return "代理未连接，启动代理后可查看后台任务";
  if(err.name === "AbortError") return "代理响应超时，请稍后重试";
  if(err.status === 404) return "当前代理版本不支持后台队列";
  const detail = err.data && err.data.err;
  if(detail) return "代理返回错误：" + detail;
  if(err.status) return "代理返回 HTTP " + err.status;
  return "代理未连接，启动代理后可查看后台任务";
}

function spqEsc(value){
  return String(value == null ? "" : value).replace(/[&<>"']/g, function(ch){
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
  });
}

function spqSetCurrent(html){
  const el = $("spqCurrent");
  if(el) el.innerHTML = html;
}

function spqRenderError(message){
  spqSetCurrent('<span class="bt-queue-empty">' + spqEsc(message) + '</span>');
  const cancel = $("spqCancel");
  if(cancel) cancel.disabled = true;
}

function spqRenderJobs(jobs){
  SPQ.jobs = jobs || [];
  const active = spqActiveJob(SPQ.jobs);
  const hadActive = !!SPQ.activeId;
  SPQ.activeId = active ? active.id : 0;

  const cancel = $("spqCancel");
  if(cancel) cancel.disabled = !active;

  if(active){
    const p = spqProgress(active);
    const summary = spqSummary(active);
    spqSetCurrent(
      '<div><b>#' + active.id + ' · ' + spqStatusLabel(active.status) + '</b> · '
      + spqEngineLabel(active.black_ai) + ' vs ' + spqEngineLabel(active.white_ai) + '</div>'
      + '<div>' + p.done + ' / ' + p.total + ' 局' + (summary ? ' · ' + summary : '') + '</div>'
      + '<div class="bt-queue-bar"><i style="width:' + p.pct + '%"></i></div>'
    );
    spqStartPoll();
  }else if(SPQ.jobs.length){
    const last = SPQ.jobs[0];
    const summary = spqSummary(last);
    const detail = summary || (last.error ? "失败原因：" + last.error : "等待开始");
    spqSetCurrent(
      '<div><b>#' + last.id + ' · ' + spqStatusLabel(last.status) + '</b> · '
      + spqEngineLabel(last.black_ai) + ' vs ' + spqEngineLabel(last.white_ai) + '</div>'
      + '<div>' + spqEsc(detail) + '</div>'
    );
    spqStopPoll();
  }else{
    spqSetCurrent('<span class="bt-queue-empty">暂无任务。选择双方引擎后启动，页面关闭也会继续跑。</span>');
    spqStopPoll();
  }

  spqRenderList(SPQ.jobs);
  if(hadActive && !active){
    /* 任务刚结束：训练样本可能已落库，刷新同页统计与战报。 */
    if(typeof refreshTrainPanel === "function") refreshTrainPanel();
    if(typeof refreshBattleGames === "function") refreshBattleGames();
  }
}

/* 已保存棋谱：只挑有 game_id 的对局，保留原始 result.games 下标，
   供页面按钮回查 /get_game；未勾选“保存训练样本”的任务没有棋谱。 */
function spqSavedGames(job){
  const games = (job && job.result && job.result.games) || [];
  const out = [];
  for(let i = 0; i < games.length; i++){
    const g = games[i];
    if(g && g.game_id){
      out.push({ index: i, game: g });
    }
  }
  return out;
}

function spqGameLabel(game, index){
  const g = game || {};
  const winner = g.winner === 1 ? "黑胜" : (g.winner === 2 ? "白胜" : "和棋");
  const total = parseInt(g.total, 10);
  return "第 " + (index + 1) + " 局 · " + winner + (isFinite(total) ? " · " + total + " 手" : "");
}

function spqRenderList(jobs){
  const el = $("spqList");
  if(!el) return;
  if(!jobs || !jobs.length){ el.textContent = "—"; return; }
  const rows = jobs.slice(0, 8).map(function(job){
    const p = spqProgress(job);
    const st = job.status || "unknown";
    const detail = st === "done" ? spqSummary(job)
      : (st === "failed" ? (job.error || "失败") : (p.done + "/" + p.total + " 局"));
    const saved = st === "done" ? spqSavedGames(job) : [];
    const games = saved.length
      ? '<div class="bt-queue-games">' + saved.slice(0, 6).map(function(it){
          return '<button type="button" class="bt-queue-game" data-spq-job="' + job.id
            + '" data-spq-game="' + it.index + '" title="打开完整棋谱并进入复盘">'
            + spqEsc(spqGameLabel(it.game, it.index)) + '</button>';
        }).join("") + (saved.length > 6 ? '<span class="bt-queue-more">…共 ' + saved.length + ' 局</span>' : '') + '</div>'
      : '';
    return '<div class="bt-queue-item">'
      + '<div class="bt-queue-row" title="' + spqEsc(job.error || "") + '">'
      + '<span><b>#' + job.id + '</b> ' + spqEngineLabel(job.black_ai) + ' vs ' + spqEngineLabel(job.white_ai) + '</span>'
      + '<span class="bt-queue-detail">' + spqEsc(detail) + '</span>'
      + '<span class="st ' + st + '">' + spqStatusLabel(st) + '</span>'
      + '</div>' + games + '</div>';
  });
  el.innerHTML = rows.join("");
}

/* 从后台任务摘要打开完整棋谱：先查 /get_game，再复用现有
   loadPosition + openReview 的逐手回放/复盘能力，不新增棋谱查看器。 */
async function spqPreviewGame(jobId, gameIndex){
  const job = (SPQ.jobs || []).filter(function(j){ return String(j.id) === String(jobId); })[0];
  const saved = spqSavedGames(job);
  const pick = saved.filter(function(it){ return String(it.index) === String(gameIndex); })[0] || saved[0];
  if(!pick){
    if(typeof toast === "function") toast("这局没有保存棋谱；启动时勾选「保存训练样本」才会入库");
    return;
  }
  try{
    const data = await spqPost("/get_game", { id: pick.game.game_id });
    const g = data && data.ok && data.game;
    if(!g || !g.moves || !g.moves.length){
      if(typeof toast === "function") toast("读取棋谱失败：" + ((data && data.err) || "没有可回放的手数"));
      return;
    }
    if(Game.history && Game.history.length && !Game.over){
      if(!window.confirm("当前有未结束的对局，打开棋谱会覆盖它。继续？")) return;
    }
    if(typeof glStop === "function") glStop();
    const history = g.moves.map(function(m){ return { r:m[0], c:m[1], color:m[2] }; });
    const last = history[history.length - 1];
    /* 先以“轮到玩家”载入，避免 loadPosition 在最后一手是黑棋时
       立即 scheduleAI；载入后再把显示轮次改回真实下一手。 */
    loadPosition({
      history: history,
      mode: "ai",
      playerColor: BLACK,
      difficulty: "ultra",
      forbid: !!g.forbid,
      turn: BLACK
    });
    Game.turn = last && last.color === BLACK ? WHITE : BLACK;
    Game.over = true;
    Game.thinking = false;
    Game.win = { color: g.winner, line: null };
    const type = g.result === "win" ? "win" : (g.result === "lose" ? "lose" : "draw");
    openReview(type, "后台任务 #" + job.id + " · 第 " + (pick.index + 1) + " 局");
  }catch(e){
    if(typeof toast === "function") toast("读取棋谱失败：" + spqErrorText(e));
  }
}

function spqStartPoll(){
  if(SPQ.timer) return;
  const delay = SPQ.pollMs || SPQ_POLL_MS;
  SPQ.timer = setTimeout(function(){
    SPQ.timer = 0;
    refreshSelfplayQueue(true);
  }, delay);
}

function spqStopPoll(){
  if(SPQ.timer){ clearTimeout(SPQ.timer); SPQ.timer = 0; }
}

async function refreshSelfplayQueue(silent){
  if(SPQ.busy) return;
  SPQ.busy = true;
  try{
    const data = await spqPost("/selfplay/jobs", { limit: 10 });
    if(!data || !data.ok){
      const err = new Error((data && data.err) || "读取失败");
      err.data = data;
      throw err;
    }
    SPQ.pollMs = SPQ_POLL_MS;
    spqRenderJobs(data.list || []);
  }catch(e){
    const retryable = silent && !!SPQ.activeId;
    if(retryable){
      /* 轮询失败：保留当前任务与取消按钮状态，按 1.6s → 2.6s → 4.1s → 6.6s → 8s 退避重试。 */
      SPQ.pollMs = Math.min(SPQ_POLL_MAX_MS, Math.max(SPQ_POLL_MS, Math.round(SPQ.pollMs * 1.6)));
      spqRenderError(spqErrorText(e));
      spqStartPoll();
    }else{
      SPQ.activeId = 0;
      spqStopPoll();
      spqRenderError(spqErrorText(e));
    }
  }finally{
    SPQ.busy = false;
  }
}

async function spqStart(){
  if(SPQ.starting) return;
  const cfg = spqConfigFromUI();
  SPQ.lastConfig = cfg;
  const btn = $("spqStart");
  const old = btn ? btn.textContent : "";
  SPQ.starting = true;
  if(btn){ btn.disabled = true; btn.textContent = "启动中…"; }
  try{
    const data = await spqPost("/selfplay/start", cfg);
    if(!data || !data.ok){
      const err = new Error((data && data.err) || "启动失败");
      err.data = data;
      throw err;
    }
    const job = data.job || {};
    SPQ.activeId = job.id || 0;
    SPQ.pollMs = SPQ_POLL_MS;
    if(typeof toast === "function"){
      toast("后台任务 #" + job.id + " 已入队：" + spqEngineLabel(cfg.black_ai) + " vs " + spqEngineLabel(cfg.white_ai));
    }
    await refreshSelfplayQueue(true);
  }catch(e){
    if(typeof toast === "function") toast("启动失败：" + spqErrorText(e));
  }finally{
    SPQ.starting = false;
    if(btn){ btn.disabled = false; btn.textContent = old; }
  }
}

async function spqCancel(){
  if(!SPQ.activeId) return;
  const id = SPQ.activeId;
  const btn = $("spqCancel");
  if(btn) btn.disabled = true;
  try{
    const data = await spqPost("/selfplay/cancel", { id: id });
    if(!data || !data.ok){
      const err = new Error((data && data.err) || "取消失败");
      err.data = data;
      throw err;
    }
    if(typeof toast === "function") toast("已取消后台任务 #" + id + "，已完成的局保留");
  }catch(e){
    if(typeof toast === "function") toast("取消失败：" + spqErrorText(e));
  }finally{
    await refreshSelfplayQueue(true);
  }
}

function bindSelfplayQueue(){
  const start = $("spqStart");
  const cancel = $("spqCancel");
  if(start) start.addEventListener("click", spqStart);
  if(cancel) cancel.addEventListener("click", spqCancel);
  const list = $("spqList");
  if(list){
    list.addEventListener("click", function(e){
      const btn = e.target && e.target.closest ? e.target.closest("[data-spq-job]") : null;
      if(!btn) return;
      const jobId = parseInt(btn.getAttribute("data-spq-job"), 10);
      const gameIndex = parseInt(btn.getAttribute("data-spq-game"), 10);
      if(isFinite(jobId) && isFinite(gameIndex)) spqPreviewGame(jobId, gameIndex);
    });
  }
}
