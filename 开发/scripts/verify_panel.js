// verify_panel.js — 浏览器内只读 DOM 验证右侧面板（不依赖鼠标/视口位置）
// 用法：node verify_panel.js <url> <width> <height>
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
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (e) {}
  }
  throw new Error("未找到 Chrome/Edge");
}
function getJSON(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: urlPath }, (r) => {
      let b = "";
      r.on("data", (c) => (b += c));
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
  const [, , url, wStr, hStr] = process.argv;
  const width = parseInt(wStr || "1440", 10);
  const height = parseInt(hStr || "1000", 10);
  const chrome = findChrome();
  const port = 9300 + Math.floor(Math.random() * 600);
  const userDir = path.join(os.tmpdir(), "vpanel_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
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
  await api.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await api.cmd("Page.navigate", { url });
  await sleep(2800);

  const expr = `(function(){
    function rgb(c){return c;}
    var out={};
    var panel=document.querySelector('.game-layout .panel');
    out.panelGap=getComputedStyle(panel).gap;
    var ds=document.querySelector('#diffSeg');
    var dcs=getComputedStyle(ds);
    out.diffDisplay=dcs.display;
    out.diffCols=dcs.gridTemplateColumns;
    out.diffGap=dcs.gap;
    var btns=ds.querySelectorAll('.seg-item');
    out.diffBtnCount=btns.length;
    out.btnRects=[];
    for(var i=0;i<btns.length;i++){
      var r=btns[i].getBoundingClientRect();
      out.btnRects.push({w:Math.round(r.width),h:Math.round(r.height),active:btns[i].classList.contains('active')});
    }
    var unsel=ds.querySelector('.seg-item:not(.active)');
    var ucs=getComputedStyle(unsel);
    out.unselColor=ucs.color;
    out.unselBg=ucs.backgroundColor;
    out.miniColor=getComputedStyle(unsel.querySelector('.mini')).color;
    var card=document.querySelector('.game-layout .card');
    var ccs=getComputedStyle(card);
    out.cardRadius=ccs.borderRadius;
    out.cardBackdrop=ccs.backdropFilter;
    out.cardShadow=ccs.boxShadow;
    var b=document.querySelector('#battleBlackSeg');
    out.battleCols=getComputedStyle(b).gridTemplateColumns;
    out.battleBtnCount=b.querySelectorAll('.seg-item').length;
    return out;
  })()`;
  const r = await api.cmd("Runtime.evaluate", { expression: expr, returnByValue: true });
  if (r.exceptionDetails) console.log("JSERR: " + JSON.stringify(r.exceptionDetails));
  else console.log(JSON.stringify(r.result.value, null, 2));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  await sleep(200);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
