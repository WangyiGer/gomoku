#!/usr/bin/env node
/**
 * verify_mobile.js — 移动端关键交互门禁（headless，不抢占屏幕）
 *
 * 覆盖：
 * 1) 390 / 360 / 768 宽度无横向溢出
 * 2) 顶栏 6 个视图 tab 全部可见，nav 自身不溢出
 * 3) 六个视图均可切换且目标视图有实际布局尺寸
 * 4) 设置面板可打开/关闭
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
const VIEWS = ["game", "learn", "battle", "puzzle", "lab", "report"];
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
    const nav = document.querySelector('.nav');
    const tabs = Array.from(document.querySelectorAll('.tab'));
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      sw: document.documentElement.scrollWidth,
      bodySw: document.body ? document.body.scrollWidth : 0,
      navScroll: nav ? nav.scrollWidth : 0,
      navClient: nav ? nav.clientWidth : 0,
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
    assert(m.tabs.length === 6, `6 个视图 tab 均存在（实际 ${m.tabs.length}）`, failures);
    assert(m.tabs.every(t => t.w > 0 && t.h > 0), "6 个 tab 均有可见尺寸", failures);
    assert(m.navScroll <= m.navClient + 1, `顶栏 nav 自身不溢出（${m.navScroll}/${m.navClient}）`, failures);

    for (const id of VIEWS) {
      const r = await api.evalJS(`(() => {
        const tab = document.querySelector('.tab[data-view="${id}"]');
        if (!tab) return { found: false };
        tab.click();
        const el = document.getElementById('view-${id}');
        return { found: true, exists: !!el, w: el ? el.offsetWidth : 0, h: el ? el.offsetHeight : 0,
                 display: el ? getComputedStyle(el).display : '' };
      })()`);
      await sleep(220);
      assert(r.found && r.exists && r.w > 0 && r.h > 0 && r.display !== "none", `视图 ${id} 可切换且有布局尺寸`, failures);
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
