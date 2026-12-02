/* ================================================================
   开局定式训练（features/opening.js）
   ----------------------------------------------------------------
   演练流程：摆出黑1/白2/黑3 三手 → 玩家执白选白4 应手 →
   命中 ok=1 金环判定正确；命中 ok=0 红三角 + ghost 标出最佳应手；
   空点提示不在应手集合内。进度经 SRS 记录（srs.js 由主树提供，
   本模块全部用 typeof 保护，SRS 缺失时静默降级不抛错）。

   顶层函数统一 opening* 前缀；DOM 全部由本模块动态创建，
   容器 #openingZone 由模板/主树放入学习视图 .lesson-main 内。
   ================================================================ */

var OpeningTrain = {
  idx: 0,            // 当前式在 OPENING_SET 中的下标
  filter: "全部",    // 列表分组筛选：全部 / 直指 / 斜指
  solved: false,     // 当前式是否已答对
  wrongs: [],        // 玩家点错的点 {r,c}
  correct: null,     // 答对的点 {r,c}
  showAll: false,    // 是否展示全部定式应手
  mask: null,        // 模态根节点
  canvas: null,
  prompt: null,
  title: null,
  _styleInjected: false
};

/* ---------- SRS 桥接（静默降级） ---------- */
function openingReview(id, correct, meta) {
  if (typeof srsReview === "function") {
    try { srsReview(id, correct, meta); } catch (e) { /* 降级 */ }
  }
}
function openingMastered(id) {
  if (typeof srsMastered === "function") {
    try { return !!srsMastered(id); } catch (e) { return false; }
  }
  if (typeof srsGet === "function") {
    try { var rec = srsGet(id); return !!(rec && rec.stage >= 3); } catch (e) { return false; }
  }
  return false;
}

/* ---------- 小工具 ---------- */
function openingList() {
  return (typeof OPENING_SET !== "undefined" && OPENING_SET) || [];
}
function openingCoord(r, c) {
  return LABELS[c] + (SIZE - r);
}
function openingGet(i) {
  var list = openingList();
  return list[((i % list.length) + list.length) % list.length];
}
function openingBestOption(op) {
  for (var k = 0; k < op.options.length; k++) {
    if (op.options[k].ok === 1) return op.options[k];
  }
  return null;
}
function openingFindOption(op, r, c) {
  for (var k = 0; k < op.options.length; k++) {
    if (op.options[k].r === r && op.options[k].c === c) return op.options[k];
  }
  return null;
}

/* ---------- 模态样式（仅注入一次，作用域限 .opening-mask） ---------- */
function openingInjectStyle() {
  if (OpeningTrain._styleInjected || typeof document === "undefined") return;
  var st = document.createElement("style");
  st.textContent =
    ".opening-mask{position:fixed;inset:0;z-index:90;display:flex;align-items:center;justify-content:center;" +
    "background:rgba(4,8,20,.66);backdrop-filter:blur(3px);}" +
    ".opening-dialog{width:460px;max-width:92vw;background:#1b2238;border:1px solid rgba(232,197,132,.35);" +
    "border-radius:14px;padding:18px 18px 14px;box-shadow:0 18px 50px rgba(0,0,0,.55);color:#e9eefb;}" +
    ".opening-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;}" +
    ".opening-head h3{margin:0;font-size:17px;}" +
    ".opening-close{background:none;border:none;color:#9fb0d8;font-size:20px;cursor:pointer;line-height:1;padding:4px 8px;}" +
    ".opening-prompt{min-height:38px;font-size:13.5px;line-height:1.55;color:#d7e0f5;margin:6px 0 10px;" +
    "border-left:3px solid #e8c584;padding-left:10px;}" +
    ".opening-prompt.ok{border-left-color:#7cc79a;}" +
    ".opening-prompt.bad{border-left-color:#e0685a;}" +
    ".opening-canvas-wrap{display:flex;justify-content:center;}" +
    ".opening-canvas-wrap canvas{width:420px;max-width:100%;height:auto;border-radius:10px;}" +
    ".opening-btns{display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap;}" +
    ".opening-btns button{background:#2a3554;border:1px solid rgba(232,197,132,.3);color:#e9eefb;" +
    "border-radius:8px;padding:7px 13px;font-size:13px;cursor:pointer;}" +
    ".opening-btns button:hover{background:#35436a;}" +
    ".opening-btns button.main{background:#e8c584;color:#232012;border-color:#e8c584;}" +
    ".opening-zone-list{display:flex;flex-direction:column;gap:8px;margin-top:10px;}" +
    ".opening-chip-row{display:flex;gap:6px;margin:8px 0;flex-wrap:wrap;}" +
    ".opening-chip{background:#2a3554;border:1px solid rgba(255,255,255,.12);color:#cdd6ee;" +
    "border-radius:999px;padding:5px 12px;font-size:12.5px;cursor:pointer;}" +
    ".opening-chip.sel{background:#e8c584;color:#232012;border-color:#e8c584;}" +
    ".opening-item{display:flex;align-items:center;gap:10px;background:#222b45;border:1px solid rgba(255,255,255,.08);" +
    "border-radius:10px;padding:10px 12px;cursor:pointer;}" +
    ".opening-item:hover{background:#2a3554;}" +
    ".opening-item .oi-name{font-size:14px;flex:1;}" +
    ".opening-item .oi-meta{font-size:12px;color:#9fb0d8;}" +
    ".opening-item .oi-done{color:#7cc79a;font-size:14px;}";
  document.head.appendChild(st);
  OpeningTrain._styleInjected = true;
}

