/* ================================================================
   ai/worker_client：本地 Worker 生命周期与 callAI 调用封装
   ================================================================ */
/* ---- AI 计算 Worker（Blob 内联，见上方 <script type="text/worker">） ---- */
const _aiWorker = (() => {
  try{
    const src = document.getElementById("ai-worker").textContent;
    return new Worker(URL.createObjectURL(new Blob([src], { type: "application/javascript" })));
  }catch(e){
    return null;
  }
})();
let _workerSeq = 0;
const _workerPending = new Map();
if(_aiWorker){
  _aiWorker.onmessage = e => {
    const r = _workerPending.get(e.data.id);
    if(!r) return;
    _workerPending.delete(e.data.id);
    if(e.data.ok) r({ ok:true, ...e.data });
    else r({ ok:false, err:e.data.err });
  };
}
/* 调用 worker：callAI("move", {...}) → Promise<{ok, ...}>；worker 不可用时返回 {ok:false}
   opts.timeout: 超时毫秒数，超时后 resolve({ok:false, err:"timeout"}) */
function callAI(type, payload, opts){
  return new Promise(resolve => {
    if(!_aiWorker){
      resolve({ ok:false, err:"worker unavailable" });
      return;
    }
    const id = ++_workerSeq;
    let timer = null;
    const done = (res) => {
      if(timer){ clearTimeout(timer); timer = null; }
      _workerPending.delete(id);
      resolve(res);
    };
    _workerPending.set(id, done);
    _aiWorker.postMessage({ id, type, ...payload });
    if(opts && opts.timeout){
      timer = setTimeout(() => {
        done({ ok:false, err:"timeout" });
      }, opts.timeout);
    }
  });
}
