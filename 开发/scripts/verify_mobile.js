#!/usr/bin/env node
/**
 * verify_mobile.js — 移动端关键交互门禁（headless，不抢占屏幕）
 *
 * 覆盖：
 * 1) 390 / 360 / 768 宽度无横向溢出
 * 2) 顶栏 4 个一级 tab 全部可见，nav 自身不溢出
 * 3) 6 个内容视图均可通过一级/二级入口切换且有实际布局尺寸
 * 4) 棋谱别名正确落到成长页；设置面板可打开/关闭
 * 5) 对局页主操作固定栏可见可用，对局设置底部抽屉可开/关且不溢出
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
const SHOT_GAME = path.join(ROOT, "_shots", "p17_mobile_game.png");
const SHOT_DRAWER = path.join(ROOT, "_shots", "p17_mobile_settings.png");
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
    await sleep(700);
    // 首次访问的新手引导会在 500ms 后自动弹出；它会抢焦点，先显式关闭，
    // 避免后续“抽屉关闭焦点归还”断言被 guideClose 干扰。
    await api.evalJS(`(() => {
      const g = document.getElementById('guideOverlay');
      const c = document.getElementById('guideClose');
      if (g && c && g.classList.contains('on')) { c.click(); return true; }
      return false;
    })()`);
    await sleep(250);

    await setViewport(api, 390, 844);
    let m = await metrics(api);
    console.log("[390x844] " + JSON.stringify(m));
    assert(m.sw <= m.vw + 1, `390 宽无横向溢出（scrollWidth=${m.sw}, innerWidth=${m.vw}）`, failures);
    assert(m.topTabs.length === 4, `4 个一级 tab 均存在（实际 ${m.topTabs.length}）`, failures);
    assert(m.topTabs.every(t => t.w > 0 && t.h > 0), "4 个一级 tab 均有可见尺寸", failures);
    assert(m.navScroll <= m.navClient + 1, `顶栏 nav 自身不溢出（${m.navScroll}/${m.navClient}）`, failures);

    /* P1-7：对局页主操作固定栏 + 设置底部抽屉 */
    await api.evalJS(`showView("game")`);
    await sleep(300);
    const mbar = await api.evalJS(`(() => {
      const bar = document.getElementById('mobileActionBar');
      const r = bar.getBoundingClientRect();
      const buttons = Array.from(bar.querySelectorAll('button')).map(function(b){
        const br = b.getBoundingClientRect();
        return { id: b.id, label: b.textContent.trim(), w: br.width, h: br.height, disabled: b.disabled };
      });
      return { display: getComputedStyle(bar).display, x: r.x, y: r.y, w: r.width, h: r.height,
               buttons: buttons, primary: document.getElementById('mBtnPrimaryLabel').textContent,
               undoDisabled: document.getElementById('mBtnUndo').disabled };
    })()`);
    assert(mbar.display === "flex" && mbar.w > m.vw * 0.9 && mbar.h >= 48,
      `移动端主操作栏可见（${mbar.display}, ${mbar.w}x${mbar.h}）`, failures);
    assert(mbar.buttons.length === 6 && mbar.buttons.every(b => b.w > 0 && b.h > 0),
      `主操作栏 6 个按钮均有尺寸（${mbar.buttons.length}）`, failures);
    assert(mbar.primary === "开始对局" && mbar.undoDisabled === true,
      `主操作初始文案/悔棋禁用正确（${mbar.primary}, undoDisabled=${mbar.undoDisabled}）`, failures);

    await api.screenshot(SHOT_GAME);
    await api.evalJS(`document.getElementById('mBtnPanel').click()`);
    await sleep(420);
    const drawer = await api.evalJS(`(() => {
      const p = document.getElementById('gamePanel');
      const r = p.getBoundingClientRect();
      return { on: p.classList.contains('on'), role: p.getAttribute('role'),
        ariaModal: p.getAttribute('aria-modal'), body: document.body.classList.contains('game-panel-open'),
        visibility: getComputedStyle(p).visibility, x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom,
        closeVisible: (function(){ const c = document.getElementById('gamePanelClose').getBoundingClientRect(); return c.width > 0 && c.height > 0; })(),
        sw: document.documentElement.scrollWidth, vw: innerWidth };
    })()`);
    assert(drawer.on && drawer.role === "dialog" && drawer.ariaModal === "true" && drawer.body,
      `设置抽屉打开且具备模态语义（${drawer.role}/${drawer.ariaModal}）`, failures);
    assert(drawer.visibility === "visible" && drawer.w >= drawer.vw - 2 && drawer.bottom <= 845 && drawer.closeVisible,
      `设置抽屉贴合视口且有可见关闭按钮（${drawer.w}x${drawer.h}, bottom=${drawer.bottom}）`, failures);
    assert(drawer.sw <= drawer.vw + 1, `设置抽屉打开时无横向溢出（scrollWidth=${drawer.sw}）`, failures);
    await api.screenshot(SHOT_DRAWER);

    await api.evalJS(`document.getElementById('gamePanelClose').click()`);
    await sleep(420);
    const drawerClosed = await api.evalJS(`(() => {
      const p = document.getElementById('gamePanel');
      return { on: p.classList.contains('on'), ariaModal: p.getAttribute('aria-modal'),
        body: document.body.classList.contains('game-panel-open'),
        visibility: getComputedStyle(p).visibility, focus: document.activeElement && document.activeElement.id };
    })()`);
    assert(!drawerClosed.on && !drawerClosed.body && drawerClosed.ariaModal === null,
      `设置抽屉关闭并解除模态（on=${drawerClosed.on}, body=${drawerClosed.body}）`, failures);
    assert(drawerClosed.visibility === "hidden" && drawerClosed.focus === "mBtnPanel",
      `设置抽屉关闭后隐藏且焦点归还（visibility=${drawerClosed.visibility}, focus=${drawerClosed.focus}）`, failures);

    await api.evalJS(`document.getElementById('mBtnPrimary').click()`);
    await sleep(260);
    const primaryStarted = await api.evalJS(`({ started: Game.started,
      label: document.getElementById('mBtnPrimaryLabel').textContent })`);
    assert(primaryStarted.started && primaryStarted.label === "新开局",
      `主操作栏可开始对局并切换为“新开局”（${primaryStarted.label}, started=${primaryStarted.started}）`, failures);
    await api.evalJS(`resetGame()`);
    await sleep(160);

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

    await api.evalJS(`showView("battle")`);
    await sleep(500);
    await api.evalJS(`if(typeof renderTrainPanel==="function") renderTrainPanel({total:12,by_source:{local:2,engine:4,dsp:6},by_prompt:[1,2],opening:{covered:7,total:81},avg_moves:23,win_probs_complete:10,line_eval_complete:2,by_trace_source:{worker:10,"line-eval":2,none:0},by_trace_detail:{worker:{n:10,avg_moves:24,complete:8,complete_rate:0.8,openings:6,black_wins:6,white_wins:3,draws:1},"line-eval":{n:2,avg_moves:18,complete:2,complete_rate:1,openings:2,black_wins:1,white_wins:1,draws:0},none:{n:0,avg_moves:0,complete:0,complete_rate:0,openings:0,black_wins:0,white_wins:0,draws:0}}}); document.getElementById("btTrain").scrollIntoView({block:"center"});`);
    await sleep(350);
    const battleMobile = await api.evalJS(`(() => {
      const panel = document.querySelector('#view-battle .panel');
      const card = document.getElementById('btTrain');
      const sel = document.getElementById('btTrainTrace');
      const detail = card.querySelector('.bt-train-detail');
      const pr = panel.getBoundingClientRect(), cr = card.getBoundingClientRect(), sr = sel.getBoundingClientRect();
      return { position: getComputedStyle(panel).position, panelW: pr.width, panelH: pr.height,
               cardTop: cr.top, cardBottom: cr.bottom, cardH: cr.height, selW: sr.width, selH: sr.height,
               detailRows: detail ? detail.querySelectorAll('.bt-train-detail-row').length : 0,
               detailW: detail ? detail.getBoundingClientRect().width : 0,
               detailScrollW: detail ? detail.scrollWidth : 0,
               scrollY: window.scrollY, sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight };
    })()`);
    assert(battleMobile.position !== "fixed" && battleMobile.panelW > 0 && battleMobile.panelH > 0 &&
      battleMobile.cardH > 100 && battleMobile.selW > 0 && battleMobile.selH > 0 &&
      battleMobile.detailRows === 3 && battleMobile.detailW > 0 &&
      battleMobile.detailScrollW <= battleMobile.detailW + 1 &&
      battleMobile.cardTop >= -1 && battleMobile.cardBottom <= battleMobile.vh + 1 &&
      battleMobile.sw <= battleMobile.vw + 1,
      `AI 实验室训练卡与来源明细在移动端入流可达（${battleMobile.position}, 卡片 ${Math.round(battleMobile.cardTop)}-${Math.round(battleMobile.cardBottom)} h=${Math.round(battleMobile.cardH)}, 明细 ${battleMobile.detailRows} 行 ${Math.round(battleMobile.detailW)}px, 筛选框 ${Math.round(battleMobile.selW)}x${Math.round(battleMobile.selH)}）`,
      failures);
    await api.evalJS(`window.scrollTo(0,0)`);
    await sleep(200);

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
