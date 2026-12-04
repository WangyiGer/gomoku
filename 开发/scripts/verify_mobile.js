#!/usr/bin/env node
/**
 * verify_mobile.js — 移动端关键交互门禁（headless，不抢占屏幕）
 *
 * 覆盖：
 * 1) 390 / 360 / 768 宽度无横向溢出
 * 2) 顶栏 4 个一级 tab 全部可见，nav 自身不溢出
 * 3) 6 个内容视图均可通过一级/二级入口切换且有实际布局尺寸
 * 4) 棋谱别名正确落到成长页；设置面板可打开/关闭
 *
 * 用法：node scripts/verify_mobile.js
 * 退出码 0 = 全部通过；1 = 有失败项。
 */
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp");

const ROOT = path.resolve(__dirname, "..");
const PAGE = pathToFileURL(path.join(ROOT, "index.html")).href;
const SHOT = path.join(ROOT, "logs", "mobile_gate_390.png");
const TOP_VIEWS = ["game", "learn", "library", "report"];
const CONTENT_VIEWS = ["game", "learn", "battle", "puzzle", "lab", "report"];
const CDP_PORT = Number(process.env.MOBILE_CDP_PORT || 9223);

function assert(ok, message, failures) {
  if (ok) {
    console.log("  PASS " + message);
  } else {
    console.log("  FAIL " + message);
    failures.push(message);
  }
}

async function setViewport(api, width, height) {
  await api.cmd("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile: true,
  });
  await sleep(250);
}

async function metrics(api) {
  return api.evalJS(`(() => {
    const nav = document.querySelector('#topNav');
    const topTabs = Array.from(document.querySelectorAll('#topNav .tab[data-view]'));
    const tabs = Array.from(document.querySelectorAll('.tab[data-view]'));
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      sw: document.documentElement.scrollWidth,
      bodySw: document.body ? document.body.scrollWidth : 0,
      navScroll: nav ? nav.scrollWidth : 0,
      navClient: nav ? nav.clientWidth : 0,
      topTabs: topTabs.map(t => ({
        view: t.getAttribute('data-view'),
        w: t.getBoundingClientRect().width,
        h: t.getBoundingClientRect().height,
      })),
      tabs: tabs.map(t => ({
        view: t.getAttribute('data-view'),
        w: t.getBoundingClientRect().width,
        h: t.getBoundingClientRect().height,
      })),
    };
  })()`);
}

