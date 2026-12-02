"use strict";
/**
 * verify_srs.js — 功能 2（SRS + 弱项复习队列）无头浏览器验收（零依赖 CDP）
 *
 * 只做「页面内真实行为」验证，不抢占屏幕：headless Chrome + 独立临时 profile。
 * 覆盖：
 *   1. srs.js 已注入、GROWTH_KEYS 含 gomoku_srs（备份）、不含 gomoku_draft
 *   2. 旧错题 gomoku_puzzle_wrong → 刷新后自动迁移成到期 SRS 记录，按钮徽标显示到期数
 *   3. 点「今日复习」进入残局复习队列：视图切到 puzzle、队列提示条可见且文案正确
 *   4. trackPuzzle 正确/错误后 SRS 的 due 分别前移 1 天 / 回到 1 天（刷新后仍在）
 *   5. 报告页「今日复习」按钮计数同步
 *   6. 全程无 JS 异常、无 console error
 *
 * 用法：node scripts/verify_srs.js
 */
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp");

const ROOT = path.join(__dirname, "..");
const APP = pathToFileURL(path.join(ROOT, "index.html")).href;
const SHOT_DIR = path.join(ROOT, "_shots", "p0b");
const OUT = path.join(ROOT, "build", "verify_srs_result.json");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  process.stdout.write((ok ? "  PASS " : "  FAIL ") + name + (detail ? "  — " + detail : "") + "\n");
}

