// verify_injected.js — 注入可见元素验证遗留类的按压规则
// 用法：node verify_injected.js <url> <className> <width> <height>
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
  return { cmd, ws };
}

async function main() {
  const [, , url, className, wStr, hStr] = process.argv;
  const width = parseInt(wStr || "1440", 10);
  const height = parseInt(hStr || "1000", 10);
  const chrome = findChrome();
  const port = 9300 + Math.floor(Math.random() * 600);
  const userDir = path.join(os.tmpdir(), "vinj_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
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

  // 注入一个可见的同类按钮
  const clsLit = JSON.stringify(className);
  const inject =
    '(function(){var b=document.createElement("button");b.className=' + clsLit + ';' +
    'b.id="__inj";b.textContent="按压测试";' +
    'b.style.cssText="position:fixed;left:120px;top:180px;z-index:99999;padding:12px 22px";' +
    'document.body.appendChild(b);return true;})()';
  await api.cmd("Runtime.evaluate", { expression: inject, returnByValue: true });
  await sleep(200);

  const sel = "#__inj";
  const rectExpr =
    '(function(){var el=document.querySelector("' + sel + '");var r=el.getBoundingClientRect();' +
    'return {x:r.x,y:r.y,w:r.width,h:r.height,transition:getComputedStyle(el).transition};})()';
  const rect = (await api.cmd("Runtime.evaluate", { expression: rectExpr, returnByValue: true })).result.value;
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  const getT = async () => (await api.cmd("Runtime.evaluate", {
    expression: 'getComputedStyle(document.querySelector("' + sel + '")).transform', returnByValue: true,
  })).result.value;

  await api.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
  await sleep(400);
  const hoverTransform = await getT();
  await api.cmd("Input.dispatchMouseEvent", { type: "mousePressed", x: cx, y: cy, button: "left", clickCount: 1 });
  await sleep(180);
  const activeTransform = await getT();
  await api.cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x: cx, y: cy, button: "left", clickCount: 1 });

  console.log(JSON.stringify({ className, transition: rect.transition, hoverTransform, activeTransform }, null, 2));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  await sleep(200);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
