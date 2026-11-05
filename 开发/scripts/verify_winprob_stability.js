// verify_winprob_stability.js — 零依赖 CDP：在真实页面验证本轮胜率稳定性改动。
// 覆盖：置信度纯函数、占位不污染 trace、±1.5% 死区与累积放行、极端序列平滑、终局立即到位。
// 用法：node verify_winprob_stability.js <url>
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
  const frames = (n) => new Promise((res) => {
    let k = 0;
    const tick = () => { if (++k >= n) res(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });

  Game.over = false; Game.win = null;
  Game._probTrace = [];
  document.getElementById('winProbBar').hidden = false;
  // 页面加载后 _wpShown 已被空盘初始化为 0.60，直接给目标会走缓动分支。
  // 先用空盘 instant 分支强制定位到确定基准，同时清掉残留的 rAF。
  Game.history = [];
  renderWinProb(0.50);
  Game.history = [{ r: 7, c: 7, color: 1 }];
  renderWinProb(0.50);   // 与已采纳目标相同 → 死区保持显示，并写入基准 trace

  // 1) 新增纯函数与置信度数学
  const fns = {
    weight: typeof wpConfidenceWeight === 'function',
    shrink: typeof wpShrinkByConfidence === 'function',
    deadzone: typeof wpInDeadzone === 'function',
  };
  const w2 = wpConfidenceWeight(2, false);
  const wFull = wpConfidenceWeight(9, false);
  const wForced = wpConfidenceWeight(1, true);
  const shrunk = wpShrinkByConfidence(0.9, w2, 0.6);

  // 2) 基准读数（初始化中已定位）
  await frames(2);
  const base = shown();
  const traceBase = (Game._probTrace || []).length;

  // 3) 占位：不得改显示、不得写 trace
  renderWinProb(0.42, { provisional: true });
  await frames(2);
  const afterProv = shown();
  const traceProv = (Game._probTrace || []).length;

  // 4) 死区：连续 0.5% / 1.0% 变化，显示应保持 50
  renderWinProb(0.505);
  renderWinProb(0.510);
  await frames(3);
  const afterDead = shown();

  // 5) 累积越阈后必须放行
  renderWinProb(0.53);
  await frames(120);
  const afterBreak = shown();

  // 6) 极端序列仍平滑（不因新增死区/收缩回归）
  const samples = [];
  renderWinProb(0.99);
  await new Promise((resolve) => {
    const tick = () => {
      samples.push(shown());
      if (samples.length < 45) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
  renderWinProb(0.01);
  await new Promise((resolve) => {
    const tick = () => {
      samples.push(shown());
      if (samples.length < 90) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
  renderWinProb(0.99);
  await new Promise((resolve) => {
    const tick = () => {
      samples.push(shown());
      if (samples.length < 135) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
  let maxJump = 0;
  for (let i = 1; i < samples.length; i++) maxJump = Math.max(maxJump, Math.abs(samples[i] - samples[i - 1]));

  // 7) 终局立即到位
  Game.over = true; renderWinProb(1);
  await frames(2);
  const endShown = shown();

  return { fns, w2, wFull, wForced, shrunk, base, afterProv, traceBase, traceProv,
           afterDead, afterBreak, maxJump, endShown };
})()`;

async function main() {
  const url = process.argv[2];
  if (!url) throw new Error("用法：node verify_winprob_stability.js <url>");
  const chrome = findChrome();
  const port = 9300 + Math.floor(Math.random() * 600);
  const userDir = path.join(os.tmpdir(), "hlwps_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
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

  const checks = {
    "纯函数已注入": !!(v.fns && v.fns.weight && v.fns.shrink && v.fns.deadzone),
    "浅层置信度下限 0.4": Math.abs(v.w2 - 0.4) < 1e-9,
    "满深度置信度 1": v.wFull === 1,
    "算杀短路置信度 1": v.wForced === 1,
    "低置信收缩到 0.72": Math.abs(v.shrunk - 0.72) < 1e-9,
    "基准显示 50": v.base === 50,
    "占位不改显示": v.afterProv === 50,
    "占位不写 trace": v.traceBase === 1 && v.traceProv === 1,
    "死区抑制微变": v.afterDead === 50,
    "累积越阈放行": v.afterBreak >= 52,
    "极端序列平滑 <=8pp": v.maxJump <= 8,
    "终局立即 100": v.endShown === 100,
  };
  let pass = true;
  for (const [name, ok] of Object.entries(checks)) { console.log((ok ? "  OK  " : " FAIL ") + name); if (!ok) pass = false; }
  console.log(pass ? "VERIFY PASS" : "VERIFY FAIL");
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
