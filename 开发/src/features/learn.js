/* ================================================================
   八、学习视图 UI
   ================================================================ */
const Learn = { index:0, play:0, timer:null };

/* 今日训练队列：只记录「今天做没做」，不新建任务系统。
   顺序固定为 1 节短课 → 到期复习 → 每日挑战；完成一项自动推进下一项。 */
var TRAINING_QUEUE_KEY = "gomoku_training_queue";
var TRAINING_DAILY_KEY = "gomoku_daily_done";

function _trainingDayKey(){
  var d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}
function _trainingLoad(){
  var today = _trainingDayKey(), q = null;
  try{ q = JSON.parse(localStorage.getItem(TRAINING_QUEUE_KEY) || "null"); }catch(e){ q = null; }
  if(!q || q.date !== today || !q.done || typeof q.done !== "object"){
    q = { date:today, done:{} };
  }
  return q;
}
function _trainingSave(q){
  try{ localStorage.setItem(TRAINING_QUEUE_KEY, JSON.stringify(q)); }catch(e){}
}
function _trainingDone(step){
  return !!_trainingLoad().done[step];
}
/* 今日三项全部完成：训练中心把「继续课程」切换成「开一局」入口。 */
function _trainingAllDone(){
  var q = _trainingLoad();
  return !!(q.done.lesson && q.done.review && q.done.daily);
}
function _trainingDailyDone(){
  try{ return Number(localStorage.getItem(TRAINING_DAILY_KEY) || 0) === _trainingDayKey(); }catch(e){ return false; }
}
function trainingMarkDone(step){
  if(step !== "lesson" && step !== "review" && step !== "daily") return;
  var q = _trainingLoad();
  q.done[step] = true;
  if(step === "daily"){
    try{ localStorage.setItem(TRAINING_DAILY_KEY, String(_trainingDayKey())); }catch(e){}
  }
  _trainingSave(q);
  if(typeof renderTrainingHub === "function") renderTrainingHub();
  if(step === "lesson" && typeof renderLessonDoneState === "function") renderLessonDoneState();
}

function renderLessonDoneState(){
  var b = $("lessonDone");
  if(!b) return;
  var done = _trainingDone("lesson");
  b.classList.toggle("done", done);
  b.textContent = done ? "✓ 今日短课已完成" : "学完这一课";
  b.disabled = done;
}

function _trainingMaybeLessonDone(lesson){
  if(!lesson || !lesson.replay || !lesson.replay.length) return;
  if(Learn.play >= lesson.replay.length && !_trainingDone("lesson")) trainingMarkDone("lesson");
}

function renderLessonList(){
  const groups = ["基础","进攻","防守","开局"];
  const box = $("lessonList");
  box.innerHTML = "";
  groups.forEach(g => {
    const items = LESSONS.filter(l => l.cat === g);
    if(!items.length) return;
    const head = document.createElement("div");
    head.className = "lesson-group";
    head.textContent = g + "篇";
    box.appendChild(head);
    items.forEach((l, idx) => {
      const global = LESSONS.indexOf(l);
      const btn = document.createElement("button");
      btn.className = "lesson-item" + (global===Learn.index ? " active" : "");
      btn.innerHTML =
        `<span class="no">${String(global+1).padStart(2,"0")}</span>` +
        `<span class="cat-tag cat-${g}">${g}</span>` +
        `<span class="txt"><span class="t">${l.title}</span><span class="d">${l.desc.slice(0,26)}…</span></span>` +
        `<span class="diff-dots">${"<i class='on'></i>".repeat(l.diff)}${"<i></i>".repeat(3-l.diff)}</span>`;
      btn.addEventListener("click", () => {
        clearTimeout(Learn.timer);
        Learn.timer = null;
        Learn.index = global;
        Learn.play = 0;
        renderLessonList();
        renderLesson();
      });
      box.appendChild(btn);
    });
  });
  /* 课程列表下方的「开局定式」卡片（features/opening.js 提供，缺失时跳过） */
  if (typeof openingRenderZone === "function") openingRenderZone();
}

function currentStage(lesson, play){
  let stage = null;
  for(const s of (lesson.stages || [])){ if(s.play <= play) stage = s; }
  return stage;
}

