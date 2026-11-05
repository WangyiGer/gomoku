// verify_coverage.js — 解析 CSSOM，确定性判断每个可点击元素是否被 :active 规则覆盖
// 用法：node verify_coverage.js <url> <width> <height>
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
  const userDir = path.join(os.tmpdir(), "vcov_" + Date.now() + "_" + Math.floor(Math.random() * 1e6));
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
  await sleep(2800);

  // 在页面内：收集 active 基础选择器 + 逐个 button 判断覆盖
  const checkExpr = [
    "(function(){",
    "  var activeSelectors=[];",
    "  for(var s=0;s<document.styleSheets.length;s++){",
    "    var sheet=document.styleSheets[s];var rules;",
    "    try{rules=sheet.cssRules;}catch(e){continue;}",
    "    for(var k=0;k<rules.length;k++){",
    "      var r=rules[k];",
    "      if(r.selectorText && r.selectorText.indexOf(':active')>=0){",
    "        var parts=r.selectorText.split(',');",
    "        for(var a=0;a<parts.length;a++){",
    "          if(parts[a].indexOf(':active')>=0){",
    "            var base=parts[a].replace(/:active/g,'').replace(/:not\\(:disabled\\)/g,'').trim();",
    "            if(base) activeSelectors.push(base);",
    "          }",
    "        }",
    "      }",
    "    }",
    "  }",
    "  var btns=document.querySelectorAll('button');",
    "  var uncovered=[],covered=0,disabledCount=0;",
    "  for(var i=0;i<btns.length;i++){",
    "    var el=btns[i];",
    "    if(el.disabled){disabledCount++;continue;}",
    "    var hit=false;",
    "    for(var j=0;j<activeSelectors.length;j++){",
    "      try{if(el.matches(activeSelectors[j])){hit=true;break;}}catch(e){}",
    "    }",
    "    if(hit){covered++;}",
    "    else{",
    "      var view=el.closest('.view');",
    "      uncovered.push({cls:el.className||'(no-class)',text:el.textContent.trim().slice(0,12),",
    "        view:view?view.id:'(top/overlay)'});",
    "    }",
    "  }",
    "  return {activeSelectorCount:activeSelectors.length,totalButtons:btns.length,",
    "    covered:covered,disabled:disabledCount,uncoveredCount:uncovered.length,uncovered:uncovered};",
    "})()",
  ].join("");
  const res = await api.cmd("Runtime.evaluate", { expression: checkExpr, returnByValue: true });
  console.log(JSON.stringify(res.result.value, null, 2));
  try { ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  await sleep(200);
}
main().catch((e) => { console.error("FAIL " + (e && e.message)); process.exit(1); });
