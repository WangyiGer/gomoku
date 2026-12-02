/* ================================================================
   复盘 What-if 分支推演
   ----------------------------------------------------------------
   从终局复盘的任意一手分叉：以「前 ply-1 手」为基底新开一局，
   第 ply 手的颜色方继续落子；推演局不写战绩 / 不进擂台 / 不弹复盘。

   状态全部挂在 WhatIf 上：
     origin       原局快照（深拷贝，分支回写绝不污染它）
     basePly      分叉手数（1-based，被替换的那一棋）
     originProbs  原局胜率轨迹副本（黑方视角，与原局手数对齐）
     branchProbs  分支胜率轨迹（黑方视角，与分支 history 对齐）

   绑定的 DOM id：whatifBar / whatifText / whatifCmpCanvas / whatifCmp /
                 whatifBack / whatifExit（快照条入口按钮 #reviewWhatif
                 在 ui_core.js 的 updateSnapbar 内幂等绑定）。
   ================================================================ */
var WhatIf = {
  active: false,        // 当前是否处于推演局
  origin: null,         // 原局快照：{ history, win, playerColor, difficulty, forbid,
                        //   mode, engName, probTrace, reviewType, reviewSub, result }
  basePly: 0,           // 分叉手数（1-based）
  originProbs: [],      // 原线胜率副本
  branchProbs: []       // 分支胜率（与分支 history 对齐）
};

/* 当前是否在推演局（外部 UI 判定用） */
function whatifActive(){
  return !!WhatIf.active;
}

/* 由终局状态推导玩家视角结果字符串（win / lose / draw），仅作快照留档 */
function whatifResultOf(g){
  if(g && g.win){
    if(g.win.color === 0) return "draw";
    return g.win.color === g.playerColor ? "win" : "lose";
  }
  return (g && g._reviewType) || "draw";
}

/* 深拷贝原局快照（history / win.line / probTrace 都必须独立，避免分支回写污染） */
function whatifSnapshotOrigin(){
  var history = (Game.history || []).map(function(m){
    return { r: m.r, c: m.c, color: m.color };
  });
  var win = null;
  if(Game.win){
    win = { color: Game.win.color, line: null };
    if(Game.win.line){
      win.line = Game.win.line.map(function(pt){ return { r: pt.r, c: pt.c }; });
    }
  }
  return {
    history: history,
    win: win,
    playerColor: Game.playerColor,
    difficulty: Game.difficulty,
    forbid: !!Game.forbid,
    mode: Game.mode,
    engName: Game._engName,
    probTrace: (Game._probTrace || []).slice(),
    reviewType: Game._reviewType || null,
    reviewSub: Game._reviewSub || "",
    result: whatifResultOf(Game)
  };
}

