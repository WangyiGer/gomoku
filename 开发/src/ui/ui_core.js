/* ================================================================
   九、对局复盘（终局自动点评：亮点 / 可优化）
   ================================================================ */
/* LABELS 由 core/consts.js 提供（主线程/Worker 同源，不再重复声明） */
const Review = { _items: [], _opened: false, _snapN: null, _try: null };

/* 逐手复盘分析已移至上方 AI Worker（callAI("analyze") 异步调用）。
   主线程通过 openReview → callAI 获取结果后渲染。 */

/* 复盘棋盘：默认完整棋谱；若用户点了某条点评则只画到那一手的快照
   —— 绿圈亮点 / 红圈可优化 / 金色方框=当前快照手 / 手数标注 */
/* ---- 关键转折手识别 + 胜率曲线（最后一次升级：聚焦扭转战局的棋子） ---- */
function pctOf(d){ const v = Math.round(d * 100); return v === 0 ? 0 : v; }
function computePivots(history, me){
  const board = newBoard();
  const probs = [];
  const pivots = [];
  const pivotByN = {};

  /* 同一手可能先被记为「玩家自己的失误」，随后又被对手的惩罚手强化。
     合并到同一 n，保留影响更大的负向值；impactDelta 用来保存真实局面影响，
     避免 computeBestMoves 用本地 Δ 覆盖后丢失“这一手导致崩盘”的信息。 */
  function addPivot(item){
    if(!item || !item.n) return;
    const old = pivotByN[item.n];
    if(!old){
      pivotByN[item.n] = item;
      pivots.push(item);
      return;
    }
    const oldImpact = (typeof old.impactDelta === "number") ? old.impactDelta : old.delta;
    const newImpact = (typeof item.impactDelta === "number") ? item.impactDelta : item.delta;
    if(item.kind === "improve" && old.kind !== "improve"){
      old.kind = "improve";
      old.attributed = !!item.attributed;
      old.text = item.text;
    }
    if(typeof newImpact === "number" && (typeof oldImpact !== "number" || newImpact < oldImpact)){
      old.impactDelta = newImpact;
      old.delta = item.delta;
      old.text = item.text || old.text;
    }
  }

  for(let i=0;i<history.length;i++){
    const h = history[i];
    board[h.r][h.c] = h.color;
    const p = winProbRaw(board, me);
    probs.push(p);
    if(i === 0) continue;
    const prev = probs[i-1];
    const delta = p - prev;
    const n = i + 1;
    if(delta >= 0.12 || delta <= -0.12){
      if(h.color === me){
        if(delta >= 0.12){
          addPivot({ n, r:h.r, c:h.c, delta, impactDelta:delta, kind:"good",
            text:"关键好棋：胜率 +" + pctOf(delta) + "%，一举扭转/奠定局势。" });
        }else{
          addPivot({ n, r:h.r, c:h.c, delta, impactDelta:delta, kind:"improve",
            text:"关键失误：胜率 -" + pctOf(-delta) + "%，优势被消耗——落子前先想想对方下一步的威胁。" });
        }
      }else if(delta <= -0.12){
        /* 对手下出逆转手时，问题通常出在玩家上一手。
           把关键手归因回上一手，主练习才能回到“玩家落子前”的局面。 */
        const pm = history[i-1];
        if(pm && pm.color === me){
          addPivot({
            n: i, r: pm.r, c: pm.c, delta, impactDelta: delta,
            kind: "improve", attributed: true,
            text: "你的上一手（第 " + i + " 手）给了对手机会：对手第 " + n +
              " 手使胜率 -" + pctOf(-delta) + "%，这一手本应提前防守。"
          });
        }else{
          addPivot({ n, r:h.r, c:h.c, delta, impactDelta:delta, kind:"improve",
            text:"被逆转手：对方这手让胜率 -" + pctOf(-delta) + "%，此点本应提前预判防守。" });
        }
      }else{
        addPivot({ n, r:h.r, c:h.c, delta, impactDelta:delta, kind:"good",
          text:"对方失误：这手让胜率 +" + pctOf(delta) + "%，你抓住了机会。" });
      }
    }
  }
  // 兜底：转折点太少时补 delta 绝对值最大的手（阈值 3%，避免 -0% 之类噪声），保证复盘有内容
  if(pivots.length < 2){
    const arr = [];
    for(let i=1;i<history.length;i++){
      const h = history[i];
      arr.push({ n:i+1, r:h.r, c:h.c, color:h.color, d: probs[i] - probs[i-1] });
    }
    arr.sort((a,b) => Math.abs(b.d) - Math.abs(a.d));
    const got = new Set(pivots.map(p => p.n));
    for(const a of arr){
      if(pivots.length >= 3) break;
      if(Math.abs(a.d) < 0.03) break;   // 剩余波动都太小，不再补
      const hPrev = history[a.n - 2];
      const attribute = a.d < 0 && a.color !== me && hPrev && hPrev.color === me;
      const n = attribute ? a.n - 1 : a.n;
      const r = attribute ? hPrev.r : a.r;
      const c = attribute ? hPrev.c : a.c;
      if(got.has(n)) continue;
      got.add(n);
      addPivot({ n, r, c, delta:a.d, impactDelta:a.d,
        kind: a.d > 0 ? "good" : "improve", attributed: attribute,
        text: a.d > 0
          ? "胜率 +" + pctOf(a.d) + "%，这手值得记住（好棋或对方失误）。"
          : (attribute
            ? "你的上一手（第 " + n + " 手）让胜率 -" + pctOf(-a.d) + "%，对手下一手抓住了机会。"
            : "胜率 -" + pctOf(-a.d) + "%，这手值得回看（失误或被逆转）。") });
    }
  }
  return { probs, pivots };
}
function drawReviewChart(probs, pivots, me, hoverIdx){
  /* 胜率曲线 v2：高 DPI + 黑/白优势分区 + 完整刻度 + 关键手手数标签 + 悬停十字线。
     参考 KataGo/Leela 胜率曲线的信息呈现（主曲线+网格+关键手标注）与分时走势图的悬停交互。 */
  const cv = $("reviewChart"); if(!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const W = 400, H = 132;                    // 逻辑尺寸（CSS width:100% 自适应等比显示）
  if(cv.width !== Math.round(W * dpr)){ cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const n = probs.length;
  const padL = 40, padR = 52, padT = 12, padB = 22;
  const iw = W - padL - padR, ih = H - padT - padB;
  const maxX = Math.max(1, n - 1);
  const xAt = i => padL + (i / maxX) * iw;
  const yAt = p => padT + (1 - p) * ih;
  _chart = { probs, pivots, me, W, H, padL, padR, padT, padB, xAt, yAt, n };
  if(n === 0) return;
  // —— 分区背景：上=黑方优势（冷蓝），下=白方优势（暖暗），50% 分界 ——
  const bg = ctx.createLinearGradient(0, padT, 0, H - padB);
  bg.addColorStop(0, "rgba(60,130,200,.14)");
  bg.addColorStop(0.5, "rgba(60,130,200,.03)");
  bg.addColorStop(0.5, "rgba(200,120,80,.03)");
  bg.addColorStop(1, "rgba(200,120,80,.12)");
  ctx.fillStyle = bg;
  ctx.fillRect(padL, padT, iw, ih);
  // —— 网格 + Y 轴完整刻度（0/25/50/75/100）——
  ctx.font = "9px sans-serif";
  for(const g of [0, 0.25, 0.5, 0.75, 1]){
    const y = yAt(g);
    if(g === 0.5){
      ctx.strokeStyle = "rgba(95,168,224,.5)";
      ctx.setLineDash([5,4]);
    }else{
      ctx.strokeStyle = "rgba(255,255,255,.10)";
      ctx.setLineDash([]);
    }
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.textAlign = "left";
    ctx.fillText(Math.round(g * 100) + "%", W - padR + 6, y + 3);
  }
  // —— X 轴刻度：第1手 + 每约8手 + 第N手 ——
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,255,255,.5)";
  ctx.fillText("第1手", xAt(0), H - 6);
  ctx.fillText("第" + n + "手", xAt(n - 1), H - 6);
  const step = Math.max(1, Math.round(n / 8));
  for(let k = step; k < n - 1; k += step){
    const x = xAt(k);
    ctx.fillStyle = "rgba(255,255,255,.28)";
    ctx.fillText("第" + (k + 1) + "手", x, H - 6);
    ctx.strokeStyle = "rgba(255,255,255,.06)";
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke();
  }
  // —— 面积渐变 ——
  ctx.beginPath();
  for(let i = 0; i < n; i++){ const x = xAt(i), y = yAt(probs[i]); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); }
  ctx.lineTo(xAt(n - 1), yAt(0)); ctx.lineTo(xAt(0), yAt(0)); ctx.closePath();
  const grad = ctx.createLinearGradient(0, padT, 0, H - padB);
  grad.addColorStop(0, "rgba(95,168,224,.30)");
  grad.addColorStop(1, "rgba(95,168,224,0)");
  ctx.fillStyle = grad; ctx.fill();
  // —— 主曲线（带光晕）——
  ctx.save();
  ctx.shadowColor = "rgba(95,168,224,.6)"; ctx.shadowBlur = 4;
  ctx.strokeStyle = "#5fa8e0"; ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for(let i = 0; i < n; i++){ const x = xAt(i), y = yAt(probs[i]); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); }
  ctx.stroke();
  ctx.restore();
  // —— 落子点：我方实心金点、对方空心蓝点 ——
  for(let i = 0; i < n; i++){
    const h = Game.history[i]; if(!h) continue;
    const mine = h.color === me;
    const x = xAt(i), y = yAt(probs[i]);
    ctx.fillStyle = mine ? UIC.gold : "rgba(95,168,224,.5)";
    ctx.strokeStyle = "rgba(255,255,255,.65)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, mine ? 3.2 : 2.6, 0, Math.PI * 2);
    ctx.fill(); if(!mine) ctx.stroke();
  }
  // —— 关键手：绿/红大点 + 手数标签（间距不足时跳过标签，点保留）——
  const keyMap = {};
  for(const p of pivots) keyMap[p.n] = p;
  let lastLx = -99;
  for(let i = 0; i < n; i++){
    const h = Game.history[i]; if(!h) continue;
    const key = keyMap[i + 1]; if(!key) continue;
    const x = xAt(i), y = yAt(probs[i]);
    const good = key.kind === "good";
    ctx.fillStyle = good ? UIC.green : UIC.red;
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if(x - lastLx >= 26){
      ctx.font = "bold 9px sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = good ? "#8ce3a6" : "#ff9a8c";
      ctx.fillText("第" + key.n + "手", x, y - 8);
      lastLx = x;
    }
  }
  // —— 悬停十字线 + 数值标签 ——
  if(typeof hoverIdx === "number" && hoverIdx >= 0 && hoverIdx < n){
    const x = xAt(hoverIdx), y = yAt(probs[hoverIdx]);
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3,3]);
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.setLineDash([]);
    const pct = Math.round(probs[hoverIdx] * 100);
    const h = Game.history[hoverIdx];
    const tag = "第" + (hoverIdx + 1) + "手 · 黑" + pct + "%" + (h ? " · " + (h.color === me ? "你" : "对方") : "");
    ctx.font = "bold 10px sans-serif";
    const tw = ctx.measureText(tag).width + 14;
    const tx = Math.max(padL, Math.min(x - tw / 2, W - padR - tw));
    const ty = (y - 12 < padT) ? y + 14 : y - 12;
    ctx.fillStyle = "rgba(12,18,30,.92)";
    ctx.strokeStyle = "rgba(95,168,224,.5)";
    ctx.lineWidth = 1;
    _rrect(ctx, tx, ty - 12, tw, 16, 5);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#eaf4ff";
    ctx.textAlign = "center";
    ctx.fillText(tag, tx + tw / 2, ty);
  }
}
/* 圆角矩形（兼容旧浏览器，不用 roundRect API） */
function _rrect(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
/* 胜率图悬停：显示该手胜率 + 手数 + 归属（防重复绑定） */
function bindReviewChartHover(){
  const cv = $("reviewChart"); if(!cv) return;
  if(cv._chartBound) return;
  cv._chartBound = true;
  cv.addEventListener("mousemove", ev => {
    if(!_chart || !_chart.n) return;
    const rect = cv.getBoundingClientRect();
    const x = (ev.clientX - rect.left) / rect.width * _chart.W;
    let idx = 0, best = 1e9;
    for(let i = 0; i < _chart.n; i++){
      const d = Math.abs(_chart.xAt(i) - x);
      if(d < best){ best = d; idx = i; }
    }
    drawReviewChart(_chart.probs, _chart.pivots, _chart.me, idx);
  });
  cv.addEventListener("mouseleave", () => {
    if(_chart) drawReviewChart(_chart.probs, _chart.pivots, _chart.me);
  });
}
let _chart = null;

/* P0-3 本地最佳着法：对每一手玩家落子，在邻域候选上用 winProbRaw 评估，
   选出「若下这里」的最高玩家视角胜率，与实际胜率对比。
   不触碰冻结的 worker.js（仅复用 core/rules 的 winProbRaw）。
   返回 { [plyIndex]: { best:{r,c}, bestProb, actualProb, delta } }，delta = 实际 − 最佳（≤0）。 */
/* 用棋型给候选着法一句人话理由（board 为落子前局面）。 */
function _moveReason(board, r, c, me){
  var opp = me === BLACK ? WHITE : BLACK;
  /* 先假装对手占此点，判断「这手是不是在堵对方的棋型」 */
  board[r][c] = opp;
  var beforeOpp = threatOf(board, r, c, opp);
  board[r][c] = EMPTY;
  board[r][c] = me;
  var t = threatOf(board, r, c, me);
  var win = checkWinAt(board, r, c);
  board[r][c] = EMPTY;
  if(win || t.five) return "直接成五";
  if(beforeOpp.five) return "堵对方成五";
  if(t.fourOpen) return "成活四，下一手不可防";
  if(beforeOpp.fourOpen) return "堵活四";
  if(t.fourRush && t.threeLive) return "四三杀";
  if(t.fourRush) return "冲四，逼对手应";
  if(beforeOpp.fourRush) return "挡冲四";
  if(t.threeLive) return "成活三，抢先进攻";
  if(beforeOpp.threeLive) return "堵活三";
  return "扩展子力";
}

function computeBestMoves(history, me){
  var result = {};
  if(!Array.isArray(history) || !history.length) return result;
  var board = newBoard();
  for(var i = 0; i < history.length; i++){
    var h = history[i];
    if(!h || !inBoard(h.r, h.c)) continue;
    if(h.color !== me){
      board[h.r][h.c] = h.color;
      continue;
    }
    /* 先摆上实际落子算「实际胜率」，再撤回后枚举候选：
       候选必须包含实际落点本身，否则实际手被占掉后会被排除，
       「最佳点」永远变成「除这手以外的最好手」，Δ 恒为正、评估失真。 */
    board[h.r][h.c] = h.color;
    var actualProb = winProbRaw(board, me);
    board[h.r][h.c] = EMPTY;
    /* 候选：距任意已有子切比雪夫 2 格内的空点（与 worker killerMove 同口径） */
    var cand = {};
    for(var r = 0; r < SIZE; r++){
      for(var c = 0; c < SIZE; c++){
        if(board[r][c]) continue;
        var near = false;
        for(var dr = -2; dr <= 2 && !near; dr++){
          for(var dc = -2; dc <= 2; dc++){
            var nr = r + dr, nc = c + dc;
            if(inBoard(nr, nc) && board[nr][nc]){ near = true; break; }
          }
        }
        if(near) cand[r + "," + c] = [r, c];
      }
    }
    /* 实际落点可能靠近白子而远离黑子，仍要纳入候选，保证「实际 vs 最佳」同口径 */
    cand[h.r + "," + h.c] = [h.r, h.c];
    /* 用原始评估分 evaluateFor 排序选最佳点（winProbRaw 的 sigmoid 在必胜局面会饱和到 ~1.0，
       无法区分多个好点）；展示用的胜率仍走 winProbRaw（与全局胜率模型一致）。
       评估分相同时用胜率二次比较：活四（011110）与跳冲四（10111）可能同为「四」档，
       但活四已不可防，必须优先，不能因为扫描顺序先遇到跳冲四就选错。 */
    var best = null, bestScore = -Infinity, bestProb = -Infinity;
    var scored = [];
    for(var key in cand){
      var pos = cand[key];
      if(board[pos[0]][pos[1]]) continue;
      /* 禁手规则下不推荐黑方禁手点（复盘建议必须是合法着法） */
      if(typeof Game !== "undefined" && Game.forbid && me === BLACK && isForbidden(board, pos[0], pos[1])) continue;
      board[pos[0]][pos[1]] = me;
      var s = evaluateFor(board, me);
      var p = winProbRaw(board, me);
      board[pos[0]][pos[1]] = EMPTY;
      scored.push({ r: pos[0], c: pos[1], s: s, p: p });
      if(s > bestScore + 1e-9 || (Math.abs(s - bestScore) <= 1e-9 && p > bestProb + 1e-9)){
        bestScore = s; best = pos; bestProb = p;
      }
    }
    /* 前 3 个候选 + 棋型理由：复盘的「更好的下法」不再只给一个坐标 */
    scored.sort(function(x, y){
      return (Math.abs(y.s - x.s) <= 1e-9) ? (y.p - x.p) : (y.s - x.s);
    });
    var top = [];
    for(var si = 0; si < scored.length && top.length < 3; si++){
      top.push({ r: scored[si].r, c: scored[si].c, score: scored[si].s, prob: scored[si].p,
                 reason: _moveReason(board, scored[si].r, scored[si].c, me) });
    }
    if(bestProb === -Infinity) bestProb = actualProb;
    result[i] = {
      best: best ? { r: best[0], c: best[1] } : null,
      bestProb: best ? bestProb : actualProb,
      actualProb: actualProb,
      delta: actualProb - (best ? bestProb : actualProb),
      top: top
    };
    board[h.r][h.c] = h.color;   /* 恢复实际落子，供下一手继续重建 */
  }
  return result;
}

/* 复盘前后步：在快照模式下上/下一手（复用已有快照机制做前后步回放） */
function reviewStep(delta){
  var total = (Game.history && Game.history.length) || 0;
  if(!total) return;
  if(Review._snapN == null) Review._snapN = total;   // 由完整棋谱切入首步
  var n = Review._snapN + delta;
  if(n < 1){ n = 1; }
  if(n > total){ n = total; }
  Review._snapN = n;
  renderReviewBoard();
  updateSnapbar();
}

function renderReviewBoard(){
  const end = Review._snapN || Game.history.length;
  const hist = Game.history.slice(0, end);
  const board = newBoard();
  for(const h of hist) board[h.r][h.c] = h.color;
  const marks = [];
  const snapSet = new Set(hist.map(h => h.r + "," + h.c));
  for(const it of Review._items){
    if(!snapSet.has(it.r + "," + it.c)) continue;
    const col = it.type==="good" ? UIC.green : (it.bestR !== undefined ? "#6699cc" : UIC.red);
    marks.push({ r:it.r, c:it.c, type:"ring", color: col });
    if(it.bestR !== undefined){
      marks.push({ r:it.bestR, c:it.bestC, type:"ghost", color:"#6699cc" });
    }
  }
  if(Review._try && Review._snapN === Review._try.n){
    marks.push({ r:Review._try.r, c:Review._try.c, type:"ring", color:UIC.gold });
  }
  if(Review._snapN && hist.length){
    const cur = hist[hist.length - 1];
    if(cur) marks.push({ r:cur.r, c:cur.c, type:"box", color:UIC.gold });
  }
  const labels = hist.map((h,i) => ({ r:h.r, c:h.c, n:i+1 }));
  renderCanvas($("reviewCanvas"), board, {
    marks, labels,
    winLine: (!Review._snapN && Game.win && Game.win.line) ? Game.win.line : null,
    winColor: UIC.red,
  });
}

/* 快照提示条：显示当前查看的是第几手 */
function updateSnapbar(){
  const bar = $("reviewSnapbar");
  if(!bar) return;
  if(!bar._bound){                       // 前后步按钮 + What-if 分叉入口，单次绑定
    bar._bound = true;
    const prev = $("reviewSnapPrev"), next = $("reviewSnapNext");
    if(prev) prev.addEventListener("click", function(){ reviewStep(-1); });
    if(next) next.addEventListener("click", function(){ reviewStep(1); });
    /* 在这里换我下：以当前快照手数为分叉手数进入推演（whatif 模块在 features/whatif.js） */
    const wf = $("reviewWhatif");
    if(wf) wf.addEventListener("click", function(){
      const n = Review._snapN || Game.history.length;
      if(typeof whatifStart === "function") whatifStart(n);
    });
  }
  if(Review._try && Review._snapN === Review._try.n){
    bar.hidden = false;
    $("reviewSnapText").textContent = "试下 " + LABELS[Review._try.c] + (15 - Review._try.r) +
      " · 金色环为试下点，当前棋盘停在第 " + Review._snapN + " 手前";
    return;
  }
  if(Review._snapN){
    bar.hidden = false;
    const snapIt = Review._items.find(x => x.n === Review._snapN);
    if(snapIt && snapIt.bestR !== undefined){
      $("reviewSnapText").textContent = "第 " + Review._snapN + " 手 · 你走了 " + LABELS[snapIt.c] + (15-snapIt.r) +
        " · 虚线环为 AI 推荐位 " + LABELS[snapIt.bestC] + (15-snapIt.bestR);
    }else{
      $("reviewSnapText").textContent = "正在查看第 " + Review._snapN + " 手时的棋盘快照（仅显示该手前的棋子）";
    }
  }else{
    bar.hidden = true;
  }
}

/* 打开复盘面板 */
function openReview(type, sub){
  bindReviewChartHover();   // 胜率图悬停（防重复绑定）
  const me = Game.mode === "ai" ? Game.playerColor : BLACK;
  Review._snapN = null;   // 打开复盘默认显示完整棋谱
  Review._try = null;
  Review._primaryDrill = null;
  const drillTop = $("reviewDrillTop");
  if(drillTop){ drillTop.disabled = true; drillTop.textContent = "分析关键手中…"; }
  const titleEl = $("reviewTitle"), subEl = $("reviewSub");
  titleEl.className = type;
  if(Game.mode === "ai"){
    titleEl.textContent = type === "win" ? "你赢了！" : (type === "draw" ? "和棋" : "AI 获胜");
  }else{
    titleEl.textContent = type === "draw" ? "和棋" : "对局结束";
  }
  // 先展示加载态，分析在 Worker 中异步进行
  $("reviewSub").textContent = sub ? sub + "，正在复盘分析…" : "正在复盘分析…";
  $("rsStars").textContent = "···";
  $("rsLine").textContent = "正在分析本局棋步…";
  $("rsStats").textContent = "";
  $("reviewList").innerHTML = '<div class="review-empty">复盘分析中…</div>';
  $("reviewOverlay").classList.add("on");
  $("gameOverlay").classList.remove("on");
  callAI("analyze", { history: Game.history.slice(), me, isWin: type === "win" }).then(res => {
    if(!$("reviewOverlay").classList.contains("on")) return;   // 复盘面板已被关闭
    if(!res.ok || !res.result){
      subEl.textContent = (sub ? sub + "，" : "") + "复盘分析失败，请关闭后重试。";
      loadAIReview();
      return;
    }
    renderReviewWith(res.result, type, sub);
  });
  loadAIReview();
}

/* P0-3c：按阶段分类失误（开局/中盘/残局） */
function _categorizeByPhase(items, totalMoves){
  var phases = { opening:{n:0,label:"开局(1-10手)"}, midgame:{n:0,label:"中盘(11-30手)"}, endgame:{n:0,label:"残局(31+手)"} };
  items.forEach(function(it){
    var n = it.n || 0;
    if(n <= 10) phases.opening.n++;
    else if(n <= 30) phases.midgame.n++;
    else phases.endgame.n++;
  });
  return phases;
}

/* 关键手的“局面影响”与“本地最佳着法 Δ”分开保存：
   impactDelta 是真实棋局里的胜率波动（可能来自对手下一手的惩罚），
   delta 是 computeBestMoves 对玩家实际落点的本地比较值。 */
function _pivotImpact(it){
  if(!it) return null;
  if(typeof it.impactDelta === "number") return it.impactDelta;
  return (typeof it.delta === "number") ? it.delta : null;
}

/* 主练习只选“有候选着法且真实影响为负”的关键手；避免用被本地 Δ
   冲淡的分数，也避免把对手的制胜手误当成玩家自己的失误。 */
function _pickPrimaryDrill(items){
  for(var i=0;i<(items || []).length;i++){
    var it = items[i];
    if(it && it.top && it.top.length && _pivotImpact(it) <= -0.05) return it;
  }
  return null;
}

/* 复盘首屏三关键手：按「影响大小 + 可重练」排序，最多 3 个。
   口径沿用 D4：优先使用 computeBestMoves 的 Δ，不另立硬阈值。 */
function _reviewKeyItems(items){
  var scored = [];
  (items || []).forEach(function(it){
    if(!it || !it.n) return;
    var delta = Math.abs(_pivotImpact(it));
    var drill = (it.top && it.top.length) ? 0.02 : 0;
    var typeBonus = it.type === "improve" ? 0.02 : (it.type === "good" ? 0.01 : 0);
    scored.push({ it:it, score: delta + drill + typeBonus });
  });
  scored.sort(function(a, b){
    return (b.score - a.score) || ((a.it.n || 0) - (b.it.n || 0));
  });
  var out = [], seen = {};
  for(var i = 0; i < scored.length && out.length < 3; i++){
    var it = scored[i].it;
    if(seen[it.n]) continue;
    seen[it.n] = 1;
    out.push(it);
  }
  return out;
}

function renderReviewKey3(items, me){
  var box = $("reviewKey3"), list = $("rk3List");
  if(!box || !list) return;
  if(!items || !items.length){
    box.hidden = true;
    list.innerHTML = "";
    return;
  }
  box.hidden = false;
  list.innerHTML = items.map(function(it, idx){
    var delta = _pivotImpact(it);
    var deltaTxt = (typeof delta === "number")
      ? "Δ " + (delta >= 0 ? "+" : "") + Math.round(delta * 100) + "%"
      : (it.bestProb !== undefined ? "推荐点" : (it.type === "good" ? "亮点" : "建议关注"));
    var cls = (it.type === "improve" || (typeof delta === "number" && delta < 0)) ? "improve" : "good";
    var drill = (it.top && it.top.length)
      ? '<button type="button" class="rk3-drill" data-idx="' + idx + '">练这一手</button>' : "";
    return '<div class="rk3-card ' + cls + '" data-n="' + it.n + '">' +
      '<div class="rk3-top"><span class="rk3-no">第 ' + it.n + ' 手</span>' +
      '<span class="rk3-delta">' + deltaTxt + '</span></div>' +
      '<div class="rk3-why">' + (it.text || "查看这一手的棋盘快照") + '</div>' +
      '<div class="rk3-foot"><span>' + LABELS[it.c] + (15 - it.r) + '</span>' + drill + '</div>' +
      '</div>';
  }).join("");
  list.querySelectorAll(".rk3-card").forEach(function(card){
    card.addEventListener("click", function(ev){
      if(ev.target.closest(".rk3-drill")) return;
      Review._snapN = +card.dataset.n;
      Review._try = null;
      renderReviewBoard();
      updateSnapbar();
      document.querySelectorAll("#reviewList .review-item").forEach(function(x){ x.classList.remove("active"); });
      var full = document.querySelector('#reviewList .review-item[data-n="' + card.dataset.n + '"]');
      if(full){
        full.classList.add("active");
        full.scrollIntoView({ block:"nearest" });
      }
    });
  });
  list.querySelectorAll(".rk3-drill").forEach(function(btn){
    btn.addEventListener("click", function(ev){
      ev.stopPropagation();
      var it = items[+btn.dataset.idx];
      if(it) startReviewDrill(it, me);
    });
  });
}

/* 渲染复盘结果（analyzeGame 结果来自 Worker） */
function renderReviewWith(res, type, sub){
  const me = Game.mode === "ai" ? Game.playerColor : BLACK;
  const { probs, pivots } = computePivots(Game.history.slice(), me);
  drawReviewChart(probs, pivots, me);
  let goods, bads, all, stars, summary, stats;
  if(pivots.length > 0){
    // 聚焦扭转战局的棋子：按胜率变化识别关键手（kind→type 映射，供渲染 badge 识别）
    goods = pivots.filter(p => p.kind === "good").slice(0, 4).map(p => ({ ...p, type: "good" }));
    bads = pivots.filter(p => p.kind === "improve").slice(0, 3).map(p => ({ ...p, type: "improve" }));
    // P0-3：合并 AI 推荐最佳着法（bests 来自 analyzeGame，含 bestR/bestC，pivots 路径此前漏显示）
    const bests = (res.bests || []).slice(0, 3);
    all = goods.concat(bads, bests).sort((a, b) => (a.n || 0) - (b.n || 0));
    const gN = goods.length, bN = bads.length;
    stats = {
      moves: Game.history.filter(h => h.color === me).length,
      goods: gN, bads: bN, bests: bests.length,
      color: me === BLACK ? "黑" : "白",
    };
    // P0-3c：分阶段统计
    var phases = _categorizeByPhase(all, stats.moves);
    stats.phases = phases;
    stars = 3;
    if(bN === 0) stars = gN >= 2 ? 5 : 4;
    else if(gN >= 2) stars = 4;
    else if(bN >= 2) stars = gN >= 1 ? 2 : 1;
    if(type !== "win") stars = Math.max(1, stars - 1);
    if(gN === 0 && bN === 0) summary = "本局胜率没有明显波动，双方平稳对弈，多注意积小优势、抓对方漏洞。";
    else if(bN === 0) summary = "关键转折都站在你这边，攻防节奏出色，保持！";
    else if(gN === 0) summary = "几次关键手让胜率下滑——曲线上的红点就是这局最该回看的点。";
    else summary = "本局关键转折：" + gN + " 处亮点，" + bN + " 处胜率下滑。曲线绿/红点值得逐手回看。";
  }else{
    goods = res.goods; bads = res.bads; all = res.all; stars = res.stars; summary = res.summary;
    stats = res.stats;
  }
  Review._items = all;
  /* P0-3：本地最佳着法对比（不依赖 worker，遵守 worker.js 冻结约定）——
     为复盘列表中的玩家落子补充「当时最佳点 + 若下这里/实际胜率对比条」。 */
  var bestMoves = computeBestMoves(Game.history, me);
  var withBest = 0;
  for(var bi = 0; bi < all.length; bi++){
    var it = all[bi];
    var bh = (it.n && Game.history[it.n - 1]) ? Game.history[it.n - 1] : null;
    if(bh && bh.color === me && bestMoves[it.n - 1]){
      var bm = bestMoves[it.n - 1];
      it.best = bm.best;
      it.bestR = bm.best ? bm.best.r : undefined;
      it.bestC = bm.best ? bm.best.c : undefined;
      it.bestProb = bm.bestProb;
      it.actualProb = bm.actualProb;
      it.delta = bm.delta;
      it.top = bm.top || [];
      withBest++;
    }
  }
  if(stats) stats.bests = withBest;
  renderReviewKey3(_reviewKeyItems(all), me);
  /* 赛后主路径：优先把第一道有明显改进空间的关键手直接变成练习。 */
  Review._primaryDrill = _pickPrimaryDrill(all);
  const drillTop = $("reviewDrillTop");
  if(drillTop){
    drillTop.disabled = false;
    drillTop.textContent = Review._primaryDrill ? "练这一手" : "去残局训练";
  }
  const head = sub ? sub + "，" : "";
  const subEl = $("reviewSub");
  if(goods.length + bads.length === 0){
    subEl.textContent = head + "复盘：本局信息较少，继续多下几局积累经验。";
  }else if(bads.length === 0){
    subEl.textContent = head + "复盘：本局没有明显失误，稳！" + (goods.length ? " 有 " + goods.length + " 处亮点。" : "");
  }else if(goods.length === 0){
    subEl.textContent = head + "复盘：本局有 " + bads.length + " 处可以优化，看下面的提示逐步改进。";
  }else{
    subEl.textContent = head + "复盘：" + goods.length + " 处亮点，" + bads.length + " 处可优化。";
  }
  $("rsStars").textContent = "★".repeat(stars) + "☆".repeat(5 - stars);
  $("rsLine").textContent = summary;
  $("rsStats").textContent = "你执" + stats.color + " 共落 " + stats.moves + " 手 · 亮点 " + stats.goods +
    " · 可优化 " + stats.bads + (stats.bests ? " · 推荐 " + stats.bests : "") +
    " · 对手强度 " + (Game.mode === "ai" ? DIFF_CFG[Game.difficulty].label : "双人");
  // P0-3c：显示分阶段失误统计
  if(stats.phases){
    var phaseEl = $("rsPhases");
    if(phaseEl){
      var phaseStr = [];
      if(stats.phases.opening.n > 0) phaseStr.push("开局 " + stats.phases.opening.n);
      if(stats.phases.midgame.n > 0) phaseStr.push("中盘 " + stats.phases.midgame.n);
      if(stats.phases.endgame.n > 0) phaseStr.push("残局 " + stats.phases.endgame.n);
      phaseEl.textContent = phaseStr.length > 0 ? "失误分布：" + phaseStr.join(" · ") : "无明显失误";
    }
  }
  const list = $("reviewList");
  list.innerHTML = "";
  if(all.length === 0){
    list.innerHTML = '<div class="review-empty">这局子数较少，难以总结出明确要点。<br>可以多在“学习”页学几招，再回来实战。</div>';
  }else{
    for(const it of all){
      const div = document.createElement("div");
      div.className = "review-item " + (it.bestProb !== undefined ? "best" : it.type);
      div.dataset.n = it.n;
      div.title = "点击查看这一手的棋盘快照（虚线环为 AI 推荐位）";
      const badge = it.bestProb !== undefined ? "优" : (it.type === "good" ? "亮" : "改");
      const bestStr = (it.bestR !== undefined)
        ? ' → 推荐 ' + LABELS[it.bestC] + (15-it.bestR) : '';
      var cmp = "";
      if(it.bestProb !== undefined && it.best){
        var bx = Math.round(it.bestProb * 100), by = Math.round(it.actualProb * 100), bd = Math.round(it.delta * 100);
        cmp = '<div class="rv-cmp">' +
          '<span class="rv-cmp-best">若下 ' + LABELS[it.bestC] + (15 - it.bestR) + '：胜率 ' + bx + '%</span>' +
          '<span class="rv-cmp-actual">实际 ' + by + '%</span>' +
          '<span class="rv-cmp-delta ' + (bd >= 0 ? "good" : "bad") + '">（Δ ' + (bd >= 0 ? "+" : "") + bd + '%）</span>' +
          '</div>';
      }
      /* 关键失误：0–3 个更好的下法 + 棋型理由；点候选看快照，点「练这一手」进研究室并写入 SRS */
      var altHTML = "";
      if(it.top && it.top.length && it.delta !== undefined && it.delta <= -0.05){
        altHTML = '<div class="rv-alts"><div class="rv-alts-title">更好的下法</div>';
        it.top.slice(0, 3).forEach(function(t){
          var isActual = (t.r === it.r && t.c === it.c);
          altHTML += '<button type="button" class="rv-alt' + (isActual ? " actual" : "") +
            '" data-r="' + t.r + '" data-c="' + t.c + '">' +
            '<span class="rv-alt-move">' + LABELS[t.c] + (15 - t.r) + '</span>' +
            '<span class="rv-alt-why">' + t.reason + '</span>' +
            '<span class="rv-alt-p">' + Math.round(t.prob * 100) + '%</span>' +
            (isActual ? '<span class="rv-alt-tag">你下的</span>' : '') + '</button>';
        });
        altHTML += '<button type="button" class="rv-drill">练这一手 →</button></div>';
      }
      div.innerHTML = '<div class="rv-badge">' + badge + '</div>' +
        '<div><div class="rv-num">第 ' + it.n + ' 手 · ' + LABELS[it.c] + (15-it.r) + bestStr + '</div>' +
        '<div class="rv-text">' + it.text + '</div>' + cmp + altHTML + '</div>';
      div.addEventListener("click", () => {
        Review._snapN = (Review._snapN === it.n) ? null : it.n;   // 再点一次恢复全谱
        Review._try = null;
        renderReviewBoard();
        updateSnapbar();
        document.querySelectorAll("#reviewList .review-item").forEach(x => x.classList.remove("active"));
        if(Review._snapN) div.classList.add("active");
      });
      div.querySelectorAll(".rv-alt").forEach(function(btn){
        btn.addEventListener("click", function(ev){
          ev.stopPropagation();
          Review._snapN = it.n;
          Review._try = { n: it.n, r: +btn.dataset.r, c: +btn.dataset.c };
          renderReviewBoard();
          updateSnapbar();
          document.querySelectorAll("#reviewList .review-item").forEach(x => x.classList.remove("active"));
          div.classList.add("active");
        });
      });
      var drillBtn = div.querySelector(".rv-drill");
      if(drillBtn) drillBtn.addEventListener("click", function(ev){
        ev.stopPropagation();
        startReviewDrill(it, me);
      });
      list.appendChild(div);
    }
  }
  renderReviewBoard();
  updateSnapbar();
}

/* 从复盘一键进入针对性练习：摆出「犯错前」的局面，轮到玩家落子；
   同时把这道失误写入 SRS，之后可在报告页「复盘练习」继续复习。 */
function startReviewDrill(it, me){
  var before = Game.history.slice(0, Math.max(0, it.n - 1));
  var answer = it.best || (it.top && it.top[0] ? { r:it.top[0].r, c:it.top[0].c } : null);
  var data = {
    history: before, turn: me, n: it.n, playerColor: me,
    diff: Game.difficulty, forbid: !!Game.forbid, answer: answer
  };
  var label = "第 " + it.n + " 手 · 实际 " + LABELS[it.c] + (15 - it.r) +
    (answer ? " · 推荐 " + LABELS[answer.c] + (15 - answer.r) : "");
  var rec = (typeof srsUpsertDrill === "function")
    ? srsUpsertDrill(data, label, ["复盘", "失误"]) : null;
  $("reviewOverlay").classList.remove("on");
  Review._snapN = null; Review._try = null;
  if(typeof labLoadFromReview === "function"){
    labLoadFromReview(before, me, {
      diff: Game.difficulty, forbid: Game.forbid,
      note: "复盘练习 · " + label + "：在棋盘上找出更好的点（点「求最佳」可对照）",
      drillId: rec ? rec.id : null, drillLabel: label, answer: answer
    });
  }
}

/* 大模型 AI 教练点评：调本地代理 /review 生成专业点评；失败静默隐藏（保留本地规则点评） */
async function loadAIReview(){
  const block = $("aiReviewBlock"), txt = $("aiReviewText");
  if(!block) return;
  block.hidden = true;
  try{
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    const res = await fetch(LLM_PROXY + "/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        history: Game.history.slice(),
        me: Game.mode === "ai" ? Game.playerColor : BLACK,
        isWin: Game._reviewType === "win",
        diff: Game.mode === "ai" ? DIFF_CFG[Game.difficulty].label : "双人",
      }),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if(!res.ok) return;
    const data = await res.json();
    if(data && data.text){
      txt.textContent = data.text;
      txt.classList.remove("loading");
      block.hidden = false;
    }
  }catch(e){ /* 无服务或失败：静默，保留本地点评 */ }
}

