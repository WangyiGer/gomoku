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
const SPQ = { timer: 0, busy: false, jobs: [], activeId: 0, starting: false };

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
    games: spqClampInt(raw.games, 1, 1, 81),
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

function spqPost(path, body){
  return fetch(LLM_PROXY + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }).then(function(resp){ return resp.json(); });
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
  SPQ.activeId = 0;
  spqStopPoll();
  spqSetCurrent('<span class="bt-queue-empty">' + message + '</span>');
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
    spqSetCurrent(
      '<div><b>#' + last.id + ' · ' + spqStatusLabel(last.status) + '</b> · '
      + spqEngineLabel(last.black_ai) + ' vs ' + spqEngineLabel(last.white_ai) + '</div>'
      + '<div>' + (summary || (last.error ? '任务失败' : '等待开始')) + '</div>'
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

function spqRenderList(jobs){
  const el = $("spqList");
  if(!el) return;
  if(!jobs || !jobs.length){ el.textContent = "—"; return; }
  const rows = jobs.slice(0, 8).map(function(job){
    const p = spqProgress(job);
    const st = job.status || "unknown";
    const detail = st === "done" ? spqSummary(job) : (p.done + "/" + p.total + " 局");
    return '<div class="bt-queue-row" title="' + spqEsc(job.error || "") + '">'
      + '<span><b>#' + job.id + '</b> ' + spqEngineLabel(job.black_ai) + ' vs ' + spqEngineLabel(job.white_ai) + '</span>'
      + '<span class="bt-queue-detail">' + (detail || "") + '</span>'
      + '<span class="st ' + st + '">' + spqStatusLabel(st) + '</span>'
      + '</div>';
  });
  el.innerHTML = rows.join("");
}

function spqStartPoll(){
  if(SPQ.timer) return;
  SPQ.timer = setInterval(function(){ refreshSelfplayQueue(true); }, 1600);
}

function spqStopPoll(){
  if(SPQ.timer){ clearInterval(SPQ.timer); SPQ.timer = 0; }
}

async function refreshSelfplayQueue(silent){
  if(SPQ.busy) return;
  SPQ.busy = true;
  try{
    const data = await spqPost("/selfplay/jobs", { limit: 10 });
    if(!data || !data.ok){
      spqRenderError("读取失败：当前代理版本不支持后台队列");
      return;
    }
    spqRenderJobs(data.list || []);
  }catch(e){
    if(!silent) spqRenderError("代理未连接，启动代理后可查看后台任务");
    else spqStopPoll();
  }finally{
    SPQ.busy = false;
  }
}

async function spqStart(){
  if(SPQ.starting) return;
  const cfg = spqConfigFromUI();
  const btn = $("spqStart");
  const old = btn ? btn.textContent : "";
  SPQ.starting = true;
  if(btn){ btn.disabled = true; btn.textContent = "启动中…"; }
  try{
    const data = await spqPost("/selfplay/start", cfg);
    if(!data || !data.ok){
      if(typeof toast === "function") toast("启动失败：" + ((data && data.err) || "代理未连接"));
      return;
    }
    const job = data.job || {};
    if(typeof toast === "function"){
      toast("后台任务 #" + job.id + " 已入队：" + spqEngineLabel(cfg.black_ai) + " vs " + spqEngineLabel(cfg.white_ai));
    }
    await refreshSelfplayQueue(true);
  }catch(e){
    if(typeof toast === "function") toast("启动失败：代理未连接");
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
    if(data && data.ok){
      if(typeof toast === "function") toast("已取消后台任务 #" + id + "，已完成的局保留");
    }else if(typeof toast === "function"){
      toast("取消失败：" + ((data && data.err) || "代理未连接"));
    }
  }catch(e){
    if(typeof toast === "function") toast("取消失败：代理未连接");
  }finally{
    await refreshSelfplayQueue(true);
  }
}

function bindSelfplayQueue(){
  const start = $("spqStart");
  const cancel = $("spqCancel");
  if(start) start.addEventListener("click", spqStart);
  if(cancel) cancel.addEventListener("click", spqCancel);
}
