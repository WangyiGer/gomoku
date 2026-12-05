/* ================================================================
   训练实验室（P2g 第一版）：SQLite 样本概览 + JSONL/CSV 导出 + 本地批量采集
   数据面：/dataset_stats、/export_games（gomoku_llm_server.py）
   采集面：复用 Battle 的本地 vs 本地批量对局，不新写搜索、不另起进程。
   ================================================================ */
const TRAIN = { stats: null, busy: false, exporting: false };

function _trainPct(n, d){
  return d > 0 ? Math.max(0, Math.min(100, Math.round(n * 100 / d))) : 0;
}

function _trainTraceLabel(value){
  return { "any": "全部来源", "worker": "Worker 轨迹", "line-eval": "line-eval 轻量", "none": "无轨迹" }[value] || "全部来源";
}

function _trainTraceValue(){
  const el = $("btTrainTrace");
  if(!el || el.disabled) return "any";
  const v = String(el.value || "any").toLowerCase();
  return ["worker", "line-eval", "none"].indexOf(v) >= 0 ? v : "any";
}

const TRAIN_WEIGHT_KEYS = ["dsp", "engine", "local"];
const TRAIN_WEIGHT_INPUTS = { dsp: "btTrainWDsp", engine: "btTrainWEngine", local: "btTrainWLocal" };

function _trainNormalizeWeights(raw){
  const out = { dsp: 0, engine: 0, local: 0, player: 0 };
  if(!raw || typeof raw !== "object") return out;
  TRAIN_WEIGHT_KEYS.forEach(function(key){
    const n = Number(raw[key]);
    out[key] = isFinite(n) && n > 0 ? Math.min(99, Math.floor(n)) : 0;
  });
  return out;
}

function _trainWeightTotal(weights){
  return TRAIN_WEIGHT_KEYS.reduce(function(sum, key){
    return sum + (Number(weights && weights[key]) || 0);
  }, 0);
}

function _trainWeightValue(){
  const cb = $("btTrainWeighted");
  if(!cb || cb.disabled || !cb.checked) return null;
  const raw = {};
  TRAIN_WEIGHT_KEYS.forEach(function(key){
    const input = $(TRAIN_WEIGHT_INPUTS[key]);
    raw[key] = input ? input.value : 0;
  });
  return _trainNormalizeWeights(raw);
}

function _trainSyncWeightUI(){
  const cb = $("btTrainWeighted");
  const grid = $("btTrainWeights");
  if(grid) grid.hidden = !(cb && cb.checked && !cb.disabled);
}

function _trainTraceDetailHTML(detail){
  const rows = [["worker", "Worker"], ["line-eval", "line-eval"], ["none", "无轨迹"]];
  let html = '<div class="bt-train-detail" aria-label="按轨迹来源独立统计">'
    + '<div class="bt-train-detail-head"><span>来源</span><span>样本</span><span>均手</span><span>完整</span><span>开局</span></div>';
  rows.forEach(function(pair){
    const key = pair[0], d = detail[key] || {};
    const n = d.n || 0;
    const title = n
      ? "黑胜 " + (d.black_wins || 0) + " · 白胜 " + (d.white_wins || 0) + " · 和 " + (d.draws || 0)
      : "暂无样本";
    html += '<div class="bt-train-detail-row' + (n ? "" : " dim") + '" title="' + title + '">'
      + '<b>' + pair[1] + '</b>'
      + '<span>' + n + '</span>'
      + '<span>' + (d.avg_moves || 0) + '</span>'
      + '<span>' + _trainPct(d.complete || 0, n) + '%</span>'
      + '<span>' + (d.openings || 0) + '</span>'
      + '</div>';
  });
  return html + '</div>';
}

