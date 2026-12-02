/* ================================================================
   二、Canvas 棋盘渲染（对局 / 学习 / 复盘 / 每日挑战 共用）

   主题系统：window.BOARD_THEME = "ink"（星夜 · 默认）| "wood"（榧木）| "star"（紫宸）| "neon"（霓虹）| "jade"（翡翠）
   坐标换算：渲染与点击共用 boardMetrics(W)，pad/cell 永不失配。
   ================================================================ */

const BOARD_THEMES = {
  /* 榧木：暖色木纹盘 + 朱砂为唯一的强调色 */
  wood: {
    pad: 0.052, coords: true,
    base: ["#ead09a", "#d6a55f", "#b17a39"],
    sheen: "rgba(255,243,212,.20)",
    grain: "rgba(106,68,22,.22)",
    grid: "rgba(92,62,22,.55)",
    border: "rgba(72,48,16,.84)",
    star: "rgba(84,56,20,.92)",
    vignette: "rgba(62,40,12,.26)",
    coord: "rgba(98,66,24,.64)",
    accent: "#cf5743", accentGlow: "rgba(207,87,67,.74)",
    b: ["#4a4c5b", "#23242d", "#0b0c12"], bHi: "rgba(206,216,238,.56)",
    w: ["#ffffff", "#f7f0de", "#d7ccaf"], wHi: "rgba(255,255,255,.96)",
    mark: "#cf5743",
    labelStroke: "rgba(48,28,6,.55)", labelFill: "#3b260f",
  },
  /* 星夜：深空靛蓝盘 + 星蓝棋子 + 星金最后一手（星弈默认主题） */
  ink: {
    pad: 0.052, coords: true, starfield: true,
    base: ["#202b5a", "#131c3a", "#090e20"],
    grain: null,
    grid: "rgba(190,210,255,.34)",
    border: "rgba(206,222,255,.54)",
    star: "rgba(208,220,255,.80)",
    vignette: "rgba(2,4,14,.36)",
    coord: "rgba(178,196,232,.55)",
    accent: "#e8c584", accentGlow: "rgba(232,197,132,.82)",
    b: ["#47568a", "#1c2548", "#080b16"], bHi: "rgba(150,182,255,.62)",
    w: ["#ffffff", "#f3f0e6", "#cdd3e6"], wHi: "rgba(255,255,255,.96)",
    mark: "#e8c584",
    labelStroke: "rgba(0,0,0,.42)", labelFill: "#e9eefb",
  },
  /* 紫宸：深空紫 + 紫星芒（10 胜解锁） */
  star: {
    pad: 0.052, coords: true, starfield: true,
    base: ["#2f1d53", "#20113a", "#0e0722"],
    grain: null,
    grid: "rgba(206,186,255,.34)",
    border: "rgba(222,202,255,.44)",
    star: "rgba(222,202,255,.72)",
    vignette: "rgba(8,4,24,.40)",
    coord: "rgba(212,192,255,.52)",
    accent: "#e8c584", accentGlow: "rgba(232,197,132,.82)",
    b: ["#402f60", "#1f1538", "#0a0615"], bHi: "rgba(202,182,255,.56)",
    w: ["#ffffff", "#f0e8ff", "#c2b2d4"], wHi: "rgba(255,255,255,.96)",
    mark: "#e8c584",
    labelStroke: "rgba(0,0,0,.42)", labelFill: "#ece6f7",
  },
  /* 霓虹：赛博朋克风（50 胜解锁） */
  neon: {
    pad: 0.052, coords: true,
    base: ["#0a0a1a", "#050510", "#020208"],
    grain: null,
    grid: "rgba(0,255,200,.25)",
    border: "rgba(0,255,200,.50)",
    star: "rgba(0,255,200,.40)",
    vignette: "rgba(0,50,40,.30)",
    coord: "rgba(0,255,200,.45)",
    accent: "#ff0066", accentGlow: "rgba(255,0,102,.80)",
    b: ["#1a1a2e", "#0d0d1a", "#050508"], bHi: "rgba(0,255,200,.60)",
    w: ["#ffffff", "#e0f0ff", "#a0c0d0"], wHi: "rgba(255,255,255,.96)",
    mark: "#00ffc8",
    labelStroke: "rgba(0,0,0,.50)", labelFill: "#00ffc8",
  },
  /* 翡翠：清雅绿色（100 胜解锁） */
  jade: {
    pad: 0.052, coords: true,
    base: ["#e8f5e9", "#c8e6c9", "#a5d6a7"],
    grain: "rgba(40,100,60,.15)",
    grid: "rgba(30,80,40,.45)",
    border: "rgba(20,60,30,.70)",
    star: "rgba(30,80,40,.85)",
    vignette: "rgba(20,60,30,.20)",
    coord: "rgba(40,90,50,.55)",
    accent: "#c62828", accentGlow: "rgba(198,40,40,.70)",
    b: ["#1b5e20", "#0d3512", "#062008"], bHi: "rgba(180,220,180,.55)",
    w: ["#ffffff", "#f0fff0", "#d0e8d0"], wHi: "rgba(255,255,255,.96)",
    mark: "#c62828",
    labelStroke: "rgba(20,50,20,.50)", labelFill: "#1b5e20",
  },
};
function boardTheme(){
  var t = (typeof window !== "undefined" && window.BOARD_THEME) || "ink";
  return BOARD_THEMES[t] || BOARD_THEMES.ink;
}
/** 渲染与点击共用的坐标换算：改一处即同步，杜绝 pad 失配 */
function boardMetrics(W){
  var th = boardTheme(), pad = W * th.pad;
  return { pad: pad, cell: (W - pad * 2) / (SIZE - 1), th: th };
}
function pxOf(pad, cell, r, c){ return { x: pad + c * cell, y: pad + r * cell }; }

