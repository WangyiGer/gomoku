"use strict";
/**
 * verify_whatif.js — 功能 3（复盘 What-if 分支推演）无头浏览器验收
 *
 * headless Chrome + 独立临时 profile，不抢屏幕。
 * 覆盖：终局复盘任意手分叉 → 推演条/对比图渲染 → 分支落子 → 不写战绩/不弹复盘
 *      → 返回复盘棋谱完整 → 退出推演回到干净对局。
 *
 * 用法：node scripts/verify_whatif.js
 */
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp");

const ROOT = path.join(__dirname, "..");
const APP = pathToFileURL(path.join(ROOT, "index.html")).href;
const SHOT_DIR = path.join(ROOT, "_shots", "p1c");
const OUT = path.join(ROOT, "build", "verify_whatif_result.json");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  process.stdout.write((ok ? "  PASS " : "  FAIL ") + name + (detail ? "  — " + detail : "") + "\n");
}

(async () => {
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
  const api = await launch("about:blank");
  try {
    await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await navigate(api, APP, 2200);

    /* 1) 造一盘 9 手终局（黑五连）并打开复盘 */
    const setup = await api.evalJS(`(function(){
      localStorage.removeItem("gomoku_games");
      localStorage.removeItem("gomoku_draft");
      Game.mode = "pvp"; Game.forbid = false; Game.started = false; Game.over = false;
      Game.playerColor = 1;
      document.getElementById("btnStartGame").click();
      var seq = [[7,3,1],[9,3,2],[7,4,1],[9,4,2],[7,5,1],[9,6,2],[7,6,1],[9,7,2],[7,7,1]];
      for(var i = 0; i < seq.length; i++) placeStone(seq[i][0], seq[i][1], seq[i][2]);
      window.__saveCalls = 0;
      var __orig = saveGameRecord;
      saveGameRecord = function(){ window.__saveCalls++; return __orig.apply(this, arguments); };
      Game._reviewType = "win"; Game._reviewSub = "";
      openReview("win", "");
      return { n: Game.history.length, over: Game.over, win: Game.win ? Game.win.color : null };
    })()`);
    check("造出 9 手黑胜终局并打开复盘", setup.n === 9 && setup.over === true && setup.win === 1, JSON.stringify(setup));

    /* 1b) 触发一次真实胜率计算（真实对局里每手点击都会算，这里显式调），等 Worker 回来 */
    await api.evalJS(`if(typeof refreshWinProb === "function") refreshWinProb();`);
    await sleep(1600);
    const probSeed = await api.evalJS(`({ trace: (Game._probTrace || []).length })`);
    check("原局胜率轨迹已生成（Worker 异步）", probSeed.trace > 0, "trace=" + probSeed.trace);

    /* 2) 在第 6 手分叉 */
    const forked = await api.evalJS(`(function(){
      Review._snapN = 6; updateSnapbar();
      var b = document.getElementById("reviewWhatif");
      if(!b) return { err: "无 reviewWhatif 按钮" };
      var shown = !document.getElementById("reviewSnapbar").hidden;
      b.click();
      return {
        shown: shown,
        bar: !document.getElementById("whatifBar").hidden,
        text: (document.getElementById("whatifText")||{}).textContent || "",
        hist: Game.history.length,
        whatif: !!Game._whatif,
        basePly: (typeof WhatIf !== "undefined") ? WhatIf.basePly : -1,
        view: ViewRouter.current,
        reviewOn: document.getElementById("reviewOverlay").classList.contains("on"),
        turn: Game.turn,
      };
    })()`);
    check("快照条显示「在这里换我下」入口", forked.err === undefined && forked.shown === true, forked.err || "");
    check("分叉后进入对局视图并显示推演条", forked.view === "game" && forked.bar === true, forked.text);
    check("分叉手数正确（第 6 手 → 基底 5 手）", forked.hist === 5 && forked.basePly === 6, "hist=" + forked.hist);
    check("推演局标记 Game._whatif 已置位", forked.whatif === true);
    check("分叉时复盘遮罩已收起", forked.reviewOn === false);
    check("轮白方落子（第 6 手是白）", forked.turn === 2, "turn=" + forked.turn);

    /* 3) 对比图真实绘制（canvas 有像素）+ 分支落子后刷新 */
    await sleep(400);
    const draw = await api.evalJS(`(function(){
      var cv = document.getElementById("whatifCmpCanvas");
      var ctx = cv.getContext("2d");
      var d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      var painted = 0;
      for(var i = 3; i < d.length; i += 4){ if(d[i] > 8) painted++; }
      return { painted: painted, cmp: (document.getElementById("whatifCmp")||{}).textContent || "" };
    })()`);
    check("对比图画布已实际绘制", draw.painted > 200, "painted=" + draw.painted);
    check("对比文案含「原线第 6 手」", /原线第 6 手/.test(draw.cmp), draw.cmp);

    const branch = await api.evalJS(`(function(){
      placeStone(6, 6, Game.turn);
      if(typeof refreshWinProb === "function") refreshWinProb();
      return { hist: Game.history.length, turn: Game.turn,
               cmp: (document.getElementById("whatifCmp")||{}).textContent || "",
               trace: (Game._probTrace || []).length };
    })()`);
    check("分支可正常落子", branch.hist === 6, JSON.stringify(branch));
    /* Worker 精算耗时不定（同一局面通常 <2s，冷启动可能更久）：轮询最多 6 次，必要时再触发一次 */
    let branchCmp = null;
    for (let i = 0; i < 6; i++) {
      await sleep(1200);
      branchCmp = await api.evalJS(`(function(){
        return { cmp: (document.getElementById("whatifCmp")||{}).textContent || "",
                 probs: (WhatIf.branchProbs || []).length,
                 trace: (Game._probTrace || []).length };
      })()`);
      if (/分支 \d+%/.test(branchCmp.cmp)) break;
      await api.evalJS(`if(typeof refreshWinProb === "function") refreshWinProb();`);
    }
    check("分支胜率回填后对比文案出现分支百分比", /分支 \d+%/.test(branchCmp.cmp), branchCmp.cmp);
    await api.screenshot(path.join(SHOT_DIR, "whatif_branch.png"));

    /* 4) 不污染战绩与终局流程 */
    await api.evalJS(`endGame(1);`);
    await sleep(300);
    const clean = await api.evalJS(`(function(){
      return {
        saveCalls: window.__saveCalls,
        games: (localStorage.getItem("gomoku_games") || "").length,
        reviewOn: document.getElementById("reviewOverlay").classList.contains("on"),
      };
    })()`);
    check("推演局终局不调用 saveGameRecord", clean.saveCalls === 0, "calls=" + clean.saveCalls);
    check("推演局不写 gomoku_games", clean.games === 0, "len=" + clean.games);
    check("推演局终局不弹复盘", clean.reviewOn === false);

    /* 5) 返回复盘：原局完整、推演条收起 */
    await api.evalJS(`document.getElementById("whatifBack").click();`);
    await sleep(700);
    const back = await api.evalJS(`(function(){
      return {
        hist: Game.history.length,
        over: Game.over,
        bar: document.getElementById("whatifBar").hidden,
        reviewOn: document.getElementById("reviewOverlay").classList.contains("on"),
        cell: Game.board[7][7],
        whatif: Game._whatif,
        origin: (typeof WhatIf !== "undefined") ? WhatIf.origin : "x",
      };
    })()`);
    check("返回后原局 9 手完整", back.hist === 9 && back.cell === 1, "hist=" + back.hist);
    check("返回后重新打开复盘并收起推演条", back.reviewOn === true && back.bar === true);
    check("返回后不再标记推演局", back.whatif === null || back.whatif === false);
    check("返回后释放原局快照（防下一次分叉拿旧局）", back.origin === null);
    await api.screenshot(path.join(SHOT_DIR, "whatif_back_review.png"));

    /* 6) 退出推演：回到干净对局页 */
    const exit = await api.evalJS(`(function(){
      Review._snapN = 4; updateSnapbar();
      document.getElementById("reviewWhatif").click();
      var during = { hist: Game.history.length, whatif: !!Game._whatif };
      document.getElementById("whatifExit").click();
      return { during: during, hist: Game.history.length, whatif: Game._whatif,
               bar: document.getElementById("whatifBar").hidden, started: Game.started };
    })()`);
    check("可再次从另一手分叉", exit.during.hist === 3 && exit.during.whatif === true, JSON.stringify(exit.during));
    check("退出推演后清空棋局并收起推演条", exit.hist === 0 && !exit.whatif && exit.bar === true && exit.started === false, JSON.stringify(exit));

    /* 7) 控制台洁净度 */
    const errs = (api.exceptions || []).map((e) => e.text).concat(
      (api.consoleBuffer || []).filter((c) => c.type === "error").map((c) => c.text)
    ).filter((t) => t && !/favicon|ERR_FILE_NOT_FOUND/i.test(t));
    check("全程无 JS 异常 / console error", errs.length === 0, errs.slice(0, 3).join(" | "));
  } catch (e) {
    check("脚本执行", false, e && e.message);
  } finally {
    try { api.close(); } catch (e) {}
  }
  const bad = results.filter((r) => !r.ok).length;
  if (!fs.existsSync(path.dirname(OUT))) fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), app: APP, results }, null, 2), "utf8");
  process.stdout.write("\n" + (bad ? bad + " 项失败" : "全部通过") + "（" + results.length + " 项）→ " + OUT + "\n");
  process.exit(bad ? 1 : 0);
})();
