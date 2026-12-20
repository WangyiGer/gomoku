const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
function findChrome() {
  const cands = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
  ];
  for (const p of cands) { try { if (fs.existsSync(p)) return p; } catch (e) {} }
  throw new Error("no chrome");
}
function getJSON(port, p) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port, path: p }, (r) => {
      let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function attach(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const cmd = (method, params = {}) => new Promise((res, rej) => {
    const myId = ++id;
    pending.set(myId, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m)));
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  return { cmd };
}
async function main() {
  const width = 1366, height = 768;
  const chrome = findChrome();
  const port = 9600 + Math.floor(Math.random() * 300);
  const userDir = path.join(os.tmpdir(), "dbg_" + Date.now());
  const proc = spawn(chrome, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-dev-shm-usage", "--lang=zh-CN",
    "--user-data-dir=" + userDir, "--remote-debugging-port=" + port,
    "--remote-allow-origins=*", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore"] });
  let target = null;
  for (let i = 0; i < 80; i++) {
    try { const l = await getJSON(port, "/json/list"); target = l.find((t) => t.type === "page"); if (target) break; } catch (e) {}
    await sleep(250);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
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
  await api.cmd("Page.navigate", { url: require("url").pathToFileURL(path.resolve(__dirname, "..", "index.html")).href });
  await sleep(2500);
  const expr = "(function(){return [1,2,3];})()";
  const full = await api.cmd("Runtime.evaluate", { expression: expr, returnByValue: true });
  console.log("SIMPLE FULL=" + JSON.stringify(full));
  const expr2 = "(function(){var el=document.querySelector('.board-card');var r=el.getBoundingClientRect();return {h:Math.round(r.height)};})()";
  const full2 = await api.cmd("Runtime.evaluate", { expression: expr2, returnByValue: true });
  console.log("BOARD FULL=" + JSON.stringify(full2));
  const bigExpr = [
    "(function(){",
    "  function pick(sel){",
    "    var el=document.querySelector(sel);",
    "    if(!el){return {sel:sel,missing:true};}",
    "    var cs=getComputedStyle(el);",
    "    var r=el.getBoundingClientRect();",
    "    return {sel:sel,h:Math.round(r.height),",
    "      pt:Math.round(parseFloat(cs.paddingTop)||0),pb:Math.round(parseFloat(cs.paddingBottom)||0),",
    "      mt:Math.round(parseFloat(cs.marginTop)||0),mb:Math.round(parseFloat(cs.marginBottom)||0)};",
    "  }",
    "  var sels=['header','main','#view-game','.game-layout','.board-card','.board-head','.board-wrap',",
    "    '.winprob','.toolbar','.board-foot','.game-layout .panel','.game-layout .panel .card'];",
    "  var out=[];",
    "  for(var i=0;i<sels.length;i++){out.push(pick(sels[i]));}",
    "  return out;",
    "})()",
  ].join("");
  const full3 = await api.cmd("Runtime.evaluate", { expression: bigExpr, returnByValue: true });
  console.log("BIG FULL=" + JSON.stringify(full3));
  const wpExpr = "(function(){var el=document.getElementById('winProbBar');var cs=getComputedStyle(el);var r=el.getBoundingClientRect();return {hasHidden:el.hasAttribute('hidden'),display:cs.display,h:Math.round(r.height),offsetH:el.offsetHeight};})()";
  const full4 = await api.cmd("Runtime.evaluate", { expression: wpExpr, returnByValue: true });
  console.log("WP FULL=" + JSON.stringify(full4));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
