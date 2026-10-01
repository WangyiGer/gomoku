/* ================================================================
   初始化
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
resetGame();

/* ================================================================
   页面生命周期（运行关闭自动清理）
   打开页面 → 代理登记 +1；页面关闭 → 登记 -1；全部页面关闭 5s 后，
   代理自动终止所有引擎子进程并退出（含 Rapfi/弈心/FIGRID 等）。
   ================================================================ */
(function(){
  var PROXY = "http://127.0.0.1:8766";
  var byeSent = false;
  var helloOk = false;
  function send(path){
    try{
      return fetch(PROXY + path, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
    }catch(e){ return null; }
  }
  function registerHello(){
    send("/hello").then(function(res){
      if(res && res.ok){ helloOk = true; }
    }).catch(function(){});
    if(!helloOk) setTimeout(registerHello, 5000);
  }
  registerHello();
  setInterval(function(){
    try{ fetch(PROXY + "/health?fast=1&_=" + Date.now()).catch(function(){}); }catch(e){}
  }, 15000);
  function onHide(){
    if(byeSent) return;
    byeSent = true;
    send("/bye");
  }
  window.addEventListener("pagehide", onHide);
  window.addEventListener("beforeunload", onHide);
})();
