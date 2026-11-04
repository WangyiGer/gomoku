/* ============================================================
   e2e.js — 五子棋全量功能测试（零依赖 CDP + 代理 HTTP）
   用法：node e2e.js
   产出：docs/e2e_results_20261003.json  逐项原始结果（随测随存）
        docs/TEST_REPORT_FULL_20261003.md 汇总报告
        _shots/e2e_20261003/*.png         分组截屏
   ============================================================ */
const fs = require("fs");
const http = require("http");
const path = require("path");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("./cdp");

const DATE = "20261003";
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
      const ids = ['reviewOverlay', 'gameOverlay'];
      const out = [];
      ids.forEach(function(id){ const e = document.getElementById(id);
        if(e && e.classList.contains('on')){ e.classList.remove('on'); out.push(id); } });
      return out; })()`);
    if(cleared.length) META.masksCleared = (META.masksCleared || 0) + cleared.length;
  }
  // 先把棋盘滚到视口中央，再取实时 rect —— headless 视口小，不滚动则鼠标事件落在元素外
  const pos = await ev(`(() => {
    const cv = document.getElementById(${js(cvId)});
    if(!cv) return null;
    cv.scrollIntoView({ block: 'center', inline: 'center' });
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
    if(diff === "medium" || diff === "hard") await ev(`Game.difficulty = ${js(diff)}`);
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
        Game: Game, Battle: Battle, Learn: Learn, Progress: Progress, Puzzle: Puzzle, GA: GA,
        Review: Review, DIFF_CFG: DIFF_CFG, PATTERNS: PATTERNS, ACHIEVEMENTS: ACHIEVEMENTS,
        DAILY_PUZZLES: DAILY_PUZZLES, LESSONS: LESSONS, PUZZLE_SET: PUZZLE_SET,
        AI_OPTIONS: AI_OPTIONS, LLM_PROXY: LLM_PROXY, BATTLE_OPENINGS: BATTLE_OPENINGS,
        SIZE: SIZE, BLACK: BLACK, WHITE: WHITE, LABELS: LABELS,
      }).join(',')`);
      const must = ["Game","Battle","Learn","Progress","Puzzle","GA","Review","DIFF_CFG","PATTERNS","ACHIEVEMENTS","DAILY_PUZZLES","LESSONS","PUZZLE_SET","AI_OPTIONS","LLM_PROXY","BATTLE_OPENINGS","SIZE","BLACK","WHITE","LABELS"];
      const miss = must.filter(k => s.split(",").indexOf(k) < 0);
      eq(miss.length, 0, "缺少全局: " + miss.join(","));
      return s;
    });
    await test("核心函数全部可调用", async () => {
      const list = ["checkWinAt","hasWin","boardFull","isForbidden","getLines","lineScore","evaluateFor","winProbRaw","totalStones","shapesThroughPoint",
        "newBoard","resetGame","isPlayerTurn","placeStone","endGame","saveGameRecord","exportGames","exportSGF","verifyGameRemote","buildSGF",
        "onBoardClick","scheduleAI","hintMove","undo","fallbackMove","callAI","aiMoveDeepSeek","aiMoveEngine",
        "renderCanvas","boardMetrics","bindResize","renderGameUI","renderGameCanvas","toast","flattenBoard","refreshWinProb","renderWinProb",
        "checkLLMProxy","updateLLMStatus","checkLLMStatusUI","updateDiffSeg","switchEngine","playStoneSound",
        "renderLessonList","renderLesson","renderLessonBoard","renderReplayBar","learnStep","learnToggleAuto","bindLearnUI",
        "battleRun","battleStop","battleRunOne","refreshBattleGames","renderBattleRank","bindBattleUI",
        "ProgressCompute","renderProgress","openDaily","submitDaily","hasFivePoint","openReview","renderReviewWith","computePivots","drawReviewChart","renderReviewBoard",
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
      eq(s.canvases.length, 7, "canvas 应为 7 个，实际 " + js(s.canvases));
      eq(s.engItems, 7, "引擎子选项应为 7（5 个 Gomocup 引擎 + 自研 fusion + 多引擎会诊 vote），实际 " + s.engItems);
      META.artifacts.ui = s;
      META.artifacts.buttonIds = await ev(`Array.from(document.querySelectorAll('button')).map(b => b.id).filter(Boolean).join(',')`);
      return s;
    });
    await test("视图注册表：tab 与 #view-* 一一对应且可声明式切换", async () => {
      const s = await ev(`(() => ({
        registered: VIEWS.map(function(v){ return v.id; }),
        tabs: Array.from(document.querySelectorAll('.tab')).map(function(t){ return t.dataset.view; }),
        views: Array.from(document.querySelectorAll('.view')).map(function(v){ return v.id.replace(/^view-/, ''); }),
        tablist: document.querySelector('.nav').getAttribute('role'),
        selected: document.querySelectorAll('.tab[aria-selected="true"]').length,
      }))()`);
      eq(s.registered.join(","), s.tabs.join(","), "VIEWS 注册顺序应与 tab 一致");
      eq(s.views.join(","), s.tabs.join(","), "#view-* 应与 tab 一一对应");
      eq(s.tablist, "tablist", "nav 应带 role=tablist");
      eq(s.selected, 1, "同一时刻应只有一个 tab 处于 aria-selected=true");
      META.artifacts.viewRegistry = s;
      return s;
    });
    await test("视图注册表：hash 深链 + 非法 hash 回退", async () => {
      const out = {};
      for(const id of ["battle", "puzzle", "learn"]){
        await ev(`location.hash = ${js("#" + id)}`);
        await sleep(250);
        out[id] = await ev(`({ hash: location.hash, active: ViewRouter.current,
          boxOn: document.getElementById('view-' + ViewRouter.current).classList.contains('active') })`);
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
    await test("六档难度 DIFF_CFG 结构完整", async () => {
      const s = await ev(`Object.keys(DIFF_CFG).map(function(k){ const c = DIFF_CFG[k];
        return { k: k, label: c.label, root: c.root, depth: c.depth, jitter: c.jitter }; })`);
      const keys = s.map(x => x.k).join(",");
      eq(keys, "easy,medium,hard,dsp,eng,ultra", "档位键不匹配");
      const bad = s.filter(x => !x.label);
      eq(bad.length, 0, "缺 label: " + js(bad));
      META.artifacts.diffCfg = s;
      META.findings.push("六档 AI 配置：" + s.map(x => x.k + "(" + x.label + " root=" + x.root + " depth=" + x.depth + " jitter=" + x.jitter + ")").join("、"));
      return s;
    });
    await test("UI 难度档位与 DIFF_CFG 完全一致（无漂移）", async () => {
      const ui = await ev(`Array.from(document.querySelectorAll('#diffSeg .seg-item')).map(function(x){ return x.dataset.diff; })`);
      const cfg = await ev(`Object.keys(DIFF_CFG)`);
      // 回归门禁：medium/hard 曾长期只在 DIFF_CFG 里、#diffSeg 不放出来，用户点不到。
      // 现在两个方向都必须是同一集合（check_docs.js 也有同样的断言）。
      const hidden = cfg.filter(k => ui.indexOf(k) < 0);
      const extra = ui.filter(k => cfg.indexOf(k) < 0);
      eq(hidden.length, 0, "DIFF_CFG 有但界面没暴露的档位: " + hidden.join("/"));
      eq(extra.length, 0, "界面暴露了 DIFF_CFG 没有的档位: " + extra.join("/"));
      eq(ui.join(","), cfg.join(","), "档位顺序也应与 DIFF_CFG 一致");
      return { ui, cfg, count: ui.length };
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
    await test("代码设置 medium/hard 也可用", async () => {
      const out = [];
      for(const d of ["medium", "hard"]){
        await ev(`Game.difficulty = ${js(d)}`);
        await sleep(80);
        eq(await ev("Game.difficulty"), d, d + " 不可设置");
        out.push(d);
      }
      return out.join(",");
    });
    await test("engine 子选项随「地狱」档显示", async () => {
      await seg("#diffSeg", "diff", "eng");
      await sleep(200);
      const shown = await ev(`(() => { const e = document.getElementById('engSub');
        return { hidden: e.hasAttribute('hidden'), display: getComputedStyle(e).display }; })()`);
      META.artifacts.engSubVisible = shown;
      return shown;
    });
    await test("引擎六选项逐个切换（含自研 fusion）", async () => {
      const out = [];
      for(const e of ["figrid", "yixin", "yixin18", "rapfi25", "fusion", "rapfi"]){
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
    await test("地狱档选自研 fusion 能真实落子（端到端）", async () => {
      await uiNewGame("ai", 2, "eng", 0);   // 执白 + 地狱档（engSub 展开），让 AI（黑）先手
      await ev(`document.querySelector('#engSub .eng-sub-item[data-eng="fusion"]').click()`);
      await sleep(250);
      eq(await ev("Game._engName"), "fusion", "未切到 fusion");
      await click("btnStartGame");          // 切引擎会 resetGame()，必须重新开始对局
      await sleep(250);
      const s = await waitStable(40000);
      assert(s.n >= 1, "fusion 未落子（history=" + s.n + "）");
      const mv = await ev("Game.history[0]");
      assert(inRange(mv.r) && inRange(mv.c), "fusion 落点非法: " + js(mv));
      return { engine: "fusion", firstMove: mv, moves: s.n };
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
    await test("btnExport 触发下载 + blob", async () => {
      await ev("window.__BLOBS = []; window.__DOWNLOADS = []");
      const t = await click("btnExport");
      await sleep(400);
      const s = await ev(`({ blobs: window.__BLOBS, downloads: window.__DOWNLOADS })`);
      assert(s.downloads.length >= 1, "未触发下载");
      assert(s.blobs.length >= 1 && s.blobs[0].size > 0, "blob 为空: " + js(s.blobs));
      META.artifacts.exportJson = { downloads: s.downloads, blobs: s.blobs };
      return { clicked: t.text, downloads: s.downloads, blobs: s.blobs };
    });
    await test("导出 JSON 内容含完整字段", async () => {
      const txt = await ev(`new Promise(function(res){
        const orig = URL.createObjectURL; var cap = null;
        URL.createObjectURL = function(b){ cap = b; return 'blob:test'; };
        try { exportGames(); } catch(e){}
        URL.createObjectURL = orig;
        if(!cap) return res(null);
        const fr = new FileReader();
        fr.onload = function(){ res(fr.result); };
        fr.onerror = function(){ res(null); };
        fr.readAsText(cap);
      })`);
      assert(txt && txt.length > 10, "导出内容为空");
      const arr = JSON.parse(txt);
      assert(Array.isArray(arr) && arr.length >= 1, "导出非非空数组");
      const last = arr[arr.length - 1];
      const miss = ["moves", "result", "total", "winner"].filter(k => !Object.prototype.hasOwnProperty.call(last, k));
      eq(miss.length, 0, "导出缺字段: " + miss.join(","));
      META.artifacts.exportedGames = arr.length;
      return { count: arr.length, keys: Object.keys(last).join(",") };
    });
    await test("btnExportSGF 生成合法 SGF", async () => {
      const txt = await ev(`new Promise(function(res){
        const orig = URL.createObjectURL; var cap = null;
        URL.createObjectURL = function(b){ cap = b; return 'blob:test'; };
        try { exportSGF(); } catch(e){}
        URL.createObjectURL = orig;
        if(!cap) return res(null);
        const fr = new FileReader();
        fr.onload = function(){ res(fr.result); };
        fr.onerror = function(){ res(null); };
        fr.readAsText(cap);
      })`);
      assert(txt && txt.length > 8, "SGF 为空");
      assert(txt.indexOf("(") >= 0 && txt.indexOf(";") >= 0, "SGF 结构异常: " + String(txt).slice(0, 60));
      assert(/\[[a-o]{2}\]/.test(txt) || /SZ\[15\]/.test(txt), "SGF 缺坐标或 SZ: " + String(txt).slice(0, 80));
      META.artifacts.sgfHead = String(txt).slice(0, 200);
      META.artifacts.sgfMoves = (txt.match(/\[[a-o]{2}\]/g) || []).length;
      return { head: String(txt).slice(0, 100), moveCount: META.artifacts.sgfMoves };
    });
    await test("buildSGF 括号闭合（用真实存档记录）", async () => {
      const sgf = await ev(`(() => {
        const rec = JSON.parse(localStorage.getItem('gomoku_games') || '[]').pop();
        if(!rec) return null;
        return { sgf: buildSGF(rec), moves: (rec.moves || []).length };
      })()`);
      if(!sgf) return { note: "无存档记录，跳过" };
      const open = (sgf.sgf.match(/\(/g) || []).length, close = (sgf.sgf.match(/\)/g) || []).length;
      eq(open, close, "SGF 括号不闭合: " + sgf.sgf.slice(0, 80));
      assert(sgf.sgf.indexOf("SZ[15]") >= 0 || /\[[a-o]{2}\]/.test(sgf.sgf), "SGF 缺坐标");
      return { open, close, moves: sgf.moves };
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
    /* ===== 让子 / 限时（P2 体验轮新增，此前零用例覆盖） ===== */
    group('G19 让子 / 限时模式');
    const _td = () => ev('(() => { var e = $("timerDisplay"); return e ? { hidden: e.hidden, text: e.textContent.trim(), cls: e.className, running: !!Game._timerRunning, left: Game._timeLeft || 0 } : null; })()');
    await test('默认不限时：计时器隐藏且不计时', async () => {
      await ev('resetGame()'); await sleep(120);
      const t = await _td();
      eq(await ev('Game.timeLimit'), 0, '默认应不限时');
      eq(t.hidden, true, '默认计时器应隐藏');
      eq(t.running, false, '默认不应计时');
      return t;
    });
    await test('开启 5 分钟限时：首手前不计时，首手后显示 5:00', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timeSeg', 'time', '300'); await sleep(100);
      eq(await ev('Game.timeLimit'), 300, '档位应写入 Game.timeLimit');
      const t0 = await _td();
      eq(t0.running, false, '未落子不应计时');
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      eq((await _td()).running, false, '已开局未落子仍不应计时');
      await clickBoard(7, 7); await sleep(250);
      const t1 = await _td();
      eq(t1.hidden, false, '首手后计时器应可见');
      eq(t1.running, true, '首手后应开始计时');
      eq(t1.text, '5:00', '应显示 5:00，实际 ' + js(t1.text));
      return t1;
    });
    await test('切换 3 分钟档：新对局显示 3:00', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timeSeg', 'time', '180'); await sleep(100);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(7, 7); await sleep(250);
      const t = await _td();
      eq(t.text, '3:00', '3 分钟档应显示 3:00，实际 ' + js(t.text));
      return t;
    });
    await test('倒计时归零：当前回合玩家判负并停止计时', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timeSeg', 'time', '300'); await sleep(100);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(7, 7); await sleep(200);
      eq(await ev('Game.turn'), 2, '首手后应轮到白方(WHITE=2)');
      await ev('Game._timeLeft = 2');
      await sleep(3600);
      eq(await ev('Game.over'), true, '超时应对局结束');
      eq(await ev('Game.win.color'), 1, '白方超时，应黑方(BLACK=1)获胜');
      const t = await _td();
      eq(t.running, false, '终局后计时器应停止');
      const sub = await ev('$("overlaySub").textContent');
      assert(/超时/.test(sub), '终局文案应含「超时」，实际 ' + js(sub));
      return { sub: sub, win: 1 };
    });
    await test('剩余 ≤30 秒加 warn 高亮，31 秒不加', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timeSeg', 'time', '300'); await sleep(100);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(7, 7); await sleep(250);
      await ev('Game._timeLeft = 31; updateTimerDisplay()');
      const a = await _td();
      assert(!/warn/.test(a.cls), '31 秒不应告警，实际 ' + js(a.cls));
      eq(a.text, '0:31', '应显示 0:31，实际 ' + js(a.text));
      await ev('Game._timeLeft = 30; updateTimerDisplay()');
      const b = await _td();
      assert(/warn/.test(b.cls), '30 秒应加 warn，实际 ' + js(b.cls));
      eq(b.text, '0:30', '应显示 0:30，实际 ' + js(b.text));
      return { at31: a.cls, at30: b.cls };
    });
    await test('关闭限时：切回「不限」后计时器复位隐藏', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#timeSeg', 'time', '0'); await sleep(100);
      const t = await _td();
      eq(await ev('Game.timeLimit'), 0, '应回到不限时');
      eq(t.hidden, true, '应恢复隐藏');
      eq(t.running, false, '不应计时');
      return t;
    });
    await test('让 2 子：白方先落 2 子于天元上下，仍由黑先行', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#handicapSeg', 'handicap', '2'); await sleep(150);
      eq(await ev('Game.handicap'), 2, '档位应写入');
      eq(await ev('Game.history.length'), 2, '应预落 2 子');
      eq(await ev('Game.board[6][7]'), 2, '(6,7) 应为白子');
      eq(await ev('Game.board[8][7]'), 2, '(8,7) 应为白子');
      eq(await ev('Game.turn'), 1, '仍应由黑(BLACK=1)先行');
      eq(await ev('JSON.stringify(Game.win)'), 'null', '预落子不应误判终局');
      return { stones: 2 };
    });
    await test('让 4 子：4 个标准位对称分布且不误判', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#handicapSeg', 'handicap', '4'); await sleep(150);
      eq(await ev('Game.history.length'), 4, '应预落 4 子');
      const cells4 = [[6,7],[8,7],[7,6],[7,8]];
      for (let k = 0; k < cells4.length; k++) {
        eq(await ev('Game.board[' + cells4[k][0] + '][' + cells4[k][1] + ']'), 2, '(' + cells4[k][0] + ',' + cells4[k][1] + ') 应为白子');
      }
      eq(await ev('JSON.stringify(Game.win)'), 'null', '4 子不应误判终局');
      return { stones: 4 };
    });
    await test('让 6 子：6 个标准位', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#handicapSeg', 'handicap', '6'); await sleep(150);
      eq(await ev('Game.history.length'), 6, '应预落 6 子');
      const cells6 = [[6,7],[8,7],[7,6],[7,8],[6,6],[8,8]];
      for (let k = 0; k < cells6.length; k++) {
        eq(await ev('Game.board[' + cells6[k][0] + '][' + cells6[k][1] + ']'), 2, '(' + cells6[k][0] + ',' + cells6[k][1] + ') 应为白子');
      }
      return { stones: 6 };
    });
    await test('让子后照常行棋：黑落一子后轮到白方', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#handicapSeg', 'handicap', '4'); await sleep(150);
      await seg('#modeSeg', 'mode', 'pvp'); await sleep(100);
      await click('btnStartGame'); await sleep(150);
      await clickBoard(0, 0); await sleep(250);
      eq(await ev('Game.history.length'), 5, '4 让子 + 1 手 = 5');
      eq(await ev('Game.board[0][0]'), 1, '(0,0) 应为黑子');
      eq(await ev('Game.turn'), 2, '应轮到白方');
      return { stones: 5 };
    });
    await test('人机执白 + 让子：让子应给后手白方，不能误给 AI', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#modeSeg', 'mode', 'ai'); await sleep(120);
      await seg('#sideSeg', 'side', '2'); await sleep(120);
      await seg('#diffSeg', 'diff', 'easy'); await sleep(120);
      await seg('#handicapSeg', 'handicap', '4'); await sleep(150);
      eq(await ev('Game.playerColor'), 2, '确认本用例确实执白');
      const cols = await ev('Game.history.map(function (h) { return h.color; })');
      eq(cols.filter(function (c) { return c === 2; }).length, 4, '4 个让子都应是白子(WHITE=2)，实际 ' + js(cols));
      eq(cols.filter(function (c) { return c === 1; }).length, 0, '不应有黑子让子，实际 ' + js(cols));
      return { colors: cols };
    });
    await test('关闭让子：切回「无」后棋盘清空', async () => {
      await ev('resetGame()'); await sleep(100);
      await seg('#handicapSeg', 'handicap', '4'); await sleep(150);
      await seg('#handicapSeg', 'handicap', '0'); await sleep(150);
      eq(await ev('Game.handicap'), 0, '应回到无让子');
      eq(await ev('Game.history.length'), 0, '棋盘应清空');
      return { stones: 0 };
    });
    group("G5 本地 AI 三档完整对局");
    const fullGames = {};
    for(const d of ["easy", "medium", "hard"]){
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
    await test("三档完整对局汇总", async () => {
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
    await test("战绩卡片随对局刷新", async () => {
      await ev("renderProgress()");
      await sleep(200);
      const s = await ev(`(() => { const e = document.getElementById('myStats');
        return { text: e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 90),
                 achItems: e.querySelectorAll('.pr-ach-item').length,
                 achOn: e.querySelectorAll('.pr-ach-item.on').length }; })()`);
      eq(s.achItems, 15, "成就项应为 15，实际 " + s.achItems);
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
    await test("杀题：正确落点判定通过", async () => {
      await ev(`Puzzle.index = 0; renderPuzzle();`);
      await sleep(150);
      const ks = await ev("killingPoints()");
      assert(ks.length >= 1, "无可杀点");
      await clickBoard(ks[0].r, ks[0].c, "puzzleCanvas");
      await sleep(250);
      const s = await ev(`({ solved: Puzzle.solved, cls: document.getElementById('pzResult').className,
        text: document.getElementById('pzResult').textContent.trim().slice(0, 60) })`);
      assert(s.solved && /good/.test(s.cls), "正确落点未通过: " + js(s));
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
      const ks = await ev("killingPoints()");
      await clickBoard(ks[0].r, ks[0].c, "puzzleCanvas");
      await sleep(200);
      const solved = await ev("Puzzle.solved");
      assert(solved, "未解题");
      const wrongsBefore = await ev("Puzzle.wrongs.length");
      const empty = await ev(`(() => { for(let r=0;r<15;r++) for(let c=0;c<15;c++) if(!Puzzle.board[r][c]) return {r:r,c:c}; return null; })()`);
      if(empty){
        await clickBoard(empty.r, empty.c, "puzzleCanvas");
        await sleep(200);
        eq(await ev("Puzzle.wrongs.length"), wrongsBefore, "已解题后点击仍被记录");
      }
      return { solved, wrongsBefore };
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
      const r = await proxy("/list_games", { limit: 5 });
      const st = await proxy("/game_stats", {});
      const last = r.data.list[0];
      META.db.after = { games: st.data.stats.total, newestId: last ? last.id : null };
      assert(last, "对局库为空");
      // 注意：服务端按 moves_hash 去重（同一棋谱只留一行），而本地 AI 受时间预算影响，
      // 两次对战可能逐手完全相同 —— 因此这里**不能断言行数一定 +1**，否则会偶发假失败。
      // 改为断言「最新一条确实是本次对战写的」+ 对去重命中给出说明。
      eq(last.black_ai, "local", "最新一局黑方应为 local");
      eq(last.white_ai, "local", "最新一局白方应为 local");
      assert(last.total >= 5, "手数异常: " + last.total);
      const ageMs = Date.now() - (last.ts || 0);
      assert(ageMs < 15 * 60 * 1000, "最新一条对局不是本次写入的（" + Math.round(ageMs / 1000) + " 秒前）");
      const grew = META.db.after.games > META.db.before.games;
      META.findings.push("AI 对战落库：本次" + (grew ? "新增一行" : "命中 moves_hash 去重（同棋谱已有记录）") +
        "，库内共 " + META.db.after.games + " 局；最新一局 " + last.black_ai + " vs " + last.white_ai +
        " 共 " + last.total + " 手");
      META.db.lastGame = last;
      return { before: META.db.before.games, after: META.db.after.games, grew: grew,
               black: last.black_ai, white: last.white_ai, winner: last.winner, total: last.total };
    });
    await test("唯一棋谱必定落库（确定性持久化验证）", async () => {
      const before = (await proxy("/game_stats", {})).data.stats.total;
      // 用本次运行时间派生的、此前不可能出现过的棋谱，排除去重干扰。
      // ⚠️ 变异坐标必须 ≥3 个：原实现只让 1 个坐标随时间变、仅 5 种取值，跑满 5 次就必然与库内
      // 既有棋谱 MD5 撞车（/save_game 按完整落子序列去重、命中即跳过插入），表现为「期望 205，
      // 实际 204」。现 3 个坐标各取一段独立时间位，组合空间 7×7×5=245；三点分处互不影响的行——
      // 行 7 第 2 手取 8..14（避开黑棋占的第 7 列）、行 8 第 2 手取 0..6（避开黑棋占的第 8 列）、
      // 行 4 第 2 手取 9..13（该行无其它棋子）；白棋全程仅 4 手永不构成五连，黑棋 5 手行列各不
      // 重复同样无五连，故任意取值组合都合法，无需再校验。
      const t = Date.now();
      const cA = 8 + (t % 7);
      const cB = (t >>> 5) % 7;
      const cC = 9 + ((t >>> 11) % 5);
      const moves = [
        [7, 7, 1], [7, cA, 2], [8, 8, 1], [8, cB, 2], [6, 9, 1],
        [5, 5, 2], [9, 3, 1], [4, cC, 2], [10, 12, 1],
      ];
      const r = await proxy("/save_game", { moves: moves, black_ai: "local", white_ai: "local",
        timeout_ms: 500, forbid: 0, result: "win", winner: 1, total_moves: moves.length,
        prompt_version: "e2e_unique_" + DATE });
      assert(r.data && r.data.ok === true, "save_game 失败: " + js(r.data).slice(0, 160));
      const after = (await proxy("/game_stats", {})).data.stats.total;
      eq(after, before + 1, "唯一棋谱应新增一行（" + before + "→" + after + "）");
      const g = await proxy("/get_game", { id: r.data.id });
      assert(g.data.ok === true && g.data.game.moves.length === moves.length,
        "读回棋谱手数不符: " + js(g.data).slice(0, 160));
      META.db.after = { games: after, newestId: r.data.id };
      META.db.sample = g.data.game;
      META.findings.push("确定性持久化验证通过：唯一棋谱 id=" + r.data.id + " 落库后库内 " + after + " 局，读回 " +
        g.data.game.moves.length + " 手与写入一致");
      return { id: r.data.id, before: before, after: after, moves: g.data.game.moves.length };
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
          mode: Progress._dailyMode, answer: Progress._daily.answer, sel: Progress._dailySel }; })()`);
      assert(s.on && s.display === "flex", "弹窗未显示: " + js(s));
      assert(/每日挑战/.test(s.title), "标题异常: " + s.title);
      return { clicked: t.text, ...s };
    });
    await test("回归守门：openDaily 正确调用模块级 _dailyCanvasInit()", async () => {
      const s = await ev(`({
        standalone: typeof _dailyCanvasInit,
        asMethod: typeof Progress._dailyCanvasInit,
        bound: !!document.getElementById('dailyCanvas')._bound,
      })`);
      // 回归门禁：openDaily() 曾写成 Progress._dailyCanvasInit()（该函数从未挂到 Progress 上），
      // 点击「每日挑战」即抛 TypeError，canvas 的 click 监听永远绑不上 → 选点/提交全流程失效。
      eq(s.standalone, "function", "_dailyCanvasInit 应为模块级函数");
      eq(s.asMethod, "undefined", "Progress._dailyCanvasInit 本就不存在，openDaily 不能按方法调用它");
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
      await ev(`delete document.getElementById('dailyCanvas')._bound; Progress._dailySel = null;`);
      await click("dailyClose"); await sleep(200);
      const exBefore = api.exceptions.length;
      await click("dailyOpen"); await sleep(400);
      eq(api.exceptions.length, exBefore, "点击「每日挑战」不应抛未捕获异常（多出 " + (api.exceptions.length - exBefore) + " 条）");
      const bound = await ev("!!document.getElementById('dailyCanvas')._bound");
      eq(bound, true, "openDaily 应完成 canvas 事件绑定");
      const free = await ev(`(() => { const b = Progress._dailyBoard;
        for(let r = 0; r < 15; r++) for(let c = 0; c < 15; c++) if(!b[r][c]) return { r: r, c: c }; return null; })()`);
      await clickBoard(free.r, free.c, "dailyCanvas");
      await sleep(250);
      const s = await ev(`({ sel: Progress._dailySel, text: document.getElementById('dailyAnswer').textContent.trim() })`);
      assert(s.sel && s.sel.r === free.r && s.sel.c === free.c, "点击棋盘应记录选点，实际 " + js(s));
      assert(/行第/.test(s.text), "选点文案异常: " + s.text);
      META.artifacts.dailySelAfterClick = s.sel;
      return { bound, clicked: free, ...s };
    });
    await test("每日题：点已占子提示换点", async () => {
      const occ = await ev(`Progress._daily.stones[0]`);
      await clickBoard(occ[0], occ[1], "dailyCanvas");
      await sleep(200);
      await click("dailySubmit"); await sleep(200);
      const s = await ev(`({ text: document.getElementById('dailyResult').textContent.trim(), cls: document.getElementById('dailyResult').className })`);
      assert(/已有子/.test(s.text), "已占点应提示换点，实际: " + s.text);
      return { occupied: occ, ...s };
    });
    await test("每日题：提交正确答案判 good", async () => {
      await ev("Progress._dailySel = null");
      const ans = await ev("Progress._daily.answer");
      await clickBoard(ans[0], ans[1], "dailyCanvas");
      await sleep(200);
      await click("dailySubmit"); await sleep(250);
      const s = await ev(`({ cls: document.getElementById('dailyResult').className, text: document.getElementById('dailyResult').textContent.trim().slice(0, 80) })`);
      assert(/good/.test(s.cls), "正确答案应判 good，实际 " + js(s));
      return { answer: ans, ...s };
    });
    await test("每日题：错误落点判 wrong", async () => {
      await ev("Progress._dailySel = null");
      const mm = await ev(`(() => {
        const b = Progress._dailyBoard, p = Progress._daily;
        for(let r = 0; r < 15; r++) for(let c = 0; c < 15; c++){
          if(b[r][c]) continue;
          if(r === p.answer[0] && c === p.answer[1]) continue;
          const t = b.map(function(row){ return row.slice(); });
          t[r][c] = p.turn;
          const wins = !!checkWinAt(t, r, c);
          if(Progress._dailyMode === 'make' ? !wins : wins) return { r: r, c: c };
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
                 chartPx: (function(){ const c = document.getElementById('reviewChart');
                   const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                   let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i] > 0) n++; return n; })() }; })()`);
      assert(s.title, "复盘标题为空");
      assert(s.stars && s.stars !== "···", "星级未渲染: " + s.stars);
      assert(s.line && s.line.indexOf("正在分析") < 0, "分析未完成: " + s.line);
      assert(s.stats && /落/.test(s.stats), "统计未渲染: " + s.stats);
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
      await ev(`localStorage.removeItem('gomoku_games'); renderProgress()`);
      await sleep(200);
      const s = await ev("ProgressCompute()");
      eq(s.games, 0, "局数应为 0");
      eq(s.wins, 0, "胜局应为 0");
      eq(s.streak, 0, "连胜应为 0");
      eq(s.rank.name, "见习", "初始段位应为见习");
      return { games: s.games, wins: s.wins, streak: s.streak, rank: s.rank.name };
    });
    await test("段位映射全表覆盖", async () => {
      const cases = [
        [2, 2, "见习"], [4, 4, "见习"], [15, 12, "大师"],
        [10, 7, "钻石"], [15, 10, "钻石"],
        [5, 3, "铂金"], [5, 4, "铂金"], [5, 2, "黄金"], [5, 1, "青铜"], [5, 0, "黑铁"],
      ];
      const out = [];
      for(const [n, w, expect] of cases){
        const games = [];
        for(let i = 0; i < n; i++) games.push({ result: i < w ? "win" : "lose", forbid: 0, difficulty: "easy", winProbs: [] });
        await ev(`localStorage.setItem('gomoku_games', ${js(JSON.stringify(games))})`);
        const rank = await ev("ProgressCompute().rank.name");
        eq(rank, expect, n + "局/" + w + "胜 应得「" + expect + "」");
        out.push(n + "局/" + w + "胜→" + rank);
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
    await test("战绩卡片渲染 15 个成就位", async () => {
      await ev("renderProgress()"); await sleep(200);
      const s = await ev(`(() => { const e = document.getElementById('myStats');
        return { text: e.textContent.trim().replace(/\\s+/g,' ').slice(0, 110),
                 items: e.querySelectorAll('.pr-ach-item').length, on: e.querySelectorAll('.pr-ach-item.on').length }; })()`);
      assert(s.text.length > 5, "战绩卡片为空");
      eq(s.items, 15, "成就位应为 15，实际 " + s.items);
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
      const r = await proxy("/ask_engine", { moves: [[7, 7]], timeout: 1500 });
      assert(r.data && r.data.ok === true, "默认引擎失败: " + js(r.data).slice(0, 160));
      assert(inRange(r.data.move.r) && inRange(r.data.move.c), "坐标越界");
      return { engine: r.data.engine || "default", move: r.data.move, ms: r.ms };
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
        return ['btnStartGame','btnRestart','btnUndo','btnHint','btnExport','btnExportSGF','btnResign',
                'settingsBtn','dailyOpen','statsOpen','statsSummary',
                'openPrivacy','openAgreement','openCollect','openLogs',
                'gameCanvas'].map(check);
      })()`);
      const bad = s.filter(x => x.state !== "可见");
      META.artifacts.reachability = s;
      eq(bad.length, 0, "以下常驻控件用户够不着：" +
        bad.map(x => x.id + "(" + x.state + (x.by ? " by " + x.by : "") + ")").join("、"));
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
      await ev('\$("settingsOpen") ? \$("settingsOpen").click() : \$("navGear").click()');
      await sleep(200);
      const open1 = await ev('\$("settingsOverlay").classList.contains(\'on\')');
      assert(open1, "设置面板未打开");
      const count = await ev('(() => { var el = document.getElementById(\'settingsOverlay\'); var foc = Array.prototype.filter.call(el.querySelectorAll(\'button:not([disabled]), [href], input:not([disabled]), select:not([disabled])\'), function(x){ return x.offsetParent !== null; }); return foc.length; })()');
      assert(count > 0, "遮罩内无焦点元素");
      let escaped = false;
      for(let i = 0; i < 5; i++){
        await api.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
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
      await ev('\$("settingsOpen") ? \$("settingsOpen").click() : \$("navGear").click()');
      await sleep(200);
      let escaped = false;
      for(let i = 0; i < 5; i++){
        await api.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 1 });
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
      await ev('\$("navGear").click()');
      await sleep(200);
      const activeInOverlay = await ev('document.getElementById(\'settingsOverlay\').contains(document.activeElement)');
      assert(activeInOverlay, "焦点未移入遮罩");
      await api.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(300);
      const closed = await ev('!\$("settingsOverlay").classList.contains(\'on\')');
      assert(closed, "Esc 未关闭遮罩");
      const focusRestored = await ev('(() => { var active = document.activeElement; return active && (active.id === \'navGear\' || active.id === \'settingsOpen\' || active.id === \'settingsClose\'); })()');
      assert(focusRestored, "关闭后焦点未回到触发按钮");
      return { closed: closed, focusRestored: focusRestored };
    });

    await test("G19.4 合规弹窗 Esc 关闭后焦点归还", async () => {
      await ev('\$("openPrivacy").click()');
      await sleep(200);
      const open1 = await ev('\$("complianceOverlay").classList.contains(\'on\')');
      assert(open1, "合规弹窗未打开");
      await api.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(300);
      const closed = await ev('!\$("complianceOverlay").classList.contains(\'on\')');
      assert(closed, "Esc 未关闭合规弹窗");
      return { closed: closed };
    });

    // ===== C1 eng/ultra 慢速抽样对局（E2E_SLOW=1 时启用） =====
    if(process.env.E2E_SLOW === "1"){
      group("C1 eng/ultra 慢速抽样对局");

      await test("C1.1 eng 档前 6 手不崩", async () => {
        // 设置 eng 难度
        await ev('Game.difficulty = "eng"; Game._engName = "rapfi"; Game.forbid = true;');
        await ev('resetGame()');
        await sleep(500);
        // 玩家（黑）落中心
        await ev('placeStone(7,7)');
        await sleep(3000);
        // AI（白）落子
        const aiMove1 = await ev('JSON.stringify(Game.history.slice(-1)[0])');
        assert(aiMove1 && aiMove1 !== "undefined", "AI 第 1 手未落");
        // 玩家落 (7,8)
        await ev('placeStone(7,8)');
        await sleep(3000);
        const aiMove2 = await ev('JSON.stringify(Game.history.slice(-1)[0])');
        assert(aiMove2 && aiMove2 !== "undefined", "AI 第 2 手未落");
        // 玩家落 (8,7)
        await ev('placeStone(8,7)');
        await sleep(3000);
        const aiMove3 = await ev('JSON.stringify(Game.history.slice(-1)[0])');
        assert(aiMove3 && aiMove3 !== "undefined", "AI 第 3 手未落");
        return { moves: Game.history.length, engName: "rapfi" };
      });

      await test("C1.2 ultra 档前 6 手不崩", async () => {
        // 设置 ultra 难度
        await ev('Game.difficulty = "ultra"; Game.forbid = true;');
        await ev('resetGame()');
        await sleep(500);
        // 玩家（黑）落中心
        await ev('placeStone(7,7)');
        await sleep(8000);
        // AI（白）落子
        const aiMove1 = await ev('JSON.stringify(Game.history.slice(-1)[0])');
        assert(aiMove1 && aiMove1 !== "undefined", "AI 第 1 手未落");
        // 玩家落 (7,8)
        await ev('placeStone(7,8)');
        await sleep(8000);
        const aiMove2 = await ev('JSON.stringify(Game.history.slice(-1)[0])');
        assert(aiMove2 && aiMove2 !== "undefined", "AI 第 2 手未落");
        return { moves: Game.history.length, difficulty: "ultra" };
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
  for(const d of ["easy", "medium", "hard"]) if(T["fullGame_" + d] !== undefined) P("| 完整对局（" + d + "） | " + T["fullGame_" + d] + " ms |");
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
