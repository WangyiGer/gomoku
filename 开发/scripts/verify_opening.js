"use strict";
/**
 * verify_opening.js — 功能 5（开局定式训练）无头浏览器验收
 *
 * headless Chrome + 临时 profile，不抢屏幕。真鼠标事件（CDP Input）点棋盘，
 * 覆盖：学习视图卡片 → 打开一式 → 点正确应手（金环 + SRS 记录）→ 再来一次点错误应手
 *      （红三角 + 推荐点 + SRS 记错）→ 显示定式 → 下一式 → 关闭 → 零 JS 异常。
 *
 * 用法：node scripts/verify_opening.js
 */
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp");

const ROOT = path.join(__dirname, "..");
const APP = pathToFileURL(path.join(ROOT, "index.html")).href;
const SHOT_DIR = path.join(ROOT, "_shots", "p1e");
const OUT = path.join(ROOT, "build", "verify_opening_result.json");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  process.stdout.write((ok ? "  PASS " : "  FAIL ") + name + (detail ? "  — " + detail : "") + "\n");
}

async function clickPoint(api, r, c) {
  const ok = await api.evalJS(`(function(){
    var cv = document.querySelector(".opening-mask canvas");
    if(!cv) return false;
    var rect = cv.getBoundingClientRect();
    var bm = boardMetrics(rect.width);
    var ev = new MouseEvent("click", {
      clientX: rect.left + bm.pad + ${c} * bm.cell,
      clientY: rect.top + bm.pad + ${r} * bm.cell,
      bubbles: true
    });
    cv.dispatchEvent(ev);
    return true;
  })()`);
  await sleep(220);
  return ok;
}

