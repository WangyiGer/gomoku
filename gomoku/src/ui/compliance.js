/* ================================================================
   ui/compliance：运营与合规层
   - 埋点 track()：对局开始/难度切换/复盘查看/导出等事件写 localStorage 事件日志
   - 崩溃上报：window.onerror + unhandledrejection 收集到本地错误日志（可导出排查）
   - 数据采集知情开关：GA.collect() 决定对局是否写入存档（默认开，可关）
   - 首次进入合规弹窗：隐私政策 / 用户协议 / 防沉迷提示，同意后才正式采集
   - 每日对局时长提醒：当天累计对弈超阈值 toast 提醒（防沉迷提示）
   全部本地持久化（localStorage），不联网上传——仅做合规底子与可追溯。
   ================================================================ */
const GA = (function(){
  var PREFS_KEY = "gomoku_prefs";
  var EVT_KEY = "gomoku_events";
  var ERR_KEY = "gomoku_errors";
  var DAILY_HINT_MIN = 120;          // 每天对弈满 120 分钟提醒一次（防沉迷提示）
  var prefs = { collect: true, agreed: false, dailyMin: 0, dailyDate: "" };
  try{
    var _p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    for(var k in _p) if(_p.hasOwnProperty(k)) prefs[k] = _p[k];
  }catch(e){}

  function save(){
    try{ localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }catch(e){}
  }
  function loadArr(key, fallback){
    try{ var v = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(v) ? v : fallback; }catch(e){ return fallback; }
  }
  function storeArr(key, arr, cap){
    if(arr.length > cap) arr = arr.slice(-cap);
    try{ localStorage.setItem(key, JSON.stringify(arr)); }catch(e){}
    return arr;
  }
  /* 埋点：记录一条事件（对局开始/难度/复盘/导出/同意等）。事件日志上限 200 条，滚动保留最近。 */
  function track(ev, data){
    if(!prefs.collect || !prefs.agreed) return;   // 未同意协议时不采集（含拒绝后）
    var list = loadArr(EVT_KEY, []);
    list.push({ t: Date.now(), ev: ev, d: data || null });
    storeArr(EVT_KEY, list, 200);
  }
  /* 崩溃/错误上报：window.onerror + unhandledrejection 统一收集（上限 60 条）。 */
  function captureError(msg, src, line, col, err){
    if(!prefs.collect || !prefs.agreed) return;   // 未同意协议时不采集（含拒绝后）
    try{
      var list = loadArr(ERR_KEY, []);
      list.push({
        t: Date.now(),
        msg: String(msg || "").slice(0, 300),
        src: src ? String(src).slice(0, 200) : null,
        loc: line ? (line + (col ? ":" + col : "")) : null,
        stack: err && err.stack ? String(err.stack).slice(0, 500) : null
      });
      storeArr(ERR_KEY, list, 60);
    }catch(e){}
  }
  /* 采集开关：供对局存档判断（尊重用户知情选择） */
  function collect(){ return !!prefs.collect; }
  function setCollect(v){ prefs.collect = !!v; save(); }
  function agreed(){ return !!prefs.agreed; }
  function setAgreed(){ prefs.agreed = true; save(); }
  /* 导出事件/错误日志（供排查，不在网上传） */
  function exportLogs(kind){
    var key = kind === "err" ? ERR_KEY : EVT_KEY;
    var list = loadArr(key, []);
    if(!list.length){ toast(kind === "err" ? "还没有错误日志" : "还没有事件日志"); return; }
    try{
      var blob = new Blob([JSON.stringify(list, null, 2)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "gomoku-" + (kind === "err" ? "errors" : "events") + "-" + Date.now() + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ URL.revokeObjectURL(a.href); }, 3000);
    }catch(e){ toast("导出失败"); }
  }
  /* 每日对局时长：跨天重置，累计满阈值提醒一次 */
  function addPlayMinutes(mins){
    var today = new Date().toISOString().slice(0, 10);
    if(prefs.dailyDate !== today){ prefs.dailyDate = today; prefs.dailyMin = 0; }
    var before = prefs.dailyMin;
    prefs.dailyMin += mins;
    save();
    if(before < DAILY_HINT_MIN && prefs.dailyMin >= DAILY_HINT_MIN){
      toast("已连续对弈 " + DAILY_HINT_MIN + " 分钟，注意休息、保护视力");
    }
  }
  /* 对局时长钩子：开始记录时间戳，结束结算累计分钟并触发防沉迷提醒 */
  var _sessionStart = 0;
  function startSession(){ _sessionStart = Date.now(); }
  function endSession(){
    if(!_sessionStart) return;
    var mins = Math.round((Date.now() - _sessionStart) / 60000);
    _sessionStart = 0;
    if(mins > 0) addPlayMinutes(mins);
  }
  /* 合规弹窗：标签页切换 + 入口链接 + 首次进入展示 */
  function _bindComplianceUI(){
    var tabs = document.querySelectorAll(".compliance-tabs button");
    tabs.forEach(function(btn){
      btn.addEventListener("click", function(){
        tabs.forEach(function(b){ b.classList.remove("active"); });
        btn.classList.add("active");
        showComplianceSection(btn.getAttribute("data-sec"));
      });
    });
    var mask = $("complianceOverlay");
    if(mask){
      ["openPrivacy", "openAgreement", "openCollect"].forEach(function(id, i){
        var el = $(id);
        if(el) el.addEventListener("click", function(){
          var secs = ["privacy", "agreement", "collect"];
          tabs.forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-sec") === secs[i]); });
          showComplianceSection(secs[i]);
          mask.classList.add("on");
        });
      });
      var openLogs = $("openLogs");
      if(openLogs) openLogs.addEventListener("click", function(){ exportLogs("err"); });
    }
    var agreeBtn = $("complianceAgree");
    if(agreeBtn) agreeBtn.addEventListener("click", function(){
      setAgreed();
      if(mask) mask.classList.remove("on");
      track("compliance_agree");
    });
    var closeBtn = $("complianceClose");
    if(closeBtn && mask) closeBtn.addEventListener("click", function(){
      // 「暂不同意」= 未授权采集：必须同时关闭采集开关。否则 saveGameRecord / track /
      // captureError 只查 collect()（默认 true）会在用户明确拒绝后继续写库，
      // 与本文件「同意后才正式采集」的约定相悖。同意后可再打开开关恢复采集。
      setCollect(false);
      mask.classList.remove("on");
    });
  }
  function showComplianceSection(sec){
    document.querySelectorAll(".compliance-body .sec").forEach(function(s){ s.classList.remove("active"); });
    var target = document.getElementById("sec-" + sec);
    if(target) target.classList.add("active");
  }
  /* 首次进入合规弹窗：隐私政策 / 用户协议 / 防沉迷提示，同意后才正式采集 */
  function initCompliance(){
    window.addEventListener("error", function(e){
      captureError(e.message, e.filename, e.lineno, e.colno, e.error);
    });
    window.addEventListener("unhandledrejection", function(e){
      captureError(e.reason && (e.reason.message || e.reason), null, null, null, e.reason);
    });
    var mask = $("complianceOverlay");
    _bindComplianceUI();
    var sw = $("complianceCollect");
    if(sw){
      var paint = function(){ sw.classList.toggle("on", collect()); sw.setAttribute("aria-checked", collect()); };
      paint();
      sw.addEventListener("click", function(){ setCollect(!collect()); paint(); });
    }
    if(mask && !agreed()) mask.classList.add("on");
    /* 1.8: complianceOverlay Esc 关闭（仅同意后可关） */
    document.addEventListener("keydown", function(ev){
      if(ev.key === "Escape" && mask.classList.contains("on") && agreed()) mask.classList.remove("on");
    });
  }
  return {
    initCompliance: initCompliance, track: track,
    collect: collect, setCollect: setCollect,
    agreed: agreed, setAgreed: setAgreed,   // 同意状态对模块可见（saveGameRecord 需与 collect 联合判定）
    captureError: captureError, exportLogs: exportLogs,
    addPlayMinutes: addPlayMinutes, startSession: startSession, endSession: endSession
  };
})();
