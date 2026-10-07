// cdp.js — 零依赖 Chrome DevTools Protocol 客户端（Node 24 自带 WebSocket）
// 用法：node -e "require('./cdp').launch(pageUrl).then(api=>api.run(...))"
// 或：const cdp=require('./cdp');
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");

const CHROME = "C:/Users/lenovo/AppData/Local/Google/Chrome/Application/chrome.exe";
const USER_DIR = "C:/Users/lenovo/AppData/Local/dsh-chrome-profile";
const DEFAULT_PORT = 9222;

function getJSON(port, path) {
  return new Promise((res, rej) => {
    http.get({ host: "127.0.0.1", port, path }, (r) => {
      let b = "";
      r.on("data", (c) => (b += c));
      r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function attach(ws) {
  let id = 0;
  const pending = new Map();
  const events = [];
  const logBuffer = [];        // Log.entryAdded
  const consoleBuffer = [];    // Runtime.consoleAPICalled
  const exceptions = [];       // Runtime.exceptionThrown
  const errors = [];           // Runtime.executionContextDestroyed 等忽略

  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (!msg.method) return;
    events.push(msg);
    const p = msg.params || {};
    if (msg.method === "Log.entryAdded" && p.entry) logBuffer.push(p.entry);
    if (msg.method === "Runtime.consoleAPICalled" && p.args) {
      const txt = (p.args || []).map((a) => {
        if (a.value !== undefined) return String(a.value);
        if (a.description) return String(a.description);
        return "[" + (a.type || "?") + "]";
      }).join(" ");
      consoleBuffer.push({ type: p.type, text: txt, ts: p.timestamp });
    }
    if (msg.method === "Runtime.exceptionThrown" && p.exceptionDetails) {
      const d = p.exceptionDetails;
      exceptions.push({
        text: (d.exception && (d.exception.description || d.exception.value)) || d.text,
        line: d.lineNumber, col: d.columnNumber, url: d.url, ts: p.timestamp,
      });
    }
  });

  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    const myId = ++id;
    pending.set(myId, (m) => (m.error ? reject(new Error(method + ": " + JSON.stringify(m.error))) : resolve(m.result)));
    ws.send(JSON.stringify({ id: myId, method, params }));
  });

  const evalJS = async (expression, opts = {}) => {
    const r = await cmd("Runtime.evaluate", Object.assign({
      expression, returnByValue: true, awaitPromise: true, allowUnsafeEvalBlockedByCSP: true,
    }, opts));
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text;
      throw new Error("JS exception in eval: " + text + (d.lineNumber ? ` @line ${d.lineNumber}` : ""));
    }
    return r.result.value;
  };

  const screenshot = async (path, fullPage) => {
    const p = { format: "png" };
    if (fullPage) {
      const m = await cmd("Page.getLayoutMetrics");
      p.clip = { x: 0, y: 0, width: m.cssContentSize.width, height: m.cssContentSize.height, scale: 1 };
    }
    const r = await cmd("Page.captureScreenshot", p);
    fs.writeFileSync(path, Buffer.from(r.data, "base64"));
    return { path, bytes: r.data.length };
  };

  return { cmd, evalJS, screenshot, get logBuffer(){ return logBuffer; },
           get consoleBuffer(){ return consoleBuffer; }, get exceptions(){ return exceptions; },
           get events(){ return events; }, ws };
}

async function launch(pageUrl, port = DEFAULT_PORT) {
  const args = [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--disable-dev-shm-usage",
    "--lang=zh-CN", `--user-data-dir=${USER_DIR}`,
    `--remote-debugging-port=${port}`, "--remote-allow-origins=*",
    pageUrl || "about:blank",
  ];
  const proc = spawn(CHROME, args, { stdio: ["ignore", "ignore", "ignore"] });
  const started = Date.now();
  let pageTarget = null;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await getJSON(port, "/json/list");
      pageTarget = list.find((t) => t.type === "page");
      if (pageTarget) break;
    } catch (e) { /* 尚未就绪 */ }
    await sleep(250);
    if (Date.now() - started > 30000) break;
  }
  if (!pageTarget) throw new Error("未在 30s 内找到 page target");
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  const api = attach(ws);
  await api.cmd("Runtime.enable");
  await api.cmd("Page.enable");
  await api.cmd("Log.enable");
  // 收集加载期异常：先导航再读取
  return Object.assign(api, { proc, close: () => { try { ws.close(); } catch(e){} try { proc.kill(); } catch(e){} } });
}

async function navigate(api, url, waitMs = 2500) {
  await api.cmd("Page.navigate", { url });
  await sleep(waitMs);
}

module.exports = { launch, navigate, sleep, getJSON };
