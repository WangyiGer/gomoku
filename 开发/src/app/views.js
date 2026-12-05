/* ================================================================
   视图注册表 + 路由（阶段 1.1）
   ------------------------------------------------------------
   过去切视图是「3 个 tab 硬编码 + if/else 链写死重绘函数」，加一个视图要改 4 处；
   这里改成声明式注册：**加一个视图 = 往 VIEWS 里加一条记录**，
   切页、重绘、可访问性状态、hash 深链全部由 showView() 统一处理。

   每条记录：
     id      视图标识 —— 必须同时存在 #view-<id> 区块与 .tab[data-view="<id>"] 标签
     label   显示名（同步到 tab 的 title/aria-label）
     mount   切入时调用（重绘/刷新），必须幂等
     unmount 离开时调用（可选，用于停定时器/关遮罩）

   深链：#game / #learn / #battle / #puzzle；点 tab 会用 history.replaceState 同步 hash，
   刷新后停留在同一视图。新增视图时 scripts/check_docs.js 会校验 tab 与区块是否配对。
   ================================================================ */
const VIEWS = [
  { id: "game",   label: "对局",       mount: function(){ renderGameCanvas(); if(typeof resumeOffer === "function") resumeOffer(); } },
  { id: "learn",  label: "训练",       mount: function(){ renderLessonList(); renderLesson(); if(typeof pzRenderReviewBadges === "function") pzRenderReviewBadges(); } },
  { id: "battle", label: "AI 实验室",  mount: function(){ renderBattle(); if(typeof renderEloBoard === "function") renderEloBoard(); if(typeof refreshTrainPanel === "function") refreshTrainPanel(); if(typeof refreshSelfplayQueue === "function") refreshSelfplayQueue(); }, unmount: function(){ if(typeof spqStopPoll === "function") spqStopPoll(); } },
  { id: "puzzle", label: "残局",       mount: function(){ renderPuzzle(); }, unmount: function(){ if(typeof PuzzleStopTimer === "function") PuzzleStopTimer(); } },
  { id: "lab",    label: "局面研究",   mount: function(){ renderLab(); } },
  { id: "report", label: "成长",       mount: function(){ renderReport(); }, unmount: function(){ if(typeof glStop === "function") glStop(); } },
  /* 棋谱与成长共用报告 DOM，保留 #report 以及原有测试和棋谱逻辑。 */
  { id: "library",label: "棋谱", target: "report", mount: function(){
      renderReport();
      requestAnimationFrame(function(){
        var card = $("rpGameLib");
        if(card && card.getBoundingClientRect().height > 0){
          card.scrollIntoView({ block:"start", behavior:"auto" });
          card.classList.add("library-focus");
          setTimeout(function(){ card.classList.remove("library-focus"); }, 900);
        }
      });
    }, unmount: function(){ if(typeof glStop === "function") glStop(); } },
];

const PRIMARY_VIEW = {
  game:"game",
  learn:"learn", puzzle:"learn",
  library:"library", lab:"library",
  report:"report", battle:"report"
};

const ViewRouter = { current: null, bound: false };

function viewById(id){
  for(var i = 0; i < VIEWS.length; i++){ if(VIEWS[i].id === id) return VIEWS[i]; }
  return null;
}

function viewFromHash(){
  return (location.hash || "").replace(/^#/, "");
}

/* 切换视图：统一处理 tab 高亮、区块显隐、重绘与 aria 状态 */
function showView(id, opts){
  opts = opts || {};
  var next = viewById(id) || VIEWS[0];
  if(!next) return null;
  if(ViewRouter.current === next.id && !opts.force) return next.id;

  var prev = viewById(ViewRouter.current);
  if(prev && prev.unmount){
    try{ prev.unmount(); }
    catch(e){ if(typeof GA !== "undefined" && GA.captureError) GA.captureError("view unmount failed: " + prev.id, null, null, null, e); }
  }

  var primary = PRIMARY_VIEW[next.id] || next.id;
  document.querySelectorAll(".tab[data-view]").forEach(function(t){
    var inTop = !!t.closest("#topNav");
    var on = inTop ? (t.dataset.view === primary) : (t.dataset.view === next.id);
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
    t.setAttribute("tabindex", on ? "0" : "-1");
  });
  document.querySelectorAll(".view").forEach(function(el){ el.classList.remove("active"); });
  var box = document.getElementById("view-" + (next.target || next.id));
  if(box) box.classList.add("active");

  ViewRouter.current = next.id;
  if(!opts.noHash && viewFromHash() !== next.id){
    try{ history.replaceState(null, "", "#" + next.id); }catch(e){ location.hash = next.id; }
  }
  if(next.mount){
    try{ next.mount(); }
    catch(e){
      if(typeof GA !== "undefined" && GA.captureError) GA.captureError("view mount failed: " + next.id, null, null, null, e);
      if(typeof toast === "function") toast("视图切换出错：" + next.id);
    }
  }
  if(typeof GA !== "undefined" && GA.track) GA.track("view_switch", { view: next.id });
  return next.id;
}

/* 绑定 tab 点击 + hash 深链 + 浏览器前进后退 */
function bindViewRouter(){
  if(ViewRouter.bound) return;
  ViewRouter.bound = true;

  document.querySelectorAll(".tab").forEach(function(tab){
    tab.setAttribute("role", "tab");
    tab.addEventListener("click", function(){ showView(tab.dataset.view); });
  });
  document.querySelectorAll(".view").forEach(function(v){ v.setAttribute("role", "tabpanel"); });

  window.addEventListener("hashchange", function(){
    var id = viewFromHash();
    if(viewById(id)) showView(id);
  });

  var initial = viewFromHash();
  showView(viewById(initial) ? initial : "game", { force: true, noHash: true });
}
