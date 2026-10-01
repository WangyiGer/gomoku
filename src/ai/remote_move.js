/* ================================================================
   ai/remote_move：经代理调用大模型(/ask)与离线引擎(/ask_engine)
   ================================================================ */
const LLM_PROXY = "http://127.0.0.1:8766";  // 代理默认端口

async function aiMoveDeepSeek(moves, opts){
  const forbid = (opts && opts.forbid !== undefined) ? opts.forbid : (Game.forbid ? 1 : 0);
  let lastErr = "";
  for(let attempt = 0; attempt < 2; attempt++){
    try{
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 45000);
      const res = await fetch(LLM_PROXY + "/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ moves: moves || Game.history.map(m => [m.r, m.c]), with_think: true, forbid }),
        signal: ctl.signal,
      });
      clearTimeout(timer);
      if(!res.ok){ lastErr = "HTTP " + res.status; continue; }
      const data = await res.json();
      if(data && data.move && inBoard(data.move.r, data.move.c) && !Game.board[data.move.r][data.move.c]){
        return { r: data.move.r, c: data.move.c, think: data.think || "" };
      }
      lastErr = "非法响应";
    }catch(e){
      lastErr = e.name === "AbortError" ? "超时" : String(e.message || e);
    }
    if(attempt === 0) await new Promise(r => setTimeout(r, 300));
  }
  return null;
}

const ENGINE_TIMEOUT_MS = 5000;
const ULTRA_TIMEOUT_MS = 300000;  // 终极档 5 分钟实际上限
const ENGINE_LABELS = { rapfi:"弈心 Rapfi（NNUE 深度搜索）", figrid:"图格里德 FIGRID（NNUE α-β）", yixin:"弈心 Yixin（六连冠·Rapfi 内核）", yixin18:"弈心 2018（真本尊·孙锴原创 0.7.13）", rapfi25:"Rapfi 2025（Gomocup 冠军·NNUE）", fus:"融合·自研（本地算杀+搜索）" };
async function aiMoveEngine(moves, timeoutMs, opts){
  try{
    const eng = (opts && opts.engine) || Game._engName || "rapfi";
    const forbid = (opts && opts.forbid !== undefined) ? opts.forbid : (Game.forbid ? 1 : 0);
    const effTimeout = timeoutMs || ENGINE_TIMEOUT_MS;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), effTimeout + 20000);
    const res = await fetch(LLM_PROXY + "/ask_engine", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ moves: moves || Game.history.map(m => [m.r, m.c]), timeout: effTimeout, engine: eng, forbid, ultra: (opts && opts.ultra) ? 1 : 0 }),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if(!res.ok) return null;
    const data = await res.json();
    if(data && data.move && inBoard(data.move.r, data.move.c) && !Game.board[data.move.r][data.move.c]){
      return { r: data.move.r, c: data.move.c, think: ENGINE_LABELS[eng] || "离线引擎" };
    }
    return null;
  }catch(e){
    return null;
  }
}
