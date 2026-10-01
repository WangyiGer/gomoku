/* ================================================================
   ui/wait_panel：AI 思考时的趣味等待面板
   - 推演雷达动画（纯 CSS）
   - 引擎档专属「引擎思考仪表盘」（eng/ultra）：熔岩主题 + 阶段轮播 + 搜索进度条
   - 棋谚/冷知识轮播
   - 已等待实时计时
   - 点击星尘涟漪（解压）
   - 「猜下一手」/「放弃等待」
   ================================================================ */
const WaitUI = (function(){
  var mask, card, factEl, timerEl, titleEl, guessHintEl;
  var engEl, engNameEl, engBadgeEl, engPhaseEl, engFillEl;
  var t0 = 0, timerId = null, factId = null, engId = null, factIdx = 0, guessing = false;

  var ENG_PHASES = [
    "生成候选点 · 扫描棋盘局势",
    "评估每一路进攻与防守威胁",
    "αβ 深度搜索 · 剪掉无效分支",
    "VCF 连续冲四 · 试探杀棋可能",
    "查开局库 · 调取历史最优",
    "权衡步调 · 计算胜率变化",
    "锁定应手 · 即将出手",
  ];
  var FACTS = [
    "五子棋起源于中国，古称「连五子」，已有数千年历史。",
    "现代职业五子棋的国际组织 RIF（国际连珠联盟）成立于 1988 年。",
    "「先为不可胜，以待敌之可胜」——顶级棋手总是先守住，再等对手犯错。",
    "一子落错，满盘皆输：五子棋的每一手都可能直接决定胜负。",
    "活三本身不可怕，可怕的是你压根没看见它。",
    "职业棋手算的不只是下一步，而是之后十几手的攻防变化。",
    "「敌之要点，即我之要点」：最好的点常常是双方都想占的点。",
    "冲四必须应，活四基本无解——见到活四，胜负已定。",
    "五子棋在日本被发展为「连珠」，并加入禁手规则来平衡黑棋先手优势。",
    "最强的进攻往往藏在防守里：先让自己无懈可击，再一击致命。",
    "天元（棋盘正中心 H8）是开局最常见的第一手，四通八达。",
    "双活三、四三、双四，都是一手制胜的「必杀形」。",
    "别把棋下散：棋子连成一片，力量才会汇聚。",
    "Rapfi、弈心是世界顶级五子棋引擎，多次在 Gomocup 国际大赛夺冠。",
    "「宁失一子，不失一先」：在五子棋里，主动权极其珍贵。",
    "边角是「死地」：棋子越靠近中心，能发展的方向就越多。"
  ];
  var COL_LETTERS = "ABCDEFGHIJKLMNO";
  function coordLabel(r, c){ return COL_LETTERS[c] + (15 - r); }

  function renderFact(i){
    factEl.classList.add("swap");
    setTimeout(function(){
      factEl.textContent = FACTS[i % FACTS.length];
      factEl.classList.remove("swap");
    }, 280);
  }
  function fmt(ms){
    var s = Math.floor(ms/1000);
    return Math.floor(s/60) + ":" + ("0" + (s%60)).slice(-2);
  }

  function startEng(diff){
    var name = "", badge = "";
    if(diff === "ultra"){
      name = "Rapfi 2025 · Gomocup 冠军";
      badge = "不限时长 · 全力推演";
    }else{
      var eng = (Game && Game._engName) || "rapfi";
      name = (typeof ENGINE_LABELS !== "undefined" && ENGINE_LABELS[eng]) || "离线引擎";
      badge = eng === "rapfi25" ? "Gomocup 冠军"
        : eng === "yixin18" ? "真本尊 · 孙锴原创"
        : eng === "yixin" ? "六连冠 · 强算力"
        : eng === "figrid" ? "NNUE α-β"
        : "深度推演";
    }
    engNameEl.textContent = name;
    engBadgeEl.textContent = badge;
    var pi = 0;
    engPhaseEl.textContent = ENG_PHASES[0];
    clearInterval(engId);
    engId = setInterval(function(){
      pi = (pi + 1) % ENG_PHASES.length;
      engPhaseEl.textContent = ENG_PHASES[pi];
    }, 1500);
  }

  function show(diff){
    mask = mask || document.getElementById("waitMask");
    card = card || document.getElementById("waitCard") || mask.querySelector(".wait-card");
    factEl = factEl || document.getElementById("waitFact");
    timerEl = timerEl || document.getElementById("waitTimer");
    titleEl = titleEl || document.getElementById("waitTitle");
    guessHintEl = guessHintEl || document.getElementById("waitGuessHint");
    engEl = engEl || document.getElementById("waitEng");
    engNameEl = engNameEl || document.getElementById("waitEngName");
    engBadgeEl = engBadgeEl || document.getElementById("waitEngBadge");
    engPhaseEl = engPhaseEl || document.getElementById("waitEngPhase");
    engFillEl = engFillEl || document.getElementById("waitEngFill");
    if(mask.classList.contains("on")) return;
    t0 = Date.now();
    factIdx = Math.floor(Math.random() * FACTS.length);
    factEl.textContent = FACTS[factIdx];
    Game._guess = null;
    exitGuess(true);
    var isEng = diff === "eng" || diff === "ultra";
    titleEl.textContent = isEng
      ? (diff === "ultra" ? "冠军引擎全力推演中" : "离线引擎熔炉运转中")
      : (diff === "dsp" ? "大模型深度思考中" : "AI 深度推演中");
    if(isEng){
      mask.classList.add("eng");
      engEl.hidden = false;
      engFillEl.style.animation = "none";
      void engFillEl.offsetWidth;
      engFillEl.style.animation = "";
      startEng(diff);
    }else{
      mask.classList.remove("eng");
      engEl.hidden = true;
      clearInterval(engId);
    }
    mask.classList.add("on");
    clearInterval(timerId);
    timerId = setInterval(function(){
      timerEl.textContent = "已等待 " + fmt(Date.now() - t0);
    }, 500);
    clearInterval(factId);
    factId = setInterval(function(){ factIdx++; renderFact(factIdx); }, 4000);
  }
  function hide(){
    if(mask) mask.classList.remove("on", "guessing", "eng");
    clearInterval(timerId); clearInterval(factId); clearInterval(engId);
    guessing = false;
    Game._guess = null;
    if(guessHintEl) guessHintEl.hidden = true;
  }

  function startGuess(){
    guessing = true;
    mask.classList.add("guessing");
    guessHintEl.hidden = false;
    guessHintEl.textContent = "点击棋盘空位，猜 AI 这一手会下在哪（点我取消猜点）";
  }
  function exitGuess(silent){
    guessing = false;
    mask.classList.remove("guessing");
    guessHintEl.hidden = true;
  }
  function handleBoardClick(r, c){
    if(!guessing) return false;
    if(!inBoard(r, c) || Game.board[r][c]){
      guessHintEl.textContent = "那不是合法空位，再点一次（点我取消）";
      return true;
    }
    Game._guess = { r:r, c:c };
    exitGuess();
    factEl.textContent = "你猜 AI 下在 " + coordLabel(r, c) + "，等它落子揭晓～";
    return true;
  }
  function reveal(actualR, actualC){
    var g = Game._guess;
    Game._guess = null;
    if(!g) return "";
    if(g.r === actualR && g.c === actualC){
      return "猜点：你猜的 " + coordLabel(g.r, g.c) + " 完全正确，预判如神！";
    }
    return "猜点：你猜 " + coordLabel(g.r, g.c) + "，AI 实际下在 " + coordLabel(actualR, actualC) + "，再接再厉";
  }

  function spawnRipple(x, y){
    var rip = document.createElement("span");
    rip.className = "wait-ripple";
    rip.style.left = x + "px"; rip.style.top = y + "px";
    mask.appendChild(rip);
    setTimeout(function(){ if(rip.parentNode) rip.parentNode.removeChild(rip); }, 750);
  }

  function init(){
    mask = document.getElementById("waitMask");
    factEl = document.getElementById("waitFact");
    timerEl = document.getElementById("waitTimer");
    titleEl = document.getElementById("waitTitle");
    guessHintEl = document.getElementById("waitGuessHint");
    mask.addEventListener("click", function(ev){
      if(guessing) return;
      if(ev.target.closest(".wait-btn") || ev.target.closest(".wait-guesshint")) return;
      var rect = mask.getBoundingClientRect();
      spawnRipple(ev.clientX - rect.left, ev.clientY - rect.top);
    });
    document.getElementById("waitGuessBtn").addEventListener("click", startGuess);
    document.getElementById("waitGiveUpBtn").addEventListener("click", function(){
      if(confirm("确定放弃等待并作废当前对局吗？")) resetGame();
    });
    guessHintEl.addEventListener("click", function(){ exitGuess(); });
  }

  return { init:init, show:show, hide:hide, handleBoardClick:handleBoardClick, reveal:reveal };
})();
WaitUI.init();
