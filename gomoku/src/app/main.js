/* ================================================================
   十、初始化
   ================================================================ */
bindGameUI();
initStarfield();
bindLearnUI();
renderLessonList();
renderLesson();
bindResize($("gameCanvas"), $("gameBoardWrap"), renderGameCanvas);
bindResize($("learnCanvas"), $("learnBoardWrap"), renderLessonBoard);
bindBattleUI();
bindResize($("battleCanvas"), $("battleBoardWrap"), renderBattle);
bindPuzzleUI();
bindResize($("puzzleCanvas"), $("puzzleBoardWrap"), renderPuzzle);
resetGame();

/* 新手引导：首次访问显示 */
(function(){
  var guideSeen = localStorage.getItem("gomoku_guide_seen");
  var overlay = $("guideOverlay");
  var closeBtn = $("guideClose");
  if(!overlay) return;
  if(!guideSeen){
    setTimeout(function(){ overlay.classList.add("on"); }, 500);
  }
  closeBtn.addEventListener("click", function(){
    overlay.classList.remove("on");
    localStorage.setItem("gomoku_guide_seen", "1");
  });
  overlay.addEventListener("click", function(e){
    if(e.target === overlay){
      overlay.classList.remove("on");
      localStorage.setItem("gomoku_guide_seen", "1");
    }
  });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && overlay.classList.contains("on")){
      overlay.classList.remove("on");
      localStorage.setItem("gomoku_guide_seen", "1");
    }
  });
  /* 设置面板「查看新手引导」按钮 */
  var viewGuideBtn = $("btnViewGuide");
  if(viewGuideBtn){
    viewGuideBtn.addEventListener("click", function(){
      overlay.classList.add("on");
    });
  }
})();

/* 键盘快捷键系统：常用操作一键触达（Ctrl+数字/字母） */
(function(){
  var SHORTCUTS = {
    "1": { label: "入门 AI", action: function(){ _switchDiff("easy"); } },
    "2": { label: "进阶 AI", action: function(){ _switchDiff("hard"); } },
    "3": { label: "大师 AI", action: function(){ _switchDiff("dsp"); } },
    "4": { label: "终极 AI", action: function(){ _switchDiff("ultra"); } },
    "g": { label: "新游戏", action: function(){ resetGame(); } },
    "r": { label: "复盘", action: function(){ openReviewQuick(); } },
    "h": { label: "提示", action: function(){ hintMove(); } },
    "e": { label: "导出", action: function(){ exportGames(); } },
    "f": { label: "收藏", action: function(){ toggleFavorite(); } },
    "n": { label: "新手引导", action: function(){ $("guideOverlay").classList.add("on"); } }
  };

  function _switchDiff(diff){
    var seg = $("diffSeg");
    if(!seg) return;
    seg.querySelectorAll(".seg-item").forEach(function(b){
      b.classList.toggle("active", b.dataset.diff === diff);
    });
    if(typeof Game !== "undefined" && Game){
      Game.difficulty = diff;
      toast("AI 难度：" + DIFF_CFG[diff].label);
    }
  }

  function openReviewQuick(){
    var overlay = $("reviewOverlay");
    if(overlay && typeof Game !== "undefined" && Game && Game.history.length > 0){
      if(typeof renderReview === "function") renderReview();
      overlay.classList.add("on");
    }else{
      toast("还没有对局可复盘");
    }
  }

  document.addEventListener("keydown", function(e){
    if(!e.ctrlKey || e.altKey || e.metaKey) return;
    var key = e.key.toLowerCase();
    var sc = SHORTCUTS[key];
    if(sc){
      e.preventDefault();
      sc.action();
      toast("快捷键：" + sc.label);
    }
  });
})();

/* 引擎预热：页面加载后后台预启动引擎，减少首次对局冷启动 */
(function(){
  setTimeout(function(){
    if(typeof ProxyHealth === "object" && ProxyHealth){
      ProxyHealth.get().then(function(h){
        if(h.state === "offline"){
          // 代理离线时触发冷启动检测
          ProxyHealth.waitReady(3000).then(function(h2){
            if(h2.state === "online"){
              toast("引擎已预热就绪");
            }
          });
        }
      });
    }
  }, 2000);
})();

/* 名局回放 */
(function(){
  var fOpen = $("famousOpen");
  var fOverlay = $("famousOverlay");
  var fClose = $("famousClose");
  if(!fOpen || !fOverlay) return;
  fOpen.addEventListener("click", function(){
    if(typeof renderFamousGames === "function") renderFamousGames();
    fOverlay.classList.add("on");
  });
  fClose.addEventListener("click", function(){
    fOverlay.classList.remove("on");
  });
  fOverlay.addEventListener("click", function(e){
    if(e.target === fOverlay) fOverlay.classList.remove("on");
  });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && fOverlay.classList.contains("on")){
      fOverlay.classList.remove("on");
    }
  });
})();