/* 关闭复盘：回到终局提示（若对局已结束） */
function closeReview(){
  $("reviewOverlay").classList.remove("on");
  Review._snapN = null;
  if(Game.over && Game._reviewType) $("gameOverlay").classList.add("on");
}

/* ============ 1.8 焦点陷阱：遮罩 Tab 循环 + 焦点归还 ============
   MutationObserver 监听所有 [role="dialog"] 的 .on 类变化：
   - 打开（.on）：保存焦点、聚焦第一个可焦点元素、安装 Tab 循环
   - 关闭（.on 移除）：移除监听、归还焦点
   Esc 关闭由各模块现有处理器负责（settings/review/stats 已有；daily/compliance 补在各自模块）。
   ================================================================= */
var FocusTrap = { _obs: null };

function _focusableIn(el){
  return Array.prototype.filter.call(
    el.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
    function(x){ return x.offsetParent !== null; }
  );
}

function trapFocus(overlay){
  if(!overlay || overlay._trapped) return;
  overlay._trapped = true;
  overlay._savedFocus = document.activeElement;
  var foc = _focusableIn(overlay);
  if(foc.length) foc[0].focus();
  overlay._trapKeyHandler = function(e){
    if(e.key !== 'Tab') return;
    var el = overlay;
    if(!el.classList.contains('on')){ releaseFocus(el); return; }
    var foc = _focusableIn(el);
    if(foc.length === 0) return;
    var idx = foc.indexOf(document.activeElement);
    if(e.shiftKey){
      if(idx <= 0){ e.preventDefault(); foc[foc.length - 1].focus(); }
    } else {
      if(idx === foc.length - 1 || idx === -1){ e.preventDefault(); foc[0].focus(); }
    }
  };
  document.addEventListener('keydown', overlay._trapKeyHandler, true);
}

