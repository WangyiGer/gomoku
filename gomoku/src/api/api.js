/* ================================================================
   API 契约层：统一所有后端接口调用
   - askMove: 大模型走子
   - askEngine: 离线引擎走子
   - review: 复盘分析
   - saveGame: 保存对局
   - listGames: 列出对局
   - verifyGame: 验证对局
   - stats: 获取统计
   ================================================================ */
const API = {
  base: "http://127.0.0.1:8766",
  
  /* 大模型走子 */
  async askMove(moves, opts = {}){
    const forbid = opts.forbid !== undefined ? opts.forbid : (Game.forbid ? 1 : 0);
    const body = { moves: moves || Game.history.map(m => [m.r, m.c]), with_think: true, forbid };
    return this._fetch("/ask", body, 45000, {
      retries: 2,
      retryWait: attempt => attempt === 0 ? 300 : 0,
      onTimeout: () => null,
      onConnect: () => ProxyHealth.markOffline(),
      onQuota: (err) => { if(typeof toast === "function") toast(err || "大模型不可用，本手使用本地 AI 兜底"); return null; }
    });
  },
  
  /* 离线引擎走子 */
  async askEngine(moves, timeoutMs, opts = {}){
    const eng = opts.engine || Game._engName || "rapfi";
    const forbid = opts.forbid !== undefined ? opts.forbid : (Game.forbid ? 1 : 0);
    const ultra = opts.ultra ? 1 : 0;
    const effTimeout = timeoutMs || 5000;
    const body = { moves: moves || Game.history.map(m => [m.r, m.c]), timeout: effTimeout, engine: eng, forbid, ultra };
    return this._fetch("/ask_engine", body, effTimeout + 20000, {
      retries: 2,
      retryWait: attempt => attempt === 0 ? 800 : 1500,
      onTimeout: () => null,
      onConnect: () => ProxyHealth.markOffline(),
      onConnect: () => {
        const ultra = opts.ultra;
        const h2 = ProxyHealth.waitReady(ultra ? 12000 : 7000);
        return h2;
      }
    });
  },
  
  /* 复盘分析 */
  async review(moves, opts = {}){
    const body = { moves: moves || Game.history.map(m => [m.r, m.c]) };
    return this._fetch("/review", body, 30000, {
      retries: 1,
      retryWait: 500,
      onTimeout: () => null,
      onConnect: () => ProxyHealth.markOffline()
    });
  },
  
  /* 保存对局 */
  async saveGame(game){
    const body = game;
    return this._fetch("/save_game", body, 10000, {
      retries: 1,
      retryWait: 500
    });
  },
  
  /* 列出对局 */
  async listGames(params = {}){
    const query = new URLSearchParams(params).toString();
    return this._fetch("/list_games" + (query ? "?" + query : ""), {}, 10000, {
      retries: 1,
      retryWait: 500
    });
  },
  
  /* 验证对局 */
  async verifyGame(game){
    const body = game;
    return this._fetch("/verify_game", body, 15000, {
      retries: 1,
      retryWait: 500
    });
  },
  
  /* 获取统计 */
  async stats(params = {}){
    const query = new URLSearchParams(params).toString();
    return this._fetch("/game_stats" + (query ? "?" + query : ""), {}, 10000, {
      retries: 1,
      retryWait: 500
    });
  },
  
  /* 健康检查 */
  async health(){
    return this._fetch("/health", {}, 5000, {
      retries: 0
    });
  },
  
  /* 通用 fetch 封装 */
  async _fetch(path, body, timeoutMs, opts = {}){
    // 连接前置检查
    let h = await ProxyHealth.get();
    if(h.state !== "online"){
      h = await ProxyHealth.waitReady(opts.waitReady || 6000);
      if(h.state !== "online"){
        if(typeof toast === "function" && !opts._proxyOfflineWarned){
          toast("代理未启动，本手起用内置本地算法（用桌面「五子棋」启动后会自动切回）");
          opts._proxyOfflineWarned = true;
          ProxyHealth.onRestore(function(){ opts._proxyOfflineWarned = false; });
        }
        return null;
      }
    }
    
    let lastErr = "";
    for(let attempt = 0; attempt <= (opts.retries || 0); attempt++){
      try{
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), timeoutMs);
        const res = await fetch(this.base + path, {
          method: body ? "POST" : "GET",
          headers: body ? { "Content-Type": "application/json" } : {},
          body: body ? JSON.stringify(body) : undefined,
          signal: ctl.signal
        });
        clearTimeout(timer);
        
        if(!res.ok){
          lastErr = "HTTP " + res.status;
          if(attempt < (opts.retries || 0)){
            await new Promise(r => setTimeout(r, opts.retryWait ? opts.retryWait(attempt) : 500));
            continue;
          }
          return null;
        }
        
        const data = await res.json();
        return data;
        
      }catch(e){
        if(e.name === "AbortError"){
          lastErr = "超时";
          if(opts.onTimeout) return opts.onTimeout();
          break;
        }
        lastErr = String(e.message || e);
        if(opts.onConnect){
          const h2 = opts.onConnect();
          if(h2 && h2.state === "online") continue;
        }
        if(attempt < (opts.retries || 0)){
          await new Promise(r => setTimeout(r, opts.retryWait ? opts.retryWait(attempt) : 500));
          continue;
        }
        return null;
      }
    }
    return null;
  }
};