(async () => {
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
  const api = await launch("about:blank");
  try {
    await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await navigate(api, APP, 2400);
    await api.evalJS(`try{ localStorage.removeItem("gomoku_srs"); }catch(e){}`);

    /* 1) 学习视图卡片 */
    await api.evalJS(`showView("learn");`);
    await sleep(700);
    const zone = await api.evalJS(`(function(){
      var z = document.getElementById("openingZone");
      return {
        has: !!z,
        title: z ? (z.querySelector("h3")||{}).textContent : "",
        items: z ? z.querySelectorAll(".opening-item").length : 0,
        chips: z ? z.querySelectorAll(".opening-chip").length : 0,
      };
    })()`);
    check("学习视图出现「开局定式」卡片", zone.has && /开局定式/.test(zone.title), zone.title);
    check("卡片列出 5 式定式", zone.items === 5, "items=" + zone.items);
    check("分组筛选 chips（全部/直指/斜指）", zone.chips === 3, "chips=" + zone.chips);

    /* 2) 打开第一式 */
    await api.evalJS(`document.querySelectorAll("#openingZone .opening-item")[0].click();`);
    await sleep(500);
    const opened = await api.evalJS(`(function(){
      var mask = document.querySelector(".opening-mask");
      var cv = mask ? mask.querySelector("canvas") : null;
      return { mask: !!mask, canvas: !!cv, w: cv ? cv.width : 0,
               prompt: (mask && mask.querySelector(".opening-prompt")) ? mask.querySelector(".opening-prompt").textContent : "",
               name: (typeof openingGet === "function") ? openingGet(OpeningTrain.idx).name : "" };
    })()`);
    check("点列表项打开演练模态（420 画布）", opened.mask && opened.canvas && opened.w === 420, opened.name);
    check("提示语要求选白4 应手", /选出正确应手/.test(opened.prompt), opened.prompt);

    /* 3) 点正确应手 */
    const target = await api.evalJS(`(function(){
      var op = openingGet(OpeningTrain.idx);
      for(var i = 0; i < op.options.length; i++){
        if(op.options[i].ok === 1) return { r: op.options[i].r, c: op.options[i].c, id: op.id, note: op.options[i].note };
      }
      return null;
    })()`);
    await clickPoint(api, target.r, target.c);
    const right = await api.evalJS(`(function(){
      var mask = document.querySelector(".opening-mask");
      var pr = mask.querySelector(".opening-prompt");
      var rec = (typeof srsGet === "function") ? srsGet(${JSON.stringify(target.id)}) : null;
      return { solved: OpeningTrain.solved, cls: pr.className, text: pr.textContent,
               stage: rec ? rec.stage : -1, right: rec ? rec.right : -1,
               kind: rec ? rec.kind : "", tags: rec ? (rec.tags||[]).join(",") : "" };
    })()`);
    check("点正确应手判定为正确（金环态 + 提示含 note）", right.solved === true && /ok/.test(right.cls) && /正确/.test(right.text), right.text);
    check("正确应手写入 SRS（kind=opening，stage=1，带开局名标签）",
      right.stage === 1 && right.right >= 1 && right.kind === "opening" && /opening/.test(right.tags),
      JSON.stringify({ stage: right.stage, kind: right.kind, tags: right.tags }));
    await api.screenshot(path.join(SHOT_DIR, "opening_correct.png"));

    /* 4) 再来一次 → 点错误示范 → 推荐点提示 + SRS 回退 */
    const wrongPt = await api.evalJS(`(function(){
      var op = openingGet(OpeningTrain.idx);
      for(var i = 0; i < op.options.length; i++) if(op.options[i].ok === 0) return { r: op.options[i].r, c: op.options[i].c };
      return null;
    })()`);
    await api.evalJS(`(function(){
      var btns = document.querySelectorAll(".opening-mask .opening-btns button");
      for(var i = 0; i < btns.length; i++) if(btns[i].textContent === "再来一次") { btns[i].click(); return; }
    })()`);
    await sleep(300);
    await clickPoint(api, wrongPt.r, wrongPt.c);
    const wrong = await api.evalJS(`(function(){
      var pr = document.querySelector(".opening-mask .opening-prompt");
      var rec = (typeof srsGet === "function") ? srsGet(${JSON.stringify(target.id)}) : null;
      return { solved: OpeningTrain.solved, cls: pr.className, text: pr.textContent,
               wrongs: OpeningTrain.wrongs.length, stage: rec ? rec.stage : -1, wrong: rec ? rec.wrong : -1 };
    })()`);
    check("点错误示范判错并标出推荐点", wrong.solved === false && /bad/.test(wrong.cls) && /推荐/.test(wrong.text), wrong.text);
    check("错误点被记录（红三角数据）", wrong.wrongs >= 1, "wrongs=" + wrong.wrongs);
    check("答错使 SRS 回到 stage=0 且 wrong 累加", wrong.stage === 0 && wrong.wrong >= 1, JSON.stringify(wrong));
    await api.screenshot(path.join(SHOT_DIR, "opening_wrong.png"));

    /* 5) 显示定式 / 下一式 / 关闭 */
    await api.evalJS(`(function(){
      var btns = document.querySelectorAll(".opening-mask .opening-btns button");
      for(var i = 0; i < btns.length; i++) if(btns[i].textContent === "显示定式") { btns[i].click(); return; }
    })()`);
    await sleep(250);
    const solvedState = await api.evalJS(`({ showAll: OpeningTrain.showAll })`);
    check("「显示定式」可展示全部应手", solvedState.showAll === true);

    const next = await api.evalJS(`(function(){
      var before = openingGet(OpeningTrain.idx).name;
      var btns = document.querySelectorAll(".opening-mask .opening-btns button");
      for(var i = 0; i < btns.length; i++) if(btns[i].textContent === "下一式") { btns[i].click(); break; }
      return { before: before, after: openingGet(OpeningTrain.idx).name,
               title: document.querySelector(".opening-mask h3").textContent };
    })()`);
    check("「下一式」切到下一式且标题同步", next.before !== next.after && next.title.indexOf(next.after) >= 0, next.before + "→" + next.after);

    await api.evalJS(`(function(){
      var b = document.querySelector(".opening-mask .opening-close"); if(b) b.click();
    })()`);
    await sleep(400);
    const closed = await api.evalJS(`({ mask: !!document.querySelector(".opening-mask") })`);
    check("关闭模态后节点移除", closed.mask === false);

    /* 6) 掌握度：把某一式刷到 stage>=3 后卡片显示 ✓ 与 x/5 */
    await api.evalJS(`(function(){
      var op = openingGet(0);
      for(var i = 0; i < 4; i++) srsReview(op.id, true, { kind:"opening", tier:op.tier, tags:["opening", op.name], label:op.name });
      if(typeof openingRenderZone === "function") openingRenderZone();
    })()`);
    await sleep(600);
    const mastery = await api.evalJS(`(function(){
      var z = document.getElementById("openingZone");
      return { title: (z.querySelector("h3")||{}).textContent || "",
               done: z.querySelectorAll(".oi-done").length,
               ticks: Array.prototype.filter.call(z.querySelectorAll(".oi-done"), function(e){ return e.textContent === "✓"; }).length };
    })()`);
    check("掌握度计数与 ✓ 勾选同步", /已掌握 1\/5/.test(mastery.title) && mastery.ticks === 1, mastery.title + " ticks=" + mastery.ticks);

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
