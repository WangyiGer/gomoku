// verify_drop_anim.js — 零依赖 CDP：在真实页面验证对局页落子微动效（P0）。
// 验证：首帧放大态 → 收敛归 1、同一手重绘不重播、新一手重播、canvas 有真实尺寸、无页面异常。
// 用法：node verify_drop_anim.js <url>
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
const getJSON = (port, p) => new Promise((res, rej) => {
  http.get({ host: "127.0.0.1", port, path: p }, (r) => {
    let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
  }).on("error", rej);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function attach(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const cmd = (method, params = {}) => new Promise((res, rej) => {
    const myId = ++id;
    pending.set(myId, (m) => (m.error ? rej(new Error(method + ": " + JSON.stringify(m.error))) : res(m.result)));
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  return { cmd };
}

const PAGE_LOGIC = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const cv = document.getElementById('gameCanvas');
  Game.over = false; Game.win = null; Game.blind = false;
  Game.board = Array.from({length:15}, () => new Array(15).fill(0));
  Game.board[7][7] = 1;
  Game.lastMove = { r:7, c:7, color:1 };
  Game.history = [{ r:7, c:7, color:1 }];
  _dropLastKey = null;
  renderGameCanvas();
  const snap = () => ({ anim: !!_dropAnim, scale: +Number(_dropScale).toFixed(4), target: !!_dropTarget });
  const started = snap();
  await sleep(340);
  const ended = snap();
  renderGameCanvas();                 // 模拟主题切换 / resize 的重复重绘
  const replay = snap();
  Game.board[7][8] = 2;
  Game.lastMove = { r:7, c:8, color:2 };
  renderGameCanvas();                // 新一手
  const next = snap();
  await sleep(340);
  return { fn: typeof dropScaleAt, canvas: [cv.width, cv.height], started, ended, replay, next };
})()`;

async function main() {
  const url = process.argv[2];
  if (!url) throw new Error("用法：node verify_drop_anim.js <url>");
  const chrome = findChrome();
  const port = 9300 + Math.floor(Math.random() * 600);
  const userDir = path.join(os.tmpdir(), "hlda_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
  const proc = spawn(chrome, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-dev-shm-usage", "--lang=zh-CN",
    "--user-data-dir=" + userDir, "--remote-debugging-port=" + port,
    "--remote-allow-origins=*", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore"] });
  let target = null;
  const t0 = Date.now();
  for (let i = 0; i < 80; i++) {
    try { const list = await getJSON(port, "/json/list"); target = list.find((t) => t.type === "page"); if (target) break; } catch (e) {}
    await sleep(250); if (Date.now() - t0 > 30000) break;
  }
  if (!target) throw new Error("未找到 page target");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  const api = attach(ws);
  await api.cmd("Page.enable"); await api.cmd("Runtime.enable");
  await api.cmd("Page.addScriptToEvaluateOnNewDocument", {
    source: 'try{var p=JSON.parse(localStorage.getItem("gomoku_prefs")||"{}");p.collect=true;p.agreed=true;localStorage.setItem("gomoku_prefs",JSON.stringify(p));localStorage.setItem("gomoku_guide_seen","1");}catch(e){}',
  });
  await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await api.cmd("Page.navigate", { url });
  await sleep(1800);
  const r = await api.cmd("Runtime.evaluate", { expression: PAGE_LOGIC, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error("页面异常: " + JSON.stringify(r.exceptionDetails));
  const v = r.result.value;
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  console.log(JSON.stringify(v, null, 2));

  const checks = {
    "动效函数已注入": v.fn === "function",
    "canvas 有真实尺寸": v.canvas && v.canvas[0] > 0 && v.canvas[1] > 0,
    "首帧为放大态": v.started.anim === true && v.started.scale > 1.1 && v.started.target === true,
    "收敛后归 1 且动画结束": v.ended.anim === false && v.ended.scale === 1,
    "同一手重绘不重播": v.replay.anim === false,
    "新一手重新播放": v.next.anim === true && v.next.scale > 1.1,
  };
  let pass = true;
  for (const [name, ok] of Object.entries(checks)) { console.log((ok ? "  OK  " : " FAIL ") + name); if (!ok) pass = false; }
  console.log(pass ? "VERIFY PASS" : "VERIFY FAIL");
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
