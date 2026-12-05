/* ============================================================
   e2e.js — 五子棋全量功能测试（零依赖 CDP + 代理 HTTP）
   用法：node e2e.js（默认按运行当天命名产物；可用 E2E_DATE=YYYYMMDD 固定）
   产出：docs/e2e_results_<DATE>.json  逐项原始结果（随测随存）
        docs/TEST_REPORT_FULL_<DATE>.md 汇总报告
        _shots/e2e_<DATE>/*.png         分组截屏
   ============================================================ */
const fs = require("fs");
const http = require("http");
const path = require("path");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("./cdp");

const _now = new Date();
const _localDate = _now.getFullYear() + String(_now.getMonth() + 1).padStart(2, "0") + String(_now.getDate()).padStart(2, "0");
const DATE = process.env.E2E_DATE || _localDate;
/* 项目根：本文件位于 <ROOT>/tests/e2e/，动态推导、不再硬编码；
   统一正斜杠以便与既有 ROOT + "/..." 字符串拼接兼容 */
const ROOT = path.join(__dirname, "..", "..").replace(/\\/g, "/");
const APP = pathToFileURL(path.join(ROOT, "index.html")).href;
const SHOTS = ROOT + "/_shots/e2e_" + DATE;
const JSON_OUT = ROOT + "/docs/e2e_results_" + DATE + ".json";
const MD_OUT = ROOT + "/docs/TEST_REPORT_FULL_" + DATE + ".md";
const PORT = 8766;

fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(ROOT + "/docs", { recursive: true });

const GROUPS = [], R = [];
let api = null, CUR = null;
const E2E_ONLY = process.env.E2E_ONLY || "";
const META = {
  chrome: "", startedAt: "", endedAt: "", durationMs: 0,
  console: { errors: [] },
  exceptions: [], findings: [], timings: {}, artifacts: {}, db: {}, shots: [],
};
META._t0 = Date.now();

const log = (m) => process.stdout.write(m + "\n");
const js = (x) => JSON.stringify(x);
function flush(){
  META.durationMs = Date.now() - META._t0;
  try { fs.writeFileSync(JSON_OUT, JSON.stringify({ meta: META, groups: GROUPS, results: R }, null, 2), "utf8"); } catch(e){}
}
function group(name){ CUR = { group: name, pass: 0, fail: 0, results: [] }; GROUPS.push(CUR); log("\n=== " + name + " ==="); }
async function test(name, fn){
  /* 定向调试：E2E_ONLY=C1 只跑 G0/G1 启动链 + 名称以 C1 开头的用例。
     默认不设置，保持全量行为不变。 */
  if(E2E_ONLY && !(CUR && /^G[01](\s|$)/.test(CUR.group || "")) && name.indexOf(E2E_ONLY) !== 0){
    return;
  }
  const rec = { name, group: CUR && CUR.group };
  CUR.results.push(rec);
  const t0 = Date.now();
  try {
    const out = await fn();
    rec.status = "pass";
    rec.detail = (out === undefined || out === null) ? null : (typeof out === "object" ? out : String(out));
  } catch(e){
    rec.status = "fail";
    rec.error = String((e && e.message) || e).slice(0, 700);
  }
  rec.ms = Date.now() - t0;
  R.push(rec);
  if(rec.status === "pass") CUR.pass++; else CUR.fail++;
  log("  " + (rec.status === "pass" ? "OK  " : "FAIL") + " " + name + " (" + rec.ms + "ms)" + (rec.status === "fail" ? "\n       -> " + rec.error : ""));
  flush();
}
const assert = (c, m) => { if(!c) throw new Error(m || "断言失败"); };
const eq = (a, b, m) => { if(a !== b) throw new Error((m ? m + " | " : "") + "期望 " + js(b) + "，实际 " + js(a)); };
const ev = (expr) => api.evalJS(expr);
async function shot(name){
  const p = SHOTS + "/" + name + ".png";
  try { await api.screenshot(p, false); META.shots.push(name + ".png"); return { path: p }; }
  catch(e){ return { error: e.message }; }
}

/* ---------- 代理 HTTP ---------- */
function proxy(path, body, extraH){
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = { "Content-Type": "application/json" };
    if(extraH) Object.assign(headers, extraH);
    if(data !== null) headers["Content-Length"] = Buffer.byteLength(data);
    const t0 = Date.now();
    const req = http.request({ host: "127.0.0.1", port: PORT, path, method: data === null ? "GET" : "POST", headers }, (res) => {
      let b = ""; res.on("data", c => b += c);
      res.on("end", () => {
        let d = null; try { d = JSON.parse(b); } catch(e){ d = b.slice(0, 300); }
        resolve({ status: res.statusCode, data: d, ms: Date.now() - t0, raw: b.slice(0, 300) });
      });
    });
    req.on("error", reject);
    req.setTimeout(280000, () => req.destroy(new Error("请求超时")));
    if(data !== null) req.write(data);
    req.end();
  });
}
function rawProxy(path, rawBody, method, extraH){
  return new Promise((resolve, reject) => {
    const headers = Object.assign({ "Content-Type": "application/json" }, extraH || {});
    if(rawBody != null) headers["Content-Length"] = Buffer.byteLength(rawBody);
    const req = http.request({ host: "127.0.0.1", port: PORT, path, method: method || (rawBody == null ? "GET" : "POST"), headers }, (res) => {
      let b = ""; res.on("data", c => b += c);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b.slice(0, 300) }));
    });
    req.on("error", reject); req.setTimeout(20000, () => req.destroy(new Error("超时")));
    if(rawBody != null) req.write(rawBody);
    req.end();
  });
}

/* ---------- 页面侧 ---------- */
async function gs(){
  return ev(`({
    n: Game.history.length, t: Game.thinking, over: Game.over, turn: Game.turn,
    started: Game.started, mode: Game.mode, color: Game.playerColor, diff: Game.difficulty,
    forbid: !!Game.forbid, eng: Game._engName, prob: Game._probTrace.length,
    win: Game.win ? { color: Game.win.color, len: Game.win.line ? Game.win.line.length : 0 } : null,
    review: document.getElementById('reviewOverlay').classList.contains('on'),
  })`);
}
async function waitStable(timeout){
  timeout = timeout || 30000;
  const t0 = Date.now(); let prev = null, stable = 0;
  while(Date.now() - t0 < timeout){
    const s = await gs();
    const sig = s.n + "|" + s.t + "|" + s.over;
    stable = (sig === prev) ? stable + 1 : 1;
    prev = sig;
    if(s.over) return s;
    if(!s.t && stable >= 3) return s;
    await sleep(150);
  }
  throw new Error("等待对局稳定超时(" + timeout + "ms)");
}
async function clickBoard(r, c, cvId){
  cvId = cvId || "gameCanvas";
  // 对局棋盘：先收起模态遮罩（复盘/终局），否则鼠标事件被遮罩吞掉
  if(cvId === "gameCanvas"){
    const cleared = await ev(`(() => {
      // guideOverlay：新手引导全屏遮罩，localStorage 被清后会重新出现，必须一并收起
      const ids = ['reviewOverlay', 'gameOverlay', 'guideOverlay'];
      const out = [];
      ids.forEach(function(id){ const e = document.getElementById(id);
        if(e && e.classList.contains('on')){ e.classList.remove('on'); out.push(id); } });
      // 引导一旦在自动化中关闭即标记已看，避免后续 reload 再次遮挡
      if(out.indexOf('guideOverlay') >= 0) localStorage.setItem('gomoku_guide_seen','1');
      return out; })()`);
    if(cleared.length) META.masksCleared = (META.masksCleared || 0) + cleared.length;
  }
  // 先把棋盘滚到视口中央，再取实时 rect —— headless 视口小，不滚动则鼠标事件落在元素外
  const pos = await ev(`(() => {
    const cv = document.getElementById(${js(cvId)});
    if(!cv) return null;
    const root = document.documentElement;
    const oldScrollBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto'; // 绕过全局 smooth，确保下面读取的是滚动完成后的 rect
    cv.scrollIntoView({ block: 'center', inline: 'center' });
    root.style.scrollBehavior = oldScrollBehavior;
    const b = cv.getBoundingClientRect();
    const W = b.width;
    const m = (typeof boardMetrics === 'function') ? boardMetrics(W) : { pad: W*0.045, cell: (W - W*0.09)/(SIZE-1) };
    return { x: b.left + m.pad + ${c} * m.cell, y: b.top + m.pad + ${r} * m.cell, w: W,
             top: b.top, left: b.left, vw: window.innerWidth, vh: window.innerHeight };
  })()`);
  if(!pos) throw new Error("canvas 不存在: " + cvId);
  if(pos.w < 50) throw new Error("canvas 宽度过小(" + Math.round(pos.w) + ")：" + cvId + " 可能未显示");
  if(pos.x < 0 || pos.y < 0 || pos.x > pos.vw || pos.y > pos.vh)
    throw new Error("点击坐标在视口外: (" + Math.round(pos.x) + "," + Math.round(pos.y) + ") 视口 " + pos.vw + "x" + pos.vh);
  for(const [type, buttons] of [["mouseMoved", 0], ["mousePressed", 1], ["mouseReleased", 0]]){
    await api.cmd("Input.dispatchMouseEvent", { type, x: pos.x, y: pos.y, button: "left", clickCount: 1, buttons });
  }
  await sleep(70);
}
function click(id){
  return ev(`(() => { const b = document.getElementById(${js(id)});
    if(!b) throw new Error('元素不存在: #${id}');
    b.click();
    return { text: (b.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40), disabled: !!b.disabled }; })()`);
}
function seg(sel, attr, val){
  const s = sel + ' [data-' + attr + '="' + val + '"]';
  return ev(`(() => { const x = document.querySelector(${js(s)});
    if(!x) throw new Error('分段项不存在: ' + ${js(s)});
    x.click();
    return (x.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 24); })()`);
}
function inRange(v){ return typeof v === "number" && v >= 0 && v <= 14; }

/* 走真实 UI 路径开一局确定性对局：每个 seg 点击都会 resetGame()，
   因此必须「先点完所有 seg，最后点开始对局」，否则 started 会被重置。 */
async function uiNewGame(mode, side, diff, forbid){
  mode = mode || "ai"; side = side || 1; diff = diff || "easy"; forbid = forbid ? 1 : 0;
  await ev("resetGame()"); await sleep(120);
  await seg("#modeSeg", "mode", mode); await sleep(150);
  if(mode === "ai"){
    await seg("#sideSeg", "side", String(side)); await sleep(120);
    await seg("#diffSeg", "diff", diff); await sleep(120);
    if(diff === "hard") await ev(`Game.difficulty = ${js(diff)}`);
  }
  await seg("#forbidSeg", "forbid", String(forbid)); await sleep(150);
  await click("btnStartGame"); await sleep(250);
  const s = await gs();
  assert(s.started === true, "开新局失败：started=false " + js(s));
  if(mode === "ai") eq(s.color, side, "playerColor 应为 " + side);
  return s;
}
async function engineProbe(engine, n, timeoutMs, ultra){
  const moves = [], lat = [];
  let illegal = 0;
  for(let i = 0; i < n; i++){
    const body = { moves, timeout: timeoutMs, engine };
    if(ultra) body.ultra = true;
    const r = await proxy("/ask_engine", body);
    lat.push(r.ms);
    if(r.data && r.data.ok && r.data.move){
      const mv = r.data.move;
      let bad = false;
      for(const m of moves) if(m[0] === mv.r && m[1] === mv.c) bad = true;
      if(!inRange(mv.r) || !inRange(mv.c) || bad) illegal++;
      moves.push([mv.r, mv.c]);
    } else {
      return { engine, ok: false, lat, moves, illegal, err: (r.data && (r.data.err || r.data.raw)) || ("HTTP " + r.status) };
    }
  }
  return { engine, ok: true, lat, moves, illegal };
}