function releaseFocus(overlay){
  if(!overlay || !overlay._trapped) return;
  overlay._trapped = false;
  if(overlay._trapKeyHandler){
    document.removeEventListener('keydown', overlay._trapKeyHandler, true);
    overlay._trapKeyHandler = null;
  }
  if(overlay._savedFocus){
    try{ overlay._savedFocus.focus(); }catch(e){}
    overlay._savedFocus = null;
  }
}

function initFocusTraps(){
  if(FocusTrap._obs) return;
  FocusTrap._obs = new MutationObserver(function(mutations){
    mutations.forEach(function(m){
      if(m.type !== 'attributes' || m.attributeName !== 'class') return;
      var el = m.target;
      if(!el.hasAttribute('role') || el.getAttribute('role') !== 'dialog') return;
      if(el.classList.contains('on')) trapFocus(el);
      else releaseFocus(el);
    });
  });
  document.querySelectorAll('[role="dialog"]').forEach(function(el){
    FocusTrap._obs.observe(el, { attributes: true, attributeFilter: ['class'] });
  });
}

/* ================================================================
   复盘导出 PNG：把棋盘 + 胜负 + 关键手 + 胜率曲线合成一张图
   ================================================================ */
function exportReviewPNG(){
  if(!Game.history || Game.history.length === 0) return;
  var W = 800, H = 900;
  var cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  var ctx = cv.getContext('2d');

  // 背景
  ctx.fillStyle = '#1a1a2e';
  ctx.fillRect(0, 0, W, H);

  // 标题
  ctx.fillStyle = UIC.gold;
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('五子棋复盘', W/2, 45);

  // 胜负信息
  ctx.font = '18px sans-serif';
  ctx.fillStyle = '#ccc';
  var winText = Game.win ? ('胜方：' + LABELS[Game.win.color]) : '未分胜负';
  ctx.fillText(winText + ' · ' + Game.history.length + ' 手', W/2, 80);

  // 绘制棋盘
  var boardSize = 500;
  var boardX = (W - boardSize) / 2;
  var boardY = 110;
  drawBoardToCtx(ctx, Game.history, boardX, boardY, boardSize, Game.win);

  // 胜率曲线
  var chartY = boardY + boardSize + 30;
  ctx.fillStyle = '#333';
  ctx.fillRect(boardX, chartY, boardSize, 120);
  if(Game._probTrace && Game._probTrace.length > 1){
    ctx.strokeStyle = UIC.gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for(var i = 0; i < Game._probTrace.length; i++){
      var px = boardX + (i / (Game._probTrace.length - 1)) * boardSize;
      var py = chartY + 120 - (Game._probTrace[i] * 120);
      if(i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    // 标签
    ctx.fillStyle = '#888';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('胜率走势（黑方视角）', boardX + 5, chartY + 15);
    ctx.textAlign = 'right';
    ctx.fillText('50%', boardX + boardSize - 5, chartY + 62);
  }

  // 下载
  var link = document.createElement('a');
  link.download = '五子棋复盘_' + new Date().toISOString().slice(0,10) + '.png';
  link.href = cv.toDataURL('image/png');
  link.click();
}

/** 将棋盘绘制到指定 ctx（供 PNG 导出使用） */

/** 复盘导出 PDF（通过浏览器打印功能生成 PDF） */
function exportReviewPDF(){
  if(!Game.history || Game.history.length === 0) return;
  
  // 创建打印窗口
  var printWindow = window.open('', '_blank');
  if(!printWindow){
    toast('请允许弹出窗口以导出 PDF');
    return;
  }
  
  var printHTML = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>五子棋复盘</title>';
  printHTML += '<style>';
  printHTML += 'body{font-family:sans-serif;margin:20px;}'
  printHTML += 'h1{text-align:center;color:#333;}'
  printHTML += '.info{text-align:center;color:#666;margin:10px 0;}'
  printHTML += 'canvas{display:block;margin:20px auto;}'
  printHTML += '.moves{margin-top:20px;font-size:12px;}'
  printHTML += '.moves h3{color:#333;}'
  printHTML += '.moves table{width:100%;border-collapse:collapse;}'
  printHTML += '.moves th,.moves td{border:1px solid #ddd;padding:4px 8px;text-align:center;}'
  printHTML += '.moves th{background:#f5f5f5;}'
  printHTML += '.moves .black{background:#333;color:#fff;}'
  printHTML += '.moves .white{background:#fff;color:#333;}'
  printHTML += '</style></head><body>';
  printHTML += '<h1>五子棋复盘</h1>';
  printHTML += '<div class="info">' + (Game.win ? '胜方：' + LABELS[Game.win.color] : '未分胜负') + ' · ' + Game.history.length + ' 手</div>';
  printHTML += '<div id="printCanvasContainer"></div>';
  printHTML += '<div class="moves"><h3>落子记录</h3><table><tr><th>手数</th><th>坐标</th><th>颜色</th></tr>';
  
  for(var i = 0; i < Game.history.length; i++){
    var m = Game.history[i];
    var coord = String.fromCharCode(97 + m.c) + (m.r + 1);
    var color = m.color === 1 ? '黑' : '白';
    var cls = m.color === 1 ? 'black' : 'white';
    printHTML += '<tr><td>' + (i+1) + '</td><td>' + coord.toUpperCase() + '</td><td class="' + cls + '">' + color + '</td></tr>';
  }
  
  printHTML += '</table></div>';
  printHTML += '</body></html>';
  
  printWindow.document.write(printHTML);
  printWindow.document.close();
  
  // 等待页面加载完成后绘制 Canvas
  printWindow.onload = function(){
    var container = printWindow.document.getElementById('printCanvasContainer');
    var cv = printWindow.document.createElement('canvas');
    cv.width = 600; cv.height = 600;
    var ctx = cv.getContext('2d');
    
    // 绘制棋盘
    var pad = 30;
    var cell = (600 - pad * 2) / 14;
    ctx.fillStyle = '#ead09a';
    ctx.fillRect(0, 0, 600, 600);
    ctx.strokeStyle = '#6b4a1e';
    ctx.lineWidth = 1;
    for(var i = 0; i < 15; i++){
      ctx.beginPath();
      ctx.moveTo(pad, pad + i * cell);
      ctx.lineTo(pad + 14 * cell, pad + i * cell);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pad + i * cell, pad);
      ctx.lineTo(pad + i * cell, pad + 14 * cell);
      ctx.stroke();
    }
    
    // 绘制棋子
    for(var i = 0; i < Game.history.length; i++){
      var m = Game.history[i];
      ctx.beginPath();
      ctx.arc(pad + m.c * cell, pad + m.r * cell, cell * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = m.color === 1 ? '#222' : '#fff';
      ctx.fill();
      ctx.strokeStyle = m.color === 1 ? '#444' : '#999';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    
    container.appendChild(cv);
    
    // 自动打印
    setTimeout(function(){ printWindow.print(); }, 500);
  };
  
  toast('正在生成 PDF…请等待打印窗口打开');
}

function drawBoardToCtx(ctx, history, x, y, size, winInfo){
  var pad = size * 0.05;
  var cell = (size - pad * 2) / (SIZE - 1);
  var th = BOARD_THEMES[window.BOARD_THEME || 'wood'] || BOARD_THEMES.wood;

  // 背景
  ctx.fillStyle = th.base[1];
  ctx.fillRect(x, y, size, size);

  // 网格线
  ctx.strokeStyle = th.grid;
  ctx.lineWidth = 1;
  for(var i = 0; i < SIZE; i++){
    ctx.beginPath();
    ctx.moveTo(x + pad, y + pad + i * cell);
    ctx.lineTo(x + pad + (SIZE-1) * cell, y + pad + i * cell);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + pad + i * cell, y + pad);
    ctx.lineTo(x + pad + i * cell, y + pad + (SIZE-1) * cell);
    ctx.stroke();
  }

  // 星位
  ctx.fillStyle = th.star;
  var stars = [[3,3],[3,11],[11,3],[11,11],[7,7]];
  for(var s of stars){
    ctx.beginPath();
    ctx.arc(x + pad + s[1]*cell, y + pad + s[0]*cell, 3, 0, Math.PI*2);
    ctx.fill();
  }

  // 棋子
  for(var i = 0; i < history.length; i++){
    var h = history[i];
    var px = x + pad + h.c * cell;
    var py = y + pad + h.r * cell;
    var isBlack = (h.color === 1);
    var grad = ctx.createRadialGradient(px - 3, py - 3, 1, px, py, cell * 0.45);
    if(isBlack){
      grad.addColorStop(0, th.b[0]);
      grad.addColorStop(1, th.b[2]);
    } else {
      grad.addColorStop(0, th.w[0]);
      grad.addColorStop(1, th.w[2]);
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, cell * 0.42, 0, Math.PI*2);
    ctx.fill();

    // 最后一手标记
    if(i === history.length - 1){
      ctx.strokeStyle = th.mark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, cell * 0.42 + 2, 0, Math.PI*2);
      ctx.stroke();
    }
  }

  // 胜利连线
  if(winInfo && winInfo.line){
    ctx.strokeStyle = th.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    var first = winInfo.line[0];
    var last = winInfo.line[4];
    ctx.moveTo(x + pad + first.c * cell, y + pad + first.r * cell);
    ctx.lineTo(x + pad + last.c * cell, y + pad + last.r * cell);
    ctx.stroke();
  }
}

/* ================================================================
   seg 组件化：数据驱动的分段控件渲染 + 单点绑定
   ================================================================ */
function renderSeg(el, options, state){
  if(!el) return;
  // options: [{ value, label, mini? }, ...]
  // state: { value, onChange(value) }
  var html = "";
  for(var i = 0; i < options.length; i++){
    var o = options[i];
    var active = o.value === state.value ? " active" : "";
    html += '<button class="seg-item' + active + '" data-value="' + o.value + '">';
    html += o.label;
    if(o.mini) html += '<span class="mini">' + o.mini + '</span>';
    html += '</button>';
  }
  el.innerHTML = html;
  // 单点绑定
  el.onclick = function(ev){
    var b = ev.target.closest(".seg-item");
    if(!b) return;
    var v = b.getAttribute("data-value");
    if(state.onChange) state.onChange(v);
    // 更新 active 状态
    el.querySelectorAll(".seg-item").forEach(function(x){ x.classList.remove("active"); });
    b.classList.add("active");
  };
}

/* =====================
   Button Ripple Effects
   ===================== 

.btn, .seg-item, .tab, .btn-cancel-ai {
  position: relative;
  overflow: hidden;
  transition: transform 0.2s;
}

.btn::after, .seg-item::after, .tab::after {
  content: '';
  position: absolute;
  background: rgba(255,255,255,.3);
  border-radius: 50%;
  width: 20px;
  height: 20px;
  margin: -10px 0 0 -10px;
  transform: scale(0);
  animation: ripple 0.6s ease-out forwards;
  pointer-events: none;
}

@keyframes ripple {
  to {
    transform: scale(4);
    opacity: 0;
  }
}

/* End Ripple Effects */