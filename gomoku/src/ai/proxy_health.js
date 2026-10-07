/* ================================================================
   ai/proxy_health：本地代理（http://127.0.0.1:8766）在线状态统一管理
   ----------------------------------------------------------------
   背景：浏览器 file:// 页面出于沙箱安全，无法自行启动本地进程。
   代理（gomoku_llm_server.py / gomoku_server.exe）只能由「五子棋.bat」
   或桌面快捷方式拉起。本模块不负责启动代理，只解决四件事，让「连接
   本地引擎/大模型不稳定、时好时坏、每手都卡」变得可预期：
     1. 统一探测 /health 并缓存结论（在线/离线），避免每个模块各发请求；
     2. waitReady()：代理可能正由 bat 冷启动，开局/走子前给一个短轮询
        等待窗口，而不是立刻失败或盲等几十秒；
     3. 离线后后台周期性轻复检，代理一旦恢复自动切回（onRestore 回调）；
     4. 走子遇到连接拒绝可 markOffline() 立即翻状态，后续本手快速走内置
        算法兜底，不再每一手都重复「3 次重试 + 20s 超时」的卡顿。
   纯前端、零依赖、零联网（只访问本机回环地址）。
   ================================================================ */
var ProxyHealth = (function () {
  // 与 ai/remote_move.js 的 LLM_PROXY、app/main.js 的 PROXY 保持一致（改端口三处一起改）。
  var PROXY = "http://127.0.0.1:8766";

  var state = "unknown";        // unknown（尚未探测） | online | offline
  var health = null;            // 最近一次 /health 返回的 JSON
  var lastAt = 0;               // 最近一次结论的时间戳
  var inflight = null;          // 进行中的探测 Promise（去重并发）
  var pollTimer = null;         // 离线后台复检定时器
  var restoreCbs = [];          // offline -> online 恢复回调
  var pollStarted = false;      // 全局后台复检是否已启动（恢复后也保持低频复检）

  // 结论缓存 TTL：在线 20s（心跳本身也在保活），离线 4s（避免每手都探测，但又能较快恢复）
  var ONLINE_TTL = 20000;
  var OFFLINE_TTL = 4000;
  var POLL_INTERVAL = 10000;    // 离线/持续期间的后台复检间隔

  function now() { return Date.now(); }

  function setOnline(j) {
    var wasOffline = (state === "offline");
    state = "online";
    health = j;
    lastAt = now();
    if (wasOffline) {
      var cbs = restoreCbs.slice();
      restoreCbs = [];
      for (var i = 0; i < cbs.length; i++) {
        try { cbs[i](j); } catch (e) { /* 回调异常不影响状态机 */ }
      }
    }
  }

  function setOffline() {
    state = "offline";
    health = null;
    lastAt = now();
    startPolling();
  }

  /* 单次健康探测；能拿到 /health 的 JSON 即视为代理在线（引擎通道可用），
     不关心 key_ready/api_ok（那只影响云端大模型，不影响本地引擎）。 */
  function ping(timeoutMs) {
    var ctl = new AbortController();
    var finished = false;
    var timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, timeoutMs || 2000);
    return fetch(PROXY + "/health?fast=1&_=" + now(), { signal: ctl.signal })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json().catch(function () { return null; });
      })
      .then(function (j) {
        finished = true; clearTimeout(timer);
        if (j && typeof j === "object") { setOnline(j); return snapshot(); }
        setOffline(); return snapshot();
      })
      .catch(function () {
        if (!finished) clearTimeout(timer);
        setOffline();
        return snapshot();
      });
  }

  function snapshot() { return { state: state, health: health }; }

  function fresh() {
    if (state === "unknown") return false;
    var ttl = (state === "online") ? ONLINE_TTL : OFFLINE_TTL;
    return (now() - lastAt) < ttl;
  }

  /* 取当前状态；force=true 强制重新探测，否则用 TTL 内缓存，并发自动去重。 */
  function get(force) {
    if (!force && fresh()) return Promise.resolve(snapshot());
    if (inflight) return inflight;
    inflight = ping(2000).then(function (r) { inflight = null; return r; });
    return inflight;
  }

  /* 冷启动等待：代理可能正由 bat / 快捷方式拉起（加载解释器、引擎权重需要
     数秒）。在 totalMs 内每 interval 探测一次，在线或超时立即返回。
     同时设最大轮次上限（totalMs/interval），避免定时器被立即 resolve 的环境
     （如单元测试虚拟时钟）里按真实墙钟空转。 */
  function waitReady(totalMs, interval) {
    totalMs = totalMs || 8000;
    var gap = interval || 600;
    var deadline = now() + totalMs;
    var maxRounds = Math.max(1, Math.ceil(totalMs / gap));
    var rounds = 0;
    function loop() {
      rounds++;
      return ping(1800).then(function (r) {
        if (r.state === "online") return r;
        if (now() >= deadline || rounds >= maxRounds) return r;
        return new Promise(function (resolve) { setTimeout(resolve, gap); }).then(loop);
      });
    }
    return loop();
  }

  /* 后台低频复检：无论在线与否都保持，保证代理被关闭/重新拉起后状态能自愈，
     且页面侧无需刷新。在线时用更长间隔，仅做轻量探活。 */
  function startPolling() {
    if (pollStarted) return;
    if (typeof setInterval !== "function") return;   // 极少数无定时器环境（如测试沙箱）
    pollStarted = true;
    pollTimer = setInterval(function () {
      ping(state === "online" ? 2000 : 1500).catch(function () {});
    }, POLL_INTERVAL);
  }

  /* 注册「离线 -> 在线」恢复回调（用于弹「引擎已重新连接」提示）。 */
  function onRestore(cb) { if (typeof cb === "function") restoreCbs.push(cb); }

  /* 走子层遇到连接拒绝/管道中断时立即翻离线，缩短后续等待。 */
  function markOffline() { setOffline(); }

  function getState() { return state; }
  function getHealth() { return health; }

  // 页面加载即启动后台复检（不阻塞），让状态灯/走子层始终有较新的结论。
  startPolling();

  return {
    get: get,
    ping: ping,
    waitReady: waitReady,
    onRestore: onRestore,
    markOffline: markOffline,
    state: getState,
    health: getHealth
  };
})();
