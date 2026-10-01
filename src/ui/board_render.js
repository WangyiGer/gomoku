/* ================================================================
   Canvas 棋盘渲染（对局/复盘/学习共用）
   ================================================================ */
function pxOf(pad, cell, r, c){ return { x: pad + c*cell, y: pad + r*cell }; }

function drawStone(ctx, x, y, R, color){
  ctx.save();
  if(color === BLACK){
    ctx.shadowColor = "rgba(90,125,255,.5)"; ctx.shadowBlur = R*0.42; ctx.shadowOffsetY = R*0.06;
    const g = ctx.createRadialGradient(x - R*0.35, y - R*0.35, R*0.15, x, y, R);
    g.addColorStop(0,"#4c5672"); g.addColorStop(.5,"#272e48"); g.addColorStop(1,"#0f1326");
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI*2);
    ctx.fillStyle = g; ctx.fill();
    ctx.globalAlpha = .45;
    const h = ctx.createRadialGradient(x - R*0.3, y - R*0.3, 0, x - R*0.3, y - R*0.3, R*0.62);
    h.addColorStop(0,"rgba(185,205,255,.6)"); h.addColorStop(1,"rgba(185,205,255,0)");
    ctx.fillStyle = h;
    ctx.beginPath(); ctx.arc(x, y, R*0.9, 0, Math.PI*2); ctx.fill();
    ctx.globalAlpha = 1;
  }else{
    ctx.shadowColor = "rgba(255,232,185,.55)"; ctx.shadowBlur = R*0.48; ctx.shadowOffsetY = R*0.06;
    const g = ctx.createRadialGradient(x - R*0.35, y - R*0.35, R*0.15, x, y, R);
    g.addColorStop(0,"#ffffff"); g.addColorStop(.55,"#eff1f8"); g.addColorStop(1,"#c2c9df");
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI*2);
    ctx.fillStyle = g; ctx.fill();
  }
  ctx.restore();
  if(color === WHITE){
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI*2);
    ctx.strokeStyle = "rgba(205,215,242,.6)"; ctx.lineWidth = 1; ctx.stroke();
  }
}

function drawMark(ctx, x, y, R, type, color){
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, R*0.13);
  if(type === "ring"){
    ctx.beginPath(); ctx.arc(x, y, R*0.85, 0, Math.PI*2); ctx.stroke();
  }else if(type === "dot"){
    ctx.beginPath(); ctx.arc(x, y, R*0.32, 0, Math.PI*2); ctx.fill();
  }else if(type === "star"){
    const pts = 5, outer = R*0.95, inner = R*0.42, rot = -Math.PI/2;
    ctx.beginPath();
    for(let i=0;i<pts*2;i++){
      const rad = i%2===0 ? outer : inner;
      const a = rot + i*Math.PI/pts;
      const px = x + Math.cos(a)*rad, py = y + Math.sin(a)*rad;
      i===0 ? ctx.moveTo(px,py) : ctx.lineTo(px,py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }else if(type === "tri"){
    ctx.beginPath();
    ctx.moveTo(x + R*0.9, y + R*0.9);
    ctx.lineTo(x - R*0.3, y + R*0.9);
    ctx.lineTo(x + R*0.9, y - R*0.3);
    ctx.closePath();
    ctx.fill();
  }else if(type === "box"){
    const s = R*0.95;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2.5, R*0.2);
    ctx.strokeRect(x-s, y-s, s*2, s*2);
  }
  ctx.restore();
}

