// measure_layout.js — 测量各分辨率下按钮是否需要滚动才能看到
// 用法：node measure_layout.js <url> <width> <height>
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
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
  let id = 0;
  const pending = new Map();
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
  const width = parseInt(wStr, 10), height = parseInt(hStr, 10);
  const chrome = findChrome();
  const port = 9400 + Math.floor(Math.random() * 500);
  const userDir = path.join(os.tmpdir(), "mlay_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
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
  await api.cmd("Page.addScriptToEvaluateOnNewDocument", {
    source:
      'try{var p=JSON.parse(localStorage.getItem("gomoku_prefs")||"{}");' +
      'p.collect=true;p.agreed=true;localStorage.setItem("gomoku_prefs",JSON.stringify(p));' +
      'localStorage.setItem("gomoku_guide_seen","1");}catch(e){}',
  });
  await api.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await api.cmd("Page.navigate", { url });
  await sleep(2500);

  const expr =
    '(function(){var vh=window.innerHeight;var de=document.documentElement;' +
    'function info(sel){var el=document.querySelector(sel);if(!el)return null;' +
    'var r=el.getBoundingClientRect();' +
    'return {id:el.id||sel,top:Math.round(r.top),bottom:Math.round(r.bottom),' +
    'inView:r.bottom<=vh&&r.top>=0,visible:r.width>0&&r.height>0};}' +
    'var out={viewportH:vh,bodyScrollH:de.scrollHeight,bodyNeedsScroll:de.scrollHeight>vh,' +
    'toolbarBtns:[],panel:{},cards:[]};' +
    'var tb=document.querySelectorAll(".toolbar .btn");' +
    'for(var i=0;i<tb.length;i++){var r=tb[i].getBoundingClientRect();' +
    'out.toolbarBtns.push({id:tb[i].id,bottom:Math.round(r.bottom),belowView:r.bottom>vh});}' +
    'var pn=document.querySelector(".game-layout .panel");' +
    'if(pn){out.panel={clientH:pn.clientHeight,scrollH:pn.scrollHeight,panelNeedsScroll:pn.scrollHeight>pn.clientHeight};}' +
    'var cards=document.querySelectorAll(".game-layout .panel .card");' +
    'for(var j=0;j<cards.length;j++){var cr=cards[j].getBoundingClientRect();' +
    'out.cards.push({title:(cards[j].querySelector(".card-title")||{}).textContent||cards[j].id,' +
    'top:Math.round(cr.top),bottom:Math.round(cr.bottom),belowView:cr.bottom>vh});}' +
    'return out;})()';
  const val = (await api.cmd("Runtime.evaluate", { expression: expr, returnByValue: true })).result.value;
  console.log(JSON.stringify(val, null, 2));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  await sleep(200);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