async function main() {
  const failures = [];
  let api = null;
  try {
    api = await launch(PAGE, CDP_PORT);
    // 先给页面脚本/合规模块留出初始化时间
    await sleep(1800);

    const agreed = await api.evalJS(`(() => {
      const b = document.getElementById('complianceAgree');
      if (b) { b.click(); return true; }
      if (typeof GA !== 'undefined' && GA.setAgreed) { GA.setAgreed(); return true; }
      return false;
    })()`);
    if (!agreed) throw new Error("未找到合规同意按钮，页面未完成初始化");
    await sleep(400);

    await setViewport(api, 390, 844);
    let m = await metrics(api);
    console.log("[390x844] " + JSON.stringify(m));
    assert(m.sw <= m.vw + 1, `390 宽无横向溢出（scrollWidth=${m.sw}, innerWidth=${m.vw}）`, failures);
    assert(m.topTabs.length === 4, `4 个一级 tab 均存在（实际 ${m.topTabs.length}）`, failures);
    assert(m.topTabs.every(t => t.w > 0 && t.h > 0), "4 个一级 tab 均有可见尺寸", failures);
    assert(m.navScroll <= m.navClient + 1, `顶栏 nav 自身不溢出（${m.navScroll}/${m.navClient}）`, failures);

    /* 一级入口：对局 / 训练 / 棋谱 / 成长 */
    for (const id of TOP_VIEWS) {
      const r = await api.evalJS(`(() => {
        const tab = document.querySelector('#topNav .tab[data-view="${id}"]');
        if (!tab) return { found: false };
        tab.click();
        return { found: true, current: (typeof ViewRouter !== 'undefined' ? ViewRouter.current : '') };
      })()`);
      await sleep(220);
      if(id === "library"){
        const lib = await api.evalJS(`({ current: ViewRouter.current,
          active: document.getElementById('view-report').classList.contains('active'),
          title: (document.getElementById('reportTitle') || {}).textContent || '' })`);
        assert(r.found && lib.current === "library" && lib.active && /棋谱/.test(lib.title),
          "棋谱别名落到成长页", failures);
      }else{
        const v = await api.evalJS(`(() => { const el = document.getElementById('view-${id}');
          return { active: !!el && el.classList.contains('active'), w: el ? el.offsetWidth : 0, h: el ? el.offsetHeight : 0,
                   display: el ? getComputedStyle(el).display : '' }; })()`);
        assert(r.found && v.active && v.w > 0 && v.h > 0 && v.display !== "none",
          `一级视图 ${id} 可切换且有布局尺寸`, failures);
      }
    }

    /* 二级入口：残局在训练页，AI 实验室/局面研究在成长页 */
    for (const [parent, id, target] of [
      ["learn", "puzzle", "puzzle"],
      ["report", "battle", "battle"],
      ["report", "lab", "lab"],
    ]) {
      const r = await api.evalJS(`(() => {
        document.querySelector('#topNav .tab[data-view="${parent}"]').click();
        const tab = Array.from(document.querySelectorAll('.tab[data-view="${id}"]'))
          .find(function(t){ return t.getBoundingClientRect().width > 0; });
        if (!tab) return { found: false };
        tab.click();
        const el = document.getElementById('view-${target}');
        return { found: true, exists: !!el, active: !!el && el.classList.contains('active'),
                 w: el ? el.offsetWidth : 0, h: el ? el.offsetHeight : 0,
                 display: el ? getComputedStyle(el).display : '' };
      })()`);
      await sleep(220);
      assert(r.found && r.exists && r.active && r.w > 0 && r.h > 0 && r.display !== "none",
        `二级视图 ${id} 可切换且有布局尺寸`, failures);
    }

    const settings = await api.evalJS(`(() => {
      const b = document.getElementById('settingsBtn');
      const mask = document.getElementById('settingsOverlay');
      if (!b || !mask) return { ok: false, reason: 'missing' };
      b.click();
      const opened = mask.classList.contains('on');
      const close = document.getElementById('settingsClose');
      if (close) close.click();
      return { ok: opened, opened, closed: !mask.classList.contains('on') };
    })()`);
    assert(settings.ok && settings.closed, "设置面板可打开并关闭", failures);

    await api.screenshot(SHOT);
    console.log("[shot] " + SHOT);

    await setViewport(api, 360, 800);
    m = await metrics(api);
    console.log("[360x800] " + JSON.stringify({ sw: m.sw, vw: m.vw, navScroll: m.navScroll, navClient: m.navClient }));
    assert(m.sw <= m.vw + 1, `360 宽无横向溢出（scrollWidth=${m.sw}, innerWidth=${m.vw}）`, failures);

    await setViewport(api, 768, 1024);
    m = await metrics(api);
    console.log("[768x1024] " + JSON.stringify({ sw: m.sw, vw: m.vw, navScroll: m.navScroll, navClient: m.navClient }));
    assert(m.sw <= m.vw + 1, `768 宽无横向溢出（scrollWidth=${m.sw}, innerWidth=${m.vw}）`, failures);

    const exceptions = api.exceptions || [];
    const consoleErrors = (api.consoleBuffer || []).filter(x => x.type === "error");
    assert(exceptions.length === 0, `无未捕获异常（${exceptions.length}）`, failures);
    assert(consoleErrors.length === 0, `无 console.error（${consoleErrors.length}）`, failures);
    if (exceptions.length) console.log("  exceptions=" + JSON.stringify(exceptions.slice(0, 5)));
    if (consoleErrors.length) console.log("  consoleErrors=" + JSON.stringify(consoleErrors.slice(0, 5)));

    console.log("\n移动端门禁：" + (failures.length ? `失败 ${failures.length} 项` : "全部通过"));
    return failures.length ? 1 : 0;
  } catch (e) {
    console.error("移动端门禁异常：" + (e && e.stack || e));
    return 1;
  } finally {
    if (api) api.close();
  }
}

main().then(code => process.exit(code)).catch(e => {
  console.error(e && e.stack || e);
  process.exit(1);
});