/* 概率值归一到 0~1（缺数据 / 非有限值按均势 0.5 处理） */
function whatifClampProb(p){
  var v = Number(p);
  if(!isFinite(v)) return 0.5;
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

/* 同步分支胜率：直接读取主线程已写入的 Game._probTrace（与分支 history 对齐） */
function whatifSyncBranchProbs(){
  WhatIf.branchProbs = (Game._probTrace || []).slice();
}

/* 分叉入口：ply 为 1-based 手数，表示「替换第 ply 手」。
   基底 = 原局前 ply-1 手；轮到落子方 = 第 ply 手的颜色。 */
function whatifStart(ply){
  var current = (Game.history || []);
  /* 已在推演中再次分叉：以留存的原局快照为基底，绝不把分支局面当原局 */
  var originRef = WhatIf.origin;
  var srcHistory = originRef ? originRef.history : current;
  var srcTotal = srcHistory.length;
  if(!srcTotal){
    if(typeof toast === "function") toast("还没有可分叉的对局");
    return false;
  }
  ply = Math.floor(Number(ply));
  if(!(ply >= 1 && ply <= srcTotal)) ply = srcTotal;
  var base = srcHistory.slice(0, ply - 1);
  var pivot = srcHistory[ply - 1];
  var pivotColor = pivot ? pivot.color : oppOf(Game.turn);

  if(!originRef){
    WhatIf.origin = whatifSnapshotOrigin();
  }
  WhatIf.basePly = ply;
  WhatIf.originProbs = (WhatIf.origin.probTrace || []).slice();
  WhatIf.branchProbs = [];
  WhatIf.active = true;

  closeReview();
  loadPosition({
    history: base,
    turn: pivotColor,
    playerColor: WhatIf.origin.playerColor,
    mode: "ai",
    difficulty: WhatIf.origin.difficulty,
    engName: WhatIf.origin.engName,
    forbid: WhatIf.origin.forbid,
    whatif: { baseTs: Date.now(), basePly: ply }
  });
  if(typeof showView === "function") showView("game");
  whatifShowBar();
  whatifRefresh();
  return true;
}

/* 返回原局终局 + 复盘状态：用快照回填完整棋谱、胜负与胜率轨迹，再重新打开复盘 */
function whatifBack(){
  var o = WhatIf.origin;
  if(!o){
    whatifExit();
    return;
  }
  Game._whatif = null;
  whatifHideBar();

  var lastColor = o.history.length ? o.history[o.history.length - 1].color : BLACK;
  loadPosition({
    history: o.history,
    turn: oppOf(lastColor),
    mode: o.mode === "pvp" ? "pvp" : "ai",
    playerColor: o.playerColor,
    difficulty: o.difficulty,
    engName: o.engName,
    forbid: o.forbid
  });
  /* loadPosition 会重置 win/over/trace/复盘类型，这里按快照回填终局元数据 */
  Game.win = o.win ? { color: o.win.color, line: o.win.line ? o.win.line.slice() : null } : null;
  Game.over = true;
  Game.started = true;
  Game.thinking = false;
  Game._probTrace = (o.probTrace || []).slice();
  Game._reviewType = o.reviewType;
  Game._reviewSub = o.reviewSub || "";
  WhatIf.active = false;
  WhatIf.origin = null;      // 回填完成即释放快照：下一局再分叉必须重新拍快照，避免拿旧局当基底

  if(typeof renderGameUI === "function") renderGameUI();
  if(typeof renderGameCanvas === "function") renderGameCanvas();
  if(typeof openReview === "function" && o.reviewType) openReview(o.reviewType, o.reviewSub);
}

/* 退出推演：清标记、回干净对局页（不保留半局棋谱） */
function whatifExit(){
  Game._whatif = null;
  WhatIf.active = false;
  WhatIf.origin = null;
  WhatIf.basePly = 0;
  WhatIf.originProbs = [];
  WhatIf.branchProbs = [];
  whatifHideBar();
  resetGame();
}

/* 显示推演条：文案 + 幂等绑定按钮 */
function whatifShowBar(){
  whatifBindUI();
  var bar = $("whatifBar");
  if(bar) bar.hidden = false;
  var txt = $("whatifText");
  if(txt) txt.textContent = "推演模式 · 源自第 " + WhatIf.basePly + " 手";
}

function whatifHideBar(){
  var bar = $("whatifBar");
  if(bar) bar.hidden = true;
}

/* #whatifBack / #whatifExit 单次绑定（幂等，重复进入推演不重复挂监听） */
function whatifBindUI(){
  if(whatifBindUI._bound) return;
  var back = $("whatifBack");
  var ex = $("whatifExit");
  if(back) back.addEventListener("click", whatifBack);
  if(ex) ex.addEventListener("click", whatifExit);
  whatifBindUI._bound = true;
}

/* 刷新对比图与文案：先同步分支胜率，再重绘 */
function whatifRefresh(){
  whatifSyncBranchProbs();
  whatifDrawCmp();
}

/* 同图对比：原线灰色（origin.probTrace），分支金色从第 ply 手起画。
   canvas 逻辑尺寸 420x92；颜色用已有令牌 UIC.gold，灰线取 CSS --sub 同值。 */
function whatifDrawCmp(){
  var cv = $("whatifCmpCanvas");
  if(!cv) return;
  var ctx = cv.getContext("2d");
  if(!ctx) return;

  var W = 420, H = 92;
  ctx.clearRect(0, 0, W, H);

  var originP = WhatIf.originProbs || [];
  var branchP = WhatIf.branchProbs || [];
  var ply = WhatIf.basePly || 1;
  var total = Math.max(originP.length, branchP.length + ply - 1, 1);

  var padL = 34, padR = 10, padT = 10, padB = 16;
  var iw = W - padL - padR, ih = H - padT - padB;
  var xAt = function(i){ return padL + (total <= 1 ? 0 : (i / (total - 1)) * iw); };
  var yAt = function(p){ return padT + (1 - whatifClampProb(p)) * ih; };

  /* 50% 分界虚线 */
  ctx.strokeStyle = "rgba(255,255,255,.12)";
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(padL, yAt(0.5));
  ctx.lineTo(W - padR, yAt(0.5));
  ctx.stroke();
  ctx.setLineDash([]);

  /* 原线：灰色全段 */
  if(originP.length){
    ctx.strokeStyle = "#9aa6c4";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for(var i = 0; i < originP.length; i++){
      var ox = xAt(i), oy = yAt(originP[i]);
      if(i === 0) ctx.moveTo(ox, oy); else ctx.lineTo(ox, oy);
    }
    ctx.stroke();
  }

  /* 分支：金色，从第 ply 手开始（分支第 j+1 手对应原线第 ply+j 手） */
  if(branchP.length){
    ctx.strokeStyle = UIC.gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    var started = false;
    for(var j = 0; j < branchP.length; j++){
      var handIdx = ply - 1 + j;
      var bx = xAt(handIdx), by = yAt(branchP[j]);
      if(!started){ ctx.moveTo(bx, by); started = true; } else ctx.lineTo(bx, by);
    }
    ctx.stroke();
  }

  /* 图例小字 */
  ctx.font = "12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillStyle = "#9aa6c4";
  ctx.fillText("原线", padL, padT + 4);
  ctx.fillStyle = UIC.gold;
  ctx.fillText("分支", padL + 48, padT + 4);

  /* 文案：原线第 N 手 X% · 分支 Y% */
  var cmp = $("whatifCmp");
  if(cmp){
    var oIdx = Math.min(ply - 1, originP.length - 1);
    var oVal = (oIdx >= 0 && originP[oIdx] != null) ? Math.round(originP[oIdx] * 100) : null;
    var bVal = branchP.length ? Math.round(branchP[branchP.length - 1] * 100) : null;
    cmp.textContent = "原线第 " + ply + " 手 " + (oVal == null ? "—" : oVal + "%") +
      " · 分支 " + (bVal == null ? "—" : bVal + "%");
  }
}