/* 确定性木纹：固定种子，每次绘制纹理一致不闪烁 */
function drawGrain(ctx, x0, y0, w, h, color, seed){
  if(!color) return;
  var s = seed >>> 0;
  var rnd = function(){ s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  ctx.save();
  ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
  ctx.strokeStyle = color;
  for(var i = 0; i < 44; i++){
    var y = y0 + rnd() * h;
    var amp = 1.6 + rnd() * 6.4;
    var freq = 0.0042 + rnd() * 0.0062;
    var ph = rnd() * 6.28318;
    ctx.lineWidth = 0.5 + rnd() * 1.5;
    ctx.globalAlpha = 0.28 + rnd() * 0.5;
    ctx.beginPath();
    for(var x = x0; x <= x0 + w; x += 7){
      var yy = y + Math.sin((x - x0) * freq + ph) * amp + Math.sin((x - x0) * freq * 2.63 + ph) * amp * 0.34;
      if(x === x0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

/* 坐标刻度：A-O（列）/ 1-15（行），贴在盘外留白里 */
function drawCoords(ctx, pad, cell, th){
  ctx.save();
  ctx.fillStyle = th.coord;
  ctx.font = Math.max(7, Math.round(cell * 0.30)) + "px 'Noto Serif SC','SimSun',serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  var L = "ABCDEFGHIJKLMNO";
  for(var c = 0; c < 15; c++) ctx.fillText(L[c], pad + c * cell, pad * 0.54);
  for(var r = 0; r < 15; r++) ctx.fillText(String(15 - r), pad * 0.54, pad + r * cell);
  ctx.restore();
}

function drawStone(ctx, x, y, R, color, th){
  /* 接触阴影：让棋子真正"立"在盘面上，而不是浮在表面 */
  var sh = ctx.createRadialGradient(x + R * 0.09, y + R * 0.15, R * 0.18, x + R * 0.09, y + R * 0.15, R * 1.04);
  sh.addColorStop(0, "rgba(0,0,0,.46)");
  sh.addColorStop(0.55, "rgba(0,0,0,.24)");
  sh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.save();
  ctx.fillStyle = sh;
  ctx.beginPath(); ctx.ellipse(x + R * 0.10, y + R * 0.17, R * 1.0, R * 0.93, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.save();
  if(color === BLACK){
    /* 漆黑子：深墨底 + 冷调漫反射 + 一道镜面反光 */
    var g = ctx.createRadialGradient(x - R * 0.36, y - R * 0.40, R * 0.10, x, y, R);
    g.addColorStop(0, th.b[0]); g.addColorStop(0.52, th.b[1]); g.addColorStop(1, th.b[2]);
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
    ctx.globalAlpha = .55;
    var h1 = ctx.createRadialGradient(x - R * 0.32, y - R * 0.36, 0, x - R * 0.32, y - R * 0.36, R * 0.62);
    h1.addColorStop(0, th.bHi); h1.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = h1;
    ctx.beginPath(); ctx.arc(x, y, R * 0.92, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(255,255,255,.20)";
    ctx.lineWidth = Math.max(1, R * 0.06);
    ctx.beginPath(); ctx.arc(x, y, R * 0.72, -2.32, -1.30); ctx.stroke();
  }else{
    /* 暖象牙白子：暖底 + 顶部镜面 */
    var g2 = ctx.createRadialGradient(x - R * 0.34, y - R * 0.38, R * 0.10, x, y, R);
    g2.addColorStop(0, th.w[0]); g2.addColorStop(0.55, th.w[1]); g2.addColorStop(1, th.w[2]);
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fillStyle = g2; ctx.fill();
    ctx.globalAlpha = .62;
    var h2 = ctx.createRadialGradient(x - R * 0.30, y - R * 0.34, 0, x - R * 0.30, y - R * 0.34, R * 0.55);
    h2.addColorStop(0, th.wHi); h2.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = h2;
    ctx.beginPath(); ctx.arc(x, y, R * 0.9, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(150,140,112,.42)"; ctx.lineWidth = 1; ctx.stroke();
  }
  ctx.restore();
}

function drawMark(ctx, x, y, R, type, color){
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, R * 0.13);
  if(type === "ring"){
    ctx.shadowColor = color; ctx.shadowBlur = R * 0.5;
    ctx.beginPath(); ctx.arc(x, y, R * 0.85, 0, Math.PI * 2); ctx.stroke();
  }else if(type === "dot"){
    ctx.beginPath(); ctx.arc(x, y, R * 0.32, 0, Math.PI * 2); ctx.fill();
  }else if(type === "star"){
    var pts = 5, outer = R * 0.95, inner = R * 0.42, rot = -Math.PI / 2;
    ctx.beginPath();
    for(var i = 0; i < pts * 2; i++){
      var rad = i % 2 === 0 ? outer : inner;
      var a = rot + i * Math.PI / pts;
      var px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad;
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }else if(type === "tri"){
    /* 指向右上方的实心三角（标注开口方向） */
    ctx.beginPath();
    ctx.moveTo(x + R * 0.9, y + R * 0.9);
    ctx.lineTo(x - R * 0.3, y + R * 0.9);
    ctx.lineTo(x + R * 0.9, y - R * 0.3);
    ctx.closePath();
    ctx.fill();
  }else if(type === "box"){
    /* 方形高亮（复盘快照当前手） */
    var s = R * 0.95;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2.5, R * 0.2);
    ctx.shadowColor = color; ctx.shadowBlur = R * 0.4;
    ctx.strokeRect(x - s, y - s, s * 2, s * 2);
  }else if(type === "ghost"){
    /* 虚线圆环（推荐着法标记，表示"建议但非实际落子"） */
    ctx.shadowColor = color; ctx.shadowBlur = R * 0.3;
    ctx.setLineDash([R * 0.25, R * 0.2]);
    ctx.beginPath(); ctx.arc(x, y, R * 0.75, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/* 星空棋盘星点：确定性 LCG 生成（固定种子），每次绘制位置一致不闪烁 */
const STAR_POINTS = (function(){
  var s = 20260917;
  var rnd = function(){ s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296; };
  var pts = [];
  for(var i = 0; i < 44; i++){
    pts.push({ x: 0.03 + 0.94 * rnd(), y: 0.03 + 0.94 * rnd(), r: 0.0011 + 0.0022 * rnd(), a: 0.10 + 0.26 * rnd() });
  }
  return pts;
})();

/* ================================================================
   P0 落子微动效（Canvas 逐帧，非 CSS）
   ----------------------------------------------------------------
   对局页棋子绘在单个 canvas 内，不是 DOM 节点，CSS transform / @keyframes
   无法作用于单枚棋子；故在 renderCanvas 内对「最后一手」棋子做半径缩放：
   scale 1.22 → 1.00，ease-out，约 220ms。仅 opts.animate === true 开启
   （只有对局页传），复盘 / 研究室 / 残局 / 每日挑战等重绘不受影响。
   状态用 var 声明以便页面级回归脚本直接观测。
   ================================================================ */
var DROP_DURATION = 220;        // 动效时长（毫秒）
var DROP_PEAK = 1.22;           // 起始放大倍率
var _dropScale = 1;             // 当前帧缩放（1 = 静态）
var _dropTarget = null;         // 当前参与缩放的最后一手 {r,c}
var _dropAnim = null;           // 正在运行的动画对象
var _dropLastKey = null;        // 已播放过动效的局面键，防主题切换/重绘重播

/* 纯函数：ease-out cubic，t∈[0,1] → scale∈[1, DROP_PEAK]。可单测。 */
function dropScaleAt(t){
  if(t <= 0) return DROP_PEAK;
  if(t >= 1) return 1;
  var e = 1 - Math.pow(1 - t, 3);
  return 1 + (DROP_PEAK - 1) * (1 - e);
}
/* 局面键：坐标 + 棋子颜色 + 总子数。悔棋/重开后 lastMove 指向空点时不触发。 */
function _dropKey(board, lm){
  var stones = 0;
  for(var r = 0; r < board.length; r++)
    for(var c = 0; c < board[r].length; c++) if(board[r][c]) stones++;
  return lm.r + ":" + lm.c + ":" + board[lm.r][lm.c] + ":" + stones;
}
function _stopDropAnim(){
  if(_dropAnim && _dropAnim.raf) cancelAnimationFrame(_dropAnim.raf);
  _dropAnim = null;
  _dropTarget = null;
  _dropScale = 1;
}
function _syncDropAnim(canvas, board, opts, inAnimFrame){
  if(inAnimFrame) return;                       // 动画帧内不递归启动
  if(opts.animate !== true || !opts.lastMove){  // 仅对局页开启；盲棋 lastMove=null 自动跳过
    _stopDropAnim();
    return;
  }
  var lm = opts.lastMove;
  if(!board[lm.r] || !board[lm.r][lm.c]){ _stopDropAnim(); return; }   // 悔棋/重开
  var key = _dropKey(board, lm);
  if(_dropLastKey === key){ _stopDropAnim(); return; }                  // 主题切换等重绘不重播
  if(_dropAnim && _dropAnim.key === key && _dropAnim.canvas === canvas) return;
  _dropLastKey = key;
  _stopDropAnim();
  _dropTarget = { r: lm.r, c: lm.c };
  _dropScale = DROP_PEAK;                       // 首帧即为放大态，避免闪一下再变大
  var anim = { key: key, canvas: canvas, board: board, opts: opts, start: 0, raf: 0 };
  _dropAnim = anim;
  var frame = function(now){
    if(_dropAnim !== anim) return;              // 被新动画/取消替代，直接退出防竞态
    if(!anim.start) anim.start = now;
    var t = Math.min(1, (now - anim.start) / DROP_DURATION);
    _dropScale = dropScaleAt(t);
    renderCanvas(anim.canvas, anim.board, anim.opts, true);
    if(t >= 1){
      _stopDropAnim();
      renderCanvas(anim.canvas, anim.board, anim.opts, true);   // 收敛到静态终态
    }else{
      anim.raf = requestAnimationFrame(frame);
    }
  };
  anim.raf = requestAnimationFrame(frame);
}

/* 通用渲染：board 为二维数组(0/1/2)，opts 提供辅助绘制。
   第 4 参 inAnimFrame 仅供动效内部逐帧重绘使用，跳过动效触发判定。 */
function renderCanvas(canvas, board, opts = {}, inAnimFrame = false){
  var ctx = canvas.getContext("2d");
  var W = canvas.width, H = canvas.height;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, W, H);
  var n = board.length;
  if(n < 5) return;   /* 棋盘未就绪时不绘制 */

  var th = boardTheme();
  var m = boardMetrics(W), pad = m.pad, cell = m.cell;
  var R = cell * 0.44;
  _syncDropAnim(canvas, board, opts, inAnimFrame);   // 动效状态须在绘制棋子前确定

  /* === 盘底 === */
  var bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, th.base[0]); bg.addColorStop(0.52, th.base[1]); bg.addColorStop(1, th.base[2]);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  if(th.starfield){
    /* 星云光晕 + 确定性星点 */
    var nebA = ctx.createRadialGradient(W * 0.22, H * 0.28, W * 0.02, W * 0.22, H * 0.28, W * 0.85);
    nebA.addColorStop(0, "rgba(110,140,240,.16)"); nebA.addColorStop(1, "rgba(110,140,240,0)");
    ctx.fillStyle = nebA; ctx.fillRect(0, 0, W, H);
    var nebB = ctx.createRadialGradient(W * 0.82, H * 0.72, W * 0.02, W * 0.82, H * 0.72, W * 0.68);
    nebB.addColorStop(0, "rgba(172,120,224,.13)"); nebB.addColorStop(1, "rgba(172,120,224,0)");
    ctx.fillStyle = nebB; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,.95)";
    for(var sp = 0; sp < STAR_POINTS.length; sp++){
      var st = STAR_POINTS[sp];
      ctx.globalAlpha = st.a;
      ctx.beginPath(); ctx.arc(st.x * W, st.y * H, st.r * W, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    /* 中心聚光：柔和提亮盘面中心，把视线收拢到棋盘交叉点 */
    var spot = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.05, W * 0.5, H * 0.5, W * 0.62);
    spot.addColorStop(0, "rgba(196,214,255,.12)");
    spot.addColorStop(1, "rgba(196,214,255,0)");
    ctx.fillStyle = spot; ctx.fillRect(0, 0, W, H);
  }else{
    /* 木纹 + 左上暖光 */
    drawGrain(ctx, 0, 0, W, H, th.grain, W);
    var sheen = ctx.createRadialGradient(W * 0.24, H * 0.18, W * 0.02, W * 0.24, H * 0.18, W * 0.95);
    sheen.addColorStop(0, th.sheen || "rgba(255,243,212,.18)"); sheen.addColorStop(1, "rgba(255,243,212,0)");
    ctx.fillStyle = sheen; ctx.fillRect(0, 0, W, H);
  }

  /* 坐标刻度 */
  if(th.coords && n === 15) drawCoords(ctx, pad, cell, th);

  /* 网格线（对齐半像素，1px 线更锐利不模糊）*/
  ctx.strokeStyle = th.grid;
  ctx.lineWidth = Math.max(1, W / 1000);
  ctx.translate(0.5, 0.5);
  for(var i = 0; i < n; i++){
    var yi = Math.round(pad + i * cell);
    ctx.beginPath(); ctx.moveTo(pad, yi); ctx.lineTo(W - pad, yi); ctx.stroke();
    var xi = Math.round(pad + i * cell);
    ctx.beginPath(); ctx.moveTo(xi, pad); ctx.lineTo(xi, H - pad); ctx.stroke();
  }
  ctx.translate(-0.5, -0.5);
  /* 边框加粗 */
  ctx.lineWidth = Math.max(1.6, W / 680);
  ctx.strokeStyle = th.border;
  ctx.strokeRect(pad, pad, (n - 1) * cell, (n - 1) * cell);

  /* 星位 */
  var starCells = [[3,3],[3,11],[11,3],[11,11],[7,7]];
  ctx.save();
  ctx.shadowColor = th.starfield ? "rgba(150,180,255,.6)" : "rgba(58,36,10,.55)";
  ctx.shadowBlur = cell * 0.12;
  ctx.fillStyle = th.star;
  for(var sc = 0; sc < starCells.length; sc++){
    var p = pxOf(pad, cell, starCells[sc][0], starCells[sc][1]);
    ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.078, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  /* 边缘暗角：盘框有厚度感，棋子仍清晰 */
  var vg = ctx.createRadialGradient(W / 2, H / 2, W * 0.30, W / 2, H / 2, W * 0.74);
  vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, th.vignette);
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

  /* 高亮线段（画在棋子下层） */
  if(opts.lines){
    ctx.lineCap = "round";
    for(var li = 0; li < opts.lines.length; li++){
      var ln = opts.lines[li];
      var from = pxOf(pad, cell, ln.r1, ln.c1), to = pxOf(pad, cell, ln.r2, ln.c2);
      ctx.strokeStyle = ln.color || (th.starfield ? "rgba(230,181,92,.55)" : "rgba(207,87,67,.42)");
      ctx.lineWidth = cell * 0.62;
      ctx.globalAlpha = ln.alpha || 0.4;
      ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  /* 标注（空点标记） */
  if(opts.marks){
    for(var mk = 0; mk < opts.marks.length; mk++){
      var mr = opts.marks[mk];
      var mp = pxOf(pad, cell, mr.r, mr.c);
      drawMark(ctx, mp.x, mp.y, R, mr.type || "ring", mr.color || th.mark);
    }
  }

  /* 棋子：opts.blindColor=1/2 时盲棋统一渲染为同色（全黑/全白），
     只改显示、忽略真实归属；底层 board 数据不变，胜负 / 存档 / AI 仍用真实颜色 */
  for(var r = 0; r < n; r++) for(var c = 0; c < n; c++){
    if(board[r][c]){
      var sp2 = pxOf(pad, cell, r, c);
      /* 仅最后一手在动效期间缩放半径；其余棋子保持原尺寸，视觉焦点落在刚落下的子 */
      var s = (_dropTarget && _dropTarget.r === r && _dropTarget.c === c) ? _dropScale : 1;
      drawStone(ctx, sp2.x, sp2.y, R * s, opts.blindColor || board[r][c], th);
    }
  }

  /* 最后一手（高亮环随棋子同步缩放，避免环与子脱节） */
  if(opts.lastMove){
    var lm = pxOf(pad, cell, opts.lastMove.r, opts.lastMove.c);
    var ls = (_dropTarget && _dropTarget.r === opts.lastMove.r && _dropTarget.c === opts.lastMove.c) ? _dropScale : 1;
    ctx.save();
    var ac = opts.lastColor || th.accent;
    ctx.strokeStyle = ac;
    ctx.lineWidth = Math.max(2, R * 0.18);
    ctx.shadowColor = th.accentGlow; ctx.shadowBlur = R * 0.55;
    ctx.beginPath(); ctx.arc(lm.x, lm.y, R * 0.62 * ls, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  /* AI 提示建议点（玩家点「提示」，不自动落子） */
  if(opts.hint){
    var hp = pxOf(pad, cell, opts.hint.r, opts.hint.c);
    ctx.save();
    ctx.strokeStyle = th.accentGlow;
    ctx.lineWidth = Math.max(2, cell * 0.06);
    ctx.shadowColor = th.accentGlow;
    ctx.shadowBlur = R * 1.2;
    ctx.beginPath(); ctx.arc(hp.x, hp.y, R * 1.55, 0, Math.PI * 2); ctx.stroke();
    /* 内圈小点，视觉上更像一枚"建议子" */
    ctx.shadowBlur = R * 0.6;
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = th.accent;
    ctx.beginPath(); ctx.arc(hp.x, hp.y, R * 0.30, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* 胜利线 */
  if(opts.winLine){
    var wf = pxOf(pad, cell, opts.winLine[0][0], opts.winLine[0][1]);
    var wt = pxOf(pad, cell, opts.winLine[4][0], opts.winLine[4][1]);
    ctx.save();
    ctx.strokeStyle = opts.winColor || th.accent;
    ctx.lineWidth = cell * 0.16;
    ctx.lineCap = "round";
    ctx.shadowColor = th.accentGlow;
    ctx.shadowBlur = R * 0.5;
    ctx.beginPath(); ctx.moveTo(wf.x, wf.y); ctx.lineTo(wt.x, wt.y); ctx.stroke();
    ctx.restore();
  }

  /* 手数编号（学习棋谱 / 复盘） */
  if(opts.labels){
    for(var lb2 = 0; lb2 < opts.labels.length; lb2++){
      var lb = opts.labels[lb2];
      var lp = pxOf(pad, cell, lb.r, lb.c);
      var color = lb.color || (board[lb.r][lb.c] === BLACK ? "#efe7d4" : "#2a2620");
      ctx.save();
      ctx.font = "700 " + Math.round(R * 1.05) + "px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = th.labelStroke;
      ctx.lineWidth = R * 0.14;
      ctx.strokeText(String(lb.n), lp.x, lp.y + 1);
      ctx.fillStyle = color;
      ctx.fillText(String(lb.n), lp.x, lp.y + 1);
      ctx.restore();
    }
  }
}

/* 棋盘 canvas 尺寸适配 */
function bindResize(canvas, wrap, draw){
  var fit = function(){
    var w = wrap.clientWidth;
    if(!w) return;
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(w * dpr);
    draw();
  };
  if(window.ResizeObserver){
    new ResizeObserver(fit).observe(wrap);
  }else{
    window.addEventListener("resize", fit);
  }
  fit();
}
