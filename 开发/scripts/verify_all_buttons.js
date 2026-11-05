// verify_all_buttons.js — 批量强制 :active 态，验证所有可点击元素都有按压反馈
// 用法：node verify_all_buttons.js <url> <width> <height>
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
function findChrome() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
  ].filter(Boolean);
  for (const p of candidates) { try { if (fs.existsSync(p)) return p; } catch (e) {} }
  throw new Error("未找到 Chrome/Edge");
}
function getJSON(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: urlPath }, (r) => {
      let b = ""; r.on("data", (c) => (b += c));
      r.on("end", () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on("error", reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function attach(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    const myId = ++id;
    pending.set(myId, (m) => (m.error ? reject(new Error(method + ": " + JSON.stringify(m.error))) : resolve(m.result)));
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  return { cmd };
}
async function main() {
  const [, , url, wStr, hStr] = process.argv;
  const width = parseInt(wStr || "1440", 10), height = parseInt(hStr || "1000", 10);
  const chrome = findChrome();
  const port = 9300 + Math.floor(Math.random() * 600);
  const userDir = path.join(os.tmpdir(), "vab_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
  const proc = spawn(chrome, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-dev-shm-usage", "--lang=zh-CN",
    "--user-data-dir=" + userDir, "--remote-debugging-port=" + port,
    "--remote-allow-origins=*", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore"] });
  let pageTarget = null;
  const started = Date.now();
  for (let i = 0; i < 80; i++) {
    try {
      const list = await getJSON(port, "/json/list");
      pageTarget = list.find((t) => t.type === "page");
      if (pageTarget) break;
    } catch (e) {}
    await sleep(250);
    if (Date.now() - started > 30000) break;
  }
  if (!pageTarget) throw new Error("未找到 page target");
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  const api = attach(ws);
  await api.cmd("Page.enable");
  await api.cmd("Runtime.enable");
  await api.cmd("DOM.enable");
  await api.cmd("CSS.enable");
  await api.cmd("Page.addScriptToEvaluateOnNewDocument", {
    source:
      'try{var p=JSON.parse(localStorage.getItem("gomoku_prefs")||"{}");' +
      'p.collect=true;p.agreed=true;localStorage.setItem("gomoku_prefs",JSON.stringify(p));' +
      'localStorage.setItem("gomoku_guide_seen","1");}catch(e){}',
  });
  await api.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await api.cmd("Page.navigate", { url });
  await sleep(2800);
  const doc = await api.cmd("DOM.getDocument", { depth: -1, pierce: false });
  const rootId = doc.root.nodeId;

  // 收集所有可点击元素（button），打上 data-bt-idx，返回元信息
  const collectExpr = [
    "(function(){",
    "  var all=document.querySelectorAll('button');",
    "  var out=[];",
    "  for(var i=0;i<all.length;i++){",
    "    var el=all[i];",
    "    el.setAttribute('data-bt-idx',String(i));",
    "    var view=el.closest('.view');",
    "    var inMask=!!el.closest('.compliance-mask,.review-mask,.overlay,.settings-panel');",
    "    out.push({idx:i,cls:el.className||'(no-class)',",
    "      text:el.textContent.trim().slice(0,10),",
    "      view:view?view.id:(inMask?'overlay':'(top)')});",
    "  }",
    "  return out;",
    "})()",
  ].join("");
  const col = await api.cmd("Runtime.evaluate", { expression: collectExpr, returnByValue: true });
  const items = col.result.value;

  const results = [];
  for (const it of items) {
    const q = await api.cmd("DOM.querySelector", { nodeId: rootId, selector: '[data-bt-idx="' + it.idx + '"]' });
    if (!q.nodeId) { results.push(Object.assign({}, it, { ok: false, reason: "no-node" })); continue; }
    let baseTf, activeTf;
    try {
      const base = await api.cmd("CSS.getComputedStyleForNode", { nodeId: q.nodeId });
      const baseProp = base.computedStyle.find((p) => p.name === "transform");
      baseTf = baseProp ? baseProp.value : "";
      await api.cmd("CSS.forcePseudoState", { nodeId: q.nodeId, forcedPseudoClasses: ["active"] });
      const act = await api.cmd("CSS.getComputedStyleForNode", { nodeId: q.nodeId });
      const actProp = act.computedStyle.find((p) => p.name === "transform");
      activeTf = actProp ? actProp.value : "";
      await api.cmd("CSS.forcePseudoState", { nodeId: q.nodeId, forcedPseudoClasses: [] });
    } catch (e) {
      results.push(Object.assign({}, it, { ok: false, reason: e.message })); continue;
    }
    const changed = baseTf !== activeTf && activeTf !== "none";
    results.push(Object.assign({}, it, { ok: changed, activeTf: activeTf.slice(0, 40) }));
  }

  const noFeedback = results.filter((r) => !r.ok);
  const summary = {
    total: results.length,
    withFeedback: results.length - noFeedback.length,
    noFeedbackCount: noFeedback.length,
    noFeedback: noFeedback.map((r) => ({ cls: r.cls, text: r.text, view: r.view, reason: r.reason })),
  };
  console.log(JSON.stringify(summary, null, 2));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  await sleep(200);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
