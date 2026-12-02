"use strict";
/**
 * verify_resume.js — 功能 4（中途续盘 / 自动暂存）无头浏览器验收
 *
 * 只验证页面内真实行为，headless Chrome + 独立临时 profile，不抢屏幕。
 * 覆盖：落子后 400ms 自动写草稿 → 刷新弹出续盘提示 → 继续后棋谱/计时/视图恢复
 *      → 终局清草稿 → 放弃清草稿 → 推演/损坏草稿不弹窗。
 *
 * 用法：node scripts/verify_resume.js
 */
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp");

const ROOT = path.join(__dirname, "..");
const APP = pathToFileURL(path.join(ROOT, "index.html")).href;
const SHOT_DIR = path.join(ROOT, "_shots", "p1d");
const OUT = path.join(ROOT, "build", "verify_resume_result.json");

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
    await api.evalJS(`try{ localStorage.removeItem("gomoku_draft"); }catch(e){}`);

    /* 1) 落子后自动暂存（400ms 防抖） */
    const played = await api.evalJS(`(function(){
      if(typeof resumeSchedule !== "function") return { err: "resume.js 未加载" };
      Game.mode = "pvp"; Game.forbid = false; Game.started = false; Game.over = false;
      var b = document.getElementById("btnStartGame"); if(b) b.click();
      placeStone(7, 7, 1); placeStone(7, 8, 2);
      return { started: Game.started, n: Game.history.length };
    })()`);
    await sleep(900);
    const draft1 = await api.evalJS(`(function(){
      var raw = localStorage.getItem("gomoku_draft");
      if(!raw) return { has: false };
      var d = JSON.parse(raw);
      return { has: true, n: (d.history||[]).length, mode: d.mode, keys: Object.keys(d).join(",") };
    })()`);
    check("开始对局并落两子", played && played.started && played.n === 2, JSON.stringify(played));
    check("落子后 400ms 内自动写草稿 gomoku_draft", draft1.has && draft1.n === 2, JSON.stringify(draft1));
    check("草稿字段完整（ts/mode/计时/history）", draft1.has && /ts/.test(draft1.keys) && /timerEnabled/.test(draft1.keys) && /history/.test(draft1.keys), draft1.keys);

    /* 2) 刷新后弹续盘提示 */
    await navigate(api, APP, 2400);
    const offered = await api.evalJS(`(function(){
      var ov = document.getElementById("resumeOverlay");
      var info = document.getElementById("resumeInfo");
      return { shown: !!ov && ov.classList.contains("on"), text: info ? info.textContent : "" };
    })()`);
    check("刷新后弹出续盘提示", offered.shown, offered.text);
    check("提示文案含手数与对局信息", /2 手未下完/.test(offered.text) && /双人|人机/.test(offered.text), offered.text);
    await api.screenshot(path.join(SHOT_DIR, "resume_prompt.png"));

    /* 3) 继续：棋谱恢复、视图回到对局、遮罩收起 */
    await api.evalJS(`document.getElementById("resumeContinue").click();`);
    await sleep(900);
    const cont = await api.evalJS(`(function(){
      return {
        n: Game.history.length, started: Game.started, over: Game.over,
        view: ViewRouter.current,
        overlay: document.getElementById("resumeOverlay").classList.contains("on"),
        turn: Game.turn,
        cell: Game.board[7][7],
      };
    })()`);
    check("继续后棋谱完整恢复（2 手）", cont.n === 2 && cont.cell === 1, JSON.stringify(cont));
    check("继续后进入对局视图且遮罩收起", cont.view === "game" && cont.overlay === false);
    check("继续后对局处于进行中（started 且未结束）", cont.started === true && cont.over === false);
    await api.screenshot(path.join(SHOT_DIR, "resume_continued.png"));

    /* 4) 终局清草稿 */
    await api.evalJS(`endGame(1, "测试终局");`);
    await sleep(500);
    const afterEnd = await api.evalJS(`({ draft: localStorage.getItem("gomoku_draft") })`);
    check("终局后草稿被清除", afterEnd.draft === null, JSON.stringify(afterEnd));

    /* 5) 放弃清草稿 + 损坏草稿不弹窗 */
    await api.evalJS(`(function(){
      Game.over = false; Game.started = false;
      // 同一格被下两次 = 损坏草稿，必须被判无效并静默清除
      localStorage.setItem("gomoku_draft", JSON.stringify({
        ts: Date.now(), mode: "pvp", playerColor: 1, forbid: false, history: [
          { r: 7, c: 7, color: 1 }, { r: 7, c: 7, color: 2 }
        ]
      }));
    })()`);
    await navigate(api, APP, 2400);
    const trash = await api.evalJS(`(function(){
      var raw = localStorage.getItem("gomoku_draft");
      return { text: (document.getElementById("resumeInfo")||{}).textContent || "",
               shown: document.getElementById("resumeOverlay").classList.contains("on"),
               stillThere: !!raw };
    })()`);
    check("重复占位的损坏草稿被判无效并静默清除", trash.shown === false && trash.stillThere === false, JSON.stringify(trash));

    await api.evalJS(`(function(){
      localStorage.setItem("gomoku_draft", JSON.stringify({
        ts: Date.now(), mode: "pvp", playerColor: 1, forbid: false,
        history: [{ r: 7, c: 7, color: 1 }, { r: 7, c: 8, color: 2 }]
      }));
    })()`);
    await navigate(api, APP, 2400);
    const disc = await api.evalJS(`(function(){
      var shown = document.getElementById("resumeOverlay").classList.contains("on");
      if(shown) document.getElementById("resumeDiscard").click();
      return { shown: shown, draft: localStorage.getItem("gomoku_draft"),
               overlay: document.getElementById("resumeOverlay").classList.contains("on") };
    })()`);
    check("点「放弃」清草稿并收起遮罩", disc.shown === true && disc.draft === null && disc.overlay === false, JSON.stringify(disc));

    /* 6) 推演局不产生草稿 */
    const wf = await api.evalJS(`(function(){
      localStorage.removeItem("gomoku_draft");
      Game._whatif = { basePly: 1 };
      Game.started = true; Game.over = false;
      Game.history = [{ r: 7, c: 7, color: 1 }];
      resumeSchedule();
      return true;
    })()`);
    await sleep(800);
    const wfDraft = await api.evalJS(`localStorage.getItem("gomoku_draft")`);
    check("推演局（Game._whatif）不落草稿", wf === true && wfDraft === null, String(wfDraft));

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
