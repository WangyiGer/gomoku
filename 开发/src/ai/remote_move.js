/* ================================================================
   ai/remote_move：经代理调用大模型(/ask)与离线引擎(/ask_engine)
   连接稳定性策略（见 ai/proxy_health.js）：
   - 走子前先看 ProxyHealth：代理离线时先给「冷启动短等待窗口」，
     仍离线就立即返回 null，由调用方走浏览器内置本地算法兜底，
     绝不在代理没启动时每手都盲等「3 次重试 + 20s 超时」。
   - 区分错误类型：连接拒绝（代理没起/已退出）→ 快速失败并标记离线；
     已建立连接后的思考超时（极限档长思考属正常）→ 不做网络重试。
   - 代理恢复由 ProxyHealth 后台复检自动感知，恢复后下一手动切回引擎。
   ================================================================ */
/* 大模型：经本地代理（gomoku_llm_server.py）调用玩家在设置面板配置的服务 */
const LLM_PROXY = "http://127.0.0.1:8766";  // 8765 被工作区沙箱服务占用，代理改用 LLM_PORT=8766

/* 把「请求自身超时」与「玩家取消」合流到同一个 AbortSignal；
   取消后 fetch 立即 reject，调用方据此改走本地 Worker 兜底。 */
function _linkAbort(external){
  const ctl = new AbortController();
  const onAbort = function(){ try{ ctl.abort(); }catch(e){} };
  if(external){
    if(external.aborted) onAbort();
    else external.addEventListener("abort", onAbort, {once:true});
  }
  return {
    signal: ctl.signal,
    abort: onAbort,
    cleanup: function(){ if(external) external.removeEventListener("abort", onAbort); }
  };
}

/* 离线提示去重：同一段离线期只提示一次，恢复后重置（避免每手 toast 刷屏） */
var _proxyOfflineWarned = false;
function _proxyOfflineToast(scope){
  if(_proxyOfflineWarned) return;
  _proxyOfflineWarned = true;
  if(typeof toast === "function"){
    toast(scope + "代理未启动，本手起用内置本地算法（用桌面「五子棋」启动后会自动切回）");
  }
  ProxyHealth.onRestore(function(){
    _proxyOfflineWarned = false;
    if(typeof toast === "function") toast("本地代理已连接，后续走子恢复使用引擎 / 大模型");
  });
}

async function aiMoveDeepSeek(moves, opts){
  const external = opts && opts.signal;
  const forbid = (opts && opts.forbid !== undefined) ? opts.forbid : (Game.forbid ? 1 : 0);
  // 连接前置：代理离线时先给冷启动窗口（bat 正在拉起代理的场景），仍离线则直接兜底
  let h = await ProxyHealth.get();
  if(h.state !== "online"){
    h = await ProxyHealth.waitReady(6000);
    if(h.state !== "online"){ _proxyOfflineToast("大模型"); return null; }
  }
  if(external && external.aborted) return null;
  let lastErr = "";
  for(let attempt = 0; attempt < 2; attempt++){   // 仅对「已建立连接后的瞬时异常」重试 1 次
    if(external && external.aborted) return null;
    try{
      const link = _linkAbort(external);
      const timer = setTimeout(() => link.abort(), 45000);
      try{
        const res = await fetch(LLM_PROXY + "/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ moves: moves || Game.history.map(m => [m.r, m.c]), with_think: true, forbid, style: Game.style || "balanced" }),
          signal: link.signal,
        });
        if(!res.ok){ lastErr = "HTTP " + res.status; await _llmRetryWait(attempt); continue; }
        const data = await res.json();
        if(data && data.move && inBoard(data.move.r, data.move.c) && !Game.board[data.move.r][data.move.c]){
          return { r: data.move.r, c: data.move.c, think: data.think || "" };
        }
        // 额度耗尽 / 未配置 Key：重试无意义（不会因为多等几秒就恢复），立即失败走本地兜底
        if(data && data.ok === false && (data.code === "quota_exhausted" || data.code === "no_api_key")){
          if(typeof toast === "function") toast(data.err || "大模型不可用，本手使用本地 AI 兜底");
          return null;
        }
        lastErr = data && data.err ? data.err : "非法响应";
        await _llmRetryWait(attempt);
      }finally{
        clearTimeout(timer);
        link.cleanup();
      }
    }catch(e){
      // 思考超时（AbortError）不做网络重试；连接中断才标记离线并在首轮快速探活一次
      if(e.name === "AbortError"){ lastErr = (external && external.aborted) ? "已取消" : "超时"; break; }
      lastErr = String(e.message || e);
      ProxyHealth.markOffline();
      if(attempt === 0){
        const h2 = await ProxyHealth.waitReady(5000);
        if(h2.state !== "online"){ _proxyOfflineToast("大模型"); return null; }
      }
    }
  }
  return null;
}
function _llmRetryWait(attempt){
  return new Promise(r => setTimeout(r, attempt === 0 ? 300 : 0));
}

