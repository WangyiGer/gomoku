// verify_model_config_cold.js — P2i 冷启动验收：未配置 → 面板填写 → 保存 → 测试连接 → /ask
// 前置：代理以「无 local/无 llm_config.json」状态启动（未配置），mock 服务在 8899。
// 本脚本依赖 index.html 构建产物；运行后会把配置写成 mock 指向，外层需备份/恢复用户配置。
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp.js");

const ROOT = path.join(__dirname, "..");
const PROXY = "http://127.0.0.1:8766";
const MOCK = "http://127.0.0.1:8899";
const TEST_KEY = "sk-cold-verify-abcdef987654";
const SHOT_DIR = path.join(ROOT, "_shots", "p2i");

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log("  PASS " + name); }
  else { fail++; fails.push(name + (detail ? " :: " + detail : "")); console.log("  FAIL " + name + (detail ? " :: " + detail : "")); }
}
async function jf(method, url, body, ms) {
  const opt = { method, cache: "no-store", signal: AbortSignal.timeout(ms || 20000) };
  if (body !== undefined) { opt.headers = { "Content-Type": "application/json" }; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  let data = null;
  try { data = await r.json(); } catch (e) { data = { _raw: await r.text().catch(() => "") }; }
  return { status: r.status, data };
}

(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  let api = null;
  try {
    console.log("== 0. 冷启动：无任何配置文件（即便环境变量存在） ==");
    const c0 = (await jf("GET", PROXY + "/config")).data;
    ok("未配置时 base_url 为空", c0.base_url === "", JSON.stringify(c0));
    ok("未配置时 model 为空", c0.model === "", String(c0.model));
    ok("未配置时 key_ready=false", c0.key_ready === false, String(c0.key_ready));
    ok("未配置时无内置默认（不是商汤/不是 deepseek）",
      !/sensenova|deepseek/i.test(JSON.stringify(c0)));
    const h0 = (await jf("GET", PROXY + "/health")).data;
    ok("/health 不返回 provider/config_source", !("provider" in h0) && !("config_source" in h0));

    console.log("== 1. 面板显示未配置 ==");
    api = await launch(pathToFileURL(path.join(ROOT, "index.html")).href);
    await navigate(api, pathToFileURL(path.join(ROOT, "index.html")).href, 2500);
    await api.evalJS("openSettings(); true;");
    await sleep(900);
    const s0 = await api.evalJS(`(function(){
      var g=function(id){var e=document.getElementById(id);return e?e.value:null;};
      return {base:g('dspBaseUrl'), model:g('dspModel'), key:g('dspApiKey'),
              status:document.getElementById('dspStatus').textContent};
    })()`);
    ok("Base URL 空", s0.base === "", JSON.stringify(s0.base));
    ok("模型名空", s0.model === "", JSON.stringify(s0.model));
    ok("状态行提示未配置", /未配置/.test(s0.status), s0.status);

    console.log("== 2. 面板填写 → 保存 ==");
    await api.evalJS(`(function(){
      document.getElementById('dspBaseUrl').value='${MOCK}/v1';
      document.getElementById('dspModel').value='mock-cold-model';
      document.getElementById('dspApiKey').value='${TEST_KEY}';
      document.getElementById('dspTimeout').value='15';
      document.getElementById('dspSave').click();
      return true;
    })()`);
    let st = "";
    for (let i = 0; i < 25; i++) {
      st = await api.evalJS("document.getElementById('dspStatus').textContent");
      if (/已保存并生效|失败|未启动|不可/.test(st)) break;
      await sleep(400);
    }
    ok("保存成功且无环境变量压制提示", /已保存并生效/.test(st), st);
    ok("状态不再出现「环境变量」字样", !/环境变量/.test(st), st);

    const c1 = (await jf("GET", PROXY + "/config")).data;
    ok("（环境变量仍存在时）面板值真正生效", c1.base_url === MOCK + "/v1" &&
      c1.model === "mock-cold-model" && c1.key_ready === true, JSON.stringify(c1));

    console.log("== 3. 测试连接（实际发最小请求） ==");
    await api.evalJS("document.getElementById('dspTest').click(); true;");
    for (let i = 0; i < 30; i++) {
      st = await api.evalJS("document.getElementById('dspStatus').textContent");
      if (/连接正常|失败|超时|不可/.test(st)) break;
      await sleep(500);
    }
    ok("测试连接返回正常", /连接正常/.test(st), st);
    const last = (await jf("GET", MOCK + "/_last")).data.last || {};
    ok("mock 收到面板配置的模型名", last.model === "mock-cold-model", last.model);

    console.log("== 4. /ask 走玩家配置（无需重启） ==");
    const ask = await jf("POST", PROXY + "/ask", { moves: [[0, 0], [14, 14], [0, 14]] }, 20000);
    ok("/ask 成功", ask.data && ask.data.ok === true && ask.data.move, JSON.stringify(ask.data).slice(0, 160));
    const last2 = (await jf("GET", MOCK + "/_last")).data.last || {};
    ok("/ask 打到玩家配置的 base_url", last2.path === "/v1/chat/completions", last2.path);

    const leak = await api.evalJS(`(function(){
      var html=document.documentElement.outerHTML, ls='';
      try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);ls+=k+'='+localStorage.getItem(k);}}catch(e){}
      return {html:html.indexOf('${TEST_KEY}')>=0, storage:ls.indexOf('${TEST_KEY}')>=0};
    })()`);
    ok("明文 Key 不在 DOM/storage", leak.html === false && leak.storage === false);
    ok("无页面异常", api.exceptions.length === 0, JSON.stringify(api.exceptions).slice(0, 200));

    await api.screenshot(path.join(SHOT_DIR, "cold_configured.png"));
    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    if (fail) { console.log("失败项：\n - " + fails.join("\n - ")); process.exitCode = 1; }
  } catch (e) {
    console.log("脚本异常：" + (e && e.stack || e));
    process.exitCode = 2;
  } finally {
    if (api) api.close();
  }
})();
