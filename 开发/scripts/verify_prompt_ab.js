"use strict";
/**
 * verify_prompt_ab.js — P2-7 提示词 A/B 卡片 + 开局采样池的无头验收。
 * 零依赖 CDP，headless Chrome 后台运行，不抢占用户屏幕。
 * 用法：先启动 gomoku_llm_server.py，再 node scripts/verify_prompt_ab.js
 */
const path = require("path");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp");

const APP = pathToFileURL(path.join(__dirname, "..", "index.html")).href;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  process.stdout.write((ok ? "  PASS " : "  FAIL ") + name + (detail ? "  — " + detail : "") + "\n");
}

(async () => {
  const api = await launch("about:blank");
  let failed = 0;
  try {
    await api.cmd("Emulation.setDeviceMetricsOverride", {
      width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false,
    });
    await navigate(api, APP, 2400);

    const base = await api.evalJS(`(function(){
      var uniq = {}, n = 0;
      if(typeof battleOpeningFor === "function"){
        for(var i = 0; i < 81; i++){
          var p = battleOpeningFor(i);
          var k = p[0] + "," + p[1];
          if(!uniq[k]){ uniq[k] = 1; n++; }
        }
      }
      var el = document.getElementById("btPromptAB");
      return {
        openingFn: typeof battleOpeningFor === "function",
        uniqOpenings: n,
        opening0: typeof battleOpeningFor === "function" ? battleOpeningFor(0) : null,
        abEl: !!el,
        abRows: el ? el.querySelectorAll(".bt-ab-row").length : 0,
        abText: el ? el.textContent.trim() : "",
        hasScore: el ? /得分率/.test(el.textContent) : false,
        hasVersion: el ? /builtin-v3-rational/.test(el.textContent) : false,
        lowSample: el ? /样本少/.test(el.textContent) : false,
      };
    })()`);
    check("battleOpeningFor 已注入", base.openingFn);
    check("开局池 81 个首手互不重复", base.uniqOpenings === 81, base.uniqOpenings);
    check("首手在棋盘内", base.opening0 && base.opening0[0] >= 3 && base.opening0[0] <= 11, JSON.stringify(base.opening0));
    check("A/B 卡片存在", base.abEl);
    check("A/B 卡片读到后端版本分组", base.abRows >= 1, "rows=" + base.abRows);
    check("A/B 文案含得分率", base.hasScore);
    check("A/B 文案含实际版本号", base.hasVersion, base.abText.slice(0, 80));
    check("样本 <20 显示「样本少」", base.lowSample);

    await api.evalJS(`location.hash = "#battle"`);
    await sleep(400);
    const layout = await api.evalJS(`(function(){
      var el = document.getElementById("btPromptAB");
      var card = el ? el.closest(".card") : null;
      var r = card ? card.getBoundingClientRect() : null;
      return {
        view: ViewRouter.current,
        visible: !!(r && r.width > 0 && r.height > 0),
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        bodyOverflow: document.body.scrollWidth > window.innerWidth + 1,
        cardW: r ? Math.round(r.width) : 0,
      };
    })()`);
    check("hash 可进入 AI 对战视图", layout.view === "battle", layout.view);
    check("A/B 卡片在对战页可见", layout.visible);
    check("1440 宽度无横向溢出", !layout.overflow && !layout.bodyOverflow);
    check("A/B 卡片宽度合理", layout.cardW > 200, layout.cardW + "px");

    await api.cmd("Emulation.setDeviceMetricsOverride", {
      width: 1100, height: 900, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(350);
    const narrow = await api.evalJS(`(function(){
      var el = document.getElementById("btPromptAB");
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1 || document.body.scrollWidth > window.innerWidth + 1,
        visible: !!(el && el.getBoundingClientRect().width > 0),
      };
    })()`);
    check("1100 宽度无横向溢出", !narrow.overflow);
    check("1100 宽度 A/B 卡片仍可见", narrow.visible);

    check("控制台无 console.error", api.consoleBuffer.filter(x => x.type === "error").length === 0,
      api.consoleBuffer.filter(x => x.type === "error").map(x => x.text).join(" | "));
    check("无未捕获 JS 异常", api.exceptions.length === 0,
      api.exceptions.map(x => x.text).join(" | "));

    failed = results.filter(x => !x.ok).length;
    process.stdout.write("\n" + (failed ? failed + " 项失败" : "全部通过") + "（" + results.length + " 项）\n");
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.error("验收脚本异常：", e && e.stack || e);
    process.exitCode = 1;
  } finally {
    api.close();
  }
})();