/* 离线引擎：经本地代理（/ask_engine）调 Gomocup 引擎（弈心 Rapfi / 图格里德 FIGRID），不联网 */
const ENGINE_TIMEOUT_MS = 5000;   // 引擎每手思考时间（毫秒，含冷启动加载权重）
/* 极限档（ultra）：长考、全力推演。给引擎一个很大的 timeout_turn，让其持续加深直到
   评估收敛；Rapfi NNUE 通常在数十秒内深度收敛并提前返回，不会真等满。
   此值是「实际上限」，防止异常情况下无限挂死；玩家可用等待面板「放弃等待」随时脱身。 */
const ULTRA_TIMEOUT_MS = 300000;  // 5 分钟（毫秒）
/* 引擎预热：切到极限档/切换离线引擎时调用。后端只做 START/INFO 握手并加载 NNUE，
   不产生棋步；失败静默，真实走子仍会按原逻辑冷启动重试。 */
function warmEngine(name, timeoutMs){
  if(!name || name === "fusion" || name === "vote") return;
  try{
    fetch(LLM_PROXY + "/warm_engine", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: name,
        timeout: timeoutMs || (Game.difficulty === "ultra" ? ULTRA_TIMEOUT_MS : ENGINE_TIMEOUT_MS),
        forbid: Game.forbid ? 1 : 0
      }),
      keepalive: true
    }).catch(function(){});
  }catch(e){}
}
/* 引擎标签：键必须与代理认的引擎名完全一致（ENGINE_SPECS 的键 + 代理特判的 fusion）。
   历史上这里写的是 fus，而代理认 fusion，导致该键一旦被选到就会报「未知引擎」——
   改名前务必同步 scripts/check_docs.js 的引擎一致性门禁。 */
const ENGINE_LABELS = { rapfi:"弈心 Rapfi（NNUE 深度搜索）", figrid:"图格里德 FIGRID（NNUE α-β）", yixin:"Rapfi 别名（与 Rapfi 同引擎，非 Yixin）", yixin18:"弈心 2018（六连冠引擎）", rapfi25:"Rapfi 2025（Gomocup 冠军·NNUE）", fusion:"融合·自研（本地算杀+搜索）", vote:"多引擎会诊（融合+引擎投票）" };
async function aiMoveEngine(moves, timeoutMs, opts){
  const external = opts && opts.signal;
  const eng = (opts && opts.engine) || Game._engName || "rapfi";
  const forbid = (opts && opts.forbid !== undefined) ? opts.forbid : (Game.forbid ? 1 : 0);
  const effTimeout = timeoutMs || ENGINE_TIMEOUT_MS;
  const ultra = (opts && opts.ultra) ? 1 : 0;
  let lastErr = "";

  // 1) 连接前置：未知/离线 → 冷启动等待窗口（覆盖 bat 刚把代理拉起、引擎在加载权重）
  let health = await ProxyHealth.get();
  if(health.state !== "online"){
    health = await ProxyHealth.waitReady(ultra ? 12000 : 7000);
    if(health.state !== "online"){ _proxyOfflineToast("本地引擎"); return null; }
  }
  if(external && external.aborted) return null;

  // 2) 已确认代理在线：最多 2 次尝试（第 2 次用于引擎状态残留后由后端重建）
  for(let attempt = 0; attempt < 2; attempt++){
    if(external && external.aborted) return null;
    try{
      const link = _linkAbort(external);
      // 请求超时 = 引擎思考时长 + 20s 缓冲（冷启动加载权重 + 代理/子进程开销）
      const timer = setTimeout(() => link.abort(), effTimeout + 20000);
      try{
        const res = await fetch(LLM_PROXY + "/ask_engine", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ moves: moves || Game.history.map(m => [m.r, m.c]), timeout: effTimeout, engine: eng, forbid, ultra }),
          signal: link.signal,
        });
        if(!res.ok){ lastErr = "HTTP " + res.status; await _engineRetryWait(attempt); continue; }
        const data = await res.json();
        if(data && data.move && inBoard(data.move.r, data.move.c) &&
           !(moves ? moves.some(m => m[0] === data.move.r && m[1] === data.move.c)
                   : Game.board[data.move.r][data.move.c])){
          return { r: data.move.r, c: data.move.c, think: ENGINE_LABELS[eng] || "离线引擎" };
        }
        lastErr = data && data.err ? data.err : "非法响应";
        // ok:false（引擎残留/非法落点/禁手点）：后端已重建一次，这里再给一轮机会；两轮都败则兜底
        if(data && data.ok === false && attempt === 0){ await _engineRetryWait(attempt); continue; }
        return null;
      }finally{
        clearTimeout(timer);
        link.cleanup();
      }
    }catch(e){
      // 思考超时（AbortError）：连接是通的，极限档长思考属正常——不做网络重试，直接兜底
      if(e.name === "AbortError"){ return null; }
      // 连接拒绝/管道中断：代理进程没在运行或中途退出 → 立即翻离线，给一次冷启动等待再试
      lastErr = String(e.message || e);
      ProxyHealth.markOffline();
      if(attempt === 0){
        const h2 = await ProxyHealth.waitReady(ultra ? 12000 : 7000);
        if(h2.state === "online") continue;
      }
      _proxyOfflineToast("本地引擎");
      return null;
    }
  }
  if(typeof toast === "function") toast("本地引擎本手异常（" + lastErr + "），已用内置本地算法兜底");
  return null;
}
function _engineRetryWait(attempt){
  return new Promise(r => setTimeout(r, attempt === 0 ? 800 : 1500));
}
