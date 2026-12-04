/* ================================================================
   八、学习视图 UI
   ================================================================ */
const Learn = { index:0, play:0, timer:null };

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
  const meta = $("trainingLessonMeta");
  if(headline) headline.textContent = "继续《" + lesson.title + "》";
  if(subline) subline.textContent = lesson.cat + " · " + (lesson.replay ? "含逐手演示" : "关键棋型讲解");
  if(meta) meta.textContent = "第 " + String(Learn.index + 1).padStart(2, "0") + " 课 · " + (LESSONS.length) + " 课可选";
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
  bindLearnCanvasClick();
}
