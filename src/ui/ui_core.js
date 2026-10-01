/* ================================================================
   对局复盘（终局自动点评：亮点 / 可优化）+ 胜率曲线
   ================================================================ */
const Review = { _items: [], _opened: false, _snapN: null };

function pctOf(d){ const v = Math.round(d * 100); return v === 0 ? 0 : v; }
function computePivots(history, me){
  const board = newBoard();
  const probs = [];
  const pivots = [];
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
      let kind, text;
      if(h.color === me){
        if(delta >= 0.12){
          kind = "good";
          text = "关键好棋：胜率 +" + pctOf(delta) + "%，一举扭转/奠定局势。";
        }else{
          kind = "improve";
          text = "关键失误：胜率 -" + pctOf(-delta) + "%，优势被消耗——落子前先想想对方下一步的威胁。";
        }
      }else{
        if(delta <= -0.12){
          kind = "improve";
          text = "被逆转手：对方这手让胜率 -" + pctOf(-delta) + "%，此点本应提前预判防守。";
        }else{
          kind = "good";
          text = "对方失误：这手让胜率 +" + pctOf(delta) + "%，你抓住了机会。";
        }
      }
      pivots.push({ n, r:h.r, c:h.c, delta, kind, text });
    }
  }
  if(pivots.length < 2){
    const arr = [];
    for(let i=1;i<history.length;i++){
      const h = history[i];
      arr.push({ n:i+1, r:h.r, c:h.c, d: probs[i] - probs[i-1] });
    }
    arr.sort((a,b) => Math.abs(b.d) - Math.abs(a.d));
    const got = new Set(pivots.map(p => p.n));
    for(const a of arr){
      if(pivots.length >= 3) break;
      if(got.has(a.n)) continue;
      if(Math.abs(a.d) < 0.03) break;
      got.add(a.n);
      pivots.push({ n:a.n, r:a.r, c:a.c, delta:a.d,
        kind: a.d > 0 ? "good" : "improve",
        text: a.d > 0
          ? "胜率 +" + pctOf(a.d) + "%，这手值得记住（好棋或对方失误）。"
          : "胜率 -" + pctOf(-a.d) + "%，这手值得回看（失误或被逆转）。" });
    }
  }
  return { probs, pivots };
}
let _chart = null;
function drawReviewChart(probs, pivots, me, hoverIdx){
  const cv = $("reviewChart"); if(!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const W = 400, H = 132;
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
  const bg = ctx.createLinearGradient(0, padT, 0, H - padB);
  bg.addColorStop(0, "rgba(60,130,200,.14)");
  bg.addColorStop(0.5, "rgba(60,130,200,.03)");
  bg.addColorStop(0.5, "rgba(200,120,80,.03)");
  bg.addColorStop(1, "rgba(200,120,80,.12)");
  ctx.fillStyle = bg;
  ctx.fillRect(padL, padT, iw, ih);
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
  ctx.beginPath();
  for(let i = 0; i < n; i++){ const x = xAt(i), y = yAt(probs[i]); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); }
  ctx.lineTo(xAt(n - 1), yAt(0)); ctx.lineTo(xAt(0), yAt(0)); ctx.closePath();
  const grad = ctx.createLinearGradient(0, padT, 0, H - padB);
  grad.addColorStop(0, "rgba(95,168,224,.30)");
  grad.addColorStop(1, "rgba(95,168,224,0)");
  ctx.fillStyle = grad; ctx.fill();
  ctx.save();
  ctx.shadowColor = "rgba(95,168,224,.6)"; ctx.shadowBlur = 4;
  ctx.strokeStyle = "#5fa8e0"; ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for(let i = 0; i < n; i++){ const x = xAt(i), y = yAt(probs[i]); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); }
  ctx.stroke();
  ctx.restore();
  for(let i = 0; i < n; i++){
    const h = Game.history[i]; if(!h) continue;
    const mine = h.color === me;
    const x = xAt(i), y = yAt(probs[i]);
    ctx.fillStyle = mine ? "#e6b55c" : "rgba(95,168,224,.5)";
    ctx.strokeStyle = "rgba(255,255,255,.65)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, mine ? 3.2 : 2.6, 0, Math.PI * 2);
    ctx.fill(); if(!mine) ctx.stroke();
  }
  const keyMap = {};
  for(const p of pivots) keyMap[p.n] = p;
  let lastLx = -99;
  for(let i = 0; i < n; i++){
    const h = Game.history[i]; if(!h) continue;
    const key = keyMap[i + 1]; if(!key) continue;
    const x = xAt(i), y = yAt(probs[i]);
    const good = key.kind === "good";
    ctx.fillStyle = good ? "#58c97b" : "#e05a4a";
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
function _rrect(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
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

function renderReviewBoard(){
  const end = Review._snapN || Game.history.length;
  const hist = Game.history.slice(0, end);
  const board = newBoard();
  for(const h of hist) board[h.r][h.c] = h.color;
  const marks = [];
  const snapSet = new Set(hist.map(h => h.r + "," + h.c));
  for(const it of Review._items){
    if(!snapSet.has(it.r + "," + it.c)) continue;
    marks.push({ r:it.r, c:it.c, type:"ring",
      color: it.type==="good" ? "#58c97b" : "#e05a4a" });
  }
  if(Review._snapN && hist.length){
    const cur = hist[hist.length - 1];
    if(cur) marks.push({ r:cur.r, c:cur.c, type:"box", color:"#f0c060" });
  }
  const labels = hist.map((h,i) => ({ r:h.r, c:h.c, n:i+1 }));
  renderCanvas($("reviewCanvas"), board, {
    marks, labels,
    winLine: (!Review._snapN && Game.win && Game.win.line) ? Game.win.line : null,
    winColor: "#c0392b",
  });
}

function updateSnapbar(){
  const bar = $("reviewSnapbar");
  if(!bar) return;
  if(Review._snapN){
    bar.hidden = false;
    $("reviewSnapText").textContent = "正在查看第 " + Review._snapN + " 手时的棋盘快照（仅显示该手前的棋子）";
  }else{
    bar.hidden = true;
  }
}

function openReview(type, sub){
  bindReviewChartHover();
  const me = Game.mode === "ai" ? Game.playerColor : BLACK;
  Review._snapN = null;
  const titleEl = $("reviewTitle"), subEl = $("reviewSub");
  titleEl.className = type;
  if(Game.mode === "ai"){
    titleEl.textContent = type === "win" ? "你赢了！" : (type === "draw" ? "和棋" : "AI 获胜");
  }else{
    titleEl.textContent = type === "draw" ? "和棋" : "对局结束";
  }
  $("reviewSub").textContent = sub ? sub + "，正在复盘分析…" : "正在复盘分析…";
  $("rsStars").textContent = "···";
  $("rsLine").textContent = "正在分析本局棋步…";
  $("rsStats").textContent = "";
  $("reviewList").innerHTML = '<div class="review-empty">复盘分析中…</div>';
  $("reviewOverlay").classList.add("on");
  $("gameOverlay").classList.remove("on");
  callAI("analyze", { history: Game.history.slice(), me, isWin: type === "win" }).then(res => {
    if(!$("reviewOverlay").classList.contains("on")) return;
    if(!res.ok || !res.result){
      subEl.textContent = (sub ? sub + "，" : "") + "复盘分析失败，请关闭后重试。";
      loadAIReview();
      return;
    }
    renderReviewWith(res.result, type, sub);
  });
  loadAIReview();
}

function renderReviewWith(res, type, sub){
  const me = Game.mode === "ai" ? Game.playerColor : BLACK;
  const { probs, pivots } = computePivots(Game.history.slice(), me);
  drawReviewChart(probs, pivots, me);
  let goods, bads, all, stars, summary, stats;
  if(pivots.length > 0){
    goods = pivots.filter(p => p.kind === "good").slice(0, 4);
    bads = pivots.filter(p => p.kind === "improve").slice(0, 3);
    all = goods.concat(bads);
    const gN = goods.length, bN = bads.length;
    stats = {
      moves: Game.history.filter(h => h.color === me).length,
      goods: gN, bads: bN,
      color: me === BLACK ? "黑" : "白",
    };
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
    " · 可优化 " + stats.bads + " · AI 难度 " + (Game.mode === "ai" ? DIFF_CFG[Game.difficulty].label : "双人");
  const list = $("reviewList");
  list.innerHTML = "";
  if(all.length === 0){
    list.innerHTML = '<div class="review-empty">这局子数较少，难以总结出明确要点。<br>可以多在“学习”页学几招，再回来实战。</div>';
  }else{
    for(const it of all){
      const div = document.createElement("div");
      div.className = "review-item " + it.type;
      div.title = "点击查看这一手的棋盘快照";
      const badge = it.type === "good" ? "亮" : "改";
      div.innerHTML = '<div class="rv-badge">' + badge + '</div>' +
        '<div><div class="rv-num">第 ' + it.n + ' 手 · ' + LABELS[it.c] + (15-it.r) + '</div>' +
        '<div class="rv-text">' + it.text + '</div></div>';
      div.addEventListener("click", () => {
        Review._snapN = (Review._snapN === it.n) ? null : it.n;
        renderReviewBoard();
        updateSnapbar();
        document.querySelectorAll("#reviewList .review-item").forEach(x => x.classList.remove("active"));
        if(Review._snapN) div.classList.add("active");
      });
      list.appendChild(div);
    }
  }
  renderReviewBoard();
  updateSnapbar();
}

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
  }catch(e){}
}

function closeReview(){
  $("reviewOverlay").classList.remove("on");
  Review._snapN = null;
  if(Game.over && Game._reviewType) $("gameOverlay").classList.add("on");
}