/* A/B 测试 */
(function(){
  var abOpen = $("abOpen");
  var abOverlay = $("abOverlay");
  var abClose = $("abClose");
  var abStart = $("abStart");
  if(!abOpen || !abOverlay) return;
  
  abOpen.addEventListener("click", function(){
    abOverlay.classList.add("on");
    // 重置配置
    var configA = abOverlay.querySelectorAll(".ab-select")[0].querySelectorAll(".ab-opt");
    var configB = abOverlay.querySelectorAll(".ab-select")[1].querySelectorAll(".ab-opt");
    var games = abOverlay.querySelectorAll(".ab-select")[2].querySelectorAll(".ab-opt");
    configA.forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-config") === AB_STATE.aConfig); });
    configB.forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-config") === AB_STATE.bConfig); });
    games.forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-games") === String(AB_STATE.games)); });
    renderABResult();
  });
  
  abClose.addEventListener("click", function(){
    abOverlay.classList.remove("on");
  });
  
  abOverlay.addEventListener("click", function(e){
    if(e.target === abOverlay) abOverlay.classList.remove("on");
  });
  
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && abOverlay.classList.contains("on")){
      abOverlay.classList.remove("on");
    }
  });
  
  abStart.addEventListener("click", function(){
    // 读取配置
    var configA = abOverlay.querySelectorAll(".ab-select")[0].querySelector(".ab-opt.active");
    var configB = abOverlay.querySelectorAll(".ab-select")[1].querySelector(".ab-opt.active");
    var games = abOverlay.querySelectorAll(".ab-select")[2].querySelector(".ab-opt.active");
    if(configA) AB_STATE.aConfig = configA.getAttribute("data-config");
    if(configB) AB_STATE.bConfig = configB.getAttribute("data-config");
    if(games) AB_STATE.games = parseInt(games.getAttribute("data-games"));
    startABTest();
  });
  
  // 配置选择绑定
  abOverlay.querySelectorAll(".ab-select").forEach(function(sel, si){
    sel.addEventListener("click", function(ev){
      var b = ev.target.closest(".ab-opt");
      if(!b) return;
      sel.querySelectorAll(".ab-opt").forEach(function(x){ x.classList.remove("active"); });
      b.classList.add("active");
    });
  });
})();



/* 合规底子 + 战绩/成就/每日挑战 初始化 */
if(typeof GA !== "undefined" && GA.initCompliance) GA.initCompliance();   // 埋点/崩溃上报/隐私弹窗/采集开关/防沉迷
if(typeof bindProgressUI === "function") bindProgressUI();                 // 战绩渲染 + 每日挑战
if(typeof initFocusTraps === "function") initFocusTraps();                  // 1.8 焦点陷阱

/* 擂台赛初始化 */
(function(){
  var tzOpen = $("tournamentOpen");
  var tzOverlay = $("tournamentOverlay");
  var tzStart = $("tournamentStart");
  var tzReset = $("tournamentReset");
  var tzClose = $("tournamentClose");
  if(!tzOpen || !tzOverlay) return;
  // 打开弹窗
  tzOpen.addEventListener("click", function(){
    if(typeof renderTournament === "function") renderTournament();
    tzOverlay.classList.add("on");
  });
  // 关闭弹窗
  tzClose.addEventListener("click", function(){
    tzOverlay.classList.remove("on");
  });
  tzOverlay.addEventListener("click", function(e){
    if(e.target === tzOverlay) tzOverlay.classList.remove("on");
  });
  // 开始/继续
  tzStart.addEventListener("click", function(){
    if(typeof tournamentStart === "function") tournamentStart();
  });
  // 重置
  tzReset.addEventListener("click", function(){
    if(typeof _resetTournament === "function"){
      _resetTournament();
      if(typeof renderTournament === "function") renderTournament();
      toast("擂台赛已重置");
    }
  });
  // Esc 关闭
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && tzOverlay.classList.contains("on")){
      tzOverlay.classList.remove("on");
    }
  });
})();

/* ================================================================
   十一、页面生命周期（运行关闭自动清理）
   打开页面 → 代理登记 +1；页面关闭 → 登记 -1；全部页面关闭 5s 后，
   代理自动终止所有引擎子进程并退出（含 Rapfi/弈心/FIGRID 等）。
   刷新页面安全：新页面 load 的 /hello 在 5s 宽限内补上，代理不会误退。
   ================================================================ */
(function(){
  var PROXY = "http://127.0.0.1:8766";   // 与 ai/remote_move.js 的 LLM_PROXY 一致（改端口要两处一起改）
  var byeSent = false;
  var helloOk = false;                    // /hello 登记成功标志
  function send(path){
    try{
      return fetch(PROXY + path, {
        method: "POST",
        keepalive: true,                  // pagehide 时保证请求发出
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
    }catch(e){ return null; }
  }
  function registerHello(){
    // /hello 失败自动重试（每 5s）：解决「先开页面、代理后起」时代理收不到登记、
    // 误判无页面而自杀、页面也一直显示未连接的问题。成功后停止（心跳保活已接管）。
    send("/hello").then(function(res){
      if(res && res.ok){ helloOk = true; }
    }).catch(function(){});
    if(!helloOk) setTimeout(registerHello, 5000);
  }
  registerHello();
  setInterval(function(){                  // 心跳保活（静默，不弹 UI）
    try{ fetch(PROXY + "/health?fast=1&_=" + Date.now()).catch(function(){}); }catch(e){}
  }, 15000);
  function onHide(){
    if(byeSent) return;                    // pagehide 与 beforeunload 双保险，只发一次
    byeSent = true;
    send("/bye");
  }
  window.addEventListener("pagehide", onHide);
  window.addEventListener("beforeunload", onHide);
})();