function renderLessonBoard(){
  const lesson = LESSONS[Learn.index];
  if(lesson.noBoard){ $("lessonBoardZone").style.display = "none"; return; }
  $("lessonBoardZone").style.display = "";
  const board = newBoard();
  (lesson.stones || []).forEach(([r,c,col]) => board[r][c] = col===B ? BLACK : WHITE);
  const played = lesson.replay ? lesson.replay.slice(0, Learn.play) : [];
  played.forEach(([r,c,col]) => board[r][c] = col===B ? BLACK : WHITE);
  const labels = played.map((m,i) => ({ r:m[0], c:m[1], n:i+1 }));
  const stage = currentStage(lesson, Learn.play);
  const marks = [...(lesson.marks || []), ...((stage && stage.marks) || [])];
  const lines = [...(lesson.lines || []), ...((stage && stage.lines) || [])];
  const canvas = $("learnCanvas");
  renderCanvas(canvas, board, {
    marks, lines, labels,
    lastMove: played.length ? {r:played[played.length-1][0], c:played[played.length-1][1]} : null,
    lastColor: played.length ? (played[played.length-1][2]===B ? UIC.gold : UIC.cyan) : null,
  });
}

function renderTrainingHub(){
  const lesson = LESSONS[Learn.index];
  if(!lesson) return;
  const headline = $("trainingHeadline");
  const subline = $("trainingSubline");
  const q = _trainingLoad();
  const due = (typeof srsPuzzleDueCount === "function") ? srsPuzzleDueCount() : 0;
  if(due === 0) q.done.review = true;
  if(_trainingDailyDone()) q.done.daily = true;
  _trainingSave(q);

  const steps = [
    { key:"lesson", no:1, done:!!q.done.lesson,
      headline:"先学一招：《" + lesson.title + "》",
      sub:"1 节短课 · 播完演示或点“学完这一课”",
      small: q.done.lesson ? "已完成" : ("第 " + String(Learn.index + 1).padStart(2, "0") + " 课 · " + lesson.title) },
    { key:"review", no:2, done:!!q.done.review,
      headline: due > 0 ? ("清理 " + due + " 道到期复习") : "今日复习已清空",
      sub: due > 0 ? "今日复习 · 先清到期，再练弱项" : "没有到期错题，直接进入下一步",
      small: q.done.review ? (due ? "已完成" : "今日无到期") : ("到期 " + due + " 道") },
    { key:"daily", no:3, done:!!q.done.daily,
      headline:"做一道每日挑战",
      sub:"1 道短时思考 · 答对即完成",
      small: q.done.daily ? "今日已完成" : "一道短时思考" },
  ];
  let current = null;
  for(const s of steps){ if(!s.done){ current = s; break; } }
  if(headline) headline.textContent = current ? current.headline : "今日训练完成";
  if(subline) subline.textContent = current
    ? ("第 " + current.no + " / 3 步 · " + current.sub)
    : "3 项都完成了，明天再来，或直接开一局";

  const btnIds = { lesson:"trainingContinue", review:"trainingReviewBtn", daily:"trainingDailyBtn" };
  for(const s of steps){
    const btn = $(btnIds[s.key]);
    if(!btn) continue;
    btn.classList.toggle("is-done", s.done);
    btn.classList.toggle("is-current", !!current && current.key === s.key);
    btn.setAttribute("data-step", String(s.no));
    if(current && current.key === s.key) btn.setAttribute("aria-current", "step");
    else btn.removeAttribute("aria-current");
    const small = btn.querySelector("small");
    if(small) small.textContent = s.small;
  }
  /* 3/3 完成后，不再让用户停在「继续课程」：把第 1 个动作改成真正的「开一局」。 */
  const cta = $("trainingContinue");
  if(cta){
    const label = cta.querySelector("span");
    if(current){
      /* 当前步骤的 is-current 由上面的统一循环设置；这里只清掉完成态残留。 */
      cta.removeAttribute("data-action");
      if(label) label.textContent = "继续课程";
    }else{
      cta.classList.remove("is-done");
      cta.classList.add("is-current");
      cta.setAttribute("data-action", "new-game");
      if(label) label.textContent = "开一局";
      const small = cta.querySelector("small");
      if(small) small.textContent = "今日训练已完成 · 直接开始新对局";
    }
  }
  renderLessonDoneState();
}

function renderLesson(){
  renderTrainingHub();
  const lesson = LESSONS[Learn.index];
  $("lessonNo").textContent = String(Learn.index+1).padStart(2,"0");
  $("lessonTitle").textContent = lesson.title;
  $("lessonMeta").innerHTML =
    `<span class="cat-tag cat-${lesson.cat}">${lesson.cat}</span>` +
    `<span class="diff-dots">${"<i class='on'></i>".repeat(lesson.diff)}${"<i></i>".repeat(3-lesson.diff)}</span>` +
    `<span style="font-size:12px;color:var(--dim)">难度 · ${["入门","进阶","进阶+"][lesson.diff-1]}</span>`;
  $("lessonDesc").innerHTML = lesson.desc.replace(/\n/g, "<br>");
  $("lessonTips").innerHTML = lesson.tips.map(t =>
    `<div class="tip"><span class="marker">◆</span><span>${t}</span></div>`).join("");
  renderLessonBoard();
  renderReplayBar();
}

