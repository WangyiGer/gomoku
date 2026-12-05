/* ================================================================
   十、初始化
   ================================================================ */

/* 动态面板必须先于一切 bind*UI() 注入 DOM：设置、合规·每日挑战、擂台·战绩·新手引导等弹窗
   已从 template.html 移到 JS 动态渲染（settings/overlays/more.js）。若注入晚于 bindGameUI()，
   #settingsOverlay / #soundSwitch / #guideOverlay 等元素此刻尚不存在，addEventListener 会空指针，
   导致 bindGameUI 整段中断（齿轮打不开设置、音效开关绑不上、新手引导被跳过）。三个 inject 均幂等。 */
if(typeof injectSettingsPanel === "function") injectSettingsPanel();
if(typeof injectOverlays === "function") injectOverlays();
if(typeof injectMoreOverlays === "function") injectMoreOverlays();

bindGameUI();
initStarfield();
bindLearnUI();
renderLessonList();
renderLesson();
bindResize($("gameCanvas"), $("gameBoardWrap"), renderGameCanvas);
bindResize($("learnCanvas"), $("learnBoardWrap"), renderLessonBoard);
bindBattleUI();
if(typeof bindTrainUI === "function") bindTrainUI();
if(typeof bindSelfplayQueue === "function") bindSelfplayQueue();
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
    "1": { label: "陪练", action: function(){ _switchDiff("easy"); } },
    "2": { label: "对手", action: function(){ _switchDiff("hard"); } },
    "3": { label: "大模型", action: function(){ _switchDiff("dsp"); } },
    "4": { label: "极限", action: function(){ _switchDiff("ultra"); } },
    "g": { label: "新游戏", action: function(){ resetGame(); } },
    "r": { label: "复盘", action: function(){ openReviewQuick(); } },
    "h": { label: "提示", action: function(){ hintMove(); } },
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
      toast("对手强度：" + DIFF_CFG[diff].label);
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