const STAR_POINTS = (function(){
  let s = 20260917;
  const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296; };
  const pts = [];
  for(let i = 0; i < 44; i++){
    pts.push({ x: 0.03 + 0.94 * rnd(), y: 0.03 + 0.94 * rnd(), r: 0.0011 + 0.0022 * rnd(), a: 0.10 + 0.26 * rnd() });
  }
  return pts;
})();
function renderCanvas(canvas, board, opts = {}){
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0,0,W,H);
  const n = board.length;
  if(n < 5) return;

  const bg = ctx.createLinearGradient(0,0,W,H);
  bg.addColorStop(0, "#232e54"); bg.addColorStop(.55, "#1a2344"); bg.addColorStop(1, "#10162b");
  ctx.fillStyle = bg; ctx.fillRect(0,0,W,H);
  const nebA = ctx.createRadialGradient(W*0.22, H*0.28, W*0.02, W*0.22, H*0.28, W*0.85);
  nebA.addColorStop(0, "rgba(110,140,240,.16)"); nebA.addColorStop(1, "rgba(110,140,240,0)");
  ctx.fillStyle = nebA; ctx.fillRect(0,0,W,H);
  const nebB = ctx.createRadialGradient(W*0.82, H*0.72, W*0.02, W*0.82, H*0.72, W*0.68);
  nebB.addColorStop(0, "rgba(172,120,224,.13)"); nebB.addColorStop(1, "rgba(172,120,224,0)");
  ctx.fillStyle = nebB; ctx.fillRect(0,0,W,H);
  ctx.fillStyle = "rgba(255,255,255,.95)";
  for(const st of STAR_POINTS){
    ctx.globalAlpha = st.a;
    ctx.beginPath(); ctx.arc(st.x*W, st.y*H, st.r*W, 0, Math.PI*2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  const pad = W*0.045;
  const cell = (W - pad*2)/(n-1);
  const R = cell*0.44;

  ctx.strokeStyle = "rgba(170,190,235,.30)";
  ctx.lineWidth = Math.max(1, W/1000);
  for(let i=0;i<n;i++){
    ctx.beginPath(); ctx.moveTo(pad, pad+i*cell); ctx.lineTo(W-pad, pad+i*cell); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(pad+i*cell, pad); ctx.lineTo(pad+i*cell, H-pad); ctx.stroke();
  }
  ctx.lineWidth = Math.max(1.6, W/700);
  ctx.strokeStyle = "rgba(205,220,255,.5)";
  ctx.strokeRect(pad, pad, (n-1)*cell, (n-1)*cell);

  const starCells = [[3,3],[3,11],[11,3],[11,11],[7,7]];
  ctx.save();
  ctx.shadowColor = "rgba(150,180,255,.6)"; ctx.shadowBlur = cell*0.12;
  ctx.fillStyle = "rgba(170,195,255,.55)";
  for(const [r,c] of starCells){
    const {x,y} = pxOf(pad,cell,r,c);
    ctx.beginPath(); ctx.arc(x, y, cell*0.075, 0, Math.PI*2); ctx.fill();
  }
  ctx.restore();

  if(opts.lines){
    ctx.lineCap = "round";
    for(const ln of opts.lines){
      const from = pxOf(pad,cell,ln.r1,ln.c1), to = pxOf(pad,cell,ln.r2,ln.c2);
      ctx.strokeStyle = ln.color || "rgba(230,181,92,.55)";
      ctx.lineWidth = cell*0.62;
      ctx.globalAlpha = ln.alpha || 0.4;
      ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  if(opts.marks){
    for(const m of opts.marks){
      const {x,y} = pxOf(pad,cell,m.r,m.c);
      drawMark(ctx, x, y, R, m.type || "ring", m.color || "#d2644f");
    }
  }

  for(let r=0;r<n;r++) for(let c=0;c<n;c++){
    if(board[r][c]) drawStone(ctx, pxOf(pad,cell,r,c).x, pxOf(pad,cell,r,c).y, R, board[r][c]);
  }

  if(opts.lastMove){
    const {x,y} = pxOf(pad,cell,opts.lastMove.r,opts.lastMove.c);
    ctx.save();
    ctx.strokeStyle = opts.lastColor || "#e6b55c";
    ctx.lineWidth = Math.max(2, R*0.18);
    ctx.beginPath(); ctx.arc(x, y, R*0.62, 0, Math.PI*2); ctx.stroke();
    ctx.restore();
  }

  if(opts.winLine){
    const from = pxOf(pad,cell,opts.winLine[0][0],opts.winLine[0][1]);
    const to = pxOf(pad,cell,opts.winLine[4][0],opts.winLine[4][1]);
    ctx.save();
    ctx.strokeStyle = opts.winColor || "#d2644f";
    ctx.lineWidth = cell*0.16;
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(210,100,79,.7)";
    ctx.shadowBlur = R*0.5;
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
    ctx.restore();
  }

  if(opts.labels){
    for(const lb of opts.labels){
      const {x,y} = pxOf(pad,cell,lb.r,lb.c);
      const color = lb.color || (board[lb.r][lb.c]===BLACK ? "#e9e2cf" : "#2a2620");
      ctx.save();
      ctx.font = `700 ${Math.round(R*1.05)}px "Noto Sans SC", sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "rgba(0,0,0,.35)";
      ctx.lineWidth = R*0.14;
      ctx.strokeText(String(lb.n), x, y+1);
      ctx.fillStyle = color;
      ctx.fillText(String(lb.n), x, y+1);
      ctx.restore();
    }
  }
}

function bindResize(canvas, wrap, draw){
  const fit = () => {
    const w = wrap.clientWidth;
    if(!w) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w*dpr);
    canvas.height = Math.round(w*dpr);
    draw();
  };
  if(window.ResizeObserver){
    new ResizeObserver(fit).observe(wrap);
  }else{
    window.addEventListener("resize", fit);
  }
  fit();
}
