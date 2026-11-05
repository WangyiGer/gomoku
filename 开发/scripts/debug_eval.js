// debug_eval.js — 最小化调试 Runtime.evaluate
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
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
    pending.set(myId, (m) => (m.error ? reject(new Error(method + ": " + JSON.stringify(m.error))) : resolve(m)));
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  return { cmd };
}
async function main() {
  const url = process.argv[2];
  const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  const port = 9600 + Math.floor(Math.random() * 300);
  const userDir = path.join(os.tmpdir(), "dbg_" + Date.now());
  const proc = spawn(chrome, [
    "--headless=new", "--disable-gpu", "--no-first-run",
    "--user-data-dir=" + userDir, "--remote-debugging-port=" + port,
    "--remote-allow-origins=*", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore"] });
  let t = null;
  for (let i = 0; i < 60; i++) {
    try { const list = await getJSON(port, "/json/list"); t = list.find((x) => x.type === "page"); if (t) break; } catch (e) {}
    await sleep(250);
  }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  const api = attach(ws);
  await api.cmd("Page.enable");
  await api.cmd("Runtime.enable");
  await api.cmd("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await api.cmd("Page.navigate", { url });
  await sleep(2500);
  const r1 = await api.cmd("Runtime.evaluate", { expression: "1+1", returnByValue: true });
  const r2 = await api.cmd("Runtime.evaluate", { expression: "document.querySelectorAll('.toolbar .btn').length", returnByValue: true });
  console.log(JSON.stringify({ r1: r1.result, r2: r2.result }, null, 2));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