/* ---------- 列表区（#openingZone） ---------- */
function openingRenderZone() {
  if (typeof document === "undefined") return;
  var zone = typeof $ === "function" ? $("openingZone") : null;
  if (!zone) return;
  openingInjectStyle();

  var list = openingList();
  var mastered = 0;
  list.forEach(function (op) { if (openingMastered(op.id)) mastered++; });

  zone.innerHTML = "";
  var head = document.createElement("div");
  head.className = "opening-head";
  var h3 = document.createElement("h3");
  h3.textContent = "开局定式 · 已掌握 " + mastered + "/" + list.length;
  head.appendChild(h3);
  zone.appendChild(head);

  /* 分组筛选 chips */
  var chipRow = document.createElement("div");
  chipRow.className = "opening-chip-row";
  ["全部", "直指", "斜指"].forEach(function (g) {
    var chip = document.createElement("button");
    chip.className = "opening-chip" + (OpeningTrain.filter === g ? " sel" : "");
    chip.textContent = g;
    chip.addEventListener("click", function () {
      OpeningTrain.filter = g;
      openingRenderZone();
    });
    chipRow.appendChild(chip);
  });
  zone.appendChild(chipRow);

  var listBox = document.createElement("div");
  listBox.className = "opening-zone-list";

  list.forEach(function (op, i) {
    if (OpeningTrain.filter !== "全部" && op.group !== OpeningTrain.filter) return;
    var item = document.createElement("div");
    item.className = "opening-item";
    var name = document.createElement("span");
    name.className = "oi-name";
    name.textContent = op.name;
    var meta = document.createElement("span");
    meta.className = "oi-meta";
    meta.textContent = op.group + " · 难度 " + op.tier;
    var done = document.createElement("span");
    done.className = "oi-done";
    done.textContent = openingMastered(op.id) ? "✓" : "";
    item.appendChild(name);
    item.appendChild(meta);
    item.appendChild(done);
    item.addEventListener("click", function () { openingOpen(i); });
    listBox.appendChild(item);
  });

  if (!listBox.children.length) {
    var empty = document.createElement("div");
    empty.className = "oi-meta";
    empty.textContent = "该分组暂无可练定式。";
    listBox.appendChild(empty);
  }
  zone.appendChild(listBox);
}

/* ---------- 模态 ---------- */
function openingOpen(i) {
  var op = openingGet(i);
  if (!op) return;
  OpeningTrain.idx = i;
  openingResetState();
  openingInjectStyle();

  /* 每次打开重建模态节点，避免残留状态 */
  openingClose();
  var mask = document.createElement("div");
  mask.className = "opening-mask";

  var dlg = document.createElement("div");
  dlg.className = "opening-dialog";

  var head = document.createElement("div");
  head.className = "opening-head";
  var title = document.createElement("h3");
  title.textContent = op.name + "（" + op.group + "）";
  var closeBtn = document.createElement("button");
  closeBtn.className = "opening-close";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", openingClose);
  head.appendChild(title);
  head.appendChild(closeBtn);

  var prompt = document.createElement("div");
  prompt.className = "opening-prompt";
  prompt.textContent = "轮到白棋（你）落子，请选出正确应手。";

  var wrap = document.createElement("div");
  wrap.className = "opening-canvas-wrap";
  var canvas = document.createElement("canvas");
  canvas.width = 420;
  canvas.height = 420;
  canvas.addEventListener("click", openingOnClick);
  wrap.appendChild(canvas);

  var btns = document.createElement("div");
  btns.className = "opening-btns";
  var btnSol = document.createElement("button");
  btnSol.textContent = "显示定式";
  btnSol.addEventListener("click", openingShowSolution);
  var btnRetry = document.createElement("button");
  btnRetry.textContent = "再来一次";
  btnRetry.addEventListener("click", openingReset);
  var btnNext = document.createElement("button");
  btnNext.className = "main";
  btnNext.textContent = "下一式";
  btnNext.addEventListener("click", openingNext);
  var btnClose = document.createElement("button");
  btnClose.textContent = "关闭";
  btnClose.addEventListener("click", openingClose);
  btns.appendChild(btnSol);
  btns.appendChild(btnRetry);
  btns.appendChild(btnNext);
  btns.appendChild(btnClose);

  dlg.appendChild(head);
  dlg.appendChild(prompt);
  dlg.appendChild(wrap);
  dlg.appendChild(btns);
  mask.appendChild(dlg);
  document.body.appendChild(mask);

  OpeningTrain.mask = mask;
  OpeningTrain.canvas = canvas;
  OpeningTrain.prompt = prompt;
  OpeningTrain.title = title;

  openingDraw();
}