function renderReplayBar(){
  const lesson = LESSONS[Learn.index];
  const hasReplay = !!lesson.replay && lesson.replay.length > 0;
  $("learnPrev").disabled = !hasReplay || Learn.play === 0;
  $("learnNext").disabled = !hasReplay || Learn.play >= lesson.replay.length;
  $("learnPlay").disabled = !hasReplay;
  $("learnReset").disabled = !hasReplay;
  if(hasReplay){
    $("learnInfo").textContent = `演示 ${Learn.play} / ${lesson.replay.length}`;
    const note = lesson.notes && lesson.notes[Learn.play];
    const el = $("learnNote");
    el.classList.toggle("empty", !note);
    el.textContent = note || (Learn.play===0
      ? "这是一个动态棋谱：点击「下一步」逐手观看攻防过程。"
      : (Learn.play===lesson.replay.length ? "演示完毕，点击「重播」再看一遍。" : ""));
  }else{
    $("learnInfo").textContent = "静态棋型";
    $("learnNote").textContent = "这是关键棋型展示：金色圆环标注威胁点，红色星标为关键位置。";
    $("learnNote").classList.remove("empty");
  }
  const playBtn = $("learnPlay");
  playBtn.innerHTML = Learn.timer
    ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
    : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
}

function learnStep(dir){
  const lesson = LESSONS[Learn.index];
  if(!lesson.replay) return;
  Learn.play = Math.max(0, Math.min(lesson.replay.length, Learn.play + dir));
  renderLessonBoard();
  renderReplayBar();
  _trainingMaybeLessonDone(lesson);
}

function learnToggleAuto(){
  const lesson = LESSONS[Learn.index];
  if(!lesson.replay) return;
  if(Learn.timer){
    clearInterval(Learn.timer);
    Learn.timer = null;
    renderReplayBar();
    return;
  }
  if(Learn.play >= lesson.replay.length) Learn.play = 0;
  renderReplayBar();
  Learn.timer = setInterval(() => {
    const ls = LESSONS[Learn.index];
    if(Learn.play >= ls.replay.length){
      clearInterval(Learn.timer);
      Learn.timer = null;
      renderReplayBar();
      return;
    }
    Learn.play++;
    renderLessonBoard();
    renderReplayBar();
    _trainingMaybeLessonDone(ls);
  }, 950);
}

/* 交互式学习演示：点击学习棋盘上的棋子 → 自动定位到该手并显示说明。
   静态棋型（无 replay）点击时提示；演示中会自动暂停自动播放。 */
function bindLearnCanvasClick(){
  const cv = $("learnCanvas");
  if(!cv || cv._learnBound) return;
  cv._learnBound = true;
  cv.addEventListener("click", (ev) => {
    const lesson = LESSONS[Learn.index];
    if(!lesson.replay || !lesson.replay.length){ toast("该课为静态棋型，无逐手演示"); return; }
    const rect = cv.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    const W = rect.width;
    const _bm = boardMetrics(W), pad = _bm.pad, cell = _bm.cell;
    const c = Math.round((x - pad)/cell), r = Math.round((y - pad)/cell);
    if(!inBoard(r,c)) return;
    for(let i=0;i<lesson.replay.length;i++){
      const m = lesson.replay[i];
      if(m[0]===r && m[1]===c){
        if(Learn.timer){ clearInterval(Learn.timer); Learn.timer = null; }
        Learn.play = i+1;
        renderLessonBoard();
        renderReplayBar();
        _trainingMaybeLessonDone(lesson);
        return;
      }
    }
    toast("该位置没有演示落子");
  });
}
function bindLearnUI(){
  $("learnPrev").addEventListener("click", () => learnStep(-1));
  $("learnNext").addEventListener("click", () => learnStep(1));
  $("learnReset").addEventListener("click", () => {
    clearTimeout(Learn.timer);
    Learn.timer = null;
    Learn.play = 0;
    renderLessonBoard();
    renderReplayBar();
  });
  $("learnPlay").addEventListener("click", learnToggleAuto);
  const lessonDone = $("lessonDone");
  if(lessonDone && !lessonDone._bound){
    lessonDone._bound = true;
    lessonDone.addEventListener("click", () => {
      trainingMarkDone("lesson");
      toast("这一课已完成，今日训练推进到下一步");
    });
  }
  bindLearnCanvasClick();
}
