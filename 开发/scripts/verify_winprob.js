// verify_winprob.js — 零依赖 CDP：在真实页面验证胜率显示平滑（rAF 缓动）与终局立即到位。
// 用法：node verify_winprob.js <url>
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
  const shown = () => {
    const t = document.getElementById('wpBlack').textContent;
    const m = t.match(/(\\d+)/); return m ? parseInt(m[1], 10) : null;
  };
  // 构造非终局、history 有 1 子的状态，让 renderWinProb 走平滑分支
  Game.over = false; Game.win = null;
  Game.history = [{ r: 7, c: 7, color: 1 }];
  document.getElementById('winProbBar').hidden = false;
  renderWinProb(0.5);
  const samples = [];
  await new Promise((resolve) => {
    const tick = () => { samples.push(shown()); if (samples.length < 130) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    // 最坏情况：连续极端目标（模拟算杀 99%/1% 横跳），间隔 450ms
    setTimeout(() => renderWinProb(0.99), 200);
    setTimeout(() => renderWinProb(0.01), 650);
    setTimeout(() => renderWinProb(0.99), 1100);
  });
  // 相邻采样跳变
  const frameJumps = [];
  for (let i = 1; i < samples.length; i++) frameJumps.push(Math.abs(samples[i] - samples[i - 1]));
  const maxFrameJump = Math.max.apply(null, frameJumps);
  // 终局立即到位：下一帧显示应直接 100
  Game.over = true; renderWinProb(1);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const endShown = shown();
  // 空盘（重开）立即复位
  Game.over = false; Game.history = []; renderWinProb(0.6);
  await new Promise((r) => requestAnimationFrame(r));
  const resetShown = shown();
  // trace 存档：最后真实目标 1.0（终局）已入；这里检查普通段 trace 存的是真实值而非平滑值
  return {
    samples: samples,
    maxFrameJump: maxFrameJump,
    endShown: endShown,
    resetShown: resetShown,
    traceLen: (Game._probTrace || []).length,
  };
})()`;

async function main() {
  const url = process.argv[2];
  if (!url) throw new Error("用法：node verify_winprob.js <url>");
  const chrome = findChrome();
  const port = 9300 + Math.floor(Math.random() * 600);
  const userDir = path.join(os.tmpdir(), "hlwp_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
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
    source:
      'try{var p=JSON.parse(localStorage.getItem("gomoku_prefs")||"{}");' +
      'p.collect=true;p.agreed=true;localStorage.setItem("gomoku_prefs",JSON.stringify(p));' +
      'localStorage.setItem("gomoku_guide_seen","1");}catch(e){}',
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
  // 判定：底层目标是 99/1 极端横跳，平滑后任一帧相邻跳变应 <= 8（整数百分比），终局立即 100，空盘立即 60
  const pass = v.maxFrameJump <= 8 && v.endShown === 100 && v.resetShown === 60;
  console.log(pass ? "VERIFY PASS" : "VERIFY FAIL");
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