async function refreshTrainPanel(){
  const el = $("btTrain"); if(!el) return;
  try{
    const resp = await fetch(LLM_PROXY + "/dataset_stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = await resp.json();
    if(!data || !data.ok || !data.stats){
      el.textContent = "读取失败（代理未连接）";
      return;
    }
    TRAIN.stats = data.stats;
    renderTrainPanel(data.stats);
  }catch(e){
    el.textContent = "读取失败（代理未连接）";
  }
}

function renderTrainPanel(stats){
  const el = $("btTrain"); if(!el) return;
  if(!stats){ el.textContent = "—"; return; }
  const bs = stats.by_source || {};
  const op = stats.opening || {};
  const total = stats.total || 0;
  const promptN = (stats.by_prompt || []).length;
  const bt = stats.by_trace_source || null;
  const detail = stats.by_trace_detail || null;
  const hasLine = typeof stats.line_eval_complete === "number";
  const sel = $("btTrainTrace");
  if(sel){
    sel.disabled = !bt;
    sel.title = bt ? "" : "当前代理版本不支持按轨迹来源筛选";
  }
  const wcb = $("btTrainWeighted");
  if(wcb){
    wcb.disabled = !bs || typeof bs.dsp !== "number";
    wcb.title = wcb.disabled ? "当前代理版本不支持按来源加权" : "";
    if(wcb.disabled) wcb.checked = false;
  }
  _trainSyncWeightUI();
  const traceChips = bt
    ? '<div class="bt-train-trace" aria-label="轨迹来源分布">'
      + '<span><i>Worker</i><b>' + (bt.worker || 0) + '</b></span>'
      + '<span><i>line-eval</i><b>' + (bt["line-eval"] || 0) + '</b></span>'
      + '<span class="dim"><i>无轨迹</i><b>' + (bt.none || 0) + '</b></span>'
      + '</div>'
    : "";
  el.innerHTML = ""
    + '<div class="bt-train-total"><b>' + total + '</b> 局 AI 样本'
    + '<span>' + promptN + ' 个提示词版本</span></div>'
    + '<div class="bt-train-grid">'
    +   '<div class="bt-train-cell"><span>本地</span><b>' + (bs.local || 0) + '</b></div>'
    +   '<div class="bt-train-cell"><span>引擎</span><b>' + (bs.engine || 0) + '</b></div>'
    +   '<div class="bt-train-cell"><span>大模型</span><b>' + (bs.dsp || 0) + '</b></div>'
    + '</div>'
    + traceChips
    + (detail ? _trainTraceDetailHTML(detail) : "")
    + '<div class="bt-train-open"><span>开局覆盖</span><b>' + (op.covered || 0) + ' / ' + (op.total || 81) + '</b></div>'
    + '<div class="bt-train-bar"><i style="width:' + _trainPct(op.covered || 0, op.total || 81) + '%"></i></div>'
    + '<div class="bt-train-meta">平均 ' + (stats.avg_moves || 0) + ' 手 · Worker 轨迹完整 '
    + _trainPct(stats.win_probs_complete || 0, total) + '%'
    + (hasLine ? ' · line-eval 完整 ' + _trainPct(stats.line_eval_complete || 0, total) + '%' : '')
    + '</div>';
}

function _trainDownload(filename, content, mime){
  try{
    const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename || "gomoku_train.jsonl";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
    return true;
  }catch(e){
    return false;
  }
}

async function trainExport(format){
  if(TRAIN.exporting) return;
  const fmt = format === "csv" ? "csv" : "jsonl";
  const btn = $(fmt === "csv" ? "btTrainCsv" : "btTrainExport");
  const old = btn ? btn.textContent : "";
  const traceSource = _trainTraceValue();
  const weights = _trainWeightValue();
  if(weights && _trainWeightTotal(weights) <= 0){
    if(typeof toast === "function") toast("按来源加权至少要有一个来源大于 0");
    return;
  }
  TRAIN.exporting = true;
  if(btn){ btn.disabled = true; btn.textContent = "导出中…"; }
  try{
    const payload = { format: fmt, source: "ai", trace_source: traceSource, limit: 2000 };
    if(weights) payload.weights = weights;
    const resp = await fetch(LLM_PROXY + "/export_games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if(!data || !data.ok){
      if(typeof toast === "function") toast("导出失败：" + ((data && data.err) || "代理未连接"));
      return;
    }
    const ok = _trainDownload(data.filename, data.content, fmt === "csv" ? "text/csv;charset=utf-8" : "application/x-ndjson;charset=utf-8");
    if(ok && typeof toast === "function"){
      const weighted = data.weighted && data.by_source
        ? " · 加权 大模型" + (data.by_source.dsp || 0) + "/引擎" + (data.by_source.engine || 0)
          + "/本地" + (data.by_source.local || 0)
        : "";
      toast("已导出 " + data.count + " 局训练样本（" + fmt.toUpperCase() + " · "
        + _trainTraceLabel(traceSource) + weighted + "）");
    }else if(!ok && typeof toast === "function"){
      toast("浏览器阻止了下载，请检查下载权限");
    }
  }catch(e){
    if(typeof toast === "function") toast("导出失败：代理未连接");
  }finally{
    TRAIN.exporting = false;
    if(btn){ btn.disabled = false; btn.textContent = old; }
  }
}

function _trainSetSeg(segId, attr, value){
  document.querySelectorAll("#" + segId + " .seg-item").forEach(function(x){
    x.classList.toggle("active", String(x.dataset[attr]) === String(value));
  });
}

async function trainCollectLocal(){
  if(TRAIN.busy || Battle.active) {
    if(typeof toast === "function") toast("已有对局/采集任务在进行中");
    return;
  }
  TRAIN.busy = true;
  const btn = $("btTrainCollect");
  const old = btn ? btn.textContent : "";
  if(btn){ btn.disabled = true; btn.textContent = "采集中…"; }
  // 本地 vs 本地：不依赖代理/引擎，3 局覆盖 3 个不同中心首手，避免长时间占满 Worker。
  Battle.black = "local"; Battle.white = "local";
  Battle.games = 3; Battle.forbid = false; Battle.timeoutMs = 500;
  _trainSetSeg("battleBlackSeg", "ai", "local");
  _trainSetSeg("battleWhiteSeg", "ai", "local");
  _trainSetSeg("battleNumSeg", "n", 3);
  _trainSetSeg("battleForbidSeg", "forbid", 0);
  _trainSetSeg("battleTimeSeg", "ms", 500);
  try{
    await battleRun();
  }finally{
    TRAIN.busy = false;
    if(btn){ btn.disabled = false; btn.textContent = old; }
    refreshTrainPanel();
  }
}

function bindTrainUI(){
  const ex = $("btTrainExport");
  const csv = $("btTrainCsv");
  const collect = $("btTrainCollect");
  const weighted = $("btTrainWeighted");
  if(ex) ex.addEventListener("click", function(){ trainExport("jsonl"); });
  if(csv) csv.addEventListener("click", function(){ trainExport("csv"); });
  if(collect) collect.addEventListener("click", trainCollectLocal);
  if(weighted) weighted.addEventListener("change", _trainSyncWeightUI);
  _trainSyncWeightUI();
  refreshTrainPanel();
}