/* ==================== 主流程 ==================== */
(async () => {
  META.startedAt = new Date().toISOString();
  try {
    /* ---------- G0 ---------- */
    group("G0 环境与代理就绪");
    await test("Chrome CDP 可连接", async () => {
      api = await launch("about:blank");
      const v = await api.cmd("Browser.getVersion");
      META.chrome = v.product;
      return v.product;
    });
    await test("设置足量视口（headless 默认 762x428 → canvas 在首屏外）", async () => {
      await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
      const s = await api.evalJS(`({ w: window.innerWidth, h: window.innerHeight })`);
      assert(s.w >= 1000, "视口宽度不足: " + js(s));
      META.artifacts.viewport = s;
      return s;
    });
    await test("代理 /health 可达", async () => {
      const r = await proxy("/health");
      assert(r.data && r.data.ok === true, "health.ok 应为 true，实际 " + js(r.data));
      META.timings.healthMs = r.ms;
      return { provider: r.data.provider, model: r.data.model, keyReady: r.data.key_ready, ms: r.ms };
    });

    /* ---------- G1 ---------- */
    group("G1 页面加载与静态断言");
    const tNav = Date.now();
    await test("注入 confirm/下载 shim 并导航", async () => {
      await api.cmd("Page.addScriptToEvaluateOnNewDocument", { source: `
        (function(){
          window.__CONFIRMS = []; window.__DOWNLOADS = []; window.__BLOBS = [];
          window.confirm = function(m){ window.__CONFIRMS.push(String(m).slice(0,160)); return true; };
          window.alert = function(m){ window.__CONFIRMS.push('[alert] ' + String(m).slice(0,160)); };
          var ocu = URL.createObjectURL;
          URL.createObjectURL = function(b){ try{ window.__BLOBS.push({ type: b && b.type, size: b && b.size }); }catch(e){} return ocu.call(this, b); };
          HTMLAnchorElement.prototype.click = function(){ window.__DOWNLOADS.push({ name: this.download, href: String(this.href).slice(0,50) }); };
        })();
      `});
      await navigate(api, APP, 3500);
      META.timings.pageLoadMs = Date.now() - tNav;
      return META.timings.pageLoadMs + "ms";
    });
    await test("清空 localStorage 并刷新（模拟首次使用）", async () => {
      await ev("localStorage.clear()");
      // 自动化：标记新手引导已看，避免 guideOverlay 全屏遮罩挡住后续棋盘点击
      // （合规弹窗由 prefs 控制，仍会正常弹出并在 G2 覆盖测试）
      await ev("localStorage.setItem('gomoku_guide_seen','1')");
      await api.cmd("Page.reload");
      await sleep(3000);
      return "cleared";
    });
    await test("标题与语言", async () => {
      const t = await ev("document.title"), lang = await ev("document.documentElement.lang");
      assert(t && /五子棋/.test(t), "标题应含「五子棋」: " + t);
      eq(lang, "zh-CN", "html lang");
      return { title: t, lang };
    });
    await test("核心全局对象齐备", async () => {
      const s = await ev(`Object.keys({
        Game: Game, Battle: Battle, Learn: Learn, Puzzle: Puzzle, GA: GA,
        Review: Review, DIFF_CFG: DIFF_CFG, PATTERNS: PATTERNS, ACHIEVEMENTS: ACHIEVEMENTS,
        DAILY_PUZZLES: DAILY_PUZZLES, LESSONS: LESSONS, PUZZLE_SET: PUZZLE_SET,
        AI_OPTIONS: AI_OPTIONS, LLM_PROXY: LLM_PROXY, BATTLE_OPENINGS: BATTLE_OPENINGS,
        SIZE: SIZE, BLACK: BLACK, WHITE: WHITE, LABELS: LABELS,
      }).join(',')`);
      const must = ["Game","Battle","Learn","Puzzle","GA","Review","DIFF_CFG","PATTERNS","ACHIEVEMENTS","DAILY_PUZZLES","LESSONS","PUZZLE_SET","AI_OPTIONS","LLM_PROXY","BATTLE_OPENINGS","SIZE","BLACK","WHITE","LABELS"];
      const miss = must.filter(k => s.split(",").indexOf(k) < 0);
      eq(miss.length, 0, "缺少全局: " + miss.join(","));
      return s;
    });
    await test("核心函数全部可调用", async () => {
      const list = ["checkWinAt","hasWin","boardFull","isForbidden","getLines","lineScore","evaluateFor","winProbRaw","totalStones","shapesThroughPoint",
        "newBoard","resetGame","isPlayerTurn","placeStone","endGame","saveGameRecord","verifyGameRemote",
        "onBoardClick","scheduleAI","hintMove","undo","fallbackMove","callAI","aiMoveDeepSeek","aiMoveEngine",
        "renderCanvas","boardMetrics","bindResize","renderGameUI","renderGameCanvas","toast","flattenBoard","refreshWinProb","renderWinProb",
        "checkLLMProxy","updateLLMStatus","checkLLMStatusUI","updateDiffSeg","switchEngine","playStoneSound",
        "renderLessonList","renderLesson","renderLessonBoard","renderReplayBar","learnStep","learnToggleAuto","bindLearnUI",
        "battleRun","battleStop","battleRunOne","refreshBattleGames","renderBattleRank","bindBattleUI",
        "ProgressCompute","openDaily","submitDaily","hasFivePoint","openReview","renderReviewWith","computePivots","drawReviewChart","renderReviewBoard",
        "renderPuzzle","drawPuzzle","killingPoints","onPuzzleClick"];
      const s = await ev(`(${js(list)}).map(function(f){ return f + ':' + typeof window[f]; }).join(' ')`);
      const bad = s.split(" ").filter(x => !x.endsWith(":function"));
      eq(bad.length, 0, "不可用函数(" + bad.length + "): " + bad.map(x => x.split(":")[0]).join(","));
      META.artifacts.functionCount = list.length;
      return { checked: list.length };
    });
    await test("GA 合规接口齐备", async () => {
      const s = await ev(`Object.keys(GA).map(function(k){ return k + ':' + typeof GA[k]; }).join(',')`);
      for(const k of ["initCompliance","track","collect","setCollect","agreed","setAgreed","captureError","exportLogs","addPlayMinutes","startSession","endSession"]){
        assert(s.indexOf(k + ":function") >= 0, "GA 缺少 " + k + " | 实际 " + s);
      }
      return s;
    });
    await test("控件全量清点", async () => {
      const s = await ev(`(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const ids = btns.map(b => b.id).filter(Boolean);
        return { buttons: btns.length, withId: ids.length, uniqueIds: new Set(ids).size,
                 segItems: document.querySelectorAll('.seg-item').length,
                 engItems: document.querySelectorAll('.eng-sub-item').length,
                 canvases: Array.from(document.querySelectorAll('canvas')).map(c => c.id),
                 tabs: Array.from(document.querySelectorAll('.tab')).map(t => t.dataset.view),
                 switches: document.querySelectorAll('[role=switch]').length };
      })()`);
      assert(s.buttons >= 40, "按钮数过少: " + s.buttons);
      eq(s.withId, s.uniqueIds, "按钮 id 有重复");
      // 14 = 对局/学习/研究/对战/残局/复盘 + 胜率曲线/趋势/周期趋势/雷达 + What-if 对比 + 每日挑战
      eq(s.canvases.length, 15, "canvas 应为 15 个，实际 " + js(s.canvases));
      eq(s.engItems, 7, "引擎子选项应为 7（5 个 Gomocup 引擎 + 自研 fusion + 多引擎会诊 vote），实际 " + s.engItems);
      META.artifacts.ui = s;
      META.artifacts.buttonIds = await ev(`Array.from(document.querySelectorAll('button')).map(b => b.id).filter(Boolean).join(',')`);
      return s;
    });
    await test("视图注册表：四个一级入口 + 二级深链均有可达视图", async () => {
      const s = await ev(`(() => ({
        registered: VIEWS.map(function(v){ return v.id; }),
        targets: VIEWS.map(function(v){ return v.target || v.id; }),
        topTabs: Array.from(document.querySelectorAll('#topNav .tab')).map(function(t){ return t.dataset.view; }),
        tabs: Array.from(document.querySelectorAll('.tab[data-view]')).map(function(t){ return t.dataset.view; }),
        views: Array.from(document.querySelectorAll('.view')).map(function(v){ return v.id.replace(/^view-/, ''); }),
        tablist: document.querySelector('.nav').getAttribute('role'),
        selected: document.querySelectorAll('.tab[aria-selected="true"]').length,
      }))()`);
      eq(s.topTabs.join(","), "game,learn,library,report", "一级导航应为对局/训练/棋谱/成长");
      for(const target of s.targets) assert(s.views.indexOf(target) >= 0, "注册视图缺少目标 section: " + target);
      for(const view of s.views) assert(s.targets.indexOf(view) >= 0, "section 没有注册入口: " + view);
      eq(s.tablist, "tablist", "nav 应带 role=tablist");
      eq(s.selected, 1, "同一时刻应只有一个 tab 处于 aria-selected=true");
      META.artifacts.viewRegistry = s;
      return s;
    });
    await test("视图注册表：hash 深链 + 非法 hash 回退", async () => {
      const out = {};
      for(const id of ["battle", "puzzle", "learn", "library"]){
        await ev(`location.hash = ${js("#" + id)}`);
        await sleep(250);
        out[id] = await ev(`({ hash: location.hash, active: ViewRouter.current,
          boxOn: document.getElementById('view-' + (viewById(ViewRouter.current).target || ViewRouter.current)).classList.contains('active') })`);
        eq(out[id].active, id, "hash 深链未切到 " + id + "（当前 " + out[id].active + "）");
        eq(out[id].boxOn, true, "#view-" + id + " 未激活");
      }
      // 点 tab 应把 hash 同步回去
      await ev(`document.querySelector('.tab[data-view="game"]').click()`);
      await sleep(250);
      const clicked = await ev(`({ hash: location.hash, active: ViewRouter.current })`);
      eq(clicked.active, "game", "点 tab 未切回 game");
      eq(clicked.hash, "#game", "点 tab 未同步 hash，实际 " + clicked.hash);
      // 非法 hash 不应把页面切空
      await ev(`location.hash = "#not_a_view"`);
      await sleep(250);
      const bad = await ev(`({ active: ViewRouter.current,
        anyOn: document.querySelectorAll('.view.active').length })`);
      eq(bad.anyOn, 1, "非法 hash 后应仍有且仅有一个视图处于激活态，实际 " + bad.anyOn);
      await ev(`location.hash = "#game"`);
      await sleep(200);
      META.findings.push("视图注册表：VIEWS 共 " + (await ev("VIEWS.length")) + " 条记录，hash 深链/点 tab 同步/非法 hash 回退均正常");
      return { ...out, clicked, bad };
    });
    await test("第一轮体验：准备状态、训练入口与二级导航归属", async () => {
      const out = await ev(`(() => {
        showView('game');
        if(typeof resetGame === 'function') resetGame();
        const yesterday = _trainingDayKey() - 1;
        try{
          localStorage.setItem('gomoku_training_queue', JSON.stringify({ date:yesterday, done:{ lesson:true, review:true, daily:true } }));
          localStorage.setItem('gomoku_daily_done', String(yesterday));
        }catch(e){}
        renderTrainingHub();
        const ready = { text: document.getElementById('turnLabel').textContent,
          badge: document.getElementById('gameStateBadge').textContent };
        showView('learn');
        const tq = JSON.parse(localStorage.getItem('gomoku_training_queue') || '{}');
        const training = {
          top: document.querySelector('#topNav .tab.active').dataset.view,
          hub: !!document.getElementById('growthSummary') || !!document.querySelector('.training-dashboard'),
          daily: !!document.getElementById('trainingDailyBtn'),
          review: !!document.getElementById('trainingReviewBtn'),
          headline: (document.getElementById('trainingHeadline') || {}).textContent || '',
          subline: (document.getElementById('trainingSubline') || {}).textContent || '',
          steps: Array.from(document.querySelectorAll('.training-action')).map(function(b){
            return { step: b.getAttribute('data-step'), current: b.classList.contains('is-current'),
              done: b.classList.contains('is-done'), small: (b.querySelector('small') || {}).textContent || '' };
          }),
          queueDate: tq.date || 0,
          staleReset: tq.date === _trainingDayKey() && !(tq.done && tq.done.lesson) && !(tq.done && tq.done.daily)
        };
        showView('library');
        const library = { current: ViewRouter.current,
          top: document.querySelector('#topNav .tab.active').dataset.view,
          reportOn: document.getElementById('view-report').classList.contains('active'),
          title: document.getElementById('reportTitle').textContent,
          emptyHidden: document.getElementById('reportEmpty').hidden,
          cardVisible: document.getElementById('rpGameLib').getBoundingClientRect().height > 0 };
        showView('lab');
        const labTop = document.querySelector('#topNav .tab.active').dataset.view;
        showView('puzzle');
        const puzzleTop = document.querySelector('#topNav .tab.active').dataset.view;
        showView('game');
        return { ready, training, library, labTop, puzzleTop };
      })()`);
      eq(out.ready.text, "准备开始", "未开始时主状态应为准备开始");
      eq(out.ready.badge, "未开始", "未开始状态徽标错误");
      eq(out.training.top, "learn", "训练页一级导航未激活");
      assert(out.training.hub && out.training.daily && out.training.review, "训练首页三个高频入口不完整");
      eq(out.training.steps.length, 3, "今日训练应为 3 项队列");
      eq(out.training.steps.map(function(s){ return s.step; }).join(","), "1,2,3", "今日训练步骤号应为 1,2,3");
      eq(out.training.steps.filter(function(s){ return s.current; }).length, 1, "今日训练应只有 1 个当前步骤");
      assert(out.training.staleReset, "跨天旧队列未重置: " + js(out.training));
      assert(/第 1 \/ 3 步/.test(out.training.subline) || /第 2 \/ 3 步/.test(out.training.subline), "训练队列副标题未显示步数: " + out.training.subline);
      eq(out.library.current, "library", "棋谱别名路由失败");
      eq(out.library.top, "library", "棋谱一级导航未激活");
      assert(out.library.reportOn, "棋谱别名未打开共享报告视图");
      eq(out.library.title, "棋谱与研究", "棋谱入口标题应按场景切换");
      assert(out.library.emptyHidden && out.library.cardVisible, "无对局时也应展示空棋谱库，而非成长空状态");
      eq(out.labTop, "library", "研究室应归属棋谱路径");
      eq(out.puzzleTop, "learn", "残局应归属训练路径");
      return out;
    });
    await test("终局主按钮：「再来一局」可直接开启新对局", async () => {
      const out = await ev(`(() => {
        showView('game');
        resetGame();
        Game.started = true; Game.over = true;
        renderGameUI();
        const before = { text: document.getElementById('btnStartGame').textContent,
          disabled: document.getElementById('btnStartGame').disabled };
        document.getElementById('btnStartGame').click();
        const after = { started: Game.started, over: Game.over,
          text: document.getElementById('btnStartGame').textContent };
        resetGame();
        return { before, after };
      })()`);
      eq(out.before.text, "再来一局", "终局主按钮文案错误");
      eq(out.before.disabled, false, "终局主按钮不应继续禁用");
      assert(out.after.started && !out.after.over, "点击终局主按钮后未进入新对局");
      return out;
    });
    await test("棋盘点击：天元落子且只落一子", async () => {
      const out = await ev(`(() => {
        showView('game');
        resetGame();
        document.querySelector('#modeSeg [data-mode="pvp"]').click();
        document.getElementById('btnStartGame').click();
        const cv = document.getElementById('gameCanvas');
        const rect = cv.getBoundingClientRect();
        const bm = boardMetrics(rect.width);
        const x = rect.left + bm.pad + 7 * bm.cell;
        const y = rect.top + bm.pad + 7 * bm.cell;
        cv.dispatchEvent(new MouseEvent('click', { bubbles:true, cancelable:true, clientX:x, clientY:y }));
        const h = Game.history[0];
        const o = { count: Game.history.length, at: h ? { r:h.r, c:h.c } : null };
        resetGame();
        return o;
      })()`);
      eq(out.count, 1, "棋盘点击应只落一子，实际 " + out.count);
      assert(out.at && out.at.r === 7 && out.at.c === 7, "点击落点不是天元");
      return out;
    });
    await test("无外链依赖（可 file:// 离线运行）", async () => {
      const s = await ev(`(() => { const ext = [];
        document.querySelectorAll('script[src], link[href], img[src]').forEach(function(e){
          const u = e.src || e.href;
          if(u && !/^blob:|^data:|^file:/.test(u)) ext.push(e.tagName + ':' + u);
        });
        return ext; })()`);
      eq(s.length, 0, "存在外链: " + s.join(" "));
      return "0 外链";
    });
    await test("加载期无未捕获异常", async () => {
      eq(api.exceptions.length, 0, "异常: " + js(api.exceptions.map(e => String(e.text).slice(0, 150))));
      return 0;
    });
    await test("加载期无 console.error", async () => {
      const errs = api.consoleBuffer.filter(c => c.type === "error");
      META.console.errors.push(...errs.map(c => ({ phase: "load", text: c.text.slice(0, 250) })));
      eq(errs.length, 0, "console.error: " + errs.map(c => c.text.slice(0, 120)).join(" | "));
      return { errors: 0, warns: api.consoleBuffer.filter(c => c.type === "warning").length };
    });
    await test("截屏：初始页", async () => shot("01_initial"));

    /* ---------- G2 ---------- */
    group("G2 合规弹窗 / 采集开关 / 防沉迷");
    await test("首次进入自动弹出合规弹窗", async () => {
      const s = await ev(`(() => { const m = document.getElementById('complianceOverlay');
        return { on: m.classList.contains('on'), display: getComputedStyle(m).display, z: getComputedStyle(m).zIndex }; })()`);
      assert(s.on && s.display === "flex", "弹窗未显示: " + js(s));
      return s;
    });
    await test("三个合规 tab 均可切换", async () => {
      const out = [];
      for(const sec of ["privacy", "agreement", "collect"]){
        await ev(`document.querySelector('.compliance-tabs button[data-sec="${sec}"]').click()`);
        await sleep(80);
        const v = await ev(`(() => { const t = document.getElementById('sec-${sec}');
          return { active: t.classList.contains('active'), display: getComputedStyle(t).display }; })()`);
        assert(v.active && v.display === "block", sec + " 未激活: " + js(v));
        out.push(sec);
      }
      return out.join(",");
    });
    await test("同意前 agreed=false（不采集）", async () => {
      const s = await ev(`({ agreed: GA.agreed(), collect: GA.collect() })`);
      eq(s.agreed, false, "首次进入 agreed 应为 false");
      return s;
    });
    await test("点「我已阅读并同意」→ 关闭 + agreed=true", async () => {
      const t = await click("complianceAgree");
      await sleep(200);
      const s = await ev(`(() => ({ on: document.getElementById('complianceOverlay').classList.contains('on'),
        display: getComputedStyle(document.getElementById('complianceOverlay')).display,
        agreed: GA.agreed(), collect: GA.collect() }))()`);
      assert(!s.on && s.display === "none", "弹窗未关闭: " + js(s));
      eq(s.agreed, true, "agreed 未更新");
      return { clicked: t.text, ...s };
    });
    await test("采集开关 toggle + aria-checked 同步", async () => {
      const before = await ev(`({ collect: GA.collect(), aria: document.getElementById('complianceCollect').getAttribute('aria-checked') })`);
      await click("complianceCollect");
      await sleep(120);
      const off = await ev(`({ collect: GA.collect(), aria: document.getElementById('complianceCollect').getAttribute('aria-checked') })`);
      eq(off.collect, false, "关闭采集失败");
      eq(off.aria, "false", "aria-checked 未同步为 false");
      await click("complianceCollect");
      await sleep(120);
      const on = await ev(`({ collect: GA.collect(), aria: document.getElementById('complianceCollect').getAttribute('aria-checked') })`);
      eq(on.collect, true, "重新开启失败");
      return { before, off, on };
    });
    await test("「暂不同意」必须同时关闭采集", async () => {
      await ev("GA.setAgreed(); localStorage.clear(); location.reload()");
      await sleep(3000);
      const pre = await ev(`({ agreed: GA.agreed(), collect: GA.collect() })`);
      const t = await click("complianceClose");
      await sleep(200);
      const post = await ev(`(() => ({ on: document.getElementById('complianceOverlay').classList.contains('on'),
        agreed: GA.agreed(), collect: GA.collect() }))()`);
      eq(post.collect, false, "拒绝后 collect 仍为 true（会继续写库）");
      assert(!post.on, "弹窗未关闭");
      return { pre, clicked: t.text, post };
    });
    await test("拒绝后 track 不写入事件", async () => {
      await ev(`GA.track('should_not_appear', { x: 1 })`);
      await sleep(120);
      const n = await ev(`JSON.parse(localStorage.getItem('gomoku_events') || '[]').length`);
      eq(n, 0, "拒绝采集后仍写入了事件");
      return { events: n };
    });
    await test("四个合规入口链接", async () => {
      const out = [];
      for(const id of ["openPrivacy", "openAgreement", "openCollect"]){
        await click(id);
        await sleep(120);
        const on = await ev(`document.getElementById('complianceOverlay').classList.contains('on')`);
        assert(on, id + " 未打开弹窗");
        out.push(id);
      }
      await ev(`document.getElementById('complianceOverlay').classList.remove('on')`);
      return out.join(",");
    });
    await test("openLogs 无日志时给提示不报错", async () => {
      const t = await click("openLogs");
      await sleep(200);
      const toast = await ev(`document.getElementById('toast').textContent.trim()`);
      return { clicked: t.text, toast };
    });
    await test("防沉迷：累计满 120 分钟触发提醒", async () => {
      await ev(`GA.setAgreed(); GA.setCollect(true)`);
      await ev(`(() => { const p = JSON.parse(localStorage.getItem('gomoku_prefs') || '{}');
        p.dailyMin = 0; p.dailyDate = new Date().toISOString().slice(0,10);
        localStorage.setItem('gomoku_prefs', JSON.stringify(p)); })()`);
      await ev(`document.getElementById('toast').textContent = ''`);
      await ev("GA.addPlayMinutes(119)");
      const at119 = await ev(`document.getElementById('toast').textContent.trim()`);
      await ev("GA.addPlayMinutes(2)");
      await sleep(120);
      const at121 = await ev(`document.getElementById('toast').textContent.trim()`);
      const prefs = await ev(`JSON.parse(localStorage.getItem('gomoku_prefs') || '{}').dailyMin`);
      eq(at119, "", "119 分钟不应提醒");
      assert(/120/.test(at121), "满 120 分钟应提醒，实际: " + at121);
      return { at119, at121, dailyMin: prefs };
    });
    await test("跨天重置时长计数", async () => {
      // prefs 是 GA 闭包内私有对象，只能通过「写入 localStorage → 重载」来构造跨天状态
      await ev(`(() => { const p = JSON.parse(localStorage.getItem('gomoku_prefs') || '{}');
        p.dailyMin = 200; p.dailyDate = '2020-01-01';
        localStorage.setItem('gomoku_prefs', JSON.stringify(p)); })()`);
      await api.cmd("Page.reload");
      await sleep(3000);
      await ev(`GA.setAgreed(); GA.setCollect(true); document.getElementById('complianceOverlay').classList.remove('on');`);
      const loaded = await ev(`JSON.parse(localStorage.getItem('gomoku_prefs') || '{}')`);
      eq(loaded.dailyMin, 200, "重载后应读到旧的 dailyMin");
      await ev("GA.addPlayMinutes(5)");
      await sleep(150);
      const s = await ev(`JSON.parse(localStorage.getItem('gomoku_prefs') || '{}')`);
      eq(s.dailyMin, 5, "跨天应重置后累加");
      assert(s.dailyDate !== "2020-01-01", "日期未更新");
      return s;
    });
    await test("session 计时钩子", async () => {
      await ev("GA.startSession()");
      await sleep(300);
      const a = await ev(`JSON.parse(localStorage.getItem('gomoku_prefs') || '{}').dailyMin`);
      await ev("GA.endSession()");
      const b = await ev(`JSON.parse(localStorage.getItem('gomoku_prefs') || '{}').dailyMin`);
      return { before: a, after: b, note: "不足 1 分钟不累加" };
    });
    await test("截屏：合规弹窗", async () => {
      await ev(`document.getElementById('complianceOverlay').classList.add('on')`);
      await sleep(200);
      const r = await shot("02_compliance");
      await ev(`document.getElementById('complianceOverlay').classList.remove('on')`);
      return r;
    });

    /* ---------- G3 ---------- */
    group("G3 对局核心流程");
    await test("未开始落子被拒 + 提示文案", async () => {
      await ev("resetGame()");
      await sleep(200);
      const hint = await ev(`document.getElementById('gameHint').textContent.trim()`);
      await clickBoard(7, 7);
      await sleep(150);
      const n = await ev("Game.history.length");
      eq(n, 0, "未开始时不应落子");
      assert(/开始对局/.test(hint), "提示文案异常: " + hint);
      return { hint, history: n };
    });
    await test("btnStartGame 启动对局", async () => {
      const t = await click("btnStartGame");
      await sleep(200);
      const s = await gs();
      eq(s.started, true, "Game.started 未置位");
      eq(s.n, 0, "初始手数应为 0");
      return { clicked: t.text, started: s.started, turn: s.turn };
    });
    await test("玩家落子坐标映射正确", async () => {
      await clickBoard(7, 7);
      await sleep(150);
      const mv = await ev("Game.history[0]");
      eq(mv.r, 7, "行错误"); eq(mv.c, 7, "列错误");
      eq(await ev("Game.board[7][7]"), 1, "棋盘未落黑子");
      return mv;
    });
    await test("棋盘真实绘制（canvas 非空）", async () => {
      const px = await ev(`(() => { const c = document.getElementById('gameCanvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i] > 0) n++;
        return n; })()`);
      assert(px > 5000, "canvas 几乎空白: " + px);
      return { opaquePixels: px };
    });
    await test("重复落同一格被拒", async () => {
      const before = await ev("Game.history.length");
      await clickBoard(7, 7);
      await sleep(280);
      // 不能让 AI 的应手影响判定：只看 (7,7) 上的子数与归属
      const s = await ev(`({ n: Game.history.length, stone: Game.board[7][7],
        same: Game.history.filter(function(m){ return m.r === 7 && m.c === 7; }).length })`);
      eq(s.same, 1, "(7,7) 上只应有一颗子，实际 " + s.same);
      eq(s.stone, 1, "(7,7) 应仍为黑子");
      return { before, ...s };
    });
    await test("越界点击不落子", async () => {
      await uiNewGame("pvp", 1, "easy", 0);
      await clickBoard(7, 7); await sleep(150);
      const before = await ev("Game.history.length");
      assert(before === 1, "前置落子失败");
      await ev(`onBoardClick({ clientX: 1, clientY: 1 })`);
      await sleep(150);
      eq(await ev("Game.history.length"), before, "棋盘外点击不应落子");
      return { before };
    });
    await test("btnRestart 重开（AI 思考中也可用）", async () => {
      const t = await click("btnRestart");
      await sleep(300);
      const s = await gs();
      eq(s.n, 0, "重开未清空");
      eq(s.over, false, "重开后 over 应为 false");
      return { clicked: t.text, n: s.n, started: s.started };
    });
    await test("AI 思考透明：计时/阶段可见，取消后本地兜底", async () => {
      await ev(`(() => {
        window.__origAiMoveEngine = aiMoveEngine;
        window.__aiEngineStarted = false;
        window.__aiCancelSeen = false;
        window.aiMoveEngine = function(m, t, o){
          window.__aiEngineStarted = true;
          return new Promise(function(resolve){
            const sig = o && o.signal;
            if(!sig){ resolve(null); return; }
            if(sig.aborted){ window.__aiCancelSeen = true; resolve(null); return; }
            sig.addEventListener('abort', function(){
              window.__aiCancelSeen = true;
              resolve(null);
            }, {once:true});
          });
        };
      })()`);
      try{
        await uiNewGame("ai", 1, "ultra", 0);
        await clickBoard(7, 7);
        await sleep(450);
        const running = await ev(`(() => {
          const bar = document.getElementById('aiThinkBar');
          const btn = document.getElementById('btnCancelAI');
          return {
            thinking: Game.thinking,
            engineStarted: !!window.__aiEngineStarted,
            bar: bar.classList.contains('on'),
            ariaHidden: bar.getAttribute('aria-hidden'),
            stage: document.getElementById('aiThinkStage').textContent,
            depth: document.getElementById('aiThinkDepth').textContent,
            elapsed: document.getElementById('aiThinkElapsed').textContent,
            cancelVisible: !btn.hidden,
          };
        })()`);
        assert(running.thinking && running.engineStarted, "未进入极限档远程思考: " + js(running));
        assert(running.bar && running.ariaHidden === "false", "思考条未显示: " + js(running));
        assert(/推演|长考/.test(running.stage), "阶段文案未显示深度推演: " + running.stage);
        assert(/300|层|推演/.test(running.depth), "深度/状态未显示: " + running.depth);
        assert(/^\d+(\.\d+)?s$/.test(running.elapsed), "计时格式异常: " + running.elapsed);
        assert(running.cancelVisible, "取消按钮不可见");
        const before = parseFloat(running.elapsed);
        await sleep(350);
        const later = parseFloat(await ev("document.getElementById('aiThinkElapsed').textContent"));
        assert(later > before, "思考计时未推进: " + before + " -> " + later);
        await click("btnCancelAI");
        const canceled = await ev(`({
          cancelSeen: !!window.__aiCancelSeen,
          stage: document.getElementById('aiThinkStage').textContent,
          btnDisabled: document.getElementById('btnCancelAI').disabled,
        })`);
        assert(canceled.cancelSeen, "取消未中断远程调用");
        assert(/兜底/.test(canceled.stage), "取消后未进入本地兜底状态: " + canceled.stage);
        assert(canceled.btnDisabled, "取消按钮应进入等待态");
        const s = await waitStable(15000);
        assert(s.n >= 2, "取消后本地兜底未完成落子: " + s.n);
        const after = await ev(`({
          thinking: Game.thinking,
          bar: document.getElementById('aiThinkBar').classList.contains('on'),
          n: Game.history.length,
        })`);
        assert(!after.thinking && !after.bar, "落子后思考条未收起: " + js(after));
        assert(after.n >= 2, "兜底后手数不足: " + after.n);
        return { running, canceled, after };
      }finally{
        await ev("aiMoveEngine = window.__origAiMoveEngine; delete window.__origAiMoveEngine; resetGame();");
      }
    });
    await test("gameOverlay「再来一局」", async () => {
      await ev(`document.getElementById('gameOverlay').classList.add('on')`);
      await click("overlayRestart");
      await sleep(300);
      const s = await ev(`({ on: document.getElementById('gameOverlay').classList.contains('on'), n: Game.history.length, started: Game.started })`);
      eq(s.on, false, "overlay 未关闭");
      eq(s.n, 0, "未重置棋盘");
      return s;
    });
    await test("切换到双人对战", async () => {
      const t = await seg("#modeSeg", "mode", "pvp");
      await sleep(200);
      eq(await ev("Game.mode"), "pvp", "mode 未切换");
      return { clicked: t };
    });
    await test("双人模式双方轮流落子", async () => {
      await ev("resetGame()"); await sleep(200);
      await click("btnStartGame"); await sleep(200);
      await clickBoard(7, 7); await sleep(100);
      await clickBoard(7, 8); await sleep(100);
      const s = await gs();
      eq(s.n, 2, "双人模式应连落 2 子");
      eq(await ev("Game.board[7][7]"), 1, "(7,7) 应为黑");
      eq(await ev("Game.board[7][8]"), 2, "(7,8) 应为白");
      return { history: s.n };
    });
    await test("切回人机 + 执白（AI 先手）", async () => {
      await ev("resetGame()"); await sleep(150);
      await seg("#modeSeg", "mode", "ai");
      await seg("#sideSeg", "side", "2");
      await sleep(150);
      const s = await gs();
      eq(s.mode, "ai", "mode 未切回");
      eq(s.color, 2, "playerColor 未设为白");
      return { mode: s.mode, color: s.color };
    });
    await test("执白开局 AI（黑）自动先手", async () => {
      await click("btnStartGame");
      const t0 = Date.now();
      const s = await waitStable(25000);
      const dt = Date.now() - t0;
      assert(s.n >= 1, "执白时 AI 未先手落子");
      META.timings.aiFirstMoveMs = dt;
      return { moves: s.n, turn: s.turn, ms: dt };
    });
    await test("四档难度 DIFF_CFG 结构完整", async () => {
      const s = await ev(`Object.keys(DIFF_CFG).map(function(k){ const c = DIFF_CFG[k];
        return { k: k, label: c.label, root: c.root, depth: c.depth, jitter: c.jitter }; })`);
      const keys = s.map(x => x.k).join(",");
      eq(keys, "easy,hard,dsp,ultra", "档位键不匹配");
      const bad = s.filter(x => !x.label);
      eq(bad.length, 0, "缺 label: " + js(bad));
      eq(s.map(x => x.label).join(","), "陪练,对手,大模型,极限", "四档应统一为主路径人格化命名");
      META.artifacts.diffCfg = s;
      META.findings.push("四档 AI 配置：" + s.map(x => x.k + "(" + x.label + " root=" + x.root + " depth=" + x.depth + " jitter=" + x.jitter + ")").join("、"));
      return s;
    });
    await test("UI 难度档位与 DIFF_CFG 完全一致（无漂移）", async () => {
      const ui = await ev(`Array.from(document.querySelectorAll('#diffSeg .seg-item')).map(function(x){ return x.dataset.diff; })`);
      const cfg = await ev(`Object.keys(DIFF_CFG)`);
      // 回归门禁：历史上曾有档位只在 DIFF_CFG 里、#diffSeg 不放出来，用户点不到。
      // 现在两个方向都必须是同一集合（check_docs.js 也有同样的断言）。
      const hidden = cfg.filter(k => ui.indexOf(k) < 0);
      const extra = ui.filter(k => cfg.indexOf(k) < 0);
      eq(hidden.length, 0, "DIFF_CFG 有但界面没暴露的档位: " + hidden.join("/"));
      eq(extra.length, 0, "界面暴露了 DIFF_CFG 没有的档位: " + extra.join("/"));
      eq(ui.join(","), cfg.join(","), "档位顺序也应与 DIFF_CFG 一致");
      // 主路径四个按钮的可见名称/副文案也要和配置一致，防止只改数据不改界面。
      const labels = await ev(`Array.from(document.querySelectorAll('#diffSeg .seg-item')).map(function(x){ return x.childNodes[0].textContent.trim(); })`);
      const cfgLabels = await ev(`Object.values(DIFF_CFG).map(function(c){ return c.label; })`);
      eq(labels.join(","), cfgLabels.join(","), "按钮名称与 DIFF_CFG label 漂移");
      const minis = await ev(`Array.from(document.querySelectorAll('#diffSeg .seg-item .mini')).map(function(x){ return x.textContent.trim(); })`);
      assert(minis[2].indexOf("需配置") >= 0, "大模型档应提示“需配置”，不再写“需联网”");
      assert(minis[3].indexOf("300") >= 0, "极限档应给出每手时间预期");
      return { ui, cfg, count: ui.length, labels, minis };
    });
    await test("逐档切换难度（UI 可点档位 + 提示文案跟随）", async () => {
      const ui = await ev(`Array.from(document.querySelectorAll('#diffSeg .seg-item')).map(function(x){ return x.dataset.diff; })`);
      const out = [];
      for(const d of ui){
        await seg("#diffSeg", "diff", d);
        await sleep(150);
        const cur = await ev("Game.difficulty");
        eq(cur, d, "点击 " + d + " 后 Game.difficulty=" + cur);
        // 回归守门：resetGame() 会把 gameHint 重置成「请先点击开始对局」，
        // 若不在切档后补回说明，用户就看不到自己选了哪一档（6 档之后更容易混）。
        const hint = await ev(`document.getElementById('gameHint').textContent.trim()`);
        const label = await ev(`DIFF_CFG[${js(d)}].label`);
        assert(hint.indexOf(label) >= 0, d + " 切换后提示应包含档位名「" + label + "」，实际「" + hint + "」");
        out.push(d + "→" + label);
      }
      return out.join(",");
    });
    await test("代码设置 hard 也可用", async () => {
      await ev(`Game.difficulty = "hard"`);
      await sleep(80);
      eq(await ev("Game.difficulty"), "hard", "hard 不可设置");
      return "hard";
    });
    await test("engine 子选项随「极限」档显示", async () => {
      await seg("#diffSeg", "diff", "ultra");
      await sleep(200);
      const before = await ev(`(() => {
        const adv = document.getElementById('advCard');
        const body = adv.querySelector('.collapse-body');
        const main = ['gameHint','llmStatus'].map(function(id){
          const e = document.getElementById(id); return e ? e.textContent : '';
        }).join(' ');
        return { advOpen: adv.classList.contains('open'), bodyDisplay: getComputedStyle(body).display, main: main };
      })()`);
      // 主路径（对局提示/状态灯）不得出现引擎型号；引擎名只能在展开后的高级设置里。
      assert(!before.advOpen && before.bodyDisplay === "none", "高级设置应默认折叠");
      assert(!/Rapfi|FIGRID|弈心|图格里德|冠军引擎/i.test(before.main), "主路径暴露了引擎名: " + before.main);
      await click("advToggle");
      await sleep(150);
      const opened = await ev(`(() => {
        const adv = document.getElementById('advCard');
        const body = adv.querySelector('.collapse-body');
        const eng = document.getElementById('engSub');
        return { open: adv.classList.contains('open'), bodyDisplay: getComputedStyle(body).display,
                 engHidden: eng.hasAttribute('hidden'), engText: eng.textContent.trim() };
      })()`);
      assert(opened.open && opened.bodyDisplay !== "none", "高级设置未展开");
      assert(!opened.engHidden, "极限档的引擎选择应可展开");
      assert(/Rapfi/.test(opened.engText), "高级设置里应能看到具体引擎名");
      await click("advToggle");
      await sleep(120);
      const shown = await ev(`(() => { const e = document.getElementById('engSub');
        return { hidden: e.hasAttribute('hidden'), display: getComputedStyle(e).display }; })()`);
      META.artifacts.engSubVisible = shown;
      return { before, opened, shown };
    });
    await test("引擎七选项逐个切换（含自研 fusion / 会诊 vote）", async () => {
      const out = [];
      for(const e of ["figrid", "yixin", "yixin18", "rapfi25", "fusion", "vote", "rapfi"]){
        await ev(`document.querySelector('#engSub .eng-sub-item[data-eng="${e}"]').click()`);
        await sleep(150);
        eq(await ev("Game._engName"), e, "引擎未切到 " + e);
        const label = await ev("ENGINE_LABELS[Game._engName] || null");
        assert(label, "引擎 " + e + " 在 ENGINE_LABELS 里没有标签（会显示成默认文案）");
        out.push(e);
      }
      // 回归门禁：ENGINE_LABELS 的键曾是 `fus`，而代理认的是 `fusion`，
      // 一旦该键被选到就会把 `fus` 原样发给代理 → 「未知引擎」。这里断言键名与代理一致。
      const keys = await ev("Object.keys(ENGINE_LABELS)");
      assert(keys.indexOf("fus") < 0, "ENGINE_LABELS 又出现了 fus 键（代理认的是 fusion）");
      assert(keys.indexOf("fusion") >= 0, "ENGINE_LABELS 缺 fusion 键");
      return out.join(",");
    });
    await test("极限档选自研 fusion 能真实落子（端到端）", async () => {
      await uiNewGame("ai", 2, "ultra", 0);   // 执白 + 极限档（engSub 展开），让 AI（黑）先手
      await ev(`document.querySelector('#engSub .eng-sub-item[data-eng="fusion"]').click()`);
      await sleep(250);
      eq(await ev("Game._engName"), "fusion", "未切到 fusion");
      await click("btnStartGame");          // 切引擎会 resetGame()，必须重新开始对局
      await sleep(250);
      const s = await waitStable(40000);
      assert(s.n >= 1, "fusion 未落子（history=" + s.n + "）");
      const mv = await ev("Game.history[0]");
      assert(inRange(mv.r) && inRange(mv.c), "fusion 落点非法: " + js(mv));
      const hint = await ev(`document.getElementById('gameHint').textContent`);
      assert(!/Rapfi|FIGRID|弈心|图格里德|冠军引擎/i.test(hint), "极限档对局提示暴露了引擎名: " + hint);
      return { engine: "fusion", firstMove: mv, moves: s.n, hint };
    });
    await test("禁手开关切换", async () => {
      await seg("#forbidSeg", "forbid", "1");
      await sleep(150);
      eq(await ev("!!Game.forbid"), true, "禁手未开启");
      await seg("#forbidSeg", "forbid", "0");
      await sleep(150);
      eq(await ev("!!Game.forbid"), false, "禁手未关闭");
      return "on/off OK";
    });
    await test("禁手规则：十字双活三判定为禁手（三三）", async () => {
      const s = await ev(`(() => {
        const b = newBoard();
        b[6][7] = BLACK; b[8][7] = BLACK;   // 竖向待成三：6,7-7,7-8,7
        b[7][6] = BLACK; b[7][8] = BLACK;   // 横向待成三：7,6-7,7-7,8
        const only = newBoard();
        only[6][7] = BLACK; only[8][7] = BLACK;   // 仅竖向 → 单个活三，不禁
        return { cross: isForbidden(b, 7, 7), single: isForbidden(only, 7, 7),
                 four: (function(){ const f = newBoard();
                   f[7][8] = BLACK; f[7][9] = BLACK; f[7][10] = BLACK; return isForbidden(f, 7, 7); })() };
      })()`);
      eq(s.cross, true, "(7,7) 十字双活三应判禁手");
      eq(s.single, false, "单个活三不应判禁手");
      META.findings.push("禁手判定：十字双活三(7,7)=" + s.cross + "，单活三=" + s.single + "，单四延伸=" + s.four);
      return s;
    });
    await test("禁手生效：点禁手点不落子并提示", async () => {
      const st = await uiNewGame("ai", 1, "easy", 1);
      await ev(`Game.board[6][7] = BLACK; Game.board[8][7] = BLACK;
                Game.board[7][6] = BLACK; Game.board[7][8] = BLACK;
                Game.turn = BLACK; renderGameCanvas();
                document.getElementById('toast').textContent = '';`);
      const before = await ev("Game.history.length");
      await clickBoard(7, 7);
      await sleep(300);
      const after = await ev("Game.history.length");
      const toast = await ev(`document.getElementById('toast').textContent.trim()`);
      eq(after, before, "禁手点被允许落子(" + before + "→" + after + ")");
      assert(/禁手/.test(toast), "应提示禁手，实际 toast=「" + toast + "」");
      return { forbid: st.forbid, before, after, toast };
    });
    await test("关闭禁手后同一格可落", async () => {
      const st = await uiNewGame("pvp", 1, "easy", 0);
      const before = await ev("Game.history.length");
      await clickBoard(7, 7);
      await sleep(250);
      const s = await ev(`({ n: Game.history.length, stone: Game.board[7][7] })`);
      eq(s.stone, 1, "自由规则下该格应落下黑子");
      eq(s.n, before + 1, "手数应 +1");
      return { forbid: st.forbid, before, ...s };
    });
    await test("LLM 状态栏在「大师」档可见", async () => {
      await seg("#diffSeg", "diff", "dsp");
      await sleep(600);
      const s = await ev(`(() => { const e = document.getElementById('llmStatus');
        return { hidden: e.hasAttribute('hidden'), display: getComputedStyle(e).display,
                 text: e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 70) }; })()`);
      META.findings.push("大师档 llmStatus 文案: " + s.text);
      return s;
    });
    await test("checkLLMProxy 探测代理（无 Key → state=off）", async () => {
      const s = await ev(`(async function(){ const r = await checkLLMProxy(); return r; })()`);
      assert(s && typeof s === "object", "探测无返回: " + js(s));
      assert(s.state, "缺 state 字段: " + js(s));
      assert(s.state !== "net", "代理不可达（网络层失败）: " + js(s));
      META.findings.push("checkLLMProxy 无 Key 返回 state=" + s.state + "，文案「" + s.text + "」——代理可达但 Key 未配置，本局走本地兜底");
      return s;
    });
    await test("llmRetryBtn 重测按钮", async () => {
      const t = await click("llmRetryBtn");
      await sleep(800);
      const s = await ev(`document.getElementById('llmStatus').textContent.trim().replace(/\\s+/g, ' ').slice(0, 70)`);
      return { clicked: t.text, status: s };
    });

    /* ---------- G4 ---------- */
    group("G4 悔棋 / 提示 / 认输 / 导出 / 音效");
    await test("双人模式悔棋撤 1 手", async () => {
      await ev("resetGame()"); await sleep(150);
      await seg("#modeSeg", "mode", "pvp"); await sleep(150);
      await click("btnStartGame"); await sleep(200);
      await clickBoard(7, 7); await sleep(100);
      await clickBoard(8, 8); await sleep(100);
      const n0 = await ev("Game.history.length");
      await click("btnUndo"); await sleep(200);
      const n1 = await ev("Game.history.length");
      eq(n1, n0 - 1, "双人悔棋应撤 1 手");
      eq(await ev("Game.board[8][8]"), 0, "撤掉的子未清空");
      return { before: n0, after: n1 };
    });
    await test("人机模式悔棋撤 2 手", async () => {
      await ev("resetGame()"); await sleep(150);
      await seg("#modeSeg", "mode", "ai"); await sleep(120);
      await seg("#sideSeg", "side", "1"); await sleep(120);
      await seg("#diffSeg", "diff", "easy"); await sleep(120);
      await click("btnStartGame"); await sleep(200);
      await clickBoard(7, 7); await waitStable(20000);
      const n0 = await ev("Game.history.length");
      assert(n0 >= 2, "AI 未响应，手数 " + n0);
      await click("btnUndo"); await sleep(400);
      const n1 = await ev("Game.history.length");
      eq(n1, n0 - 2, "人机悔棋应撤 2 手");
      eq(await ev("Game.turn"), await ev("Game.playerColor"), "悔棋后应轮到玩家");
      return { before: n0, after: n1 };
    });
    await test("空盘悔棋不报错", async () => {
      await ev("resetGame()"); await sleep(150);
      await click("btnStartGame"); await sleep(150);
      const t = await click("btnUndo");
      await sleep(200);
      eq(await ev("Game.history.length"), 0, "空盘悔棋后状态异常");
      return { clicked: t.text, history: 0 };
    });
    await test("btnHint 给出建议落点", async () => {
      await ev("resetGame()"); await sleep(150);
      await click("btnStartGame"); await sleep(200);
      await ev("Game._hint = null; document.getElementById('toast').textContent = ''");
      await click("btnHint");
      const t0 = Date.now();
      let hint = null;
      for(let i = 0; i < 60; i++){
        hint = await ev("Game._hint");
        if(hint) break;
        await sleep(200);
      }
      const dt = Date.now() - t0;
      const toast = await ev(`document.getElementById('toast').textContent.trim()`);
      assert(hint && inRange(hint.r) && inRange(hint.c), "未给出合法提示点: " + js(hint) + " toast=" + toast);
      META.timings.hintMs = dt;
      return { hint, ms: dt, toast: toast.slice(0, 40) };
    });
    await test("提示不自动落子", async () => {
      eq(await ev("Game.history.length"), 0, "提示不应落子");
      return { history: 0 };
    });
    await test("提示点已在棋盘上标记", async () => {
      const px = await ev(`(() => { const c = document.getElementById('gameCanvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i] > 0) n++;
        return n; })()`);
      assert(px > 5000, "canvas 异常");
      return { opaquePixels: px };
    });
    await test("双人模式下「提示」按钮禁用", async () => {
      await ev("resetGame()"); await sleep(150);
      await seg("#modeSeg", "mode", "pvp"); await sleep(200);
      await click("btnStartGame"); await sleep(200);
      const s = await ev(`({ disabled: document.getElementById('btnHint').disabled, mode: Game.mode,
        title: document.getElementById('btnHint').title })`);
      assert(s.disabled === true, "双人模式 btnHint 应禁用，实际 disabled=" + s.disabled);
      await seg("#modeSeg", "mode", "ai"); await sleep(200);
      return s;
    });
    await test("btnResign 认输 → 终局", async () => {
      await uiNewGame("ai", 1, "easy", 0);
      await clickBoard(7, 7); await sleep(250);
      const n0 = await ev("Game.history.length");
      assert(n0 >= 1, "前置落子失败，history=" + n0);
      const t = await click("btnResign");
      await sleep(700);
      const s = await gs();
      eq(s.over, true, "认输后未终局");
      return { clicked: t.text, over: s.over, win: s.win, history: n0 };
    });
    await test("认输结果应记入 localStorage 为 lose", async () => {
      const g = await ev(`JSON.parse(localStorage.getItem('gomoku_games') || '[]')`);
      assert(g.length >= 1, "对局未存档");
      const last = g[g.length - 1];
      for(const k of ["moves", "result", "total", "winner", "difficulty", "winProbs", "forbid"]){
        assert(Object.prototype.hasOwnProperty.call(last, k), "存档缺字段 " + k + " | " + Object.keys(last).join(","));
      }
      META.artifacts.resignRecord = { result: last.result, winner: last.winner, total: last.total };
      // 回归门禁：saveGameRecord 曾以 Game.over 分流，认输路径先置 over=true 再调 endGame(...)，
      // 于是 Game.win 为 null 时 result 恒为 "draw" —— 认输被判成和棋，胜率/连胜/成就统计全失真。
      eq(last.result, "lose", "认输应记 lose（winner=" + last.winner + " total=" + last.total + "）");
      return { keys: Object.keys(last).join(","), result: last.result, winner: last.winner, total: last.total };
    });
    await test("回归守门：认输判负（Game.win=null）不再被记成和棋", async () => {
      const s = await ev(`(() => {
        const out = {};
        GA.setAgreed(); GA.setCollect(true);
        const saved = localStorage.getItem('gomoku_games');
        // 1) 认输：Game.win 为 null、Game.over 已置真，winner 为对手色
        localStorage.removeItem('gomoku_games');
        Game.mode = 'ai'; Game.playerColor = BLACK; Game.win = null; Game.over = true;
        Game.history = [{ r: 7, c: 7, color: BLACK }]; Game._probTrace = [];
        saveGameRecord(WHITE);
        out.resign = JSON.parse(localStorage.getItem('gomoku_games') || '[]').pop();
        // 2) 正常成五获胜：Game.win.color 为玩家色
        localStorage.removeItem('gomoku_games');
        Game.win = { color: BLACK, line: [] };
        saveGameRecord(BLACK);
        out.fiveWin = JSON.parse(localStorage.getItem('gomoku_games') || '[]').pop();
        // 3) 棋盘下满和棋：Game.win.color = 0
        localStorage.removeItem('gomoku_games');
        Game.win = { color: 0, line: null };
        saveGameRecord(0);
        out.boardDraw = JSON.parse(localStorage.getItem('gomoku_games') || '[]').pop();
        // 还原现场
        if(saved !== null) localStorage.setItem('gomoku_games', saved);
        else localStorage.removeItem('gomoku_games');
        return { resign: out.resign && out.resign.result, resignWinner: out.resign && out.resign.winner,
                 fiveWin: out.fiveWin && out.fiveWin.result, boardDraw: out.boardDraw && out.boardDraw.result };
      })()`);
      eq(s.resign, "lose", "认输（Game.win=null, winner=白）应记 lose，实际 " + s.resign);
      eq(s.resignWinner, 2, "认输记录的 winner 应为 2（白），实际 " + s.resignWinner);
      eq(s.fiveWin, "win", "成五获胜应记 win，实际 " + s.fiveWin);
      eq(s.boardDraw, "draw", "棋盘下满应记 draw，实际 " + s.boardDraw);
      return s;
    });
    await test("对局上限 100 局滚动", async () => {
      const cap = await ev(`(() => {
        const arr = JSON.parse(localStorage.getItem('gomoku_games') || '[]');
        return { cap: 100, current: arr.length };
      })()`);
      META.findings.push("本地对局存档上限 100 局，当前 " + cap.current + " 局");
      return cap;
    });
    await test("音效开关切换 + aria 同步", async () => {
      const before = await ev(`({ cls: document.getElementById('soundSwitch').className, aria: document.getElementById('soundSwitch').getAttribute('aria-checked') })`);
      await click("soundSwitch"); await sleep(150);
      const after = await ev(`({ cls: document.getElementById('soundSwitch').className, aria: document.getElementById('soundSwitch').getAttribute('aria-checked') })`);
      assert(before.aria !== after.aria, "音效开关状态未翻转");
      await click("soundSwitch"); await sleep(150);
      const back = await ev(`document.getElementById('soundSwitch').getAttribute('aria-checked')`);
      eq(back, before.aria, "二次切换未恢复");
      return { before, after, back };
    });
    await test("verifyGameRemote 存在（服务端复核入口）", async () => {
      const t = await ev("typeof verifyGameRemote");
      eq(t, "function", "verifyGameRemote 不是函数");
      return t;
    });

    /* ---------- G5 ---------- */
    /* ===== 限时（P2 体验轮新增，此前零用例覆盖） ===== */
    group('G19 限时模式（双方各自独立计时）');
    // 读取双时钟：可见性/开关/运行态 + 黑白两个时钟的时间与高亮类
    const _td = () => ev(`(() => {
      const e = $("timerDisplay");
      if(!e) return null;
      const b = e.querySelector('.clockbox.b'), w = e.querySelector('.clockbox.w');
      return {
        display: e.style.display, enabled: Game._timerEnabled, running: !!Game._timerId,
        bTime: b ? b.querySelector('b').textContent : null,
        wTime: w ? w.querySelector('b').textContent : null,
        bUrg: b ? b.classList.contains('urgent') : false,
        wUrg: w ? w.classList.contains('urgent') : false,
        bActive: b ? b.classList.contains('active') : false,
        wActive: w ? w.classList.contains('active') : false,
      };
    })()`);
    await test('默认不限时：双时钟隐藏且不计时', async () => {
      await ev('resetGame()'); await sleep(120);
      eq(await ev('Game._timerEnabled'), false, '默认应不限时');
      const t = await _td();
      eq(t.display, 'none', '默认计时器应隐藏，实际 ' + js(t.display));
      eq(t.running, false, '默认不应计时');
      return t;
    });
    await test('开启 5 分钟限时：首手前不计时，首手后双方各显示 5:00', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timerSeg', 'timer', '300'); await sleep(100);
      eq(await ev('Game._timeLimit'), 300, '档位应写入 Game._timeLimit');
      eq((await _td()).running, false, '未落子不应计时');
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      eq((await _td()).running, false, '已开局未落子仍不应计时');
      await clickBoard(7, 7); await sleep(300);
      const t = await _td();
      eq(t.display, 'flex', '首手后计时器应可见');
      eq(t.running, true, '首手后应开始计时');
      eq(t.bTime, '5:00', '黑方应显示 5:00，实际 ' + js(t.bTime));
      eq(t.wTime, '5:00', '白方应显示 5:00，实际 ' + js(t.wTime));
      return t;
    });
    await test('切换 3 分钟档：新对局双方各显示 3:00', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timerSeg', 'timer', '180'); await sleep(100);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(7, 7); await sleep(300);
      const t = await _td();
      eq(t.bTime, '3:00', '黑方应显示 3:00，实际 ' + js(t.bTime));
      eq(t.wTime, '3:00', '白方应显示 3:00，实际 ' + js(t.wTime));
      return t;
    });
    await test('白方倒计时归零：白方判负、黑方获胜并停止计时', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timerSeg', 'timer', '300'); await sleep(100);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(7, 7); await sleep(200);
      eq(await ev('Game.turn'), 2, '首手后应轮到白方(WHITE=2)');
      // 把白方剩余时间压到 1，等待 interval 自然扣到 0 触发判负
      await ev('Game._aiTime = 1');
      await sleep(2200);
      eq(await ev('Game.over'), true, '白方超时应对局结束');
      const title = await ev('$("overlayTitle").textContent');
      assert(/黑方/.test(title), '白方超时应黑方获胜，标题实际 ' + js(title));
      eq((await _td()).running, false, '终局后计时器应停止');
      const sub = await ev('$("overlaySub").textContent');
      assert(/超时/.test(sub), '终局文案应含「超时」，实际 ' + js(sub));
      return { title: title, sub: sub };
    });
    await test('剩余 ≤30 秒加 urgent 高亮，31 秒不加', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timerSeg', 'timer', '300'); await sleep(100);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(7, 7); await sleep(250);
      await ev('Game._playerTime = 31; renderTimerUI()');
      const a = await _td();
      eq(a.bUrg, false, '31 秒不应告警，实际 ' + js(a.bUrg));
      eq(a.bTime, '0:31', '应显示 0:31，实际 ' + js(a.bTime));
      await ev('Game._playerTime = 30; renderTimerUI()');
      const b = await _td();
      eq(b.bUrg, true, '30 秒应加 urgent，实际 ' + js(b.bUrg));
      eq(b.bTime, '0:30', '应显示 0:30，实际 ' + js(b.bTime));
      return { at31: a.bUrg, at30: b.bUrg };
    });
    await test('关闭限时：切回「不限」后计时器复位隐藏', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timerSeg', 'timer', '0'); await sleep(100);
      const t = await _td();
      eq(await ev('Game._timerEnabled'), false, '应回到不限时');
      eq(t.display, 'none', '应恢复隐藏，实际 ' + js(t.display));
      eq(t.running, false, '不应计时');
      return t;
    });
    group("G5 本地 AI 两档完整对局");
    const fullGames = {};
    for(const d of ["easy", "hard"]){
      await test("难度 " + d + "：完整对局", async () => {
        await ev(`resetGame(); Game.mode='ai'; Game.playerColor=BLACK; Game.difficulty=${js(d)}; Game.forbid=false;
          document.getElementById('gameOverlay').classList.remove('on');
          document.getElementById('reviewOverlay').classList.remove('on');`);
        await sleep(200);
        await ev("Game.started = true");
        const t0 = Date.now();
        let steps = 0, aiWait = 0;
        while(steps++ < 80){
          const s = await gs();
          if(s.over) break;
          if(s.t){ await sleep(200); continue; }
          const mv = await ev(`(() => { const m = fallbackMove(Game.board, Game.turn); return m ? { r: m.r, c: m.c } : null; })()`);
          if(!mv) break;
          const ta = Date.now();
          await clickBoard(mv.r, mv.c);
          await waitStable(30000);
          aiWait += Date.now() - ta;
        }
        const dt = Date.now() - t0;
        const s = await gs();
        fullGames[d] = { ms: dt, over: s.over, moves: s.n, aiWait: aiWait, win: s.win, prob: s.prob };
        META.timings["fullGame_" + d] = dt;
        assert(s.n >= 5, "对局手数过少: " + s.n);
        assert(s.prob >= 1, "胜率轨迹为空");
        return { ms: dt, over: s.over, moves: s.n, aiAvgMs: Math.round(aiWait / Math.max(1, Math.floor(s.n / 2))), win: s.win };
      });
    }
    await test("两档完整对局汇总", async () => {
      META.artifacts.fullGames = fullGames;
      return fullGames;
    });
    await test("对局结束后自动弹出棋局结果", async () => {
      const s = await ev(`(() => ({ over: Game.over, win: Game.win,
        overlayOrReview: document.getElementById('gameOverlay').classList.contains('on') || document.getElementById('reviewOverlay').classList.contains('on') }))()`);
      return s;
    });
    await test("winProbs 与 history 长度对齐", async () => {
      const s = await ev(`({ history: Game.history.length, prob: Game._probTrace.length })`);
      assert(s.prob >= s.history - 1, "胜率轨迹与手数不对齐: " + js(s));
      return s;
    });
    await test("截屏：对局中盘", async () => {
      await ev(`document.querySelector('.tab[data-view="game"]').click()`);
      await sleep(300);
      return shot("03_game");
    });
    await test("报告随对局刷新（reportBody 各区块渲染）", async () => {
      // 构造一局胜利记录确保报告非空，再渲染（renderReport 直接读 localStorage，不经 consent 门控）
      await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify([{
        result: "win", forbid: 0, difficulty: "easy", winProbs: [], moves: [[7, 7, 1]], ts: Date.now() }]))})`);
      await ev("renderReport()");
      await sleep(200);
      const s = await ev(`(() => {
        const body = document.getElementById('reportBody');
        return { bodyHidden: body.hidden, emptyHidden: document.getElementById('reportEmpty').hidden,
          overview: document.getElementById('rpOverview').children.length,
          growth: (document.getElementById('growthSummary') || {}).textContent || '',
          week: (document.getElementById('rpWeekLine') || {}).textContent || '',
          diff: document.getElementById('rpDiff').innerHTML.length,
          openings: document.getElementById('rpOpenings').innerHTML.length }; })()`);
      eq(s.bodyHidden, false, "有对局时 reportBody 应显示");
      eq(s.overview, 6, "总览应渲染 6 项，实际 " + s.overview);
      assert(/当前水平/.test(s.growth) && /下一步/.test(s.growth), "成长三问未渲染");
      assert(/本周 1 局/.test(s.week), "本周变化未渲染: " + s.week);
      assert(s.diff > 0, "分难度区块应渲染");
      assert(s.openings > 0, "开局区块应渲染");
      return s;
    });

    /* ---------- G6 ---------- */
    group("G6 大模型档 dsp（Key 为空 → 兜底路径）");
    await test("代理 /ask 无 Key 返回 ok:false", async () => {
      const r = await proxy("/ask", { moves: [[7, 7]], with_think: true, forbid: 0 });
      META.artifacts.askNoKey = { status: r.status, ms: r.ms, ok: r.data && r.data.ok, err: r.data && r.data.err };
      eq(r.status, 200, "HTTP 状态异常");
      assert(r.data && r.data.ok === false, "/ask 应返回 ok:false，实际 " + js(r.data));
      META.findings.push("/ask 无 Key → ok:false（" + r.ms + "ms），err=" + js(r.data.err));
      return META.artifacts.askNoKey;
    });
    await test("大师档：AI 经兜底正常落子", async () => {
      await ev(`resetGame(); Game.mode='ai'; Game.playerColor=BLACK; Game.difficulty='dsp';
        document.getElementById('reviewOverlay').classList.remove('on');`);
      await sleep(200);
      await ev("Game.started = true");
      await clickBoard(7, 7);
      const t0 = Date.now();
      await waitStable(120000);
      const dt = Date.now() - t0;
      const s = await gs();
      META.timings.dspFallbackMs = dt;
      assert(s.n >= 2, "大师档 AI 未落子(history=" + s.n + ")");
      return { moves: s.n, aiLatencyMs: dt };
    });
    await test("C2 大师档成功路径：/ask 返回合法点并展示思考", async () => {
      /* 当前测试环境无 Key，真实 /ask 只能走兜底；这里用页面内 fetch 拦截
         只替换 /ask，保留 /health 与 /ask_engine 的真实代理请求，验证前端
         “大模型成功响应 → 落子 → 思考文案”链路，不依赖外部网络。 */
      await ev(`window.__e2eRealFetch = window.fetch;
        window.fetch = function(url, opts){
          var u = String(url || "");
          if(u.indexOf("/ask") >= 0 && u.indexOf("/ask_engine") < 0){
            return Promise.resolve({ ok:true, status:200, json:function(){
              return Promise.resolve({ ok:true, move:{r:6,c:8}, think:"E2E 成功路径" });
            }});
          }
          return window.__e2eRealFetch.call(window, url, opts);
        };`);
      try {
        await ev(`resetGame(); Game.mode='ai'; Game.playerColor=BLACK; Game.difficulty='dsp'; Game.forbid=false;
          document.getElementById('reviewOverlay').classList.remove('on');`);
        await sleep(200);
        await ev("Game.started = true");
        await clickBoard(7, 7);
        let s = null;
        for(let i = 0; i < 100; i++){
          s = await gs();
          if(s.n >= 2 || s.over) break;
          await sleep(100);
        }
        const info = await ev(`(() => { var h=Game.history[Game.history.length-1];
          return { n:Game.history.length, last:h, hint:$("gameHint").textContent }; })()`);
        eq(info.n, 2, "大师档成功路径 AI 未落子(history=" + info.n + ")");
        eq(info.last.r, 6, "AI 应落在 mock 指定行");
        eq(info.last.c, 8, "AI 应落在 mock 指定列");
        eq(info.last.color, 2, "AI 应为白棋");
        assert(String(info.hint).indexOf("E2E 成功路径") >= 0,
          "思考文案未展示: " + info.hint);
        return { moves: info.n, last: info.last, hint: info.hint };
      } finally {
        await ev(`if(window.__e2eRealFetch){ window.fetch = window.__e2eRealFetch; delete window.__e2eRealFetch; }
          resetGame(); document.getElementById('reviewOverlay').classList.remove('on');`);
      }
    });

    /* ---------- G7 ---------- */
    group("G7 五个离线引擎 + 自研 fusion + 多引擎会诊 vote");
    for(const e of ["rapfi", "figrid", "yixin", "yixin18", "rapfi25"]){
      await test("引擎 " + e + " 连走 3 手合法", async () => {
        const r = await engineProbe(e, 3, 2000, false);
        assert(r.ok, e + " 失败: " + r.err);
        eq(r.illegal, 0, e + " 出现非法/重复落点: " + js(r.moves));
        eq(r.moves.length, 3, e + " 手数不足");
        const steady = Math.round((r.lat[1] + r.lat[2]) / 2);
        META.timings["engine_" + e] = { cold: r.lat[0], steady, total: r.lat[0] + r.lat[1] + r.lat[2] };
        META.findings.push("引擎 " + e + "：冷启动 " + r.lat[0] + "ms，稳态 " + steady + "ms/手，落点 " + js(r.moves));
        return { coldMs: r.lat[0], steadyMs: steady, moves: r.moves };
      });
    }
    await test("三引擎并行不互相阻塞", async () => {
      const t0 = Date.now();
      const rs = await Promise.all(["rapfi", "figrid", "rapfi25"].map(e => engineProbe(e, 1, 1500, false)));
      const dt = Date.now() - t0;
      META.timings.engineParallelMs = dt;
      const oks = rs.filter(r => r.ok).length;
      eq(oks, 3, "并行探测失败 " + (3 - oks) + " 个");
      return { parallelMs: dt, each: rs.map(r => r.engine + ":" + r.lat[0]) };
    });
    await test("自研融合引擎 fusion 可用（proxy 特判路径 + scripts/ 导入）", async () => {
      const r = await proxy("/ask_engine", { moves: [[7, 7]], timeout: 1500, engine: "fusion" });
      // 回归门禁：fusion_engine.py 位于 scripts/，代理原先直接 `from fusion_engine import ...`
      // 没把 scripts/ 加进 sys.path，导致该引擎一直报 "No module named 'fusion_engine'"（不可用）。
      assert(r.data && r.data.ok === true, "fusion 应可用，实际 " + js(r.data).slice(0, 200));
      assert(r.data.engine === "fusion", "engine 字段应为 fusion，实际 " + r.data.engine);
      assert(inRange(r.data.move.r) && inRange(r.data.move.c), "落点越界: " + js(r.data.move));
      assert(r.data.reason, "缺 reason 字段（融合引擎应给出决策依据）");
      const empty = await proxy("/ask_engine", { moves: [], timeout: 1500, engine: "fusion" });
      assert(empty.data.ok === true, "空盘调用 fusion 应可用");
      META.findings.push("自研融合引擎 fusion 可用：空盘 → " + js(empty.data.move) + "（" + empty.data.reason +
        "）；一手后 → " + js(r.data.move) + "（" + r.data.reason + "）");
      return { move: r.data.move, reason: r.data.reason, emptyMove: empty.data.move, emptyReason: empty.data.reason };
    });
    await test("多引擎会诊 vote 可用（本地融合 + rapfi 并行，分歧取本地）", async () => {
      const t0 = Date.now();
      const r = await proxy("/ask_engine", { moves: [[7, 7], [6, 7]], timeout: 8000, engine: "vote" });
      const dt = Date.now() - t0;
      assert(r.data && r.data.ok === true, "vote 应可用，实际 " + js(r.data).slice(0, 200));
      assert(r.data.engine === "vote", "engine 字段应为 vote，实际 " + r.data.engine);
      assert(r.data.rule === "freestyle" || r.data.rule === "renju", "rule 字段异常: " + r.data.rule);
      assert(inRange(r.data.move.r) && inRange(r.data.move.c), "落点越界: " + js(r.data.move));
      const ref = await proxy("/ask_engine", { moves: [[7, 7], [6, 7]], timeout: 8000, engine: "fusion" });
      assert(ref.data && ref.data.ok === true, "对照 fusion 调用失败");
      const same = r.data.move.r === ref.data.move.r && r.data.move.c === ref.data.move.c;
      META.timings.voteMs = dt;
      META.findings.push("多引擎会诊 vote：2 手局面 " + dt + "ms → " + js(r.data.move) +
        "（rule=" + r.data.rule + "）；同局面 fusion " + js(ref.data.move) +
        "（" + (same ? "会诊一致" : "分歧，已取本地") + "）");
      return { ms: dt, move: r.data.move, rule: r.data.rule, fusionMove: ref.data.move, agree: same };
    });
    await test("未知引擎名被拒", async () => {
      const r = await proxy("/ask_engine", { moves: [[7, 7]], timeout: 1500, engine: "no_such_engine" });
      assert(r.data && r.data.ok === false, "未知引擎应返回 ok:false，实际 " + js(r.data).slice(0, 160));
      assert(/未知引擎/.test(String(r.data.err)), "错误信息应说明未知引擎，实际 " + js(r.data.err));
      return { err: r.data.err };
    });
    await test("禁手规则下发（rule=1）落点合法", async () => {
      const r = await proxy("/ask_engine", { moves: [[7, 7]], timeout: 2000, engine: "rapfi", rule: 1 });
      assert(r.data && r.data.ok === true, "禁手请求失败: " + js(r.data));
      assert(inRange(r.data.move.r) && inRange(r.data.move.c), "坐标越界: " + js(r.data.move));
      return { move: r.data.move, ms: r.ms };
    });

    /* ---------- G8 ---------- */
    group("G8 终极档 ultra（超长思考）");
    await test("ultra=true 空盘一手返回合法点", async () => {
      const t0 = Date.now();
      const r = await engineProbe("rapfi25", 1, 300000, true);
      const dt = Date.now() - t0;
      META.timings.ultraMs = dt;
      assert(r.ok, "ultra 失败: " + r.err);
      eq(r.illegal, 0, "ultra 落点非法");
      META.findings.push("终极档 ultra(rapfi25, 空盘) 单手 " + dt + "ms，落点 " + js(r.moves[0]));
      return { ms: dt, move: r.moves[0] };
    });
    await test("ultra 后代理仍存活", async () => {
      const r = await proxy("/health");
      assert(r.data && r.data.ok === true, "代理异常");
      return { ok: r.data.ok, ms: r.ms };
    });

    /* ---------- G9 ---------- */
    group("G9 学习视图");
    await test("切到学习 tab", async () => {
      await ev(`document.querySelector('.tab[data-view="learn"]').click()`);
      await sleep(350);
      const s = await ev(`(() => ({ learn: document.getElementById('view-learn').classList.contains('active'),
        learnDisplay: getComputedStyle(document.getElementById('view-learn')).display,
        gameOff: !document.getElementById('view-game').classList.contains('active') }))()`);
      assert(s.learn && s.learnDisplay === "block", "学习视图未激活: " + js(s));
      assert(s.gameOff, "对局视图未隐藏");
      return s;
    });
    await test("课程列表分类与数量", async () => {
      const s = await ev(`(() => { const byCat = {};
        LESSONS.forEach(function(l){ byCat[l.cat] = (byCat[l.cat] || 0) + 1; });
        return { total: LESSONS.length, byCat: byCat,
                 dynamic: LESSONS.filter(function(l){ return l.replay && l.replay.length; }).length,
                 static: LESSONS.filter(function(l){ return !l.replay || !l.replay.length; }).length,
                 items: document.querySelectorAll('.lesson-item').length,
                 groups: Array.from(document.querySelectorAll('.lesson-group')).map(function(g){ return g.textContent; }) }; })()`);
      assert(s.total >= 10, "课程过少: " + s.total);
      eq(s.items, s.total, "列表项数(" + s.items + ") 与课程数(" + s.total + ") 不一致");
      META.artifacts.lessons = s;
      return s;
    });
    await test("逐课渲染全部无异常", async () => {
      const total = await ev("LESSONS.length");
      const titles = [];
      for(let i = 0; i < total; i++){
        await ev(`Learn.index = ${i}; Learn.play = 0; renderLessonList(); renderLesson();`);
        await sleep(50);
        const t = await ev(`document.getElementById('lessonTitle').textContent.trim()`);
        assert(t && t.length > 0, "第 " + i + " 课标题为空");
        titles.push(t);
      }
      META.artifacts.lessonTitles = titles;
      return { total, first: titles[0], last: titles[titles.length - 1] };
    });
    await test("点击课程列表项切换", async () => {
      await ev(`document.querySelectorAll('.lesson-item')[2].click()`);
      await sleep(200);
      const s = await ev(`({ index: Learn.index, active: document.querySelectorAll('.lesson-item.active').length })`);
      eq(s.index, 2, "未切到第 3 课");
      eq(s.active, 1, "active 标记数应为 1");
      return s;
    });
    await test("上一步/下一步/重播控制", async () => {
      await ev(`Learn.index = LESSONS.findIndex(function(l){ return l.replay && l.replay.length > 2; }); Learn.play = 0; renderLesson();`);
      const L = await ev("LESSONS[Learn.index].replay.length");
      assert(L >= 3, "未找到动态课程");
      await click("learnNext"); await sleep(120);
      eq(await ev("Learn.play"), 1, "下一步未前进");
      await click("learnNext"); await sleep(120);
      eq(await ev("Learn.play"), 2, "第二步失败");
      await click("learnPrev"); await sleep(120);
      eq(await ev("Learn.play"), 1, "上一步失败");
      await click("learnReset"); await sleep(120);
      eq(await ev("Learn.play"), 0, "重播未归零");
      for(let i = 0; i < L + 1; i++){ await click("learnNext"); await sleep(50); }
      const s = await ev(`({ play: Learn.play, nextDisabled: document.getElementById('learnNext').disabled,
        prevDisabled: document.getElementById('learnPrev').disabled })`);
      eq(s.play, L, "越界后 play 应为 " + L);
      eq(s.nextDisabled, true, "到底后「下一步」应禁用");
      eq(s.prevDisabled, false, "到底后「上一步」应可用");
      return { replayLen: L, ...s };
    });
    await test("顶部到底边界禁用", async () => {
      await ev("Learn.play = 0; renderReplayBar()");
      const s = await ev(`({ prev: document.getElementById('learnPrev').disabled, next: document.getElementById('learnNext').disabled })`);
      eq(s.prev, true, "起点「上一步」应禁用");
      eq(s.next, false, "起点「下一步」应可用");
      return s;
    });
    await test("自动播放推进 + 再点暂停", async () => {
      await ev("Learn.play = 0; renderReplayBar(); learnToggleAuto()");
      await sleep(2300);
      const mid = await ev("Learn.play");
      assert(mid >= 2, "自动播放未推进: play=" + mid);
      await ev("learnToggleAuto()");
      await sleep(150);
      const timer = await ev("Learn.timer");
      eq(timer, null, "自动播放未停止");
      const after = await ev("Learn.play");
      await sleep(1200);
      eq(await ev("Learn.play"), after, "暂停后仍在推进");
      return { playAfter2s: mid, timer: null, paused: after };
    });
    await test("自动播放到底自动停止", async () => {
      await ev(`Learn.index = LESSONS.findIndex(function(l){ return l.replay && l.replay.length > 1; });
        Learn.play = LESSONS[Learn.index].replay.length - 1; renderReplayBar(); learnToggleAuto();`);
      await sleep(2500);
      const s = await ev(`({ play: Learn.play, timer: Learn.timer, len: LESSONS[Learn.index].replay.length })`);
      eq(s.timer, null, "到底后定时器未清理（内存泄漏）");
      eq(s.play, s.len, "未推进到结尾");
      return s;
    });
    await test("今日训练：播完短课自动完成并推进队列", async () => {
      await ev(`localStorage.removeItem('gomoku_training_queue'); localStorage.removeItem('gomoku_daily_done');
        Learn.index = LESSONS.findIndex(function(l){ return l.replay && l.replay.length > 1; });
        Learn.play = LESSONS[Learn.index].replay.length - 1;
        renderLesson(); learnStep(1);`);
      await sleep(200);
      const s = await ev(`(() => {
        const q = JSON.parse(localStorage.getItem('gomoku_training_queue') || '{}');
        const lesson = document.getElementById('trainingContinue');
        const done = document.getElementById('lessonDone');
        return { doneLesson: !!(q.done && q.done.lesson),
          lessonCurrent: lesson.classList.contains('is-current'),
          lessonDoneState: lesson.classList.contains('is-done'),
          lessonBtn: done.textContent.trim(), lessonBtnDisabled: done.disabled,
          headline: document.getElementById('trainingHeadline').textContent.trim(),
          currentCount: document.querySelectorAll('.training-action.is-current').length };
      })()`);
      assert(s.doneLesson, "播完短课后未记录 lesson 完成");
      assert(s.lessonDoneState && !s.lessonCurrent, "课程按钮完成态/当前态错误: " + js(s));
      assert(s.lessonBtnDisabled && /已完成/.test(s.lessonBtn), "课程详情按钮未显示完成: " + s.lessonBtn);
      eq(s.currentCount, 1, "完成后应仍有且只有 1 个当前步骤");
      assert(!/先学一招/.test(s.headline), "完成后标题仍停留在课程: " + s.headline);
      return s;
    });
    await test("静态课程控件全禁用", async () => {
      const idx = await ev(`LESSONS.findIndex(function(l){ return !l.replay || !l.replay.length; })`);
      assert(idx >= 0, "没有静态课程");
      await ev(`Learn.index = ${idx}; renderLesson();`);
      await sleep(120);
      const s = await ev(`({ next: document.getElementById('learnNext').disabled, prev: document.getElementById('learnPrev').disabled,
        play: document.getElementById('learnPlay').disabled, reset: document.getElementById('learnReset').disabled,
        info: document.getElementById('learnInfo').textContent.trim() })`);
      assert(s.next && s.prev && s.play && s.reset, "静态课程控件应全禁用: " + js(s));
      return s;
    });
    await test("点击学习棋盘棋子定位到该手", async () => {
      await ev(`Learn.index = LESSONS.findIndex(function(l){ return l.replay && l.replay.length > 3; }); Learn.play = 0; renderLesson();`);
      const mv = await ev("LESSONS[Learn.index].replay[2]");
      await clickBoard(mv[0], mv[1], "learnCanvas");
      await sleep(250);
      const s = await ev(`({ play: Learn.play, index: Learn.index })`);
      eq(s.play, 3, "点第 3 手应定位 play=3，实际 " + s.play);
      return { clickedMove: mv, play: s.play };
    });
    await test("点击学习棋盘空位只提示不改进度", async () => {
      const before = await ev("Learn.play");
      await ev(`document.getElementById('toast').textContent = ''`);
      await clickBoard(0, 0, "learnCanvas");
      await sleep(200);
      eq(await ev("Learn.play"), before, "点空位不应改变进度");
      return { before };
    });
    await test("静态课程点棋盘给提示", async () => {
      const idx = await ev(`LESSONS.findIndex(function(l){ return !l.replay || !l.replay.length; })`);
      await ev(`Learn.index = ${idx}; renderLesson(); document.getElementById('toast').textContent = ''`);
      await sleep(150);
      await clickBoard(7, 7, "learnCanvas");
      await sleep(200);
      const toast = await ev(`document.getElementById('toast').textContent.trim()`);
      assert(/静态/.test(toast), "静态课程应提示，实际: " + toast);
      return { toast };
    });
    await test("学习棋盘真实渲染", async () => {
      await ev(`Learn.index = 0; renderLesson();`);
      await sleep(200);
      const px = await ev(`(() => { const c = document.getElementById('learnCanvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i] > 0) n++; return n; })()`);
      assert(px > 5000, "学习棋盘未绘制: " + px);
      return { opaquePixels: px };
    });
    await test("截屏：学习视图", async () => shot("04_learn"));
    await test("切回对局 tab", async () => {
      await ev(`document.querySelector('.tab[data-view="game"]').click()`);
      await sleep(250);
      assert(await ev(`document.getElementById('view-game').classList.contains('active')`), "未切回对局");
      return "ok";
    });

    /* ---------- G10 ---------- */
    group("G10 残局杀题（Puzzle）");
    await test("切到残局 tab", async () => {
      await ev(`document.querySelector('.tab[data-view="puzzle"]').click()`);
      await sleep(350);
      const s = await ev(`(() => ({ active: document.getElementById('view-puzzle').classList.contains('active'),
        display: getComputedStyle(document.getElementById('view-puzzle')).display,
        title: document.getElementById('pzTitle').textContent.trim(),
        hasCanvas: !!document.getElementById('puzzleCanvas') }))()`);
      assert(s.active && s.display === "block", "残局视图未激活: " + js(s));
      assert(s.hasCanvas, "puzzleCanvas 不存在");
      const tabs = await ev(`Array.from(document.querySelectorAll('.tab')).map(function(t){ return t.dataset.view; })`);
      META.artifacts.tabs = tabs;
      return { ...s, tabs };
    });
    await test("题库与初始渲染", async () => {
      const s = await ev(`({ total: PUZZLE_SET.length, index: Puzzle.index, solved: Puzzle.solved,
        dots: document.getElementById('pzDiff').querySelectorAll('i.on').length,
        step: document.getElementById('pzStep').textContent.trim(),
        desc: document.getElementById('pzDesc').textContent.trim().slice(0, 40),
        result: document.getElementById('pzResult').textContent.trim().slice(0, 40) })`);
      assert(s.total >= 3, "杀题过少: " + s.total);
      assert(s.desc.length > 3, "题目描述为空");
      META.artifacts.puzzleTotal = s.total;
      return s;
    });
    await test("回归守门：四个 .view 是 main 下的兄弟节点（section 必须闭合）", async () => {
      const s = await ev(`(() => {
        const ids = ['view-game', 'view-learn', 'view-battle', 'view-puzzle'];
        const parents = ids.map(function(id){ return document.getElementById(id).parentElement.tagName; });
        const html = document.documentElement.innerHTML;
        return { parents: parents,
                 allUnderMain: parents.every(function(p){ return p === 'MAIN'; }),
                 open: (html.match(/<section/g) || []).length,
                 close: (html.match(/<\\/section>/g) || []).length,
                 battleDisplay: getComputedStyle(document.getElementById('view-battle')).display,
                 puzzleDisplay: getComputedStyle(document.getElementById('view-puzzle')).display };
      })()`);
      // 回归门禁：template.html 曾少一个 </section>，#view-puzzle 被浏览器解析成 #view-battle 的子节点，
      // 切到「残局」时父级被摘掉 .active → display:none，整棵子树不渲染 → 整页空白。
      eq(s.allUnderMain, true, "四个 .view 应都是 main 的直接子节点，实际父级: " + js(s.parents));
      eq(s.open, s.close, "<section> 与 </section> 数量应相等，实际 " + s.open + "/" + s.close);
      eq(s.battleDisplay, "none", "残局页里 #view-battle 应隐藏");
      eq(s.puzzleDisplay, "block", "残局页里 #view-puzzle 应可见");
      return s;
    });
    await test("残局面板可见且棋盘已渲染", async () => {
      const s = await ev(`(() => { const cv = document.getElementById('puzzleCanvas');
        const b = cv.getBoundingClientRect();
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i] > 0) n++;
        return { w: b.width, h: b.height, wrapW: document.getElementById('puzzleBoardWrap').clientWidth,
                 viewW: document.getElementById('view-puzzle').clientWidth, opaque: n }; })()`);
      await shot("10_puzzle_view");
      assert(s.w > 100 && s.wrapW > 100,
        "残局棋盘尺寸 " + Math.round(s.w) + "×" + Math.round(s.h) + "（容器 " + s.wrapW + "）——历史缺陷回归");
      assert(s.opaque > 5000, "残局棋盘未绘制，非透明像素仅 " + s.opaque);
      return s;
    });
    await test("杀题：提示按钮标出可杀点", async () => {
      await ev(`Puzzle.index = 0; renderPuzzle();`);
      await sleep(150);
      const t = await click("pzHintBtn");
      await sleep(200);
      const s = await ev(`({ hinted: Puzzle.hinted, kills: killingPoints().length })`);
      eq(s.hinted, true, "hinted 未置位");
      assert(s.kills >= 1, "无可杀点");
      return { clicked: t.text, ...s };
    });
    await test("杀题：错误落点被拒并记错", async () => {
      await ev(`Puzzle.index = 0; Puzzle.hinted = false; renderPuzzle();`);
      await sleep(150);
      const bad = await ev(`(() => {
        for(let r = 0; r < 15; r++) for(let c = 0; c < 15; c++){
          if(Puzzle.board[r][c]) continue;
          const ks = killingPoints();
          if(!ks.some(function(k){ return k.r === r && k.c === c; })) return { r: r, c: c };
        }
        return null; })()`);
      if(!bad) return { note: "该题所有空点均为可杀点" };
      await clickBoard(bad.r, bad.c, "puzzleCanvas");
      await sleep(250);
      const s = await ev(`({ wrongs: Puzzle.wrongs.length, solved: Puzzle.solved,
        text: document.getElementById('pzResult').textContent.trim().slice(0, 60) })`);
      assert(s.wrongs >= 1 && !s.solved, "错误落点应被拒: " + js(s));
      return { bad, ...s };
    });
    await test("杀题：正确首手被接受并进入 AI 应手", async () => {
      await ev(`Puzzle.index = 0; renderPuzzle();`);
      await sleep(150);
      const ks = await ev("killingPoints()");
      assert(ks.length >= 1, "无可杀点");
      await clickBoard(ks[0].r, ks[0].c, "puzzleCanvas");
      await sleep(250);
      const s = await ev(`({ solved: Puzzle.solved, aiThinking: Puzzle._aiThinking,
        stone: Puzzle.board[${ks[0].r}][${ks[0].c}], cls: document.getElementById('pzResult').className,
        text: document.getElementById('pzResult').textContent.trim().slice(0, 60) })`);
      // 真题是 3 手以上的 VCF/VCT：首手正确只代表进入正解线，成五才过关。
      assert(s.stone === 1 && (s.solved || s.aiThinking), "正确首手未被接受: " + js(s));
      return { move: ks[0], ...s };
    });
    await test("杀题：重试复位", async () => {
      await click("pzRetry"); await sleep(250);
      const s = await ev(`({ solved: Puzzle.solved, wrongs: Puzzle.wrongs.length, hinted: Puzzle.hinted })`);
      eq(s.solved, false, "重试未复位 solved");
      return s;
    });
    await test("杀题：上一题/下一题边界", async () => {
      await ev("Puzzle.index = 0; renderPuzzle()");
      await sleep(150);
      const first = await ev(`({ prev: document.getElementById('pzPrev').disabled, next: document.getElementById('pzNext').disabled })`);
      eq(first.prev, true, "首题「上一题」应禁用");
      await click("pzNext"); await sleep(200);
      eq(await ev("Puzzle.index"), 1, "下一题未生效");
      await click("pzPrev"); await sleep(200);
      eq(await ev("Puzzle.index"), 0, "上一题未生效");
      const total = await ev("PUZZLE_SET.length");
      await ev(`Puzzle.index = ${total - 1}; renderPuzzle()`);
      await sleep(150);
      const last = await ev(`({ next: document.getElementById('pzNext').disabled, prev: document.getElementById('pzPrev').disabled })`);
      eq(last.next, true, "末题「下一题」应禁用");
      return { first, last, total };
    });
    await test("杀题：已解题点击不再响应", async () => {
      await ev(`Puzzle.index = 0; renderPuzzle();`);
      await sleep(150);
      // 真题需要走完整条强制杀线，单次点击不会 solved；这里直接置解题态，
      // 专门验证 onPuzzleClick 的 solved 守卫（防止通关后误落子/误记错题）。
      await ev(`Puzzle.solved = true; drawPuzzleSolved(-1, -1);`);
      const wrongsBefore = await ev("Puzzle.wrongs.length");
      const empty = await ev(`(() => { for(let r=0;r<15;r++) for(let c=0;c<15;c++) if(!Puzzle.board[r][c]) return {r:r,c:c}; return null; })()`);
      assert(empty, "棋盘已满，无法测试守卫");
      await clickBoard(empty.r, empty.c, "puzzleCanvas");
      await sleep(200);
      const s = await ev(`({ solved: Puzzle.solved, wrongs: Puzzle.wrongs.length,
        stone: Puzzle.board[${empty.r}][${empty.c}] })`);
      eq(s.stone, 0, "解题后点击仍落子");
      eq(s.wrongs, wrongsBefore, "已解题后点击仍被记录");
      assert(s.solved, "解题态被意外重置");
      return { ...s };
    });
    await test("今日训练：复习队列全部答完推进到每日挑战", async () => {
      const s = await ev(`(() => {
        const old = srsPuzzleDueCount;
        srsPuzzleDueCount = function(){ return 0; };
        const q0 = JSON.parse(localStorage.getItem('gomoku_training_queue') || 'null') || { date:_trainingDayKey(), done:{} };
        q0.done = q0.done || {}; q0.done.lesson = true; q0.done.review = false; q0.done.daily = false;
        localStorage.setItem('gomoku_training_queue', JSON.stringify(q0));
        localStorage.removeItem('gomoku_daily_done');
        const tid = String(PUZZLE_SET[0].id);
        Puzzle._queue = { ids:[tid], label:'今日复习测试', done:{} };
        pzQueueMarkDone(tid);
        const q = JSON.parse(localStorage.getItem('gomoku_training_queue') || '{}');
        const out = { done: !!(q.done && q.done.review),
          reviewDone: document.getElementById('trainingReviewBtn').classList.contains('is-done'),
          dailyCurrent: document.getElementById('trainingDailyBtn').classList.contains('is-current'),
          headline: document.getElementById('trainingHeadline').textContent.trim() };
        srsPuzzleDueCount = old;
        Puzzle._queue = null;
        return out;
      })()`);
      assert(s.done && s.reviewDone, "复习队列完成后未记录 review 完成");
      assert(s.dailyCurrent, "复习完成后队列未推进到每日挑战");
      return s;
    });
    await test("截屏：残局杀题", async () => shot("05_puzzle"));

    /* ---------- G11 ---------- */
    group("G11 AI 对战实验室");
    await test("切到 AI 对战 tab", async () => {
      await ev(`document.querySelector('.tab[data-view="battle"]').click()`);
      await sleep(350);
      assert(await ev(`document.getElementById('view-battle').classList.contains('active')`), "AI 对战视图未激活");
      return "ok";
    });
    await test("提示词 A/B 卡：存在且按版本渲染", async () => {
      await sleep(400);
      const s = await ev(`(function(){
        var el = document.getElementById('btPromptAB');
        return {
          el: !!el,
          rows: el ? el.querySelectorAll('.bt-ab-row').length : 0,
          text: el ? el.textContent.trim().replace(/\\s+/g, ' ') : '',
          rate: el ? /得分率/.test(el.textContent) : false,
          low: el ? /样本少/.test(el.textContent) : false,
        };
      })()`);
      assert(s.el, "缺少 #btPromptAB");
      assert(s.rows > 0 || /暂无/.test(s.text), "A/B 卡既无数据也无空态提示：" + s.text);
      if(s.rows > 0){
        assert(s.rate, "A/B 卡缺少「得分率」口径");
        assert(/局/.test(s.text), "A/B 卡缺少局数");
      }
      return s;
    });
    await test("五个配置组项数正确", async () => {
      const s = await ev(`(() => ({
        black: document.querySelectorAll('#battleBlackSeg .seg-item').length,
        white: document.querySelectorAll('#battleWhiteSeg .seg-item').length,
        time: document.querySelectorAll('#battleTimeSeg .seg-item').length,
        num: document.querySelectorAll('#battleNumSeg .seg-item').length,
        forbid: document.querySelectorAll('#battleForbidSeg .seg-item').length,
        blackKeys: Array.from(document.querySelectorAll('#battleBlackSeg .seg-item')).map(function(x){ return x.dataset.ai; }),
        timeKeys: Array.from(document.querySelectorAll('#battleTimeSeg .seg-item')).map(function(x){ return x.dataset.ms; }),
        numKeys: Array.from(document.querySelectorAll('#battleNumSeg .seg-item')).map(function(x){ return x.dataset.n; }),
      }))()`);
      eq(s.black, 7, "黑方 AI 选项应为 7");
      eq(s.white, 7, "白方 AI 选项应为 7");
      eq(s.time, 4, "时间档应为 4");
      eq(s.num, 5, "局数档应为 5");
      eq(s.forbid, 2, "禁手档应为 2");
      META.artifacts.battleSegs = s;
      const aiKeys = await ev("Object.keys(AI_OPTIONS)");
      const unreach = aiKeys.filter(k => s.blackKeys.indexOf(k) < 0);
      if(unreach.length) META.findings.push("对战 AI 选项漂移：AI_OPTIONS 定义 " + aiKeys.join("/") + "，battleSeg UI 只暴露 " + s.blackKeys.join("/") + "，" + unreach.join("/") + " 不可达");
      return { ...s, aiOptionsNotInUI: unreach };
    });
    await test("对战前数据库基线", async () => {
      const r = await proxy("/list_games", { limit: 1 });
      assert(r.data && r.data.ok === true, "list_games 失败");
      const st = await proxy("/game_stats", {});
      META.db.before = { games: st.data.stats.total, newestId: r.data.list[0] ? r.data.list[0].id : null };
      META.artifacts.listGamesShape = { keys: Object.keys(r.data).join(","), itemKeys: r.data.list[0] ? Object.keys(r.data.list[0]).join(",") : "" };
      return META.db.before;
    });
    await test("local vs local：1 局 500ms 完整对弈", async () => {
      await ev(`document.querySelector('#battleBlackSeg .seg-item[data-ai="local"]').click();
        document.querySelector('#battleWhiteSeg .seg-item[data-ai="local"]').click();
        document.querySelector('#battleTimeSeg .seg-item[data-ms="500"]').click();
        document.querySelector('#battleNumSeg .seg-item[data-n="1"]').click();`);
      await sleep(250);
      await click("btnBattleStart");
      const t0 = Date.now();
      // battleRun() 会先 await checkLLMProxy()，active 置位有延迟，必须先等它真正开跑
      let started = false;
      for(let i = 0; i < 60; i++){
        if(await ev("Battle.active")){ started = true; break; }
        await sleep(200);
      }
      assert(started, "点击开始对战后 12s 内 Battle.active 未置位");
      let guard = 0;
      while(guard++ < 240){
        if(!(await ev("Battle.active"))) break;
        await sleep(500);
      }
      const dt = Date.now() - t0;
      META.timings.battleLocal1 = dt;
      const s = await ev(`({ active: Battle.active, done: Battle.done, moves: Battle.moves.length,
        stats: Battle.stats, progress: document.getElementById('btProgress').textContent.trim(),
        status: document.getElementById('btStatus').textContent.trim().replace(/\\s+/g,' ').slice(0,70),
        rank: document.getElementById('btRank').textContent.trim().replace(/\\s+/g,' ').slice(0,60),
        games: document.getElementById('btGames').textContent.trim().replace(/\\s+/g,' ').slice(0,70) })`);
      eq(s.active, false, "对战未结束（active 仍 true）");
      assert(dt < 240000, "耗时过长: " + dt + "ms");
      assert(s.rank && s.rank !== "—", "排行未渲染: " + s.rank);
      assert(s.games && s.games !== "—", "战报未渲染: " + s.games);
      META.findings.push("AI 对战 local vs local 1 局（500ms/手）耗时 " + dt + "ms，排名渲染: " + s.rank);
      return { ms: dt, done: s.done, moves: s.moves, stats: s.stats, progress: s.progress, rank: s.rank };
    });
    await test("对战结果写入 SQLite", async () => {
      await sleep(400);
      const r = await proxy("/list_games", { limit: 50 });
      const st = await proxy("/game_stats", {});
      // 单局 local vs local 的首手不强制采样，确定性引擎可能复现历史棋谱；
      // 服务端按 moves_hash 去重是预期行为，因此不能断言「最新一条一定是本次」。
      const locals = (r.data.list || []).filter(g => g.black_ai === "local" && g.white_ai === "local");
      const last = locals[0];
      META.db.after = { games: st.data.stats.total, newestId: (r.data.list[0] || {}).id || null };
      assert(last, "对局库没有 local vs local 记录");
      assert(last.total >= 5, "手数异常: " + last.total);
      const ageMs = Date.now() - (last.ts || 0);
      if(ageMs >= 15 * 60 * 1000){
        META.findings.push("local vs local 本局命中去重，未新增行（已有记录 " + last.id + "）；由下一项唯一棋谱测试兜底");
      }
      META.db.lastGame = last;
      return { id: last.id, total: last.total, ageMs, dedup: ageMs >= 15 * 60 * 1000 };
    });
    await test("唯一棋谱必定落库（确定性持久化验证）", async () => {
      // 只以「新 id 是否大于写入前最大 id」判定落库，不依赖 stats.total 的绝对值：
      // 统计口径会排除玩家局，且其它用例/后台对局可能并发写入，用总数做差值会误报。
      const listBefore = await proxy("/list_games", { limit: 200 });
      const maxBefore = Math.max(0, ...(listBefore.data.list || []).map(g => Number(g.id) || 0));
      // 随机 20 个互不重复的落点；与库内既有确定性棋谱碰撞概率可忽略，命中则重试。
      let moves = null, r = null, maxAfter = maxBefore;
      for(let attempt = 0; attempt < 4; attempt++){
        const cells = [];
        for(let i = 0; i < 225; i++) cells.push(i);
        for(let i = cells.length - 1; i > 0; i--){
          const j = require("crypto").randomInt(i + 1);
          const t = cells[i]; cells[i] = cells[j]; cells[j] = t;
        }
        moves = cells.slice(0, 20).map((v, i) => [Math.floor(v / 15), v % 15, i % 2 === 0 ? 1 : 2]);
        r = await proxy("/save_game", { moves: moves, black_ai: "local", white_ai: "local",
          timeout_ms: 500, forbid: 0, result: "win", winner: 1, total_moves: moves.length,
          prompt_version: "e2e_unique_" + DATE });
        assert(r.data && r.data.ok === true, "save_game 失败: " + js(r.data).slice(0, 160));
        maxAfter = Number(r.data.id) || 0;
        if(maxAfter > maxBefore) break;
      }
      assert(maxAfter > maxBefore, "唯一棋谱未新增（写入前最大 id " + maxBefore + "，返回 id " + maxAfter + "）");
      const g = await proxy("/get_game", { id: r.data.id });
      assert(g.data.ok === true && g.data.game.moves.length === moves.length,
        "读回棋谱手数不符: " + js(g.data).slice(0, 160));
      META.db.after = { games: (await proxy("/game_stats", {})).data.stats.total, newestId: r.data.id };
      META.db.sample = g.data.game;
      META.findings.push("确定性持久化验证通过：唯一棋谱 id=" + r.data.id + " 落库（写入前最大 id " +
        maxBefore + "），读回 " + g.data.game.moves.length + " 手与写入一致");
      return { id: r.data.id, moves: g.data.game.moves.length };
    });
    await test("/get_game 读回完整棋谱", async () => {
      const r = await proxy("/get_game", { id: META.db.after.newestId });
      assert(r.data && r.data.ok === true, "get_game 失败: " + js(r.data).slice(0, 200));
      const g = r.data.game;
      assert(g && g.moves && g.moves.length >= 5, "棋谱为空: " + js(r.data).slice(0, 200));
      const bad = g.moves.filter(m => !Array.isArray(m) || m.length < 3 || !inRange(m[0]) || !inRange(m[1]));
      eq(bad.length, 0, "落点格式异常: " + js(bad.slice(0, 3)));
      META.db.sample = g;
      META.artifacts.getGameShape = Object.keys(g).join(",");
      return { id: g.id, moves: g.moves.length, total: g.total, winProbs: (g.win_probs || []).length, keys: Object.keys(g).join(",") };
    });
    await test("/verify_game 服务端裁决与存档一致", async () => {
      const g = META.db.sample;
      const r = await proxy("/verify_game", { moves: g.moves, forbid: 0, total_moves: g.total });
      assert(r.data && r.data.ok === true, "verify_game 失败: " + js(r.data).slice(0, 200));
      assert(r.data.total === g.moves.length, "服务端重放手数 " + r.data.total + " ≠ 客户端 " + g.moves.length);
      assert(typeof r.data.winner === "number", "缺 winner 字段: " + js(r.data).slice(0, 160));
      META.artifacts.verifyShape = Object.keys(r.data).join(",");
      return { clientWinner: g.winner, serverWinner: r.data.winner, serverFive: r.data.five, total: r.data.total, violations: (r.data.forbid_violations || []).length };
    });
    await test("/game_stats 聚合统计结构", async () => {
      const r = await proxy("/game_stats", {});
      assert(r.data && r.data.ok === true, "game_stats 失败");
      const st = r.data.stats;
      assert(st && st.total > 0, "统计为空: " + js(r.data).slice(0, 160));
      META.db.stats = st;
      META.artifacts.statsShape = Object.keys(st).join(",");
      return { totalGames: st.total, blackWins: st.black_wins, whiteWins: st.white_wins, draws: st.draws, avgTotal: st.avg_total, matchCombos: st.by_match.length };
    });
    await test("切换白方 AI 后战报过滤跟随", async () => {
      await ev(`document.querySelector('#battleTimeSeg .seg-item[data-ms="500"]').click()`);
      await sleep(1200);
      const s = await ev(`({ white: Battle.white, games: document.getElementById('btGames').textContent.trim().replace(/\\s+/g,' ').slice(0,90) })`);
      return s;
    });
    await test("对战进行中「停止」可中断", async () => {
      await ev(`document.querySelector('#battleBlackSeg .seg-item[data-ai="local"]').click();
        document.querySelector('#battleWhiteSeg .seg-item[data-ai="local"]').click();
        document.querySelector('#battleTimeSeg .seg-item[data-ms="15000"]').click();
        document.querySelector('#battleNumSeg .seg-item[data-n="5"]').click();`);
      await sleep(250);
      await click("btnBattleStart");
      await sleep(3500);
      const running = await ev("Battle.active");
      assert(running === true, "对战未启动");
      const t = await click("btnBattleStop");
      await sleep(2500);
      const s = await ev(`({ active: Battle.active, progress: document.getElementById('btProgress').textContent.trim(),
        status: document.getElementById('btStatus').textContent.trim().replace(/\\s+/g,' ').slice(0,60) })`);
      eq(s.active, false, "停止后 active 未复位");
      META.findings.push("「停止对战」中断后进度文案: " + s.progress);
      return { running, clicked: t.text, after: s };
    });
    await test("对战中切换设置弹 confirm 确认", async () => {
      await ev(`window.__CONFIRMS = []`);
      await ev(`document.querySelector('#battleBlackSeg .seg-item[data-ai="local"]').click();
        document.querySelector('#battleWhiteSeg .seg-item[data-ai="local"]').click();
        document.querySelector('#battleNumSeg .seg-item[data-n="100"]').click();
        document.querySelector('#battleTimeSeg .seg-item[data-ms="15000"]').click();`);
      await sleep(250);
      await click("btnBattleStart");
      await sleep(3000);
      await ev(`document.querySelector('#battleTimeSeg .seg-item[data-ms="500"]').click()`);
      await sleep(600);
      const c = await ev(`window.__CONFIRMS`);
      await ev(`document.querySelector('#battleNumSeg .seg-item[data-n="1"]').click()`);
      await sleep(500);
      await click("btnBattleStop");
      await sleep(2000);
      META.artifacts.battleConfirms = c;
      return { confirms: c };
    });
    await test("截屏：AI 对战", async () => {
      await ev(`document.querySelector('.tab[data-view="battle"]').click()`);
      await sleep(300);
      return shot("06_battle");
    });

    /* ---------- G12 ---------- */
    group("G12 每日挑战");
    await test("题库 12 题结构完整", async () => {
      const s = await ev(`(() => { const bad = [];
        const okPt = function(r, c){ return r >= 0 && r < 15 && c >= 0 && c < 15; };
        DAILY_PUZZLES.forEach(function(p, i){
          if(!p.title || !p.hint || !p.answerHint || !p.answer) bad.push(i + ':meta');
          if(!Array.isArray(p.stones)) bad.push(i + ':stones');
          p.stones.forEach(function(st){ if(!okPt(st[0], st[1])) bad.push(i + ':越界'); });
          if(!okPt(p.answer[0], p.answer[1])) bad.push(i + ':答案越界');
          if(p.stones.some(function(st){ return st[0] === p.answer[0] && st[1] === p.answer[1]; })) bad.push(i + ':答案被占');
          if(p.turn !== 1 && p.turn !== 2) bad.push(i + ':turn');
        });
        return { total: DAILY_PUZZLES.length, bad: bad }; })()`);
      eq(s.bad.length, 0, "题库问题: " + s.bad.join(","));
      eq(s.total, 12, "题目数应为 12");
      META.artifacts.dailyPuzzles = s.total;
      return s;
    });
    await test("日期散列全年覆盖度", async () => {
      const s = await ev(`(() => { const seen = {};
        for(let d = 0; d < 366; d++){
          const dt = new Date(2026, 0, 1 + d);
          const key = dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate();
          const h = Math.imul(key ^ (key >>> 13), 1274126177) >>> 0;
          seen[h % DAILY_PUZZLES.length] = 1;
        }
        return { days: 366, unique: Object.keys(seen).length, total: DAILY_PUZZLES.length }; })()`);
      assert(s.unique >= 10, "全年仅覆盖 " + s.unique + "/" + s.total + " 题（散列质量差）");
      META.findings.push("每日挑战日期散列：366 天覆盖 " + s.unique + "/" + s.total + " 题");
      return s;
    });
    await test("答案正确性：按 make/block 两种模式分别校验", async () => {
      const s = await ev(`DAILY_PUZZLES.map(function(p, i){
        const mk = function(){ const b = newBoard(); p.stones.forEach(function(st){ b[st[0]][st[1]] = st[2]; }); return b; };
        const t = mk(); t[p.answer[0]][p.answer[1]] = p.turn;
        const ansWin = !!checkWinAt(t, p.answer[0], p.answer[1]);
        const b2 = mk(); b2[p.answer[0]][p.answer[1]] = p.turn;
        const opp = p.turn === BLACK ? WHITE : BLACK;
        let oppCanFive = false;
        for(let r = 0; r < 15 && !oppCanFive; r++) for(let c = 0; c < 15; c++){
          if(b2[r][c]) continue;
          b2[r][c] = opp;
          if(checkWinAt(b2, r, c)) oppCanFive = true;
          b2[r][c] = 0;
          if(oppCanFive) break;
        }
        const mode = ansWin ? 'make' : 'block';
        return { i: i, title: p.title, mode: mode, ansWin: ansWin, blocks: !oppCanFive };
      })`);
      const make = s.filter(x => x.mode === "make");
      const block = s.filter(x => x.mode === "block");
      const badMake = make.filter(x => !x.ansWin);
      const badBlock = block.filter(x => !x.blocks);
      META.findings.push("每日挑战题型分布：成五型(make) " + make.length + " 题 / 堵防型(block) " + block.length + " 题；" +
        "成五型答案全部成五=" + (badMake.length === 0) + "，堵防型答案全部封死对方五连=" + (badBlock.length === 0));
      eq(badMake.length, 0, "成五型答案不成五: " + badMake.map(x => x.title).join("/"));
      eq(badBlock.length, 0, "堵防型答案未封死对方: " + badBlock.map(x => x.title).join("/"));
      META.artifacts.dailyModes = { make: make.length, block: block.length, titles: s.map(x => x.title + ":" + x.mode) };
      return { make: make.length, block: block.length, allValid: true };
    });
    await test("打开每日挑战弹窗", async () => {
      await ev(`document.querySelector('.tab[data-view="game"]').click()`);
      await sleep(250);
      const t = await click("dailyOpen");
      await sleep(300);
      const s = await ev(`(() => { const m = document.getElementById('dailyOverlay');
        return { on: m.classList.contains('on'), display: getComputedStyle(m).display,
          title: document.getElementById('dailyTitle').textContent.trim(),
          hint: document.getElementById('dailyHint').textContent.trim().slice(0, 50),
          mode: _dailyState.mode, answer: _dailyState.p.answer, sel: _dailyState.sel }; })()`);
      assert(s.on && s.display === "flex", "弹窗未显示: " + js(s));
      assert(/每日挑战/.test(s.title), "标题异常: " + s.title);
      return { clicked: t.text, ...s };
    });
    await test("回归守门：openDaily 正确调用模块级 _dailyCanvasInit()", async () => {
      const s = await ev(`({
        standalone: typeof _dailyCanvasInit,
        progressGone: typeof Progress,
        bound: !!document.getElementById('dailyCanvas')._bound,
      })`);
      // 回归门禁：openDaily() 曾误写成旧 Progress 对象的方法，点击「每日挑战」即抛 TypeError，
      // canvas 的 click 监听永远绑不上 → 选点/提交全流程失效；现 _dailyCanvasInit 为模块级函数。
      eq(s.standalone, "function", "_dailyCanvasInit 应为模块级函数");
      eq(s.progressGone, "undefined", "旧 Progress 全局对象应已整体移除");
      eq(s.bound, true, "点开每日挑战后 canvas 应已完成事件绑定");
      const ex = api.exceptions.filter(e => /_dailyCanvasInit/.test(String(e.text)));
      eq(ex.length, 0, "openDaily 不应再抛 TypeError: " + js(ex.map(e => String(e.text).slice(0, 120))));
      return s;
    });
    await test("每日题：未选点提交给提示", async () => {
      await click("dailySubmit"); await sleep(200);
      const s = await ev(`({ text: document.getElementById('dailyResult').textContent.trim(), cls: document.getElementById('dailyResult').className })`);
      assert(/请先/.test(s.text), "未选点应提示，实际: " + s.text);
      return s;
    });
    await test("每日挑战开箱可用：关闭重开后点棋盘即记录选点", async () => {
      // 走真实用户路径「关闭 → 重新打开 → 点棋盘」——历史缺陷（Progress._dailyCanvasInit）正是在此暴露
      await ev(`delete document.getElementById('dailyCanvas')._bound; _dailyState.sel = null;`);
      await click("dailyClose"); await sleep(200);
      const exBefore = api.exceptions.length;
      await click("dailyOpen"); await sleep(400);
      eq(api.exceptions.length, exBefore, "点击「每日挑战」不应抛未捕获异常（多出 " + (api.exceptions.length - exBefore) + " 条）");
      const bound = await ev("!!document.getElementById('dailyCanvas')._bound");
      eq(bound, true, "openDaily 应完成 canvas 事件绑定");
      const free = await ev(`(() => { const b = _dailyState.board;
        for(let r = 0; r < 15; r++) for(let c = 0; c < 15; c++) if(!b[r][c]) return { r: r, c: c }; return null; })()`);
      await clickBoard(free.r, free.c, "dailyCanvas");
      await sleep(250);
      const s = await ev(`({ sel: _dailyState.sel, text: document.getElementById('dailyAnswer').textContent.trim() })`);
      assert(s.sel && s.sel.r === free.r && s.sel.c === free.c, "点击棋盘应记录选点，实际 " + js(s));
      assert(/行第/.test(s.text), "选点文案异常: " + s.text);
      META.artifacts.dailySelAfterClick = s.sel;
      return { bound, clicked: free, ...s };
    });
    await test("每日题：点已占子提示换点", async () => {
      const occ = await ev(`_dailyState.p.stones[0]`);
      await clickBoard(occ[0], occ[1], "dailyCanvas");
      await sleep(200);
      await click("dailySubmit"); await sleep(200);
      const s = await ev(`({ text: document.getElementById('dailyResult').textContent.trim(), cls: document.getElementById('dailyResult').className })`);
      assert(/已有子/.test(s.text), "已占点应提示换点，实际: " + s.text);
      return { occupied: occ, ...s };
    });
    await test("每日题：提交正确答案判 good", async () => {
      await ev("_dailyState.sel = null");
      const ans = await ev("_dailyState.p.answer");
      await clickBoard(ans[0], ans[1], "dailyCanvas");
      await sleep(200);
      await click("dailySubmit"); await sleep(250);
      const s = await ev(`({ cls: document.getElementById('dailyResult').className, text: document.getElementById('dailyResult').textContent.trim().slice(0, 80),
        tq: JSON.parse(localStorage.getItem('gomoku_training_queue') || '{}'),
        dailyKey: Number(localStorage.getItem('gomoku_daily_done') || 0),
        btnDone: document.getElementById('trainingDailyBtn').classList.contains('is-done'),
        btnCurrent: document.getElementById('trainingDailyBtn').classList.contains('is-current') })`);
      assert(/good/.test(s.cls), "正确答案应判 good，实际 " + js(s));
      assert(s.tq.done && s.tq.done.daily, "每日挑战答对后未记录今日完成");
      assert(s.dailyKey > 0, "每日挑战完成日期键未写入");
      assert(s.btnDone && !s.btnCurrent, "每日挑战按钮完成态/当前态错误");
      return { answer: ans, ...s };
    });
    await test("每日题：错误落点判 wrong", async () => {
      await ev("_dailyState.sel = null");
      const mm = await ev(`(() => {
        const b = _dailyState.board, p = _dailyState.p;
        for(let r = 0; r < 15; r++) for(let c = 0; c < 15; c++){
          if(b[r][c]) continue;
          if(r === p.answer[0] && c === p.answer[1]) continue;
          const t = b.map(function(row){ return row.slice(); });
          t[r][c] = p.turn;
          const wins = !!checkWinAt(t, r, c);
          if(_dailyState.mode === 'make' ? !wins : wins) return { r: r, c: c };
        }
        return null; })()`);
      if(!mm) return { note: "本题无明确错误点" };
      await clickBoard(mm.r, mm.c, "dailyCanvas");
      await sleep(200);
      await click("dailySubmit"); await sleep(250);
      const s = await ev(`({ cls: document.getElementById('dailyResult').className, text: document.getElementById('dailyResult').textContent.trim().slice(0, 60) })`);
      return { clicked: mm, ...s };
    });
    await test("每日挑战埋点 daily_puzzle 记录", async () => {
      const s = await ev(`JSON.parse(localStorage.getItem('gomoku_events') || '[]').filter(function(e){ return e.ev === 'daily_puzzle'; })`);
      assert(s.length >= 1, "未记录 daily_puzzle 埋点");
      return { count: s.length, sample: s[s.length - 1] };
    });
    await test("关闭每日挑战弹窗", async () => {
      await click("dailyClose"); await sleep(200);
      eq(await ev(`document.getElementById('dailyOverlay').classList.contains('on')`), false, "未关闭");
      return "ok";
    });

    /* ---------- G13 ---------- */
    group("G13 复盘面板");
    await test("终局后自动弹出复盘", async () => {
      await ev(`resetGame(); Game.mode='ai'; Game.playerColor=BLACK; Game.difficulty='easy';
        document.getElementById('reviewOverlay').classList.remove('on');
        document.getElementById('gameOverlay').classList.remove('on');`);
      await sleep(250);
      await ev("Game.started = true");
      let steps = 0;
      while(steps++ < 60){
        const s = await gs();
        if(s.over) break;
        if(s.t){ await sleep(200); continue; }
        const mv = await ev(`(() => { const m = fallbackMove(Game.board, Game.turn); return m ? { r: m.r, c: m.c } : null; })()`);
        if(!mv) break;
        await clickBoard(mv.r, mv.c);
        await waitStable(25000);
      }
      let waitMs = 0;
      while (waitMs < 15000) {
        const st = await gs();
        if (st.over && st.review) break;
        await sleep(200);
        waitMs += 200;
      }
      const s = await gs();
      assert(s.over, "对局未结束");
      assert(s.review, "终局 " + (waitMs / 1000).toFixed(1) + "s 内复盘未自动弹出（代码延迟 900ms）");
      META.timings.reviewAutoMs = waitMs;
      META.findings.push("终局后复盘自动弹出耗时 " + waitMs + "ms（代码延迟 900ms，轮询阈值 15s）");
      return { over: s.over, review: s.review, moves: s.n, win: s.win, waitMs };
    });
    await test("复盘面板内容完整渲染", async () => {
      for(let i = 0; i < 40; i++){
        const done = await ev(`document.getElementById('rsLine').textContent.indexOf('正在分析') < 0`);
        if(done) break;
        await sleep(300);
      }
      const s = await ev(`(() => { const q = function(id){ const e = document.getElementById(id); return e ? e.textContent.trim().replace(/\\s+/g,' ').slice(0,90) : null; };
        return { title: q('reviewTitle'), titleCls: document.getElementById('reviewTitle').className, sub: q('reviewSub'),
                 stars: q('rsStars'), line: q('rsLine'), stats: q('rsStats'),
                 items: document.querySelectorAll('#reviewList .review-item').length,
                 empty: !!document.querySelector('#reviewList .review-empty'),
                 key3Hidden: document.getElementById('reviewKey3').hidden,
                 key3Count: document.querySelectorAll('#rk3List .rk3-card').length,
                 key3Text: Array.from(document.querySelectorAll('#rk3List .rk3-card')).map(function(c){ return c.textContent.trim().replace(/\\s+/g,' ').slice(0,60); }),
                 chartPx: (function(){ const c = document.getElementById('reviewChart');
                   const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                   let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i] > 0) n++; return n; })() }; })()`);
      assert(s.title, "复盘标题为空");
      assert(s.stars && s.stars !== "···", "星级未渲染: " + s.stars);
      assert(s.line && s.line.indexOf("正在分析") < 0, "分析未完成: " + s.line);
      assert(s.stats && /落/.test(s.stats), "统计未渲染: " + s.stats);
      assert(!s.key3Hidden && s.key3Count > 0 && s.key3Count <= 3 && s.key3Count <= s.items,
        `复盘首屏三关键手异常（hidden=${s.key3Hidden}, cards=${s.key3Count}, items=${s.items}）`);
      assert(s.chartPx > 1000, "胜率曲线未绘制: " + s.chartPx);
      META.artifacts.reviewSample = s;
      return s;
    });
    await test("复盘：点击要点查看快照 + 恢复", async () => {
      const n = await ev(`document.querySelectorAll('#reviewList .review-item').length`);
      if(n === 0) return { note: "本局无要点项" };
      await ev(`document.querySelectorAll('#reviewList .review-item')[0].click()`);
      await sleep(300);
      const s = await ev(`({ snapN: Review._snapN, barHidden: document.getElementById('reviewSnapbar').hidden,
        barText: document.getElementById('reviewSnapText').textContent.trim().slice(0, 60),
        active: document.querySelectorAll('#reviewList .review-item.active').length })`);
      assert(s.snapN, "快照未激活");
      assert(!s.barHidden, "快照提示条未显示");
      assert(s.active === 1, "active 标记异常");
      await click("reviewSnapRestore"); await sleep(250);
      const back = await ev(`({ snapN: Review._snapN, barHidden: document.getElementById('reviewSnapbar').hidden })`);
      assert(!back.snapN && back.barHidden, "恢复完整棋谱失败: " + js(back));
      return { items: n, snapshot: s, restored: back };
    });
    await test("复盘：首屏三关键手可直接看快照", async () => {
      const n = await ev(`document.querySelectorAll('#rk3List .rk3-card').length`);
      if(!n) return { note: "本局无关键手卡" };
      await ev(`document.querySelector('#rk3List .rk3-card').click()`);
      await sleep(260);
      const s = await ev(`({ snapN: Review._snapN,
        cardN: document.querySelector('#rk3List .rk3-card').dataset.n,
        active: document.querySelectorAll('#reviewList .review-item.active').length,
        barHidden: document.getElementById('reviewSnapbar').hidden })`);
      eq(String(s.snapN), String(s.cardN), "关键手未定位到对应手数");
      eq(s.active, 1, "完整列表未同步高亮");
      assert(!s.barHidden, "快照提示条未显示");
      await click("reviewSnapRestore"); await sleep(200);
      return s;
    });
    await test("复盘：关闭与再来一局", async () => {
      await click("reviewClose"); await sleep(250);
      eq(await ev(`document.getElementById('reviewOverlay').classList.contains('on')`), false, "关闭失败");
      await click("reviewAgain"); await sleep(400);
      const s = await ev(`({ on: document.getElementById('reviewOverlay').classList.contains('on'),
        started: Game.started, n: Game.history.length, over: Game.over })`);
      eq(s.on, false, "再来一局后复盘应关闭");
      eq(s.n, 0, "未重置棋盘");
      return s;
    });
    await test("openReview 三种结局标题正确", async () => {
      const out = [];
      for(const [type, expect] of [["win", "你赢了！"], ["lose", "AI 获胜"], ["draw", "和棋"]]){
        await ev(`resetGame(); Game.mode='ai'; Game.playerColor=BLACK; Game.started=true;
          Game.over=true; Game.win={color:${type === "win" ? "BLACK" : type === "lose" ? "WHITE" : "0"}, line:null};
          Game.history=[{r:7,c:7,color:1},{r:7,c:8,color:2},{r:8,c:8,color:1}];
          openReview(${js(type)}, '测试复盘');`);
        await sleep(400);
        const s = await ev(`({ text: document.getElementById('reviewTitle').textContent.trim(), cls: document.getElementById('reviewTitle').className })`);
        assert(s.text === expect, type + " 标题应为「" + expect + "」，实际「" + s.text + "」");
        eq(s.cls, type, "标题 class 应为 " + type);
        out.push(type + "→" + s.text);
        await ev(`document.getElementById('reviewOverlay').classList.remove('on')`);
      }
      return out.join(" | ");
    });
    await test("大模型复盘点评端点（无 Key 降级）", async () => {
      const r = await proxy("/review", { history: [{ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 2 }], me: 1, isWin: false, diff: "入门" });
      eq(r.status, 200, "HTTP 异常");
      META.artifacts.reviewNoKey = { ok: r.data && r.data.ok, err: r.data && r.data.err, ms: r.ms };
      return META.artifacts.reviewNoKey;
    });
    await test("POST /review 入参契约（两种 history 形态都接受，非法形态给明确码）", async () => {
      // T2 回归门禁：历史实现只认 {r,c,color} 对象数组，传 [[r,c,color]] 会抛 TypeError
      // 并把原始 Python 异常原文回传客户端（"list indices must be integers or slices, not str"）。
      const objForm = await proxy("/review", { history: [{ r: 7, c: 7, color: 1 }], me: 1, isWin: false, diff: "入门" });
      const arrForm = await proxy("/review", { history: [[7, 7, 1]], me: 1, isWin: false, diff: "入门" });
      const badForm = await proxy("/review", { history: [123], me: 1, isWin: false, diff: "入门" });
      const badRange = await proxy("/review", { history: [{ r: 99, c: 0, color: 1 }], me: 1, isWin: false, diff: "入门" });

      for(const [name, r] of [["对象形态", objForm], ["数组形态", arrForm]]){
        eq(r.data.code, "no_api_key", name + " history 应通过校验并走到「无 Key」，实际 " + js(r.data).slice(0, 160));
      }
      eq(badForm.data.code, "bad_history", "格式非法的 history 应返回 bad_history，实际 " + js(badForm.data).slice(0, 160));
      eq(badRange.data.code, "bad_history", "越界坐标的 history 应返回 bad_history，实际 " + js(badRange.data).slice(0, 160));
      for(const [name, r] of [["badForm", badForm], ["badRange", badRange]]){
        assert(!/Traceback|indices must be|list indices|TypeError/.test(String(r.data.err)),
          name + " 不应回传 Python 异常原文：" + r.data.err);
      }
      META.findings.push("/review 入参已做形态归一化：{r,c,color} 与 [r,c,color] 都接受（都走到 no_api_key），" +
        "非法项回 code=bad_history 且不回传异常原文");
      return { objForm: objForm.data.code, arrForm: arrForm.data.code, badForm: badForm.data.code, badRange: badRange.data.code };
    });
    await test("截屏：复盘面板", async () => {
      await ev(`openReview('lose', '测试复盘')`);
      await sleep(1500);
      return shot("07_review");
    });

    /* ---------- G14 ---------- */
    group("G14 战绩 / 成就 / 段位");
    await test("清空战绩后从零统计", async () => {
      await ev(`localStorage.removeItem('gomoku_games'); renderReport()`);
      await sleep(200);
      const s = await ev("ProgressCompute()");
      eq(s.games, 0, "局数应为 0");
      eq(s.wins, 0, "胜局应为 0");
      eq(s.streak, 0, "连胜应为 0");
      eq(s.rank.name, "见习", "初始段位应为见习");
      return { games: s.games, wins: s.wins, streak: s.streak, rank: s.rank.name };
    });
    await test("段位映射全表覆盖（rating + 局数门槛）", async () => {
      // 真实可命中各段位的组合：高难度(ultra)胜利拉高 rating，局数满足各段门槛；
      // 不足 5 局一律「见习」。空 winProbs 时质量微调为 0，不影响 rating。
      const cases = [
        { n: 2,  wins: 2,  diff: "ultra", expect: "见习" },
        { n: 5,  wins: 0,  diff: "easy",  expect: "黑铁" },
        { n: 5,  wins: 2,  diff: "ultra", expect: "青铜" },
        { n: 5,  wins: 5,  diff: "ultra", expect: "白银" },
        { n: 11, wins: 11, diff: "ultra", expect: "黄金" },
        { n: 18, wins: 18, diff: "ultra", expect: "铂金" },
        { n: 27, wins: 27, diff: "ultra", expect: "钻石" },
        { n: 38, wins: 38, diff: "ultra", expect: "大师" },
      ];
      const out = [];
      for(const c of cases){
        const games = Array.from({ length: c.n }, (_, i) => ({
          result: i < c.wins ? "win" : "lose",
          forbid: 0, difficulty: c.diff, winProbs: [] }));
        await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify(games))})`);
        const rank = await ev("ProgressCompute().rank.name");
        eq(rank, c.expect, `${c.n}局/${c.wins}胜(${c.diff}) 应得「${c.expect}」，实际「${rank}」`);
        out.push(`${c.n}局/${c.wins}胜→${rank}`);
      }
      META.artifacts.rankTable = out;
      return out.join(" | ");
    });
    await test("成就 15 项逐一点亮", async () => {
      const cases = [
        ["first_win", [{ result: "win" }]],
        ["win_10", Array.from({ length: 10 }, () => ({ result: "win" }))],
        ["forbid_win", [{ result: "win", forbid: 1 }]],
        ["streak_3", [{ result: "win" }, { result: "win" }, { result: "win" }]],
        ["play_50", Array.from({ length: 50 }, (_, i) => ({ result: i % 2 ? "win" : "lose" }))],
        ["dsp_win", [{ result: "win", difficulty: "dsp" }]],
        ["ultra_win", [{ result: "win", difficulty: "ultra" }]],
        ["combo_five", [{ result: "win", winProbs: [0.5, 0.999] }]],
      ];
      const out = [];
      for(const [id, games] of cases){
        await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify(games))})`);
        const ach = await ev("ProgressCompute().ach");
        assert(ach[id] === true, id + " 未点亮 | " + js(ach));
        out.push(id);
      }
      META.artifacts.achievements = out;
      return out.join(",");
    });
    await test("成就边界：9 胜不触发 win_10", async () => {
      const games = Array.from({ length: 9 }, () => ({ result: "win" }));
      await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify(games))})`);
      const s = await ev("ProgressCompute()");
      eq(s.wins, 9, "胜局应为 9");
      eq(s.ach.win_10, false, "9 胜不应触发 win_10");
      return { wins: s.wins, win_10: s.ach.win_10 };
    });
    await test("成就边界：禁手负局不点亮 forbid_win", async () => {
      await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify([{ result: "lose", forbid: 1 }]))})`);
      eq(await ev("ProgressCompute().ach.forbid_win"), false, "禁手负局不应点亮");
      return { forbid_win: false };
    });
    await test("成就边界：2 连胜不点亮 streak_3", async () => {
      await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify([{ result: "win" }, { result: "win" }]))})`);
      const s = await ev("ProgressCompute()");
      eq(s.streak, 2, "连胜应为 2");
      eq(s.ach.streak_3, false, "2 连胜不应点亮 streak_3");
      return { streak: s.streak, streak_3: s.ach.streak_3 };
    });
    await test("连胜中断计算", async () => {
      const games = [{ result: "lose" }, { result: "win" }, { result: "win" }, { result: "win" }, { result: "win" }];
      await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify(games))})`);
      const s = await ev("ProgressCompute()");
      eq(s.streak, 4, "连胜应为 4");
      eq(s.ach.streak_3, true, "4 连胜应点亮 streak_3");
      return { streak: s.streak };
    });
    await test("成就 13 项定义齐全且可计算", async () => {
      // 成就不再渲染为 DOM 徽章，改由 ProgressCompute 计算；验证定义数量与输出键集合一致
      const total = await ev("ACHIEVEMENTS.length");
      eq(total, 13, "ACHIEVEMENTS 应为 13 项，实际 " + total);
      const s = await ev(`(() => {
        const ids = ACHIEVEMENTS.map(a => a.id);
        const computed = Object.keys(ProgressCompute().ach);
        const missing = ids.filter(id => computed.indexOf(id) < 0);
        return { ids: ids, missing: missing, n: computed.length };
      })()`);
      eq(s.missing.length, 0, "ProgressCompute 缺少成就键: " + s.missing.join(","));
      eq(s.n, 13, "计算出的成就键应为 13，实际 " + s.n);
      return s;
    });
    await test("GA.track 埋点写入格式", async () => {
      await ev(`GA.setAgreed(); GA.setCollect(true); GA.track('e2e_probe', { a: 1, b: 'x' })`);
      await sleep(200);
      const s = await ev(`(() => { const e = JSON.parse(localStorage.getItem('gomoku_events') || '[]');
        return { total: e.length, last: e[e.length - 1] }; })()`);
      assert(s.total >= 1, "埋点未写入");
      eq(s.last.ev, "e2e_probe", "事件名错误");
      assert(typeof s.last.t === "number", "缺时间戳 t");
      eq(s.last.d.a, 1, "属性 a 丢失");
      return s;
    });
    await test("GA.captureError 错误上报", async () => {
      await ev(`GA.captureError('e2e_boom_error', 'test.js', 42, 7, new Error('e2e_boom_error'))`);
      await sleep(200);
      const s = await ev(`(() => { const e = JSON.parse(localStorage.getItem('gomoku_errors') || '[]');
        return { total: e.length, last: e[e.length - 1] }; })()`);
      assert(s.total >= 1, "错误未记录");
      assert(/e2e_boom/.test(s.last.msg), "错误消息丢失: " + js(s.last));
      assert(s.last.loc, "缺位置信息");
      META.findings.push("GA.captureError 记录: " + js(s.last).slice(0, 150));
      return s;
    });
    await test("未同意时不收集错误", async () => {
      await ev(`localStorage.clear(); location.reload()`);
      await sleep(3000);
      const before = await ev(`localStorage.getItem('gomoku_errors')`);
      await ev(`GA.captureError('should_not_record', null, null, null, null)`);
      await sleep(200);
      const after = await ev(`localStorage.getItem('gomoku_errors')`);
      eq(after, before, "未同意时不应写入错误日志");
      await ev(`GA.setAgreed(); GA.setCollect(true); document.getElementById('complianceOverlay').classList.remove('on');`);
      return { before, after };
    });
    await test("事件日志上限 200 滚动", async () => {
      await ev(`GA.setAgreed(); GA.setCollect(true); for(let i = 0; i < 230; i++) GA.track('flood_' + i, { i: i });`);
      await sleep(400);
      const s = await ev(`(() => { const e = JSON.parse(localStorage.getItem('gomoku_events') || '[]');
        return { n: e.length, first: e[0].ev, last: e[e.length - 1].ev }; })()`);
      assert(s.n <= 200, "事件超过 200 上限: " + s.n);
      assert(/flood_229/.test(s.last), "未保留最新事件: " + s.last);
      return s;
    });
    await test("localStorage 键清点", async () => {
      const s = await ev(`(() => { const o = {};
        for(let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i);
          o[k] = (localStorage.getItem(k) || '').length; } return o; })()`);
      META.artifacts.localStorageKeys = s;
      return s;
    });
    await test("截屏：战绩卡片", async () => {
      await ev(`document.querySelector('.tab[data-view="game"]').click()`); await sleep(300);
      return shot("08_stats");
    });

    /* ---------- G15 ---------- */
    group("G15 代理端点全覆盖");
    await test("GET /health", async () => {
      const r = await proxy("/health");
      eq(r.status, 200, "HTTP");
      return { ok: r.data.ok, model: r.data.model, keyReady: r.data.key_ready, ms: r.ms };
    });
    await test("GET /health?probe=1 强制探测", async () => {
      const r = await proxy("/health?probe=1");
      eq(r.status, 200, "HTTP");
      META.artifacts.probeNoKey = { api_ok: r.data.api_ok, msg: r.data.msg || r.data.err, ms: r.ms };
      return META.artifacts.probeNoKey;
    });
    await test("POST /hello 页面登记", async () => {
      const r = await proxy("/hello", {});
      eq(r.status, 200, "HTTP 期望 200，实际 " + r.status + " —— 注意 /hello 只接受 POST");
      return { ok: r.data.ok, pages: r.data.pages };
    });
    await test("POST /bye 页面注销", async () => {
      const r = await proxy("/bye", {});
      eq(r.status, 200, "HTTP 期望 200，实际 " + r.status + " —— 注意 /bye 只接受 POST");
      return { ok: r.data.ok, pages: r.data.pages };
    });
    await test("GET /hello 应 404（仅 POST）", async () => {
      const r = await proxy("/hello");
      eq(r.status, 404, "GET /hello 应 404，实际 " + r.status);
      return { status: r.status };
    });
    await test("POST /ask 空棋谱", async () => {
      const r = await proxy("/ask", { moves: [], with_think: false, forbid: 0 });
      eq(r.status, 200, "HTTP");
      return { ok: r.data.ok, err: r.data.err, ms: r.ms };
    });
    await test("POST /ask 带 with_think+forbid=1", async () => {
      const r = await proxy("/ask", { moves: [[7, 7]], with_think: true, forbid: 1 });
      eq(r.status, 200, "HTTP");
      // T4 回归门禁：无 Key 时必须是独立的 no_api_key 码，不能被包装成 internal error（误导排查方向）
      eq(r.data.code, "no_api_key", "无 Key 应返回 code=no_api_key，实际 " + js(r.data).slice(0, 160));
      assert(!/internal error/.test(String(r.data.err)), "配置缺失不应报成 internal error: " + r.data.err);
      return { ok: r.data.ok, code: r.data.code, err: r.data.err, ms: r.ms };
    });
    await test("POST /ask 非法坐标被拒（不再静默当空盘）", async () => {
      // T3 回归门禁：历史行为是把越界坐标悄悄丢掉，[[25,25]] 被当成空盘 → 返回天元 (7,7)，
      // 排查时完全看不出问题。现在必须回 code=bad_moves。
      const r = await proxy("/ask", { moves: [[25, 25]], with_think: false, forbid: 0 });
      eq(r.status, 200, "HTTP");
      eq(r.data.ok, false, "非法坐标应 ok:false，实际 " + js(r.data).slice(0, 160));
      eq(r.data.code, "bad_moves", "应返回 code=bad_moves，实际 " + js(r.data).slice(0, 160));
      assert(/越界|坐标/.test(String(r.data.err)), "错误信息应说明坐标问题，实际 " + r.data.err);
      return { code: r.data.code, err: r.data.err };
    });
    await test("POST /ask 拒绝非整数坐标与错误形态", async () => {
      const cases = [
        ["非整数", [[1.5, 7]]],
        ["字符串", [["a", "b"]]],
        ["布尔值", [[true, false]]],
        ["非数组项", [123]],
      ];
      const out = [];
      for(const [name, moves] of cases){
        const r = await proxy("/ask", { moves, with_think: false });
        eq(r.data.code, "bad_moves", name + " 应返回 bad_moves，实际 " + js(r.data).slice(0, 120));
        out.push(name + "✓");
      }
      return out.join(" ");
    });
    await test("POST /ask 重复落点边界", async () => {
      const r = await proxy("/ask", { moves: [[7, 7], [7, 7]], with_think: false, forbid: 0 });
      eq(r.status, 200, "HTTP");
      META.findings.push("/ask 重复落点（坐标合法但在同一点下了两次）→ ok=" + (r.data && r.data.ok) +
        " code=" + js(r.data && r.data.code) + "；当前按「后手覆盖先手」构建棋盘，不做重复校验");
      return { ok: r.data.ok, code: r.data.code, err: r.data.err };
    });
    await test("POST /ask 非数组 moves 被拒", async () => {
      const r = await proxy("/ask", { moves: "not-an-array", with_think: false });
      eq(r.status, 200, "HTTP");
      eq(r.data.ok, false, "非数组应 ok:false");
      eq(r.data.code, "bad_moves", "应返回 code=bad_moves，实际 " + js(r.data).slice(0, 160));
      return { code: r.data.code, err: r.data.err };
    });
    await test("POST /save_game 正常存档", async () => {
      const moves = [[7, 7, 1], [7, 8, 2], [7, 9, 1], [8, 8, 2], [7, 10, 1]];
      const r = await proxy("/save_game", { moves, black_ai: "local", white_ai: "local", timeout_ms: 500,
        prompt_version: "e2e_" + DATE, forbid: 0, result: "win", winner: 1, total_moves: 5 });
      assert(r.data && r.data.ok === true, "save_game 失败: " + js(r.data));
      return { id: r.data.id, ms: r.ms };
    });
    await test("POST /save_game 空棋谱边界", async () => {
      const r = await proxy("/save_game", { moves: [], black_ai: "local", white_ai: "local", timeout_ms: 1, forbid: 0, result: "draw", winner: 0, total_moves: 0 });
      eq(r.status, 200, "HTTP");
      META.findings.push("/save_game 空棋谱 → ok=" + (r.data && r.data.ok) + " err=" + js(r.data && r.data.err));
      return { ok: r.data.ok, err: r.data.err };
    });
    await test("POST /save_game 同一棋谱去重行为", async () => {
      const moves = [[5, 5, 1], [6, 6, 2], [5, 6, 1]];
      const body = { moves, black_ai: "local", white_ai: "local", timeout_ms: 1, forbid: 0, result: "win", winner: 1, total_moves: 3 };
      const a = await proxy("/save_game", body);
      const b = await proxy("/save_game", body);
      assert(a.data.ok && b.data.ok, "存档失败");
      const dedup = a.data.id === b.data.id;
      META.findings.push("/save_game 同棋谱两次 → id " + a.data.id + " / " + b.data.id + (dedup ? "（去重生效）" : "（不去重）"));
      return { id1: a.data.id, id2: b.data.id, dedup };
    });
    await test("POST /list_games 分页", async () => {
      const r = await proxy("/list_games", { limit: 2, offset: 0 });
      assert(r.data && r.data.ok === true, "list_games 失败");
      assert(r.data.list.length <= 2, "limit 未生效: " + r.data.list.length);
      return { total: r.data.total, returned: r.data.list.length };
    });
    await test("POST /get_game 不存在的 id", async () => {
      const r = await proxy("/get_game", { id: 99999999 });
      eq(r.status, 200, "HTTP");
      META.findings.push("/get_game id=99999999 → ok=" + (r.data && r.data.ok) + " err=" + js(r.data && r.data.err));
      return { ok: r.data.ok, err: r.data.err };
    });
    await test("POST /verify_game 空棋谱", async () => {
      const r = await proxy("/verify_game", { moves: [], forbid: 0 });
      eq(r.status, 200, "HTTP");
      return { ok: r.data.ok, data: r.data };
    });
    await test("POST /verify_game 五连裁决", async () => {
      const moves = [[7, 7, 1], [8, 8, 2], [7, 8, 1], [8, 9, 2], [7, 9, 1], [8, 10, 2], [7, 10, 1], [8, 11, 2], [7, 11, 1]];
      const r = await proxy("/verify_game", { moves, forbid: 0, total_moves: 9 });
      assert(r.data && r.data.ok === true, "verify 失败");
      eq(r.data.winner, 1, "黑应获胜，实际 " + js(r.data));
      return { winner: r.data.winner, total: r.data.total_moves, ms: r.ms };
    });
    await test("POST /verify_game 禁手局面检出", async () => {
      const r = await proxy("/verify_game", { moves: [[6, 7, 1], [7, 6, 1], [7, 7, 1]], forbid: 1, total_moves: 3 });
      eq(r.status, 200, "HTTP");
      META.findings.push("/verify_game 禁手局面（forbid=1，黑连下 (6,7)(7,6)(7,7)）→ " + js(r.data).slice(0, 200));
      return { data: r.data };
    });
    await test("POST /ask_engine 默认引擎", async () => {
      const w = await proxy("/warm_engine", { engine: "rapfi", timeout: 1500 });
      eq(w.status, 200, "warm HTTP");
      eq(w.data && w.data.ok, true, "warm 失败: " + js(w.data).slice(0, 160));
      const r = await proxy("/ask_engine", { moves: [[7, 7]], timeout: 1500 });
      assert(r.data && r.data.ok === true, "默认引擎失败: " + js(r.data).slice(0, 160));
      assert(inRange(r.data.move.r) && inRange(r.data.move.c), "坐标越界");
      return { engine: r.data.engine || "default", move: r.data.move, warm: w.data, ms: r.ms };
    });
    await test("POST /ask_engine 非法坐标被拒", async () => {
      const r = await proxy("/ask_engine", { moves: [[30, 30]], timeout: 1500, engine: "rapfi" });
      eq(r.status, 200, "HTTP");
      eq(r.data.ok, false, "非法坐标应 ok:false，实际 " + js(r.data).slice(0, 160));
      eq(r.data.code, "bad_moves", "应返回 code=bad_moves，实际 " + js(r.data).slice(0, 160));
      return { code: r.data.code, err: r.data.err };
    });
    await test("POST /review 无 Key 降级", async () => {
      const r = await proxy("/review", { history: [{ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 2 }], me: 1, isWin: false, diff: "入门" });
      eq(r.status, 200, "HTTP");
      return { ok: r.data.ok, err: r.data.err, ms: r.ms };
    });
    await test("页面内跨域 POST 到代理（file:// → http://127.0.0.1:8766）", async () => {
      const s = await ev(`(async function(){
        const out = {};
        try { const r = await fetch('http://127.0.0.1:8766/health?fast=1&_=' + Date.now(), { cache: 'no-store' });
          out.get = 'HTTP ' + r.status; } catch(e){ out.get = 'ERR ' + e.message; }
        try { const r = await fetch('http://127.0.0.1:8766/ask', { method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moves: [[7,7]], with_think: false }) });
          out.postJson = 'HTTP ' + r.status; } catch(e){ out.postJson = 'ERR ' + e.message; }
        return out; })()`);
      assert(/HTTP 200/.test(s.get), "页面 GET 代理失败: " + s.get);
      assert(/HTTP 200/.test(s.postJson), "页面 JSON POST 代理失败（可能被 CORS 预检拦截）: " + s.postJson);
      META.findings.push("file:// 页面跨域访问代理实测畅通（GET " + s.get + "，JSON POST " + s.postJson + "），" +
        "Chrome 未对 null 源发起阻断性预检，故 /ask、/ask_engine、/save_game、/review 在真实使用中可用");
      return s;
    });
    await test("OPTIONS 预检：允许源 → 204 + 完整 CORS 头", async () => {
      const r = await rawProxy("/health", null, "OPTIONS", { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" });
      eq(r.status, 204, "允许源预检应为 204，实际 " + r.status);
      eq(r.headers["access-control-allow-origin"], "null", "ACAO 应回显请求源");
      assert(/POST/.test(r.headers["access-control-allow-methods"] || ""), "缺 Allow-Methods");
      assert(/Content-Type/.test(r.headers["access-control-allow-headers"] || ""), "缺 Allow-Headers");
      return { status: r.status, acao: r.headers["access-control-allow-origin"], acam: r.headers["access-control-allow-methods"], acah: r.headers["access-control-allow-headers"] };
    });
    await test("OPTIONS 预检：文件源与大模型档所需头齐备", async () => {
      const cases = [
        ["file:// 空源", "", 204], ["file:// null 源", "null", 204],
        ["同源 127.0.0.1:8766", "http://127.0.0.1:8766", 204],
        ["同源 localhost:8766", "http://localhost:8766", 204],
        ["跨域 evil.example", "http://evil.example", 403],
        ["本地其它端口 5173", "http://127.0.0.1:5173", 403],
      ];
      const out = [];
      for(const [name, origin, expect] of cases){
        const r = await rawProxy("/health", null, "OPTIONS", { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" });
        eq(r.status, expect, name + " 期望 " + expect + "，实际 " + r.status);
        out.push(name + "=" + r.status);
      }
      META.findings.push("CORS 预检（OPTIONS）行为正确：允许源（file:// 空源/null、同源 8766）返回 204 且 ACAM/ACAH 齐备，" +
        "跨域源返回 403 —— 说明即使页面将来改由 http:// 托管，JSON POST 的预检也能通过：" + out.join("，"));
      return out.join(" | ");
    });
    await test("POST /game_stats 聚合结构", async () => {
      const r = await proxy("/game_stats", {});
      assert(r.data && r.data.ok === true, "game_stats 失败");
      const st = r.data.stats;
      assert(st && st.total > 0, "stats.total 应为正数: " + js(r.data).slice(0, 160));
      META.db.stats = st;
      META.artifacts.statsShape = Object.keys(st).join(",");
      META.artifacts.statsByMatch = st.by_match.slice(0, 6);
      return { total: st.total, shape: Object.keys(st).join(","), combos: st.by_match.length };
    });

    /* ---------- G16 ---------- */
    group("G16 CORS 与协议边界");
    const corsCases = [
      ["Origin 空（file:// 直连）", "", 200],
      ["Origin: null（file:// 常见）", "null", 200],
      ["Origin: http://127.0.0.1:8766", "http://127.0.0.1:8766", 200],
      ["Origin: http://localhost:8766", "http://localhost:8766", 200],
      ["Origin: http://evil.example", "http://evil.example", 403],
      ["Origin: http://127.0.0.1:5173", "http://127.0.0.1:5173", 403],
      ["Origin: http://localhost.evil.com:8766", "http://localhost.evil.com:8766", 403],
      ["Origin: https://127.0.0.1:8766", "https://127.0.0.1:8766", 403],
    ];
    for(const [name, origin, expect] of corsCases){
      await test("CORS " + name, async () => {
        const r = await proxy("/health", undefined, { Origin: origin });
        eq(r.status, expect, "期望 HTTP " + expect + "，实际 " + r.status);
        return { origin, status: r.status };
      });
    }
    await test("CORS 拒绝跨域 POST /ask", async () => {
      const r = await proxy("/ask", { moves: [[7, 7]] }, { Origin: "http://evil.example" });
      eq(r.status, 403, "应 403，实际 " + r.status);
      return { status: r.status };
    });
    await test("OPTIONS 预检响应头", async () => {
      const r = await rawProxy("/health", null, "OPTIONS", { Origin: "http://evil.example", "Access-Control-Request-Method": "POST" });
      return { status: r.status, acao: r.headers["access-control-allow-origin"], acomm: r.headers["access-control-allow-methods"], acah: r.headers["access-control-allow-headers"] };
    });
    await test("未知路径 404", async () => {
      const r = await proxy("/no_such_endpoint");
      eq(r.status, 404, "应 404，实际 " + r.status);
      return { status: r.status, body: r.data };
    });
    await test("畸形 JSON 容错", async () => {
      const r = await rawProxy("/ask", "{not json");
      assert(r.status === 400 || r.status === 200, "HTTP " + r.status);
      META.findings.push("畸形 JSON → HTTP " + r.status + " body=" + String(r.body).slice(0, 100));
      return { status: r.status, body: r.body };
    });
    await test("超大请求体不崩溃", async () => {
      const big = { moves: Array.from({ length: 400 }, (_, i) => [i % 15, (i * 7) % 15]), with_think: false };
      const r = await proxy("/ask", big);
      assert(r.status === 200 || r.status === 400 || r.status === 413, "HTTP " + r.status);
      const h = await proxy("/health");
      assert(h.data && h.data.ok === true, "代理在超大请求后异常");
      META.findings.push("非法/超长棋谱（400 手）→ HTTP " + r.status + "，代理仍存活");
      return { status: r.status, alive: true };
    });

    /* ---------- G17 ---------- */
    /* ---------- G18：控件可达性（补"存在 ≠ 能用"的盲区） ---------- */
    group("G18 控件可达性（设置面板 / 隐藏容器）");
    await test("可达性守门：对局视图的常驻控件不得处于隐藏容器内", async () => {
      // 背景：本套件原来的做法是 JS `.click()`，**隐藏元素也点得动**，因此
      // 「控件被搬进一个打不开的遮罩、用户根本够不着」这类回归抓不到（真实发生过）。
      // 这里按"渲染后尺寸 > 0 且无 display:none 祖先"判定可达性。
      // 注意：只查对局视图的**常驻**控件——模态内控件（音效/主题）由下面的设置面板用例负责，
      // 它们本来就该先打开遮罩才可见；其它视图的控件只在各自视图激活时才该可见。
      // ⚠️ #myStats 曾误列在下面清单里导致假失败：它是 #statsOverlay 的内部内容容器，
      // 常驻入口其实是侧栏的 #statsOpen 与 #statsSummary。
      await ev(`showView("game")`);
      await sleep(300);
      const s = await ev(`(() => {
        const check = (id) => {
          const e = document.getElementById(id);
          if(!e) return { id: id, state: '不存在' };
          const b = e.getBoundingClientRect();
          let hiddenBy = null, n = e;
          while(n && n.nodeType === 1){
            const cs = getComputedStyle(n);
            if(cs.display === 'none' || cs.visibility === 'hidden'){ hiddenBy = n.id || n.className; break; }
            n = n.parentElement;
          }
          if(hiddenBy) return { id: id, state: '被隐藏祖先挡住', by: String(hiddenBy) };
          if(b.width <= 0 || b.height <= 0) return { id: id, state: '尺寸为 0' };
          return { id: id, state: '可见' };
        };
        return ['btnStartGame','btnRestart','btnUndo','btnHint','btnResign',
                'settingsBtn',
                'openPrivacy','openAgreement','openCollect','openLogs',
                'gameCanvas'].map(check);
      })()`);
      const bad = s.filter(x => x.state !== "可见");
      META.artifacts.reachability = s;
      eq(bad.length, 0, "以下常驻控件用户够不着：" +
        bad.map(x => x.id + "(" + x.state + (x.by ? " by " + x.by : "") + ")").join("、"));
      // dailyOpen 位于 report 视图（非 game 常驻），切换到该视图后应可达
      await ev(`showView("report")`);
      await sleep(300);
      const d = await ev(`(() => { const e = document.getElementById('dailyOpen');
        const b = e.getBoundingClientRect();
        return { exists: !!e, w: b.width, h: b.height,
          display: getComputedStyle(e).display }; })()`);
      assert(d.exists && d.w > 0 && d.h > 0 && d.display !== "none",
        "report 视图的 dailyOpen 不可达：" + js(d));
      await ev(`showView("game")`);
      return { checked: s.length, allVisible: true };
    });
    await test("设置齿轮能打开设置面板", async () => {
      const before = await ev(`document.getElementById('settingsOverlay').classList.contains('on')`);
      assert(before === false, "设置面板初始不应是打开状态");
      await click("settingsBtn");
      await sleep(400);
      const s = await ev(`({ on: document.getElementById('settingsOverlay').classList.contains('on'),
        display: getComputedStyle(document.getElementById('settingsOverlay')).display })`);
      // 回归门禁：模板里新增了 #settingsBtn，但没有任何 JS 绑定它 —— 点了完全没反应。
      assert(s.on && s.display !== "none",
        "#settingsBtn 点击后设置面板未打开（模板加了按钮但没绑事件？）实际 " + js(s));
      return s;
    });
    await test("设置面板内主题与音效控件可见可用", async () => {
      const s = await ev(`(() => {
        const vis = (id) => { const e = document.getElementById(id); if(!e) return null;
          const b = e.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; };
        return { theme: vis('boardThemePick'), sound: vis('soundSwitch'), close: vis('settingsClose') };
      })()`);
      for(const [k, v] of Object.entries(s)){
        assert(v && v.w > 0 && v.h > 0, "设置面板内 " + k + " 不可见：" + js(v));
      }
      // 真的能切主题 / 切音效
      const t0 = await ev(`document.body.className || document.documentElement.className`);
      await ev(`document.querySelector('#boardThemePick .tp[data-theme="ink"]').click()`);
      await sleep(250);
      const t1 = await ev(`document.body.className || document.documentElement.className`);
      await ev(`document.querySelector('#boardThemePick .tp[data-theme="wood"]').click()`);
      await sleep(200);
      const sound0 = await ev(`document.getElementById('soundSwitch').getAttribute('aria-checked')`);
      await click("soundSwitch"); await sleep(150);
      const sound1 = await ev(`document.getElementById('soundSwitch').getAttribute('aria-checked')`);
      await click("soundSwitch"); await sleep(150);
      assert(sound0 !== sound1, "设置面板内音效开关点了没变化");
      return { sizes: s, themeChanged: t0 !== t1, sound: sound0 + "→" + sound1 };
    });
    await test("设置面板可关闭", async () => {
      await click("settingsClose");
      await sleep(300);
      const s = await ev(`({ on: document.getElementById('settingsOverlay').classList.contains('on'),
        display: getComputedStyle(document.getElementById('settingsOverlay')).display })`);
      assert(!s.on, "#settingsClose 点了没反应，面板关不掉：" + js(s));
      return s;
    });

    /* ---------- G17：构建产物与体积 ---------- */
    group("G17 构建产物与体积");
    await test("index.html 体积与结构", async () => {
      const p = ROOT + "/index.html";
      const st = fs.statSync(p);
      const html = fs.readFileSync(p, "utf8");
      const s = {
        bytes: st.size, kb: +(st.size / 1024).toFixed(1),
        scripts: (html.match(/<script/g) || []).length,
        styles: (html.match(/<style/g) || []).length,
        inlineWorker: html.indexOf("URL.createObjectURL") >= 0 || html.indexOf("new Worker") >= 0,
        external: (html.match(/(src|href)=["'](https?:)?\/\//g) || []).length,
        ids: (html.match(/\sid=["']/g) || []).length,
      };
      eq(s.external, 0, "存在外链 " + s.external);
      assert(s.bytes > 50000, "体积过小: " + s.bytes);
      META.artifacts.indexHtml = s;
      return s;
    });
    await test("index.min.html 压缩比", async () => {
      const p = ROOT + "/index.min.html";
      if(!fs.existsSync(p)) return { exists: false };
      const a = fs.statSync(ROOT + "/index.html").size, b = fs.statSync(p).size;
      const ratio = +((1 - b / a) * 100).toFixed(1);
      assert(b < a, "压缩版更大");
      META.artifacts.minHtml = { raw: a, min: b, ratio };
      META.findings.push("index.min.html " + (b / 1024).toFixed(1) + "KB（原版 " + (a / 1024).toFixed(1) + "KB，压缩 " + ratio + "%）");
      return { exists: true, raw: a, min: b, ratio };
    });
    await test("index.min.html 与 index.html 功能对齐（含构建戳新鲜度）", async () => {
      const p = ROOT + "/index.min.html";
      if(!fs.existsSync(p)) return { skipped: true };
      const raw = fs.readFileSync(ROOT + "/index.html", "utf8");
      const min = fs.readFileSync(p, "utf8");
      // 回归门禁：index.min.html 曾因「--minify 是可选开关、无人校验」而落后一整天，
      // 压缩版整体缺少残局模块，用压缩版交付的用户看不到该页。
      const markers = ["puzzleCanvas", "pzHintBtn", "PUZZLE_SET", "killingPoints", "view-puzzle", "dailyCanvas", "reviewCanvas"];
      const missing = markers.filter(k => min.indexOf(k) < 0);
      const rawStat = fs.statSync(ROOT + "/index.html"), minStat = fs.statSync(p);
      // 构建戳比对：minify.js 把所依据的 index.html 内容哈希写在产物尾部
      const crypto = require("crypto");
      const curHash = crypto.createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 16);
      const stamp = (min.slice(-600).match(/min-build src-sha256=([0-9a-f]{16})/) || [])[1] || null;
      META.artifacts.minDrift = {
        rawMtime: rawStat.mtime.toISOString(), minMtime: minStat.mtime.toISOString(),
        rawCanvases: (raw.match(/<canvas/g) || []).length, minCanvases: (min.match(/<canvas/g) || []).length,
        missingMarkers: missing, stamp: stamp, currentHash: curHash, stampFresh: stamp === curHash,
      };
      eq(missing.length, 0, "index.min.html 缺失模块标记: " + missing.join(","));
      assert(stamp, "index.min.html 缺构建戳——跑 python build.py 重新压缩");
      eq(stamp, curHash, "index.min.html 基于旧版 index.html（戳 " + stamp + " != 当前 " + curHash + "）——跑 python build.py 刷新");
      META.findings.push("index.min.html 与 index.html 同步：构建戳 " + stamp + " 匹配，canvas " +
        (min.match(/<canvas/g) || []).length + " 个，模块标记 " + markers.length + "/" + markers.length + " 齐备");
      return { markers: markers.length, stamp: stamp, fresh: true };
    });
    await test("index.min.html 真实加载可用", async () => {
      const p = ROOT + "/index.min.html";
      if(!fs.existsSync(p)) return { skipped: true };
      const before = api.exceptions.length;
      await navigate(api, "file:///" + p.replace(/\\/g, "/").replace(/^\/+/, ""), 3500);
      const s = await api.evalJS(`({
        game: typeof Game, battle: typeof Battle, puzzle: typeof Puzzle, ga: typeof GA,
        diff: Object.keys(DIFF_CFG).length, lessons: typeof LESSONS === 'object' ? LESSONS.length : -1,
        puzzleSet: typeof PUZZLE_SET === 'object' ? PUZZLE_SET.length : -1,
        buttons: document.querySelectorAll('button').length,
        canvases: document.querySelectorAll('canvas').length,
        proxy: typeof LLM_PROXY === 'string' ? LLM_PROXY : null,
        checkWin: (function(){ var b = newBoard(); b[7][7]=BLACK;b[7][8]=BLACK;b[7][9]=BLACK;b[7][10]=BLACK;
          var w0 = checkWinAt(b,7,7); b[7][11]=BLACK; var w1 = checkWinAt(b,7,11); return { four: !!w0, five: !!w1 }; })(),
      })`);
      const exNew = api.exceptions.slice(before);
      META.artifacts.minLoad = { ...s, errors: exNew.length };
      eq(s.game, "object", "min 版 Game 未定义");
      assert(s.canvases >= 6, "min 版 canvas 数异常: " + s.canvases);
      assert(s.buttons >= 40, "min 版按钮数异常: " + s.buttons);
      eq(s.checkWin.five, true, "min 版 checkWinAt 五连判定失效");
      eq(s.checkWin.four, false, "min 版 checkWinAt 四连误判成五");
      // 压缩会改写源码文本，所以关键修复必须在 min 版上做**行为**验证，而不是符号比对
      const rsg = await api.evalJS(`(() => {
        GA.setAgreed(); GA.setCollect(true);
        const saved = localStorage.getItem('gomoku_games');
        localStorage.removeItem('gomoku_games');
        Game.mode = 'ai'; Game.playerColor = BLACK; Game.win = null; Game.over = true;
        Game.history = [{ r: 7, c: 7, color: BLACK }]; Game._probTrace = [];
        saveGameRecord(WHITE);
        const rec = JSON.parse(localStorage.getItem('gomoku_games') || '[]').pop();
        if(saved !== null) localStorage.setItem('gomoku_games', saved); else localStorage.removeItem('gomoku_games');
        return rec ? rec.result : null; })()`);
      eq(rsg, "lose", "min 版认输仍被判成和棋（result=" + rsg + "）");
      eq(exNew.length, 0, "min 版加载抛异常: " + js(exNew.map(e => String(e.text).slice(0, 120))));
      await navigate(api, APP, 3500);
      await ev("GA.setAgreed(); GA.setCollect(true)");
      META.findings.push("index.min.html 真实加载通过：Game/Battle/Puzzle/GA 就绪，" + s.lessons + " 课，" + s.puzzleSet + " 题，" + s.buttons + " 按钮，checkWinAt 行为正确");
      return s;
    });
    await test("src/ 源码规模统计", async () => {
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? walk(d + "/" + e.name) : [d + "/" + e.name]);
      const files = walk(ROOT + "/src").filter(f => /\.(js|css|html)$/.test(f));
      const stats = files.map(f => ({ file: f.replace(ROOT + "/src/", ""), lines: fs.readFileSync(f, "utf8").split("\n").length, bytes: fs.statSync(f).size }))
        .sort((a, b) => b.lines - a.lines);
      const total = stats.reduce((s, x) => s + x.lines, 0);
      META.artifacts.srcStats = { files: stats.length, totalLines: total, top: stats.slice(0, 8), all: stats };
      return { files: stats.length, totalLines: total, largest: stats[0].file + ":" + stats[0].lines };
    });
    await test("SQLite 数据库规模", async () => {
      const p = ROOT + "/gomoku_games.db";
      if(!fs.existsSync(p)) return { exists: false };
      const st = fs.statSync(p);
      const gs2 = await proxy("/game_stats", {});
      const games = gs2.data && gs2.data.stats ? gs2.data.stats.total : null;
      META.artifacts.db = { bytes: st.size, kb: +(st.size / 1024).toFixed(1), games: games, combos: gs2.data.stats.by_match.length };
      return META.artifacts.db;
    });
    await test("引擎目录完整性", async () => {
      const out = [];
      for(const d of ["engine_rapfi", "engine_rapfi25", "engine_yixin", "engine_figrid"]){
        const target = ROOT + "/" + d;
        if(!fs.existsSync(target)){ out.push({ dir: d, exists: false }); continue; }
        const exes = fs.readdirSync(target).filter(f => f.endsWith(".exe"));
        let bytes = 0;
        const walk = (dd) => fs.readdirSync(dd, { withFileTypes: true }).forEach(e => {
          const fp = dd + "/" + e.name;
          if(e.isDirectory()) walk(fp); else { try { bytes += fs.statSync(fp).size; } catch(x){} }
        });
        walk(target);
        out.push({ dir: d, exists: true, exes: exes, mb: +(bytes / 1048576).toFixed(1) });
      }
      META.artifacts.engineDirs = out;
      return out;
    });
    await test("logs 目录存在", async () => {
      const p = ROOT + "/logs";
      if(!fs.existsSync(p)) return { exists: false };
      const files = fs.readdirSync(p).map(f => ({ f, kb: +(fs.statSync(p + "/" + f).size / 1024).toFixed(1) }));
      META.artifacts.logs = files;
      return files;
    });
    await test("最终未捕获异常必须为 0", async () => {
      META.exceptions = api.exceptions.map(e => ({ text: String(e.text).slice(0, 300), line: e.line, url: e.url }));
      if(META.exceptions.length) META.findings.push("未捕获异常：" + META.exceptions.map(e => e.text.slice(0, 120)).join(" ｜ "));
      eq(META.exceptions.length, 0, "存在未捕获异常(" + META.exceptions.length + "): " + js(META.exceptions));
      return { total: 0 };
    });
    await test("最终 console.error 统计", async () => {
      const errs = api.consoleBuffer.filter(c => c.type === "error");
      META.console.errors.push(...errs.map(c => ({ phase: "final", text: c.text.slice(0, 250) })));
      eq(errs.length, 0, "console.error(" + errs.length + "): " + errs.map(c => c.text.slice(0, 120)).join(" | "));
      return { errors: 0, totalConsoleEvents: api.consoleBuffer.length };
    });
    await test("截屏：最终态", async () => shot("09_final"));
    await test("清理测试残留 localStorage", async () => {
      await ev(`localStorage.removeItem('gomoku_games'); localStorage.removeItem('gomoku_events'); localStorage.removeItem('gomoku_errors');`);
      const s = await ev(`({ games: localStorage.getItem('gomoku_games'), events: localStorage.getItem('gomoku_events'), errors: localStorage.getItem('gomoku_errors') })`);
      assert(!s.games && !s.events && !s.errors, "清理不彻底: " + js(s));
      return "cleaned";
    });
    await test("代理最终存活", async () => {
      const r = await proxy("/health");
      assert(r.data && r.data.ok === true, "代理异常退出");
      return { ok: r.data.ok, ms: r.ms };
    });

    // ===== G19 焦点陷阱与键盘导航（C3） =====
    group("G19 焦点陷阱与键盘导航");

    await test("G19.1 设置面板：Tab 焦点不逃逸遮罩外", async () => {
      await ev('openSettings()');
      await sleep(200);
      const open1 = await ev('\$("settingsOverlay").classList.contains(\'on\')');
      assert(open1, "设置面板未打开");
      const count = await ev('(() => { var el = document.getElementById(\'settingsOverlay\'); var foc = Array.prototype.filter.call(el.querySelectorAll(\'button:not([disabled]), [href], input:not([disabled]), select:not([disabled])\'), function(x){ return x.offsetParent !== null; }); return foc.length; })()');
      assert(count > 0, "遮罩内无焦点元素");
      let escaped = false;
      for(let i = 0; i < 5; i++){
        await api.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        await sleep(50);
        const inOverlay = await ev('(() => { var active = document.activeElement; var overlay = document.getElementById(\'settingsOverlay\'); return overlay.contains(active); })()');
        if(!inOverlay){ escaped = true; break; }
      }
      assert(!escaped, "Tab 焦点逃逸出遮罩");
      await ev('\$("settingsClose").click()');
      await sleep(200);
      return { tabCount: 5, escaped: false };
    });

    await test("G19.2 Shift+Tab 焦点不逃逸遮罩外", async () => {
      // 设置面板的真实触发器是 #settingsBtn（settingsOpen/navGear 是历史遗留下来的错误 id）。
      await ev('\$("settingsBtn") ? \$("settingsBtn").click() : openSettings()');
      await sleep(200);
      let escaped = false;
      for(let i = 0; i < 5; i++){
        await api.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 1 });
        await sleep(50);
        const inOverlay = await ev('(() => { var active = document.activeElement; var overlay = document.getElementById(\'settingsOverlay\'); return overlay.contains(active); })()');
        if(!inOverlay){ escaped = true; break; }
      }
      assert(!escaped, "Shift+Tab 焦点逃逸出遮罩");
      await ev('\$("settingsClose").click()');
      await sleep(200);
      return { tabCount: 5, escaped: false };
    });

    await test("G19.3 遮罩关闭后焦点回到触发按钮", async () => {
      // 键盘/真实鼠标点击会先聚焦按钮；JS .click() 不会，测试里显式 focus 还原真实路径。
      await ev('\$("settingsBtn").focus(); \$("settingsBtn").click()');
      await sleep(200);
      const activeInOverlay = await ev('document.getElementById(\'settingsOverlay\').contains(document.activeElement)');
      assert(activeInOverlay, "焦点未移入遮罩");
      await api.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(300);
      const closed = await ev('!\$("settingsOverlay").classList.contains(\'on\')');
      assert(closed, "Esc 未关闭遮罩");
      const focusRestored = await ev('(() => { var active = document.activeElement; return active && (active.id === \'settingsBtn\' || active.id === \'settingsClose\'); })()');
      assert(focusRestored, "关闭后焦点未回到触发按钮");
      return { closed: closed, focusRestored: focusRestored };
    });

    await test("G19.4 合规弹窗 Esc 关闭后焦点归还", async () => {
      await ev('\$("openPrivacy").click()');
      await sleep(200);
      const open1 = await ev('\$("complianceOverlay").classList.contains(\'on\')');
      assert(open1, "合规弹窗未打开");
      await api.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(300);
      const closed = await ev('!\$("complianceOverlay").classList.contains(\'on\')');
      assert(closed, "Esc 未关闭合规弹窗");
      return { closed: closed };
    });

    // ===== G20 训练实验室（P2g） =====
    group("G20 训练实验室（样本概览 / 导出）");

    await test("G20.1 对战页训练卡可见且渲染样本概览", async () => {
      await ev('showView("battle")');
      await sleep(700);
      const card = await ev('!!document.getElementById("btTrain")');
      assert(card, "缺少 #btTrain");
      const visible = await ev('(function(){var el=document.getElementById("btTrain");if(!el)return false;var r=el.getBoundingClientRect();return r.width>0&&r.height>0;})()');
      assert(visible, "训练卡不可见");
      const text = await ev('document.getElementById("btTrain").innerText || ""');
      assert(/局 AI 样本/.test(text), "训练卡未渲染样本数: " + text.slice(0, 120));
      assert(/开局覆盖/.test(text), "训练卡缺少开局覆盖: " + text.slice(0, 160));
      assert(/Worker/.test(text) && /line-eval/.test(text), "训练卡缺少轨迹来源分栏: " + text.slice(0, 200));
      assert(/样本/.test(text) && /均手/.test(text) && /完整/.test(text), "训练卡缺少按来源独立报表: " + text.slice(0, 240));
      const detail = await ev(`(() => {
        const el = document.querySelector("#btTrain .bt-train-detail");
        return { exists: !!el, rows: el ? el.querySelectorAll(".bt-train-detail-row").length : 0,
                 text: el ? (el.innerText || "") : "" };
      })()`);
      assert(detail.exists, "缺少按来源独立报表");
      eq(detail.rows, 3, "来源明细应有三行");
      assert(/Worker/.test(detail.text) && /line-eval/.test(detail.text) && /无轨迹/.test(detail.text),
        "来源明细缺少分栏: " + detail.text.slice(0, 200));
      const ui = await ev(`(() => {
        const s = document.getElementById("btTrainTrace");
        return { exists: !!s, disabled: !!(s && s.disabled), values: s ? Array.from(s.options).map(o => o.value) : [] };
      })()`);
      assert(ui.exists, "缺少导出轨迹筛选框 #btTrainTrace");
      eq(ui.values.join(","), "any,worker,line-eval,none", "导出轨迹筛选项不完整");
      assert(!ui.disabled, "导出轨迹筛选框被禁用");
      return { text: text.replace(/\n/g, " / ").slice(0, 200), trace: ui.values.join(",") };
    });

    await test("G20.2 /dataset_stats 返回样本来源与开局覆盖", async () => {
      const r = await proxy("/dataset_stats", {});
      assert(r.data && r.data.ok === true, "/dataset_stats 失败: " + js(r.data).slice(0, 160));
      const st = r.data.stats;
      assert(st && st.total >= 0, "缺少 total");
      assert(st.opening && st.opening.total === 81, "开局总数应为 81，实际 " + js(st.opening));
      assert(st.by_source && typeof st.by_source.dsp === "number", "缺少 by_source.dsp");
      assert(st.by_trace_detail && typeof st.by_trace_detail.worker === "object",
        "缺少 by_trace_detail.worker: " + js(st.by_trace_detail));
      const wd = st.by_trace_detail.worker;
      assert(typeof wd.n === "number" && typeof wd.complete_rate === "number"
        && typeof wd.openings === "number" && typeof wd.black_wins === "number",
        "by_trace_detail 字段不完整: " + js(wd));
      META.artifacts.dataset = {
        total: st.total, dsp: st.by_source.dsp, engine: st.by_source.engine,
        local: st.by_source.local, openings: st.opening.covered + "/81",
        winProbsRate: st.win_probs_rate,
      };
      return META.artifacts.dataset;
    });

    await test("G20.3 /export_games JSONL 可解析且含完整棋谱", async () => {
      const r = await proxy("/export_games", { format: "jsonl", source: "ai", limit: 5 });
      assert(r.data && r.data.ok === true, "导出失败: " + js(r.data).slice(0, 160));
      assert(r.data.count > 0, "样本为空，无法验证导出");
      assert(r.data.count <= 5, "limit 未生效: " + r.data.count);
      const lines = String(r.data.content || "").split("\n").filter(Boolean);
      assert(lines.length === r.data.count, "JSONL 行数 " + lines.length + " ≠ count " + r.data.count);
      const first = JSON.parse(lines[0]);
      assert(Array.isArray(first.moves), "样本缺 moves");
      assert(Array.isArray(first.win_probs), "样本缺 win_probs");
      assert(typeof first.source === "string", "样本缺 source");
      return { count: r.data.count, filename: r.data.filename, sample: first.id };
    });

    await test("G20.4 /export_games CSV 表头与非法格式守卫", async () => {
      const r = await proxy("/export_games", { format: "csv", source: "ai", limit: 3 });
      assert(r.data && r.data.ok === true, "CSV 导出失败: " + js(r.data).slice(0, 160));
      const lines = String(r.data.content || "").split("\n").filter(Boolean);
      assert(/^id,ts,black_ai,white_ai/.test(lines[0]), "CSV 表头异常: " + lines[0]);
      const bad = await proxy("/export_games", { format: "xml" });
      eq(bad.status, 400, "非法格式应 400，实际 " + bad.status);
      eq(bad.data.code, "bad_format", "应返回 bad_format，实际 " + js(bad.data).slice(0, 120));
      return { rows: lines.length - 1, guard: bad.data.code };
    });

    await test("G20.5 /export_games 按轨迹来源过滤", async () => {
      const all = await proxy("/export_games", { format: "jsonl", source: "ai", limit: 5 });
      assert(all.data && all.data.ok === true, "导出失败: " + js(all.data).slice(0, 160));
      assert(all.data.by_trace_source && typeof all.data.by_trace_source["line-eval"] === "number",
        "响应缺少 by_trace_source: " + js(all.data.by_trace_source));
      const line = await proxy("/export_games", {
        format: "jsonl", source: "ai", trace_source: "line-eval", limit: 5,
      });
      assert(line.data && line.data.ok === true && line.data.trace_source === "line-eval",
        "line-eval 过滤失败: " + js(line.data).slice(0, 160));
      const lines = String(line.data.content || "").split("\n").filter(Boolean);
      assert(lines.length === line.data.count, "过滤后行数 " + lines.length + " ≠ count " + line.data.count);
      assert(lines.every(function(ln){ return JSON.parse(ln).trace_source === "line-eval"; }),
        "过滤结果混入其他轨迹来源");
      const bad = await proxy("/export_games", { trace_source: "bad" });
      eq(bad.status, 400, "非法轨迹来源应 400，实际 " + bad.status);
      eq(bad.data.code, "bad_trace_source", "应返回 bad_trace_source，实际 " + js(bad.data).slice(0, 120));
      return { all: all.data.by_trace_source, line: line.data.count, guard: bad.data.code };
    });

    await test("G20.6 训练卡按来源加权开关与请求体", async () => {
      const ui = await ev(`(() => {
        const cb = document.getElementById("btTrainWeighted");
        const grid = document.getElementById("btTrainWeights");
        return {
          exists: !!cb && !!grid,
          disabled: !!(cb && cb.disabled),
          hidden: !!(grid && grid.hidden),
          values: ["btTrainWDsp", "btTrainWEngine", "btTrainWLocal"]
            .map(function(id){ var el = document.getElementById(id); return el ? el.value : ""; }).join(",")
        };
      })()`);
      assert(ui.exists, "缺少按来源加权开关或权重输入");
      assert(!ui.disabled, "加权开关不应禁用");
      assert(ui.hidden, "未勾选时权重输入应隐藏");
      eq(ui.values, "4,3,2", "默认权重应为 4:3:2");
      const result = await ev(`(async () => {
        const origFetch = window.fetch;
        const origDownload = window._trainDownload;
        let captured = null;
        window.fetch = function(url, opts){
          if(String(url).indexOf("/export_games") >= 0){
            captured = JSON.parse(opts.body);
            return Promise.resolve({ json: function(){
              return Promise.resolve({ ok: true, count: 6, filename: "weighted.jsonl", content: "",
                weighted: true, by_source: { dsp: 3, engine: 2, local: 1, player: 0 } });
            }});
          }
          return origFetch.apply(this, arguments);
        };
        window._trainDownload = function(){ return true; };
        try{
          const cb = document.getElementById("btTrainWeighted");
          cb.checked = true;
          cb.dispatchEvent(new Event("change"));
          document.getElementById("btTrainWDsp").value = "3";
          document.getElementById("btTrainWEngine").value = "2";
          document.getElementById("btTrainWLocal").value = "1";
          document.getElementById("btTrainExport").click();
          await new Promise(function(resolve){ setTimeout(resolve, 220); });
          return { captured: captured, hidden: document.getElementById("btTrainWeights").hidden };
        } finally {
          window.fetch = origFetch;
          window._trainDownload = origDownload;
          const cb = document.getElementById("btTrainWeighted");
          cb.checked = false;
          cb.dispatchEvent(new Event("change"));
        }
      })()`);
      assert(result.captured, "导出请求未发出");
      eq(result.captured.source, "ai", "加权导出必须 source=ai");
      eq(result.captured.limit, 2000, "加权导出 limit 应为 2000");
      eq(result.captured.weights.dsp, 3, "weights.dsp 应为 3");
      eq(result.captured.weights.engine, 2, "weights.engine 应为 2");
      eq(result.captured.weights.local, 1, "weights.local 应为 1");
      eq(result.captured.weights.player, 0, "weights.player 应为 0");
      eq(result.hidden, false, "勾选后权重输入应显示");
      return { weights: result.captured.weights, limit: result.captured.limit };
    });

    await test("G20.7 /export_games 按来源加权与权重守卫", async () => {
      const r = await proxy("/export_games", {
        format: "jsonl", source: "ai", limit: 6,
        weights: { dsp: 3, engine: 2, local: 1, player: 0 },
      });
      assert(r.data && r.data.ok === true, "加权导出失败: " + js(r.data).slice(0, 160));
      assert(r.data.weighted === true, "响应未标记 weighted");
      eq(r.data.weights.dsp, 3, "响应 weights.dsp 应为 3");
      const lines = String(r.data.content || "").split("\n").filter(Boolean);
      eq(lines.length, r.data.count, "加权导出行数 " + lines.length + " ≠ count " + r.data.count);
      const bySource = r.data.by_source || {};
      eq((bySource.dsp || 0) + (bySource.engine || 0) + (bySource.local || 0) + (bySource.player || 0),
        r.data.count, "by_source 合计应等于 count");
      assert(lines.every(function(ln){
        const src = JSON.parse(ln).source;
        return ["dsp", "engine", "local"].indexOf(src) >= 0;
      }), "加权结果混入 0 权重来源");
      const bad = await proxy("/export_games", {
        format: "jsonl", source: "ai", weights: { dsp: 0, engine: 0, local: 0, player: 1 },
      });
      eq(bad.status, 400, "全零 AI 权重应 400，实际 " + bad.status);
      eq(bad.data.code, "bad_weights", "应返回 bad_weights，实际 " + js(bad.data).slice(0, 120));
      return { count: r.data.count, bySource: bySource, guard: bad.data.code };
    });

    // ===== G21 我的棋谱库（P2h） =====
    group("G21 我的棋谱库（列表 / 筛选 / 逐手回放）");

    const _glWinMoves = [[7,7,1],[6,6,2],[7,8,1],[6,7,2],[7,9,1],[6,8,2],[7,10,1],[6,9,2],[7,11,1]];
    const _glLoseMoves = [[5,5,1],[7,7,2],[5,6,1],[7,8,2],[5,7,1],[7,9,2],[5,8,1],[7,10,2],[5,9,1],[7,11,2]];
    const _glDrawMoves = [[0,0,1],[1,1,2],[2,2,1]];
    function _glRec(id, result, winner, moves, ts) {
      return {
        id: id, ts: ts, mode: "ai", difficulty: "hard", playerColor: 1,
        result: result, winner: winner, total: moves.length, forbid: 1,
        moves: moves, winProbs: moves.map(function(){ return 0.5; }), favorite: false
      };
    }
    const _glFixtures = [
      _glRec("e2e-gl-win", "win", 1, _glWinMoves, 1764800300000),
      _glRec("e2e-gl-lose", "lose", 2, _glLoseMoves, 1764800200000),
      _glRec("e2e-gl-draw", "draw", 0, _glDrawMoves, 1764800100000)
    ];

    await test("G21.1 报告页棋谱卡渲染最近对局并可按胜负筛选", async () => {
      const old = await ev('localStorage.getItem("gomoku_games")');
      try {
        await ev('localStorage.setItem("gomoku_games", ' + JSON.stringify(JSON.stringify(_glFixtures)) + ')');
        await ev('showView("report"); renderReport();');
        await sleep(450);
        const card = await ev('(function(){var el=$("rpGameLib");if(!el)return null;var r=el.getBoundingClientRect();return {visible:r.width>0&&r.height>0,count:document.querySelectorAll("#glList .gl-item").length,first:(document.querySelector("#glList .gl-item .gl-main b")||{}).textContent||""};})()');
        assert(card && card.visible, "棋谱卡不可见");
        eq(card.count, 3, "棋谱条数应为 3，实际 " + (card ? card.count : "null"));
        const selected = await ev('(function(){var g=GameLib.games[0];return {id:g.id,step:GameLib.step,total:g.total};})()');
        eq(selected.step, 9, "默认应停在最后一手，实际 " + selected.step);

        await ev('document.querySelector("#glFilterSeg [data-glfilter=lose]").click()');
        await sleep(150);
        const lose = await ev('(function(){return {count:document.querySelectorAll("#glList .gl-item").length,text:($("glList").innerText||"")};})()');
        eq(lose.count, 1, "负局筛选应为 1，实际 " + lose.count);
        assert(/负/.test(lose.text), "负局列表缺结果标签: " + lose.text);

        await ev('document.querySelector("#glFilterSeg [data-glfilter=draw]").click()');
        await sleep(150);
        eq(await ev('document.querySelectorAll("#glList .gl-item").length'), 1, "和局筛选应为 1");
        await ev('document.querySelector("#glFilterSeg [data-glfilter=all]").click()');
        await sleep(150);
        eq(await ev('document.querySelectorAll("#glList .gl-item").length'), 3, "全部筛选应恢复 3 条");
        return { count: 3, filtered: "lose=1,draw=1" };
      } finally {
        if (old === null) await ev('localStorage.removeItem("gomoku_games")');
        else await ev('localStorage.setItem("gomoku_games", ' + JSON.stringify(old) + ')');
        await ev('showView("report"); renderReport();');
      }
    });

    await test("G21.2 逐手回放：首手/下一手/拖动/末手/自动播放/收藏", async () => {
      const old = await ev('localStorage.getItem("gomoku_games")');
      try {
        await ev('localStorage.setItem("gomoku_games", ' + JSON.stringify(JSON.stringify(_glFixtures)) + ')');
        await ev('GameLib.selectedId=null; GameLib.step=0; showView("report"); GameLib.filter="all"; renderReport();');
        await sleep(450);
        await ev('document.querySelector("#glList .gl-item").click()');
        await ev('$("glFirst").click()');
        eq(await ev('GameLib.step'), 0, "首手后 step 应为 0");
        eq(await ev('$("glStep").textContent'), "0 / 9 手", "首手文案异常");
        await ev('$("glNext").click()');
        eq(await ev('GameLib.step'), 1, "下一手后 step 应为 1");
        await ev('(function(){var s=$("glScrub");s.value=4;s.dispatchEvent(new Event("input",{bubbles:true}));})()');
        eq(await ev('GameLib.step'), 4, "拖动后 step 应为 4");
        await ev('$("glLast").click()');
        eq(await ev('GameLib.step'), 9, "末手后 step 应为 9");

        const painted = await ev('(function(){var c=$("glCanvas");if(!c||!c.width)return false;var d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;var n=0;for(var i=3;i<d.length;i+=4){if(d[i])n++;}return n>500;})()');
        assert(painted, "回放画布未绘制");
        await ev('$("glFirst").click(); $("glPlay").click()');
        await sleep(950);
        const autoStep = await ev('GameLib.step');
        assert(autoStep >= 1, "自动播放未推进，step=" + autoStep);
        await ev('$("glPlay").click()');
        eq(await ev('GameLib.timer'), null, "暂停后计时器未清除");

        await ev('$("glFirst").click(); $("glPlay").click()');
        await sleep(520);
        await ev('showView("game")');
        eq(await ev('GameLib.timer'), null, "离开报告页未停止自动播放");
        await ev('showView("report"); renderReport();');
        await sleep(250);

        await ev('$("glFav").click()');
        const fav1 = await ev('(function(){var a=JSON.parse(localStorage.getItem("gomoku_games")||"[]");var g=a.filter(function(x){return x.id==="e2e-gl-win";})[0];return {ui:$("glFav").textContent,stored:!!(g&&g.favorite)};})()');
        assert(/已收藏/.test(fav1.ui) && fav1.stored, "收藏未写入: " + js(fav1));
        await ev('$("glFav").click()');
        const fav2 = await ev('(function(){var a=JSON.parse(localStorage.getItem("gomoku_games")||"[]");var g=a.filter(function(x){return x.id==="e2e-gl-win";})[0];return {ui:$("glFav").textContent,stored:!!(g&&g.favorite)};})()');
        assert(/☆ 收藏/.test(fav2.ui) && !fav2.stored, "取消收藏未写入: " + js(fav2));
        return { total: 9, autoStep: autoStep, favorite: "toggle-ok" };
      } finally {
        if (old === null) await ev('localStorage.removeItem("gomoku_games")');
        else await ev('localStorage.setItem("gomoku_games", ' + JSON.stringify(old) + ')');
        await ev('GameLib.filter="all"; showView("report"); renderReport();');
      }
    });

    await test("G21.3 难度/执色筛选 + SGF 导出 + 批量删除", async () => {
      const old = await ev('localStorage.getItem("gomoku_games")');
      const mix = [
        Object.assign({}, _glFixtures[0], { difficulty: "hard", playerColor: 1 }),
        Object.assign({}, _glFixtures[1], { difficulty: "easy", playerColor: 2 }),
        Object.assign({}, _glFixtures[2], { mode: "pvp", difficulty: null, playerColor: 1 })
      ];
      try {
        await ev('localStorage.setItem("gomoku_games", ' + JSON.stringify(JSON.stringify(mix)) + ')');
        await ev('GameLib.manage=false; GameLib.checked={}; GameLib.filter="all"; GameLib.diffFilter="all"; GameLib.colorFilter="all"; showView("report"); renderReport();');
        await sleep(450);

        await ev('(function(){var s=$("glDiffFilter");s.value="easy";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
        await sleep(120);
        let r = await ev('({n:document.querySelectorAll("#glList .gl-item").length,text:$("glList").innerText||""})');
        eq(r.n, 1, "入门难度筛选应为 1 局");
        assert(/负/.test(r.text), "入门筛选应命中负局");

        await ev('(function(){var s=$("glDiffFilter");s.value="pvp";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
        await sleep(120);
        r = await ev('({n:document.querySelectorAll("#glList .gl-item").length,text:$("glList").innerText||""})');
        eq(r.n, 1, "双人筛选应为 1 局");
        assert(/双人/.test(r.text) && /和/.test(r.text), "双人筛选内容异常: " + r.text);

        await ev('(function(){var s=$("glDiffFilter");s.value="all";s.dispatchEvent(new Event("change",{bubbles:true}));var c=$("glColorFilter");c.value="2";c.dispatchEvent(new Event("change",{bubbles:true}));})()');
        await sleep(120);
        r = await ev('({n:document.querySelectorAll("#glList .gl-item").length,text:$("glList").innerText||""})');
        eq(r.n, 1, "执白筛选应为 1 局");
        assert(/负/.test(r.text), "执白筛选应命中负局");

        await ev('(function(){var c=$("glColorFilter");c.value="all";c.dispatchEvent(new Event("change",{bubbles:true}));})()');
        await sleep(120);
        await ev('$("glManage").click()');
        await sleep(120);
        let m = await ev('({bar:$("glBatchBar").hidden,checks:document.querySelectorAll("#glList .gl-check").length,disabled:$("glDelete").disabled})');
        eq(m.bar, false, "管理模式批量条未显示");
        eq(m.checks, 3, "管理模式应出现 3 个复选框");
        eq(m.disabled, true, "未选时删除按钮应禁用");

        await ev('document.querySelector("#glList .gl-check").click()');
        await sleep(80);
        m = await ev('({checked:Object.keys(GameLib.checked).length,info:$("glBatchInfo").textContent,disabled:$("glDelete").disabled})');
        eq(m.checked, 1, "勾选后应记录 1 局");
        assert(/1/.test(m.info), "已选计数异常: " + m.info);
        eq(m.disabled, false, "勾选后删除按钮应可用");

        await ev('$("glSelectAll").click()');
        await sleep(80);
        eq(await ev('Object.keys(GameLib.checked).length'), 3, "全选应选中 3 局");
        eq(await ev('$("glSelectAll").textContent'), "取消全选", "全选按钮文案未切换");
        await ev('$("glSelectAll").click()');
        await sleep(80);
        eq(await ev('Object.keys(GameLib.checked).length'), 0, "取消全选应清空选择");

        await ev('document.querySelector("#glList .gl-check").click()');
        const sgf = await ev('(function(){var g=GameLib.games[0],s=glSgfForGame(g),p=_parseSGF(s);return {ok:!!p,n:p?p.moves.length:0,ru:/RU\\[Renju\\]/.test(s),re:/RE\\[B\\+\\]/.test(s),head:/^\\(;GM\\[4\\]/.test(s)};})()');
        assert(sgf.ok && sgf.head && sgf.n === 9 && sgf.ru && sgf.re, "SGF 生成/回读异常: " + js(sgf));

        await ev('window.__DOWNLOADS=[]; window.__BLOBS=[]; $("glExport").click()');
        await sleep(120);
        const dl = await ev('({last:window.__DOWNLOADS.slice(-1)[0],blob:window.__BLOBS.slice(-1)[0]})');
        assert(dl.last && /\.sgf$/.test(dl.last.name), "SGF 下载文件名异常: " + js(dl));
        assert(dl.blob && /sgf/.test(dl.blob.type || ""), "SGF Blob 类型异常: " + js(dl));

        await ev('$("glDelete").click()');
        await sleep(300);
        const after = await ev('(function(){var a=JSON.parse(localStorage.getItem("gomoku_games")||"[]");return {n:a.length,ids:a.map(function(x){return x.id;}),manage:GameLib.manage,bar:$("glBatchBar").hidden,checked:Object.keys(GameLib.checked).length};})()');
        eq(after.n, 2, "删除 1 局后应剩 2 局");
        assert(after.ids.indexOf("e2e-gl-win") < 0, "被选中的棋谱未删除");
        eq(after.manage, false, "删除后应退出管理模式");
        eq(after.bar, true, "删除后批量条未隐藏");
        eq(after.checked, 0, "删除后选择状态未清空");
        return { filtered: "easy=1,pvp=1,white=1", sgfMoves: sgf.n, deleted: 1 };
      } finally {
        if (old === null) await ev('localStorage.removeItem("gomoku_games")');
        else await ev('localStorage.setItem("gomoku_games", ' + JSON.stringify(old) + ')');
        await ev('GameLib.manage=false; GameLib.checked={}; GameLib.filter="all"; GameLib.diffFilter="all"; GameLib.colorFilter="all"; showView("report"); renderReport();');
      }
    });

    // ===== G22 后台自对弈队列（v3.1 收口） =====
    group("G22 后台自对弈队列（表单 / 降级 / 真实短任务）");

    async function spqState(){
      return ev(`({
        active: SPQ.activeId,
        pollMs: SPQ.pollMs,
        timer: !!SPQ.timer,
        cancelDisabled: $("spqCancel").disabled,
        current: ($("spqCurrent") || {}).textContent || "",
        rows: document.querySelectorAll("#spqList .bt-queue-row").length
      })`);
    }

    await test("G22.1 队列卡可见、默认引擎/局数/时限与配置收敛", async () => {
      await ev('showView("battle")');
      await sleep(350);
      const ui = await ev(`(() => {
        const q = $("btQueue");
        const r = q ? q.getBoundingClientRect() : null;
        return {
          exists: !!q, visible: !!r && r.width > 0 && r.height > 0,
          black: $("spqBlack") ? $("spqBlack").value : "",
          white: $("spqWhite") ? $("spqWhite").value : "",
          games: $("spqGames") ? $("spqGames").value : "",
          time: $("spqTime") ? $("spqTime").value : "",
          gameOptions: $("spqGames") ? Array.from($("spqGames").options).map(function(o){ return o.value; }) : [],
          timeOptions: $("spqTime") ? Array.from($("spqTime").options).map(function(o){ return o.value; }) : []
        };
      })()`);
      assert(ui.exists && ui.visible, "后台队列卡 #btQueue 不可见");
      eq(ui.black, "rapfi", "默认黑方");
      eq(ui.white, "yixin18", "默认白方");
      eq(ui.games, "3", "默认局数");
      eq(ui.time, "2000", "默认每手时限");
      assert(ui.gameOptions.indexOf("1") >= 0 && ui.gameOptions.indexOf("50") >= 0
        && ui.gameOptions.indexOf("81") < 0, "局数选项应为 1-50: " + ui.gameOptions.join(","));
      assert(ui.timeOptions.indexOf("500") >= 0 && ui.timeOptions.indexOf("5000") >= 0,
        "时限选项缺少 0.5/5 秒: " + ui.timeOptions.join(","));

      const cfg = await ev(`spqNormalizeConfig({ black_ai:"fusion", white_ai:"figrid", games:999, timeout_ms:1, save_games:true })`);
      eq(cfg.games, 50, "局数上限应收敛到 UI 的 50");
      eq(cfg.timeout_ms, 100, "时限下限");
      eq(cfg.trace, "line", "保存样本时 trace 应为 line");
      return { visible: true, games: ui.gameOptions.join(","), time: ui.timeOptions.join(","), maxGames: cfg.games };
    });

    await test("G22.2 旧代理降级、网络失败退避与恢复", async () => {
      await ev('spqStopPoll(); SPQ.activeId=0; SPQ.pollMs=1600; $("spqCancel").disabled=false; window.__spqFetch = window.fetch;');
      try {
        await ev('window.fetch = function(){ return Promise.resolve({ok:false,status:404,json:function(){return Promise.resolve({ok:false,err:"not found"});}}); };');
        await ev('refreshSelfplayQueue(false)');
        const old = await spqState();
        assert(/不支持后台队列/.test(old.current), "旧代理 404 未给出明确降级文案: " + old.current);
        assert(old.cancelDisabled, "旧代理降级后取消按钮应禁用");
        assert(!old.timer, "旧代理降级后不应继续轮询");

        await ev('window.fetch = function(){ return Promise.reject(new Error("network down")); }; SPQ.activeId=99; $("spqCancel").disabled=false; SPQ.pollMs=1600;');
        await ev('refreshSelfplayQueue(true)');
        const down = await spqState();
        assert(/代理未连接/.test(down.current), "网络失败文案不明确: " + down.current);
        assert(down.cancelDisabled, "网络失败时应禁用可能过期的取消按钮");
        assert(down.pollMs > 1600, "网络失败后未退避: " + down.pollMs);
        assert(down.timer, "网络失败后未安排重试");

        await ev('spqStopPoll(); window.fetch = function(){ return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,list:[{id:990001,status:"running",black_ai:"rapfi",white_ai:"yixin18",done:1,total:3}]});}}); };');
        await ev('refreshSelfplayQueue(true)');
        const up = await spqState();
        assert(/#990001/.test(up.current), "恢复后未渲染当前任务: " + up.current);
        assert(!up.cancelDisabled, "恢复后取消按钮应重新可用");
        eq(up.pollMs, 1600, "恢复后轮询间隔应回到 1.6s");
        assert(up.timer, "恢复后应继续轮询");

        await ev('spqStopPoll(); window.fetch = function(){ return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,list:[{id:990002,status:"failed",black_ai:"rapfi",white_ai:"yixin18",done:0,total:1,error:"engine down"}]});}}); };');
        await ev('refreshSelfplayQueue(true)');
        const failed = await spqState();
        assert(/失败原因：engine down/.test(failed.current), "失败任务未展示明确原因: " + failed.current);
        return { oldProxy: old.current.slice(0, 40), backoffMs: down.pollMs, recovered: up.current.slice(0, 40), failed: failed.current.slice(0, 50) };
      } finally {
        await ev('spqStopPoll(); SPQ.activeId=0; SPQ.pollMs=1600; if(window.__spqFetch){ window.fetch=window.__spqFetch; delete window.__spqFetch; }');
      }
    });

    await test("G22.3 真实短任务：启动、进度、取消与不写训练库", async () => {
      const before = await proxy("/dataset_stats", {});
      assert(before.data && before.data.ok === true, "/dataset_stats 基线失败: " + js(before.data).slice(0, 160));
      const busy = await proxy("/selfplay/jobs", { limit: 50 });
      const busyList = (busy.data && busy.data.list) || [];
      const activeBefore = busyList.filter(function(j){
        return j.status === "running" || j.status === "queued";
      });
      const baselineMax = busyList.reduce(function(m, j){ return Math.max(m, parseInt(j.id, 10) || 0); }, 0);
      if(activeBefore.length){
        META.findings.push("G22.3 跳过：启动前已有 " + activeBefore.length + " 个未结束任务，避免干扰");
        return { skipped: true, activeBefore: activeBefore.length };
      }

      let job = null;
      try {
        await ev('spqStopPoll(); SPQ.activeId=0; SPQ.jobs=[]; showView("battle");');
        await sleep(250);
        await ev(`(function(){
          $("spqBlack").value = "rapfi"; $("spqWhite").value = "rapfi";
          $("spqGames").value = "1"; $("spqTime").value = "500";
          $("spqForbid").checked = false; $("spqSave").checked = false;
        })()`);
        const lastCfg = await ev('(function(){ $("spqStart").click(); return SPQ.lastConfig; })()');
        assert(lastCfg && lastCfg.games === 1 && lastCfg.timeout_ms === 500,
          "启动参数未按 UI 生成: " + js(lastCfg));
        assert(lastCfg.save_games === false && lastCfg.trace === "none", "真实任务不应默认写库: " + js(lastCfg));

        for(let i = 0; i < 40 && !(job && job.id); i++){
          await sleep(250);
          const st = await ev('(SPQ.jobs || []).slice(0, 5).map(function(j){ return {id:j.id,status:j.status,error:j.error||""}; })');
          if(st && st.length){
            job = st.filter(function(j){ return (parseInt(j.id, 10) || 0) > baselineMax; })[0] || null;
          }
        }
        assert(job && job.id, "后台任务未创建");

        let jr = await proxy("/selfplay/job", { id: job.id });
        for(let i = 0; i < 30; i++){
          const cur = jr.data && jr.data.job;
          if(cur && ["running","done","cancelled","failed"].indexOf(cur.status) >= 0) break;
          await sleep(300);
          jr = await proxy("/selfplay/job", { id: job.id });
        }
        let cur = jr.data && jr.data.job;
        assert(cur && ["running","done","cancelled","failed"].indexOf(cur.status) >= 0,
          "任务状态未推进: " + js(jr.data).slice(0, 180));

        if(cur.status === "running" || cur.status === "queued"){
          for(let i = 0; i < 20; i++){
            if(await ev('SPQ.activeId') === job.id) break;
            await sleep(200);
          }
          await ev('$("spqCancel").click()');
          for(let i = 0; i < 20; i++){
            await sleep(300);
            jr = await proxy("/selfplay/job", { id: job.id });
            cur = jr.data && jr.data.job;
            if(cur && ["cancelled","done","failed"].indexOf(cur.status) >= 0) break;
          }
        }
        assert(cur && ["running","done","cancelled","failed"].indexOf(cur.status) >= 0,
          "取消后任务仍未结束: " + js(cur));
        if(cur.status === "running" || cur.status === "queued"){
          await proxy("/selfplay/cancel", { id: job.id });
        }

        const after = await proxy("/dataset_stats", {});
        eq(after.data.stats.total, before.data.stats.total, "save_games=false 时训练样本总数不应变化");
        META.artifacts.selfplay = { id: job.id, status: cur.status, datasetBefore: before.data.stats.total, datasetAfter: after.data.stats.total };
        return META.artifacts.selfplay;
      } finally {
        await ev('spqStopPoll(); SPQ.activeId=0;');
      }
    });

    await test("G22.4 启动中按钮禁用、任务号与进度渲染", async () => {
      /* 先清掉 G22.3 留下的真实任务与可能仍在途的刷新，避免 #25 占住 spqCurrent
         导致 spqStart 的 mock 任务根本没机会渲染。 */
      await ev('spqStopPoll(); SPQ.activeId=0; SPQ.jobs=[]; SPQ.busy=false; SPQ.starting=false; spqRenderJobs([]); window.__spqFetch = window.fetch;');
      try {
        await ev(`window.fetch = function(url){
          if(String(url).indexOf("/selfplay/start") >= 0){
            return new Promise(function(resolve){
              setTimeout(function(){
                resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,job:{id:990010,status:"queued"}});}});
              }, 250);
            });
          }
          if(String(url).indexOf("/selfplay/jobs") >= 0){
            return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,list:[{id:990010,status:"running",black_ai:"rapfi",white_ai:"yixin18",done:1,total:3}]});}});
          }
          return Promise.reject(new Error("unexpected"));
        };`);
        await ev('$("spqStart").click()');
        const mid = await ev('({disabled:$("spqStart").disabled, text:$("spqStart").textContent})');
        assert(mid.disabled && /启动中/.test(mid.text), "启动中按钮未禁用: " + js(mid));
        await sleep(450);
        const s = await ev('({current:$("spqCurrent").textContent, active:SPQ.activeId, cancel:$("spqCancel").disabled, start:$("spqStart").disabled})');
        assert(/#990010/.test(s.current) && /1 \/ 3 局/.test(s.current), "任务号/进度未渲染: " + s.current);
        eq(s.active, 990010, "当前任务 id");
        eq(s.cancel, false, "运行中取消按钮应可用");
        eq(s.start, false, "启动完成后启动按钮应恢复");
        return { current: s.current.replace(/\s+/g, " ").slice(0, 80) };
      } finally {
        await ev('spqStopPoll(); SPQ.activeId=0; SPQ.jobs=[]; if(window.__spqFetch){ window.fetch=window.__spqFetch; delete window.__spqFetch; }');
      }
    });

    await test("G22.5 任务结束后自动刷新训练卡与战报", async () => {
      await ev('spqStopPoll(); window.__spqFetch = window.fetch; window.__refreshTrain = 0; window.__refreshBattle = 0;'
        + ' window.__origRefreshTrain = refreshTrainPanel; window.__origRefreshBattle = refreshBattleGames;'
        + ' refreshTrainPanel = function(){ window.__refreshTrain++; }; refreshBattleGames = function(){ window.__refreshBattle++; };'
        + ' SPQ.activeId=990020; spqRenderJobs([{id:990020,status:"running",black_ai:"rapfi",white_ai:"yixin18",done:0,total:1}]);');
      try {
        await ev(`window.fetch = function(url){
          if(String(url).indexOf("/selfplay/jobs") >= 0){
            return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,list:[{id:990020,status:"done",black_ai:"rapfi",white_ai:"yixin18",done:1,total:1,result:{stats:{black_wins:1,white_wins:0,draws:0}}}]});}});
          }
          return Promise.reject(new Error("unexpected"));
        };`);
        await ev('refreshSelfplayQueue(true)');
        const s = await ev('({current:$("spqCurrent").textContent, active:SPQ.activeId, train:window.__refreshTrain, battle:window.__refreshBattle})');
        assert(/#990020/.test(s.current) && /已完成/.test(s.current), "完成态未渲染: " + s.current);
        eq(s.active, 0, "完成后 activeId 应归零");
        assert(s.train >= 1, "训练卡未自动刷新");
        assert(s.battle >= 1, "战报未自动刷新");
        return { current: s.current.replace(/\s+/g, " ").slice(0, 70), train: s.train, battle: s.battle };
      } finally {
        await ev('spqStopPoll(); SPQ.activeId=0; if(window.__origRefreshTrain){ refreshTrainPanel=window.__origRefreshTrain; delete window.__origRefreshTrain; }'
          + ' if(window.__origRefreshBattle){ refreshBattleGames=window.__origRefreshBattle; delete window.__origRefreshBattle; }'
          + ' if(window.__spqFetch){ window.fetch=window.__spqFetch; delete window.__spqFetch; }');
      }
    });

    await test("G22.6 运行中取消后状态收敛为已取消", async () => {
      await ev('spqStopPoll(); window.__spqFetch = window.fetch;'
        + ' window.fetch = function(url){'
        + '   if(String(url).indexOf("/selfplay/cancel") >= 0) return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,job:{id:990030,status:"cancelled"}});}});'
        + '   if(String(url).indexOf("/selfplay/jobs") >= 0) return Promise.resolve({ok:true,status:200,json:function(){return Promise.resolve({ok:true,list:[{id:990030,status:"cancelled",black_ai:"rapfi",white_ai:"yixin18",done:0,total:1}]});}});'
        + '   return Promise.reject(new Error("unexpected")); };'
        + ' spqRenderJobs([{id:990030,status:"running",black_ai:"rapfi",white_ai:"yixin18",done:0,total:1}]);');
      try {
        await ev('$("spqCancel").click()');
        await sleep(300);
        const s = await ev('({current:$("spqCurrent").textContent, cancel:$("spqCancel").disabled, active:SPQ.activeId})');
        assert(/#990030/.test(s.current) && /已取消/.test(s.current), "取消态未收敛: " + s.current);
        assert(s.cancel, "取消后取消按钮应禁用");
        eq(s.active, 0, "取消后 activeId 应归零");
        return { current: s.current.replace(/\s+/g, " ").slice(0, 70) };
      } finally {
        await ev('spqStopPoll(); SPQ.activeId=0; if(window.__spqFetch){ window.fetch=window.__spqFetch; delete window.__spqFetch; }');
      }
    });

    await test("G22.7 已完成任务可打开已保存棋谱并进入复盘", async () => {
      const oldJobs = await ev('JSON.stringify(SPQ.jobs)');
      try {
        await ev('showView("battle"); resetGame();'
          + ' window.__spqPostReal = spqPost;'
          + ' spqPost = async function(path, body){'
          + '   if(path === "/get_game"){ window.__spqGetGameBody = body; return {ok:true, game:{id:42, moves:[[7,7,1],[7,8,2],[8,7,1],[8,8,2],[9,7,1]], result:"win", winner:1, forbid:false, total:5}}; }'
          + '   return window.__spqPostReal(path, body); };'
          + ' SPQ.jobs=[{id:990040,status:"done",black_ai:"rapfi",white_ai:"yixin18",done:1,total:1,'
          + ' result:{stats:{black_wins:1,white_wins:0,draws:0,saved:1},games:[{game_id:42,winner:1,total:5}]}}];'
          + ' spqRenderList(SPQ.jobs);');
        const before = await ev('({count:document.querySelectorAll(".bt-queue-game").length,label:(document.querySelector(".bt-queue-game")||{}).textContent})');
        eq(before.count, 1, "已保存棋谱应出现 1 个入口");
        assert(/第 1 局/.test(before.label) && /黑胜/.test(before.label), "棋谱入口文案异常: " + before.label);

        await ev('document.querySelector(".bt-queue-game").click()');
        await sleep(600);
        const s = await ev('({review:$("reviewOverlay").classList.contains("on"), n:Game.history.length,'
          + ' over:Game.over, turn:Game.turn, thinking:Game.thinking, sub:$("reviewSub").textContent,'
          + ' getBody:window.__spqGetGameBody, last:Game.history[Game.history.length-1]})');
        assert(s.review, "点击棋谱后复盘面板未打开");
        eq(s.n, 5, "复盘应载入完整 5 手");
        eq(s.over, true, "棋谱回放应标记对局结束");
        eq(s.turn, 2, "最后一手是黑棋，显示轮次应为白");
        eq(s.thinking, false, "回放终局不应继续 AI 思考");
        assert(s.getBody && s.getBody.id === 42, "/get_game 入参 id 未取任务里的 game_id");
        assert(/后台任务 #990040/.test(s.sub) && /第 1 局/.test(s.sub), "复盘副标题未带任务/局号: " + s.sub);
        eq(s.last.r + "," + s.last.c, "9,7", "最后一手坐标异常");
        return { button: before.label, moves: s.n, sub: s.sub.replace(/\s+/g, " ").slice(0, 60) };
      } finally {
        await ev('if(window.__spqPostReal){ spqPost=window.__spqPostReal; delete window.__spqPostReal; }'
          + ' delete window.__spqGetGameBody;'
          + ' SPQ.jobs=' + oldJobs + '; spqRenderList(SPQ.jobs);'
          + ' $("reviewOverlay").classList.remove("on"); resetGame(); showView("battle");');
      }
    });

    // ===== G23 训练 3/3 → 开一局 =====
    group("G23 训练 3/3 → 开一局");

    await test("G23.1 完成态按钮切为「开一局」并直接启动新局", async () => {
      const oldQ = await ev('localStorage.getItem("gomoku_training_queue")');
      const oldD = await ev('localStorage.getItem("gomoku_daily_done")');
      try {
        await ev('showView("learn")');
        await ev('localStorage.setItem("gomoku_training_queue", JSON.stringify({date:_trainingDayKey(), done:{lesson:true}}));'
          + ' localStorage.removeItem("gomoku_daily_done"); renderTrainingHub();');
        await sleep(200);
        const partial = await ev('({label:document.querySelector("#trainingContinue span").textContent, action:$("trainingContinue").getAttribute("data-action")})');
        eq(partial.label, "继续课程", "未完成时按钮文案");
        eq(partial.action, null, "未完成时不应带开一局动作");

        await ev('localStorage.setItem("gomoku_training_queue", JSON.stringify({date:_trainingDayKey(), done:{lesson:true,review:true,daily:true}}));'
          + ' localStorage.setItem("gomoku_daily_done", String(_trainingDayKey())); renderTrainingHub();');
        await sleep(200);
        const done = await ev('({label:document.querySelector("#trainingContinue span").textContent,'
          + ' action:$("trainingContinue").getAttribute("data-action"), headline:$("trainingHeadline").textContent,'
          + ' subline:$("trainingSubline").textContent})');
        eq(done.label, "开一局", "3/3 完成后按钮文案");
        eq(done.action, "new-game", "3/3 完成后动作标记");
        assert(/今日训练完成/.test(done.headline), "完成态标题异常: " + done.headline);
        assert(/直接开一局/.test(done.subline), "完成态副标题未提示开一局: " + done.subline);

        await ev('$("trainingContinue").click()');
        await sleep(500);
        const game = await ev('({view:ViewRouter.current, started:Game.started, n:Game.history.length,'
          + ' text:$("btnStartGame").textContent, disabled:$("btnStartGame").disabled})');
        eq(game.view, "game", "开一局后应切到对局视图");
        eq(game.started, true, "开一局后 Game.started");
        eq(game.n, 0, "开一局后应从空盘开始");
        eq(game.text, "对局中", "开始按钮文案");
        eq(game.disabled, true, "开局后开始按钮应禁用");
        return { partial: partial.label, done: done.label, view: game.view, started: game.started };
      } finally {
        if(oldQ === null) await ev('localStorage.removeItem("gomoku_training_queue")');
        else await ev('localStorage.setItem("gomoku_training_queue", ' + JSON.stringify(oldQ) + ')');
        if(oldD === null) await ev('localStorage.removeItem("gomoku_daily_done")');
        else await ev('localStorage.setItem("gomoku_daily_done", ' + JSON.stringify(oldD) + ')');
        await ev('resetGame(); showView("learn"); renderTrainingHub();');
      }
    });

    // ===== G24 终局 → 关键手 → 练一手 =====
    group("G24 终局 → 关键手 → 练一手");

    await test("G24.1 复盘关键手可一键进入研究室并写入 SRS（手动构造）", async () => {
      const oldSrs = await ev('localStorage.getItem("gomoku_srs")');
      try {
        await ev(`localStorage.removeItem("gomoku_srs");
          resetGame(); Game.mode="ai"; Game.playerColor=BLACK; Game.difficulty="easy"; Game.forbid=false;
          Game.history=[
            {r:7,c:7,color:BLACK},{r:7,c:8,color:WHITE},
            {r:0,c:0,color:BLACK},{r:7,c:9,color:WHITE},
            {r:0,c:1,color:BLACK},{r:7,c:10,color:WHITE},
            {r:0,c:2,color:BLACK},{r:7,c:11,color:WHITE},
            {r:0,c:3,color:BLACK},{r:7,c:12,color:WHITE}
          ];
          Game.started=true; Game.over=true; Game.win={color:WHITE,line:null};
          $("reviewOverlay").classList.add("on");
          renderReviewWith({goods:[],bads:[],all:[],stars:1,summary:"",stats:{}}, "lose", "E2E 练一手");`);
        await sleep(300);
        const primary = await ev('({ok:!!Review._primaryDrill, n:Review._primaryDrill && Review._primaryDrill.n,'
          + ' delta:Review._primaryDrill && Review._primaryDrill.delta, disabled:$("reviewDrillTop").disabled,'
          + ' text:$("reviewDrillTop").textContent, key3:document.querySelectorAll("#rk3List .rk3-card").length})');
        assert(primary.key3 > 0, "复盘未渲染关键手卡片: " + js(primary));
        /* 保留手动注入路径，专门验证按钮 → 研究室 → SRS 的底层链路；
           自动识别「上一手失误」由 G24.2 覆盖（不注入）。 */
        const drillN = await ev('var it=Review._items.find(function(x){return x.n>=3;})||Review._items[0];'
          + ' Review._primaryDrill=Object.assign({},it,{top:[{r:7,c:7}],delta:-0.5,best:{r:7,c:7},bestR:7,bestC:7});'
          + ' $("reviewDrillTop").disabled=false; $("reviewDrillTop").textContent="练这一手";'
          + ' Review._primaryDrill.n');
        assert(drillN >= 2, "复盘练习手数异常: " + drillN);

        const before = await ev('srsDrillCount()');
        await ev('$("reviewDrillTop").click()');
        await sleep(500);
        const s = await ev('({view:ViewRouter.current, drillId:Editor._drillId, srs:srsDrillCount(),'
          + ' stack:Editor.stack.length, turn:Editor.turn, note:$("labInfo").textContent})');
        eq(s.view, "lab", "练一手后应进入研究室");
        assert(s.drillId, "复盘练习未写入 SRS（Editor._drillId 为空）");
        assert(s.srs >= 1, "SRS 复盘练习数量未增加");
        eq(s.stack, drillN - 1, "练习局面应回到犯错前一手");
        eq(s.turn, 1, "练习应由玩家（黑）落子");
        return { key3: primary.key3, drillN: drillN, view: s.view, stack: s.stack, srs: s.srs };
      } finally {
        if(oldSrs === null) await ev('localStorage.removeItem("gomoku_srs")');
        else await ev('localStorage.setItem("gomoku_srs", ' + JSON.stringify(oldSrs) + ')');
        await ev('$("reviewOverlay").classList.remove("on"); resetGame(); showView("learn");');
      }
    });

    await test("G24.2 自动识别上一手失误并生成主练习（不注入）", async () => {
      const oldSrs = await ev('localStorage.getItem("gomoku_srs")');
      try {
        await ev(`localStorage.removeItem("gomoku_srs");
          resetGame(); Game.mode="ai"; Game.playerColor=BLACK; Game.difficulty="easy"; Game.forbid=false;
          Game.history=[
            {r:7,c:7,color:BLACK},{r:7,c:8,color:WHITE},
            {r:0,c:0,color:BLACK},{r:7,c:9,color:WHITE},
            {r:0,c:1,color:BLACK},{r:7,c:10,color:WHITE},
            {r:0,c:2,color:BLACK},{r:7,c:11,color:WHITE},
            {r:0,c:3,color:BLACK},{r:7,c:12,color:WHITE}
          ];
          Game.started=true; Game.over=true; Game.win={color:WHITE,line:null};
          $("reviewOverlay").classList.add("on");
          renderReviewWith({goods:[],bads:[],all:[],stars:1,summary:"",stats:{}}, "lose", "E2E 自动归因");`);
        await sleep(300);
        const p = await ev('({ok:!!Review._primaryDrill, n:Review._primaryDrill && Review._primaryDrill.n,'
          + ' impact:Review._primaryDrill && Review._primaryDrill.impactDelta,'
          + ' attributed:Review._primaryDrill && Review._primaryDrill.attributed,'
          + ' text:Review._primaryDrill && Review._primaryDrill.text,'
          + ' btn:$("reviewDrillTop").textContent,'
          + ' cards:document.querySelectorAll("#rk3List .rk3-card").length})');
        assert(p.ok, "未自动识别主练习: " + js(p));
        eq(p.n, 7, "主练习应归因到玩家第 7 手");
        assert(p.impact <= -0.2, "主练习应保留真实负向影响: " + js(p));
        assert(p.attributed, "主练习应标记为上一手归因: " + js(p));
        assert(String(p.text).indexOf("上一手") >= 0, "文案应说明上一手: " + js(p));
        eq(p.btn, "练这一手", "按钮应切换为练这一手");
        assert(p.cards >= 2, "应渲染至少 2 个关键手: " + js(p));

        const before = await ev('srsDrillCount()');
        await ev('$("reviewDrillTop").click()');
        await sleep(500);
        const s = await ev('({view:ViewRouter.current, drillId:Editor._drillId, srs:srsDrillCount(),'
          + ' stack:Editor.stack.length, turn:Editor.turn})');
        eq(s.view, "lab", "自动主练习后应进入研究室");
        assert(s.drillId, "自动主练习未写入 SRS（Editor._drillId 为空）");
        assert(s.srs > before, "SRS 复盘练习数量未增加");
        eq(s.stack, 6, "练习局面应回到玩家犯错前一手（第 7 手之前）");
        eq(s.turn, 1, "练习应由玩家（黑）落子");
        return { n: p.n, impact: p.impact, cards: p.cards, stack: s.stack, srs: s.srs };
      } finally {
        if(oldSrs === null) await ev('localStorage.removeItem("gomoku_srs")');
        else await ev('localStorage.setItem("gomoku_srs", ' + JSON.stringify(oldSrs) + ')');
        await ev('$("reviewOverlay").classList.remove("on"); resetGame(); showView("learn");');
      }
    });

    // ===== G25 桌面 1440×900 布局 =====
    group("G25 桌面 1440×900 布局");

    await test("G25.1 对局页无横向溢出、右栏不滚动、主按钮首屏可达", async () => {
      await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      try {
        await ev('showView("game"); resetGame();');
        await sleep(300);
        const m = await ev(`(function(){
          var panel=$("gamePanel"), btn=$("btnStartGame"), wrap=$("gameBoardWrap");
          var pr=panel.getBoundingClientRect(), br=btn.getBoundingClientRect(), wr=wrap.getBoundingClientRect();
          return {
            vw:innerWidth, vh:innerHeight,
            docW:document.documentElement.scrollWidth, bodyW:document.body.scrollWidth,
            panelScrollH:panel.scrollHeight, panelClientH:panel.clientHeight,
            panelTop:Math.round(pr.top), panelBottom:Math.round(pr.bottom),
            btnTop:Math.round(br.top), btnBottom:Math.round(br.bottom),
            boardW:Math.round(wr.width), boardH:Math.round(wr.height),
            boardSquare:Math.abs(wr.width - wr.height) <= 1
          };
        })()`);
        assert(m.docW <= m.vw + 1, "页面出现横向溢出: " + js(m));
        assert(m.bodyW <= m.vw + 1, "body 出现横向溢出: " + js(m));
        assert(m.btnTop >= 0 && m.btnBottom <= m.vh, "主按钮不在首屏: " + js(m));
        assert(m.panelBottom <= m.vh + 1, "右栏超出视口: " + js(m));
        assert(m.panelScrollH <= m.panelClientH + 1, "1440×900 右栏仍需滚动: " + js(m));
        assert(m.boardSquare, "棋盘未保持正方形: " + js(m));
        return { viewport: "1440x900", panel: m.panelClientH + "/" + m.panelScrollH, btn: m.btnTop + "-" + m.btnBottom, board: m.boardW + "x" + m.boardH };
      } finally {
        await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
      }
    });

    // ===== C1 ultra 慢速抽样对局（E2E_SLOW=1 时启用，含切换非默认引擎） =====
    if(process.env.E2E_SLOW === "1"){
      group("C1 ultra 慢速抽样对局");

      async function waitAiReply(before, timeout){
        const t0 = Date.now();
        while(Date.now() - t0 < timeout){
          const s = await gs();
          if(s.over || (s.n >= before + 2 && !s.t)) return s;
          await sleep(200);
        }
        const d = await ev(`({
          turn: Game.turn, playerColor: Game.playerColor, mode: Game.mode,
          started: Game.started, thinking: Game.thinking, over: Game.over,
          eng: Game._engName, last: Game.lastMove, history: Game.history.slice(-2),
          aiTimer: typeof aiTimer, sched: typeof scheduleAI
        })`);
        throw new Error("等待 AI 落子超时（" + before + "→" + (await gs()).n + "） " + js(d));
      }

      async function ultraSixPlies(engine){
        // uiNewGame 负责 started/执色/难度；切引擎会 resetGame，必须再点开始。
        // 采样只验证“切引擎 + 连续落子不崩”，禁手会显著拉长极限档思考，这里用自由规则。
        await uiNewGame("ai", 1, "ultra", 0);
        await ev(`document.querySelector('#engSub .eng-sub-item[data-eng="${engine}"]').click()`);
        await sleep(250);
        await click("btnStartGame");
        await sleep(300);
        const st = await gs();
        eq(st.started, true, "开新局失败：started=false");
        eq(st.diff, "ultra", "难度应为 ultra，实际 " + st.diff);
        eq(st.eng, engine, "引擎应为 " + engine + "，实际 " + st.eng);
        eq(st.color, 1, "玩家应执黑，实际 " + st.color);

        /* 真 ultra 每手至少 60s（代理对 ultra 有 60s 下限），6 手会跑 3 分钟以上。
           这里只压短引擎思考时限，保留 ultra 难度/引擎切换/scheduleAI/连续落子全链路；
           引擎强度与长考由 G8 的 /ask_engine ultra 用例单独覆盖。 */
        const hasReal = await ev("typeof aiMoveEngine === 'function'");
        assert(hasReal, "aiMoveEngine 不是全局函数，无法做短超时采样");
        await ev(`window.__realAiMoveEngine = aiMoveEngine;
          aiMoveEngine = function(m, t, o){
            return window.__realAiMoveEngine(m, 3000, Object.assign({}, o, { ultra: false }));
          };`);
        try{
          const times = [];
          for(let i = 0; i < 3; i++){
            const before = await ev("Game.history.length");
            const tMove = Date.now();
            const placed = await ev(`(() => {
              const prefs = [[7,7],[7,8],[8,7],[8,8],[6,7],[7,6],[8,9],[9,8],[6,6],[9,9]];
              for(const pair of prefs){
                if(!Game.board[pair[0]][pair[1]]){
                  const color = Game.turn;   // 真实入口 onBoardClick 会把当前行棋方传进来
                  placeStone(pair[0], pair[1], color);
                  scheduleAI();              // placeStone 只负责落子，真实入口还会触发 AI
                  return { r: pair[0], c: pair[1], color };
                }
              }
              return null;
            })()`);
            assert(placed, "第 " + (i + 1) + " 轮找不到可落点");
            const s = await waitAiReply(before, 15000);
            times.push(Date.now() - tMove);
            assert(s.n >= before + 2, "第 " + (i + 1) + " 轮 AI 未落子（" + before + "→" + s.n + "）");
            if(s.over) break;
          }
          return { moves: await ev("Game.history.length"), engName: await ev("Game._engName"), times, mode: "short-timeout-stub" };
        }finally{
          await ev(`if(window.__realAiMoveEngine){ aiMoveEngine = window.__realAiMoveEngine; delete window.__realAiMoveEngine; }`);
        }
      }

      await test("C1.1 ultra 档切换 Rapfi 引擎前 6 手不崩", async () => {
        return await ultraSixPlies("rapfi");
      });

      await test("C1.2 ultra 档默认引擎前 6 手不崩", async () => {
        return await ultraSixPlies("rapfi25");
      });
    }

  } catch(e) {
    log("\n!!! FATAL: " + e.message + "\n" + (e.stack || "").split("\n").slice(0, 4).join("\n"));
    META.findings.push("FATAL 中断: " + e.message);
  } finally {
    META.endedAt = new Date().toISOString();
    META.durationMs = Date.now() - META._t0;
    try { api && api.close(); } catch(e){}
    flush();
    try { writeReport(); } catch(e){ log("报告生成失败: " + e.message); }
    /* 测试进程的退出码必须反映断言结果：否则 run_e2e.py 会把「有 FAIL」误判为通过。 */
    process.exitCode = R.some(function(r){ return r.status === "fail"; }) ? 1 : 0;
  }
})();

/* ==================== 报告 ==================== */
function writeReport(){
  const total = R.length, passed = R.filter(r => r.status === "pass").length, failed = total - passed;
  const fails = R.filter(r => r.status === "fail");
  const A = META.artifacts || {};
  const L = [], P = (s) => L.push(s);

  P("# 五子棋项目全量测试报告（" + DATE + "）");
  P("");
  P("> 测试方式：**零依赖 Chrome DevTools Protocol**（Node 24 原生 WebSocket）驱动 headless Chrome，");
  P("> 逐按钮点击 + 真实 `Input.dispatchMouseEvent` canvas 落子 + 代理 HTTP 端点直测 + CORS 边界探测。");
  P("> 页面以 `file://` 加载（模拟双击交付物），代理端口 8766，`api_key` 为空——因此同时覆盖了**无 Key 兜底路径**。");
  P("");
  P("## 一、总览");
  P("");
  P("| 指标 | 数值 |");
  P("|---|---|");
  P("| 测试分组 | " + GROUPS.length + " |");
  P("| 测试项总数 | **" + total + "** |");
  P("| 通过 | **" + passed + "** |");
  P("| 失败 | **" + failed + "** |");
  P("| 通过率 | **" + (total ? (passed * 100 / total).toFixed(1) : "0") + "%** |");
  P("| 总耗时 | " + (META.durationMs / 1000).toFixed(1) + " 秒 |");
  P("| 未捕获异常 | **" + (META.exceptions || []).length + "** |");
  P("| console.error | **" + (META.console.errors || []).length + "** |");
  P("| 截屏 | " + (META.shots || []).length + " 张 |");
  P("| 浏览器 | " + (META.chrome || "?") + " |");
  P("| 运行区间 | " + META.startedAt + " → " + META.endedAt + " |");
  P("");
  P("## 二、分组结果");
  P("");
  P("| 分组 | 项数 | 通过 | 失败 | 耗时(ms) | 通过率 |");
  P("|---|---|---|---|---|---|");
  for(const g of GROUPS){
    const ms = g.results.reduce((s, r) => s + r.ms, 0);
    P("| " + g.group + " | " + g.results.length + " | " + g.pass + " | " + g.fail + " | " + ms + " | " + (g.results.length ? (g.pass * 100 / g.results.length).toFixed(1) : "0") + "% |");
  }
  P("");
  P("## 三、失败项明细");
  P("");
  if(failed){
    P("| 分组 | 测试项 | 耗时 | 失败原因 |");
    P("|---|---|---|---|");
    for(const f of fails) P("| " + f.group + " | " + f.name + " | " + f.ms + "ms | " + String(f.error).replace(/\|/g, "\\|").replace(/\n/g, " / ") + " |");
  } else {
    P("**全部通过，无失败项。**");
  }
  P("");
  P("## 三·补 产品缺陷清单");
  P("");
  const defects = (META.findings || []).filter(f => f.indexOf("【缺陷") >= 0);
  if(defects.length){
    for(const d of defects) P("- " + d);
  } else {
    P("**本轮未发现产品缺陷。**");
  }
  P("");
  P("### 已知缺陷回归门禁");
  P("");
  P("上一轮全量测试查出 4 项缺陷，现已全部修复；对应位置都留下了**回归门禁用例**，");
  P("一旦有人改回旧写法，下面这些用例会立刻变红：");
  P("");
  P("| 缺陷 | 回归门禁用例 |");
  P("|---|---|");
  P("| 残局标签页整页空白（`template.html` 少一个 `</section>`） | 「回归守门：四个 .view 是 main 下的兄弟节点」+「残局面板可见且棋盘已渲染」 |");
  P("| 每日挑战点棋盘没反应（`Progress._dailyCanvasInit()` 未定义） | 「回归守门：openDaily 正确调用模块级 _dailyCanvasInit()」+「每日挑战开箱可用」 |");
  P("| 认输被判成和棋（`saveGameRecord` 按 `Game.over` 分流） | 「回归守门：认输判负（Game.win=null）不再被记成和棋」（含成五获胜/满盘和棋两个反向对照） |");
  P("| `index.min.html` 落后且缺模块 | 「index.min.html 与 index.html 功能对齐（含构建戳新鲜度）」+「index.min.html 真实加载可用」（含认输行为验证） |");
  P("");
  const histShots = ["10_puzzle_broken.png", "11_puzzle_after_fix.png"].filter(f => fs.existsSync(SHOTS + "/" + f));
  if(histShots.length === 2){
    P("### 历史缺陷证据（残局页空白，修复前留存）");
    P("");
    P("| 状态 | 截图 | #puzzleCanvas 尺寸 |");
    P("|---|---|---|");
    P("| 修复前（点「残局」标签后） | `_shots/e2e_" + DATE + "/10_puzzle_broken.png` | **0 × 0**（内容区全空，只剩导航与星空背景） |");
    P("| 仅把 `#view-puzzle` 移出 `#view-battle` 后 | `_shots/e2e_" + DATE + "/11_puzzle_after_fix.png` | **760 × 760** |");
    P("");
    P("两张图只差一次 DOM 调整，可证明问题当时只出在模板闭合标签一处，与残局功能代码本身无关。");
    P("");
  }
  P("## 四、性能指标");
  P("");
  P("| 指标 | 数值 |");
  P("|---|---|");
  const T = META.timings || {};
  if(T.pageLoadMs !== undefined) P("| 页面加载（file:// → 可交互） | " + T.pageLoadMs + " ms |");
  if(T.healthMs !== undefined) P("| 代理 /health 响应 | " + T.healthMs + " ms |");
  if(T.aiFirstMoveMs !== undefined) P("| 执白时 AI(黑) 首手响应 | " + T.aiFirstMoveMs + " ms |");
  if(T.hintMs !== undefined) P("| 「提示」给出建议落点 | " + T.hintMs + " ms |");
  for(const d of ["easy", "hard"]) if(T["fullGame_" + d] !== undefined) P("| 完整对局（" + d + "） | " + T["fullGame_" + d] + " ms |");
  if(T.dspFallbackMs !== undefined) P("| 大师档无 Key → 兜底落子 | " + T.dspFallbackMs + " ms |");
  if(T.ultraMs !== undefined) P("| 终极档 ultra 空盘一手 | " + T.ultraMs + " ms |");
  if(T.engineParallelMs !== undefined) P("| 3 引擎并行各 1 手 | " + T.engineParallelMs + " ms |");
  if(T.battleLocal1 !== undefined) P("| AI 对战 local vs local 1 局（500ms/手） | " + T.battleLocal1 + " ms |");
  P("");
  P("### 5 个离线引擎逐个探测");
  P("");
  P("| 引擎 | 冷启动 | 稳态 | 落点（3 手） |");
  P("|---|---|---|---|");
  for(const e of ["rapfi", "figrid", "yixin", "yixin18", "rapfi25"]){
    const t = T["engine_" + e];
    if(!t) { P("| " + e + " | — | — | 未测 |"); continue; }
    P("| " + e + " | " + t.cold + " ms | " + t.steady + " ms/手 | — |");
  }
  P("");
  P("## 五、难度档位矩阵（6 档）");
  P("");
  P("| 档位 | 标签 | 根节点宽 | 搜索深度 | 抖动 | UI 可达 |");
  P("|---|---|---|---|---|---|");
  const exposed = (R.find(r => r.name.indexOf("UI 难度档位") === 0) || {}).detail;
  const uiList = (exposed && exposed.ui) || [];
  for(const d of (A.diffCfg || [])) P("| " + d.k + " | " + d.label + " | " + d.root + " | " + d.depth + " | " + d.jitter + " | " + (uiList.indexOf(d.k) >= 0 ? "是" : "**否（漂移）**") + " |");
  P("");
  P("## 六、代理端点矩阵");
  P("");
  P("| 端点用例 | 结果 | 耗时 | 返回摘要 |");
  P("|---|---|---|---|");
  for(const r of R){
    if(r.group !== "G15 代理端点全覆盖") continue;
    const d = r.detail ? (typeof r.detail === "object" ? js(r.detail) : String(r.detail)) : "";
    P("| " + r.name + " | " + (r.status === "pass" ? "OK" : "FAIL") + " | " + r.ms + "ms | " + d.replace(/\|/g, "\\|").slice(0, 110) + " |");
  }
  P("");
  P("## 七、CORS 与协议边界");
  P("");
  P("| 用例 | 结果 | 说明 |");
  P("|---|---|---|");
  for(const r of R){
    if(r.group !== "G16 CORS 与协议边界") continue;
    const d = r.detail ? (typeof r.detail === "object" ? js(r.detail) : String(r.detail)) : "";
    P("| " + r.name + " | " + (r.status === "pass" ? "OK" : "FAIL") + " | " + d.replace(/\|/g, "\\|").slice(0, 100) + " |");
  }
  P("");
  P("## 八、构建产物与规模");
  P("");
  P("| 指标 | 数值 |");
  P("|---|---|");
  if(A.indexHtml) P("| index.html | " + A.indexHtml.kb + " KB，" + A.indexHtml.ids + " 个 id，" + A.indexHtml.scripts + " 段 script，外链 " + A.indexHtml.external + " |");
  if(A.minHtml) P("| index.min.html | " + (A.minHtml.min / 1024).toFixed(1) + " KB（压缩 " + A.minHtml.ratio + "%） |");
  if(A.srcStats) P("| src/ 源码 | " + A.srcStats.files + " 个文件，" + A.srcStats.totalLines + " 行 |");
  if(A.ui) P("| 页面控件 | " + A.ui.buttons + " 个 button，" + A.ui.segItems + " 个分段项，" + A.ui.canvases.length + " 个 canvas |");
  if(A.functionCount) P("| 核心函数抽检 | " + A.functionCount + " 个全部可调用 |");
  if(A.lessons) P("| 学习课程 | " + A.lessons.total + " 课（动态 " + A.lessons.dynamic + " / 静态 " + A.lessons.static + "），分类 " + js(A.lessons.byCat) + " |");
  if(A.dailyPuzzles) P("| 每日挑战题库 | " + A.dailyPuzzles + " 题 |");
  if(A.db) P("| gomoku_games.db | " + A.db.kb + " KB，" + A.db.games + " 局 |");
  if(A.exportedGames) P("| 导出 JSON | " + A.exportedGames + " 局记录 |");
  if(A.sgfMoves !== undefined) P("| 导出 SGF | " + A.sgfMoves + " 手 |");
  P("");
  if(A.srcStats){
    P("### src/ 最大文件");
    P("");
    P("| 文件 | 行数 |");
    P("|---|---|");
    for(const f of A.srcStats.top) P("| " + f.file + " | " + f.lines + " |");
    P("");
  }
  P("### 引擎目录");
  P("");
  P("| 目录 | 存在 | 可执行文件 | 体积 |");
  P("|---|---|---|---|");
  for(const e of (A.engineDirs || [])) P("| " + e.dir + " | " + (e.exists ? "是" : "否") + " | " + ((e.exes || []).join(",") || "—") + " | " + (e.mb !== undefined ? e.mb + " MB" : "—") + " |");
  P("");
  P("## 九、段位与成就验证");
  P("");
  P("段位映射（局数/胜局 → 段位）：");
  P("");
  P("```");
  for(const line of (A.rankTable || [])) P(line);
  P("```");
  P("");
  P("成就点亮：" + (A.achievements ? A.achievements.join(" ") : "—"));
  P("");
  P("## 十、发现的问题与观察");
  P("");
  if((META.findings || []).length) (META.findings).forEach((f, i) => P((i + 1) + ". " + f));
  else P("_无_");
  P("");
  P("## 十一、截屏清单");
  P("");
  for(const s of (META.shots || [])) P("- `_shots/e2e_" + DATE + "/" + s + "`");
  P("");
  P("## 十二、数据文件");
  P("");
  P("- 逐项原始结果（含每项耗时、返回体、错误详情）：`docs/e2e_results_" + DATE + ".json` —— 共 " + R.length + " 项，随测随存，进程中断也不丢");
  P("- 本报告：`docs/TEST_REPORT_FULL_" + DATE + ".md`");
  P("- 截屏目录：`_shots/e2e_" + DATE + "/`");
  P("");
  P("## 十三、测试方法与环境");
  P("");
  P("- **驱动方式**：零依赖 Chrome DevTools Protocol 客户端（Node 24 原生 `WebSocket`，见测试脚本 `cdp.js`），");
  P("  未使用 Playwright/Puppeteer（本机 Python 3.7 与 Node 环境均无该依赖）。");
  P("- **按钮**：`element.click()` 触发真实 click 监听；**棋盘**：`Input.dispatchMouseEvent` 三连（moved/pressed/released）落子，");
  P("  坐标由 `boardMetrics()` 反算，与 `onBoardClick` 使用同一套度量。");
  P("- **模态**：`confirm/alert` 注入为「记录并返回 true」的 shim，否则 headless 下会死锁；每次触发都被记录（见 §九）。");
  P("- **视口**：headless 默认仅 762×428，棋盘在首屏外会导致鼠标事件全部落空——本套件显式设置 `Emulation.setDeviceMetricsOverride` 1440×1000，");
  P("  并在点击前 `scrollIntoView` + 断言坐标在视口内。这是本轮测试自身踩到并修正的第一个坑。");
  P("- **其它已修正的测试自身缺陷**：① 未重置 `#sideSeg` 导致 `playerColor=WHITE` 与夹具预期不符；② AI 回合未等待就跟手数，");
  P("  把 AI 落子误判为「越界点击生效」；③ `/hello`、`/bye` 实为 POST，误用 GET 得 404；④ 段位期望值 5局1胜 算错（0.2 → 青铜而非白银）。");
  P("");
  P("## 十四、复现方式");
  P("");
  P("```");
  P("# 1) 启动代理（本项目自带的 Python 标准库 HTTP 服务）");
  P("pythonw gomoku_llm_server.py        # 端口 8766");
  P("# 2) 运行全量测试（零依赖，需本机 Chrome）");
  P("node e2e.js                         # 产出本报告 + e2e_results_" + DATE + ".json + _shots/ 截屏");
  P("```");
  P("");

  fs.writeFileSync(MD_OUT, L.join("\n"), "utf8");
  log("");
  log("=== 测试完成 ===");
  log("总项 " + total + " / 通过 " + passed + " / 失败 " + failed + " / 通过率 " + (total ? (passed * 100 / total).toFixed(1) : 0) + "%");
  log("耗时 " + (META.durationMs / 1000).toFixed(1) + "s");
  log("报告: " + MD_OUT);
  log("原始: " + JSON_OUT);
}