(async () => {
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
  const api = await launch("about:blank");
  let failed = 0;
  try {
    await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await navigate(api, APP, 2200);

    /* 1) 模块与 DOM 就位 */
    const base = await api.evalJS(`(function(){
      return {
        srs: typeof srsReview === "function" && typeof srsDueCount === "function",
        keys: (typeof GROWTH_KEYS !== "undefined") ? GROWTH_KEYS.join(",") : "",
        pzBtn: !!document.getElementById("pzReviewBtn"),
        rpBtn: !!document.getElementById("rpReviewBtn"),
        dailyBtn: !!document.getElementById("dailyReview"),
        queueTip: !!document.getElementById("pzQueueTip"),
        weakBtn: typeof pzOpenAdaptiveReview === "function",
      };
    })()`);
    check("srs.js 已注入（srsReview / srsDueCount 可用）", base.srs);
    check("GROWTH_KEYS 含 gomoku_srs", base.keys.indexOf("gomoku_srs") >= 0, base.keys);
    check("GROWTH_KEYS 不含 gomoku_draft（草稿属临时态）", base.keys.indexOf("gomoku_draft") < 0);
    check("残局页「今日复习」按钮存在", base.pzBtn);
    check("报告页「今日复习」按钮存在", base.rpBtn);
    check("每日挑战弹窗「先复习到期错题」入口存在", base.dailyBtn);
    check("复习队列提示条存在", base.queueTip);
    check("自适应复习入口 pzOpenAdaptiveReview 可用", base.weakBtn);

    /* 2) 旧错题迁移：写入旧键 → 刷新 → 应出现到期记录 */
    const seed = await api.evalJS(`(function(){
      var id = (typeof PUZZLE_ALL !== "undefined" && PUZZLE_ALL.length) ? PUZZLE_ALL[0].id : null;
      try{
        localStorage.setItem("gomoku_puzzle_wrong", JSON.stringify([id]));
        localStorage.removeItem("gomoku_srs");
      }catch(e){ return { err: String(e) }; }
      return { id: id };
    })()`);
    check("能取到题库首题并写入旧错题本", seed && seed.id, seed && seed.id);

    await navigate(api, APP, 2200);
    const migrated = await api.evalJS(`(function(){
      var id = ${JSON.stringify(seed.id)};
      var rec = (typeof srsGet === "function") ? srsGet(id) : null;
      return {
        has: !!rec,
        wrong: rec ? rec.wrong : null,
        stage: rec ? rec.stage : null,
        dueNow: rec ? (rec.due <= Date.now()) : false,
        dueCount: (typeof srsDueCount === "function") ? srsDueCount() : -1,
        btn: (document.getElementById("pzReviewBtn") || {}).textContent || "",
        legacyKept: (localStorage.getItem("gomoku_puzzle_wrong") || "").indexOf(String(id)) >= 0,
      };
    })()`);
    check("旧错题自动迁移成 SRS 记录", migrated.has && migrated.wrong === 1, JSON.stringify(migrated));
    check("迁移后记录立即到期（stage=0 且 due<=now）", migrated.stage === 0 && migrated.dueNow);
    check("旧键 gomoku_puzzle_wrong 保留（只看错题仍可用）", migrated.legacyKept);
    check("按钮徽标显示到期数 ≥ 1", /今日复习 \((\d+)\)/.test(migrated.btn) && migrated.dueCount >= 1, migrated.btn);

    /* 3) 点「今日复习」→ 进残局复习队列 */
    await api.evalJS(`document.getElementById("pzReviewBtn").click();`);
    await sleep(700);
    const q = await api.evalJS(`(function(){
      var tip = document.getElementById("pzQueueTip");
      var txt = document.getElementById("pzQueueText");
      return {
        view: (typeof ViewRouter !== "undefined") ? ViewRouter.current : "",
        tipShown: !!tip && tip.hidden === false,
        text: txt ? txt.textContent : "",
        title: document.getElementById("pzTitle") ? document.getElementById("pzTitle").textContent : "",
        queueLen: (typeof Puzzle !== "undefined" && Puzzle._queue) ? Puzzle._queue.ids.length : 0,
      };
    })()`);
    check("点「今日复习」切到残局视图", q.view === "puzzle", q.view);
    check("复习队列提示条可见且带进度文案", q.tipShown && /复习|队列|到期|弱项/.test(q.text), q.text);
    check("队列非空", q.queueLen > 0, "len=" + q.queueLen);

    /* 4) 答题结果驱动 SRS：正确 → 间隔 1 天；错误 → 回到 1 天 */
    const flow = await api.evalJS(`(function(){
      var id = ${JSON.stringify(seed.id)};
      var before = srsGet(id);
      trackPuzzle(true, id);
      var afterRight = srsGet(id);
      trackPuzzle(false, id);
      var afterWrong = srsGet(id);
      return {
        stage1: before ? before.stage : -1,
        stage2: afterRight.stage,
        interval2: afterRight.interval,
        dueAheadDays: Math.round((afterRight.due - Date.now()) / 86400000),
        stage3: afterWrong.stage,
        interval3: afterWrong.interval,
        wrong3: afterWrong.wrong,
      };
    })()`);
    check("答对后 stage 推进且间隔 1 天", flow.stage2 === flow.stage1 + 1 && flow.interval2 === 1, JSON.stringify(flow));
    check("答对后 due 落在约 1 天后", flow.dueAheadDays === 0 || flow.dueAheadDays === 1, "days=" + flow.dueAheadDays);
    check("答错后回到 stage=0 / 1 天", flow.stage3 === 0 && flow.interval3 === 1 && flow.wrong3 >= 1, JSON.stringify(flow));

    /* 5) 刷新后状态仍在（持久化） */
    await navigate(api, APP, 2000);
    const persisted = await api.evalJS(`(function(){
      var id = ${JSON.stringify(seed.id)};
      var rec = srsGet(id);
      return { has: !!rec, stage: rec ? rec.stage : -1, interval: rec ? rec.interval : -1 };
    })()`);
    check("刷新后 SRS 记录保留（stage=0 / 1 天）", persisted.has && persisted.stage === 0 && persisted.interval === 1, JSON.stringify(persisted));

    /* 6) 报告页计数同步 + 截图 */
    await api.evalJS(`if(typeof showView==="function") showView("report");`);
    await sleep(600);
    const rep = await api.evalJS(`(function(){
      var t = document.getElementById("rpReviewBtn");
      return { txt: t ? t.textContent : "", list: (document.getElementById("rpWeaknessList")||{}).innerHTML || "" };
    })()`);
    check("报告页按钮显示到期数", /今日复习 \(\d+\)/.test(rep.txt), rep.txt);

    /* 7) 弱项 → 训练入口：造 6 局「漏防大回撤」对局，防守维应被判弱并出现复习按钮 */
    const seeded = await api.evalJS(`(function(){
      var games = [];
      for(var g = 0; g < 6; g++){
        var moves = [], probs = [];
        for(var i = 0; i < 8; i++){
          moves.push([7, 3 + i, (i % 2 === 0) ? 1 : 2]);
          // 第 3 手后出现 0.30 的大回撤 → 触发漏防（maxDrop > 0.25）
          probs.push(i < 3 ? 0.55 : 0.20);
        }
        games.push({ id: "gv" + g, ts: Date.now() - (6 - g) * 1000, mode: "ai", difficulty: "easy",
          playerColor: 1, result: (g % 2 === 0) ? "lose" : "win", winner: (g % 2 === 0) ? 2 : 1,
          total: moves.length, forbid: 0, moves: moves, winProbs: probs });
      }
      try{ localStorage.setItem("gomoku_games", JSON.stringify(games)); }catch(e){ return { err: String(e) }; }
      return { n: games.length };
    })()`);
    check("造 6 局漏防样本用于弱点画像", seeded && seeded.n === 6);
    await navigate(api, APP, 2000);
    await api.evalJS(`if(typeof showView==="function") showView("report");`);
    await sleep(800);
    const weak = await api.evalJS(`(function(){
      var dims = (typeof ProgressCompute === "function") ? ProgressCompute().dims : [];
      var def = null;
      for(var i = 0; i < dims.length; i++){ if(dims[i].key === "defense") def = dims[i]; }
      var box = document.querySelector("#rpWeaknessList .rp-weak-review");
      var btn = document.getElementById("rpReviewFromWeak");
      return {
        defense: def ? def.score : null,
        low: def ? !!def.low : null,
        blockShown: !!box,
        blockText: box ? box.textContent : "",
        btn: !!btn,
        tags: (typeof srsWeakTags === "function" && def) ? srsWeakTags(dims).map(function(x){ return x.tag; }).join(",") : "",
      };
    })()`);
    check("防守维被真实样本判弱（<60 且非样本不足）", weak.defense !== null && weak.defense < 60 && weak.low === false, "score=" + weak.defense);
    check("弱项区出现「按弱项开始复习」入口", weak.blockShown && weak.btn, weak.blockText);
    check("防守弱映射到 vcf/make 标签", /vcf/.test(weak.tags), weak.tags);
    await api.screenshot(path.join(SHOT_DIR, "report_weak_review.png"));
    if (weak.btn) {
      await api.evalJS(`document.getElementById("rpReviewFromWeak").click();`);
      await sleep(700);
      const wq = await api.evalJS(`(function(){
        return { view: ViewRouter.current, len: (typeof Puzzle!=="undefined" && Puzzle._queue) ? Puzzle._queue.ids.length : 0,
                 text: (document.getElementById("pzQueueText")||{}).textContent || "" };
      })()`);
      check("弱项入口可进入复习队列", wq.view === "puzzle" && wq.len > 0, wq.text);
    }

    await api.screenshot(path.join(SHOT_DIR, "report_review_entry.png"));
    await api.evalJS(`if(typeof showView==="function") showView("puzzle");`);
    await sleep(600);
    await api.screenshot(path.join(SHOT_DIR, "puzzle_review_queue.png"));

    /* 7) 控制台洁净度 */
    const errs = (api.exceptions || []).map((e) => e.text).concat(
      (api.consoleBuffer || []).filter((c) => c.type === "error").map((c) => c.text)
    ).filter((t) => t && !/favicon|ERR_FILE_NOT_FOUND/i.test(t));
    check("全程无 JS 异常 / console error", errs.length === 0, errs.slice(0, 3).join(" | "));
  } catch (e) {
    check("脚本执行", false, e && e.message);
    failed++;
  } finally {
    try { api.close(); } catch (e) {}
  }

  const bad = results.filter((r) => !r.ok).length;
  if (!fs.existsSync(path.dirname(OUT))) fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), app: APP, results }, null, 2), "utf8");
  process.stdout.write("\n" + (bad ? bad + " 项失败" : "全部通过") + "（" + results.length + " 项）→ " + OUT + "\n");
  process.exit(bad ? 1 : 0);
})();