function openingClose() {
  if (OpeningTrain.mask && OpeningTrain.mask.parentNode) {
    OpeningTrain.mask.parentNode.removeChild(OpeningTrain.mask);
  }
  OpeningTrain.mask = null;
  openingRenderZone(); /* 刷新掌握度勾选 */
}

function openingResetState() {
  OpeningTrain.solved = false;
  OpeningTrain.wrongs = [];
  OpeningTrain.correct = null;
  OpeningTrain.showAll = false;
}

function openingReset() {
  openingResetState();
  if (OpeningTrain.prompt) {
    OpeningTrain.prompt.className = "opening-prompt";
    OpeningTrain.prompt.textContent = "轮到白棋（你）落子，请选出正确应手。";
  }
  openingDraw();
}

function openingNext() {
  var n = openingList().length;
  openingOpen((OpeningTrain.idx + 1) % n);
}

function openingShowSolution() {
  OpeningTrain.showAll = true;
  openingDraw();
}

/* ---------- 棋盘绘制 ---------- */
function openingDraw() {
  var op = openingGet(OpeningTrain.idx);
  if (!op || !OpeningTrain.canvas) return;
  var board = newBoard();
  var labels = [];
  op.seq.forEach(function (m, i) {
    board[m.r][m.c] = m.color;
    labels.push({ r: m.r, c: m.c, n: i + 1 });
  });

  var marks = [];
  var k, p;

  /* 错误点：红三角 */
  for (k = 0; k < OpeningTrain.wrongs.length; k++) {
    p = OpeningTrain.wrongs[k];
    marks.push({ r: p.r, c: p.c, type: "tri", color: "rgba(207,87,67,.6)" });
  }
  /* 全部定式应手：ghost 环 */
  if (OpeningTrain.showAll) {
    for (k = 0; k < op.options.length; k++) {
      if (op.options[k].ok === 1) {
        marks.push({ r: op.options[k].r, c: op.options[k].c, type: "ghost", color: "rgba(124,199,154,.85)" });
      }
    }
  }
  /* 答对点：金环 */
  if (OpeningTrain.correct) {
    marks.push({ r: OpeningTrain.correct.r, c: OpeningTrain.correct.c, type: "ring", color: UIC.gold });
  }
  /* 答错时 ghost 标出最佳应手（未展示全部定式时） */
  if (!OpeningTrain.solved && OpeningTrain.wrongs.length) {
    var best = openingBestOption(op);
    if (best && !OpeningTrain.showAll) {
      marks.push({ r: best.r, c: best.c, type: "ghost", color: "rgba(232,197,132,.9)" });
    }
  }

  var last = op.seq[op.seq.length - 1];
  renderCanvas(OpeningTrain.canvas, board, {
    marks: marks,
    labels: labels,
    lastMove: { r: last.r, c: last.c },
    lastColor: UIC.gold
  });
}

/* ---------- 落子判定 ---------- */
function openingOnClick(ev) {
  var op = openingGet(OpeningTrain.idx);
  if (!op || OpeningTrain.solved) return;
  var cv = OpeningTrain.canvas;
  var rect = cv.getBoundingClientRect();
  var x = ev.clientX - rect.left, y = ev.clientY - rect.top;
  var bm = boardMetrics(rect.width);
  var c = Math.round((x - bm.pad) / bm.cell);
  var r = Math.round((y - bm.pad) / bm.cell);
  if (!inBoard(r, c)) return;

  var meta = { kind: "opening", tier: op.tier, tags: ["opening", op.name], label: op.name };
  var opt = openingFindOption(op, r, c);

  if (opt && opt.ok === 1) {
    OpeningTrain.solved = true;
    OpeningTrain.correct = { r: r, c: c };
    OpeningTrain.wrongs = [];
    openingReview(op.id, true, meta);
    if (OpeningTrain.prompt) {
      OpeningTrain.prompt.className = "opening-prompt ok";
      OpeningTrain.prompt.textContent = "正确：" + opt.note;
    }
  } else if (opt && opt.ok === 0) {
    OpeningTrain.wrongs.push({ r: r, c: c });
    openingReview(op.id, false, meta);
    var best = openingBestOption(op);
    var rec = best ? "；推荐 " + openingCoord(best.r, best.c) : "";
    if (OpeningTrain.prompt) {
      OpeningTrain.prompt.className = "opening-prompt bad";
      OpeningTrain.prompt.textContent = "这手的问题：" + opt.note + rec;
    }
  } else {
    openingReview(op.id, false, meta);
    if (OpeningTrain.prompt) {
      OpeningTrain.prompt.className = "opening-prompt bad";
      OpeningTrain.prompt.textContent = "这一点不在本式应手集合内。";
    }
  }
  openingDraw();
}