/* 棋型识别训练：快速识别棋型小游戏 */
(function(){
  var PATTERNS = [
    { type: "live3", stones: [[7,6],[7,7],[7,8]], answer: "活三" },
    { type: "rushed4", stones: [[7,5],[7,6],[7,7],[7,8]], answer: "冲四" },
    { type: "live4", stones: [[7,5],[7,6],[7,7],[7,8]], answer: "活四" },
    { type: "five", stones: [[7,5],[7,6],[7,7],[7,8],[7,9]], answer: "连五" },
    { type: "live3", stones: [[6,7],[7,7],[8,7]], answer: "活三" },
    { type: "rushed4", stones: [[6,6],[7,7],[8,8],[9,9]], answer: "冲四" },
    { type: "live4", stones: [[5,7],[6,7],[7,7],[8,7]], answer: "活四" },
    { type: "five", stones: [[6,5],[7,6],[8,7],[9,8],[10,9]], answer: "连五" }
  ];
  
  var canvas = $("patternCanvas");
  if(!canvas) return;
  var ctx = canvas.getContext("2d");
  var currentPattern = null;
  var correctCount = 0;
  var totalCount = 0;

  function drawPattern(stones){
    var w = 300, h = 300;
    var cell = 20;
    var offset = (w - cell * 15) / 2;
    
    // 绘制棋盘背景
    ctx.fillStyle = "#d4a574";
    ctx.fillRect(0, 0, w, h);
    
    // 绘制网格线
    ctx.strokeStyle = "#8b6914";
    ctx.lineWidth = 0.5;
    for(var i = 0; i < 15; i++){
      ctx.beginPath();
      ctx.moveTo(offset + i * cell, offset);
      ctx.lineTo(offset + i * cell, offset + 14 * cell);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(offset, offset + i * cell);
      ctx.lineTo(offset + 14 * cell, offset + i * cell);
      ctx.stroke();
    }
    
    // 绘制棋子
    stones.forEach(function(s){
      var x = offset + s[1] * cell;
      var y = offset + s[0] * cell;
      // 黑子
      ctx.fillStyle = "#1a1a1a";
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function nextPattern(){
    var idx = Math.floor(Math.random() * PATTERNS.length);
    currentPattern = PATTERNS[idx];
    drawPattern(currentPattern.stones);
    // 重置按钮状态
    document.querySelectorAll(".pattern-opt").forEach(function(b){
      b.classList.remove("correct", "wrong");
    });
    var result = $("patternResult");
    result.textContent = "选择正确的棋型";
    result.className = "pattern-result";
  }

  // 绑定选项按钮
  document.querySelectorAll(".pattern-opt").forEach(function(btn){
    btn.addEventListener("click", function(){
      var selected = btn.dataset.type;
      var isCorrect = (selected === currentPattern.type);
      totalCount++;
      
      if(isCorrect){
        correctCount++;
        btn.classList.add("correct");
        var result = $("patternResult");
        result.textContent = "✓ 正确！这是" + currentPattern.answer;
        result.className = "pattern-result correct";
        setTimeout(nextPattern, 1000);
      }else{
        btn.classList.add("wrong");
        // 高亮正确答案
        document.querySelectorAll(".pattern-opt").forEach(function(b){
          if(b.dataset.type === currentPattern.type) b.classList.add("correct");
        });
        var result = $("patternResult");
        result.textContent = "✗ 错误！这是" + currentPattern.answer;
        result.className = "pattern-result wrong";
        setTimeout(nextPattern, 1500);
      }
    });
  });

  // 初始化
  setTimeout(nextPattern, 1000);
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

/* 挑战模块（每日挑战 / 擂台赛 / 名局回放 / A·B 测试）的入口按钮已按需求下线，
   打开弹窗的事件绑定一并移除。progress.js 中这些模块的弹窗 DOM 与渲染/进度函数
   暂保留为不可达代码（已无任何入口），留待后续代码整理时统一物理删除。 */

/* A/B 测试入口已随挑战模块下线（startABTest/renderABResult 定义保留在 progress.js，当前不可达）。 */

/* 合规底子 + 战绩/成就/每日挑战 初始化 */
if(typeof GA !== "undefined" && GA.initCompliance) GA.initCompliance();   // 埋点/崩溃上报/隐私弹窗/采集开关/防沉迷
if(typeof bindProgressUI === "function") bindProgressUI();                 // 战绩渲染 + 每日挑战
if(typeof initFocusTraps === "function") initFocusTraps();                  // 1.8 焦点陷阱（动态面板已在文件头部、bind*UI 之前注入）

/* 擂台赛入口已随挑战模块下线（tournamentStart/renderTournament 等定义保留在 progress.js，当前不可达）。 */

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
    
    /* 清理 AI Worker（终止所有计算） */
    try{
      if(typeof _aiWorker !== "undefined" && _aiWorker){
        _aiWorker.terminate();
      }
    }catch(e){}
    
    /* 停止所有定时器（残局计时、AI 超时等） */
    try{
      if(typeof PuzzleStopTimer === "function") PuzzleStopTimer();
      if(typeof Puzzle !== "undefined" && Puzzle._aiTimeoutId){
        clearTimeout(Puzzle._aiTimeoutId);
        Puzzle._aiTimeoutId = null;
      }
    }catch(e){}
    
    /* 清理 Worker 待处理消息 */
    try{
      if(typeof _workerPending !== "undefined"){
        _workerPending.clear();
      }
    }catch(e){}
    
    /* 通知代理页面关闭 */
    send("/bye");
  }
  window.addEventListener("pagehide", onHide);
  window.addEventListener("beforeunload", onHide);

  /* 回到前台 / bfcache 恢复时立即补一次保活心跳。
     浏览器在标签进入后台后会把 setInterval 激进节流（约 5 分钟后最低 1 次/5 分钟），
     系统休眠时定时器完全冻结；用户切出页面办事或休眠片刻再回来时，若不主动补心跳，
     代理可能已按心跳超时判定页面崩溃而退出，表现为「引擎连不上 / 存档失败」。
     这里在页面重新可见的瞬间立刻 ping 一次 /health 刷新存活时间（/health 不改变
     /hello、/bye 维护的页面计数，故可重复发送，不会造成计数虚高）。 */
  function onResume(){
    try{ fetch(PROXY + "/health?fast=1&_=" + Date.now()).catch(function(){}); }catch(e){}
  }
  document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible") onResume();
  });
  window.addEventListener("pageshow", onResume);
})();
