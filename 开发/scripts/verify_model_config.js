// verify_model_config.js — P2h 验收：模型自定义配置（代理契约 + 设置面板 + 无头浏览器）
// 前置：node 侧自动起 mock（python tests/mock_openai.py 8899），代理需已运行（8766）。
// 注意：本脚本会通过 POST /config 改写 llm_config.local.json —— 外层调用方必须在
//       运行前备份该文件、运行后恢复并重启代理（见 docs/CHANGELOG P2h 验收命令）。
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { launch, navigate, sleep } = require("../tests/e2e/cdp.js");

const ROOT = path.join(__dirname, "..");
const PROXY = "http://127.0.0.1:8766";
const MOCK = "http://127.0.0.1:8899";
const SHOT_DIR = path.join(ROOT, "_shots", "p2h");
const TEST_KEY = "sk-p2h-verify-abcdef123456";

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log("  PASS " + name); }
  else { fail++; fails.push(name + (detail ? " :: " + detail : "")); console.log("  FAIL " + name + (detail ? " :: " + detail : "")); }
}

async function jfetch(method, url, body, ms) {
  const opt = { method, cache: "no-store", signal: AbortSignal.timeout(ms || 15000) };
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
    // ---------- A. 代理接口契约 ----------
    console.log("== A. 代理 /config 契约 ==");
    let r = await jfetch("GET", PROXY + "/config");
    ok("GET /config 200", r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 160));
    ok("GET /config 含 base_url/model/timeout/key_ready/key_masked",
      ["base_url", "model", "timeout", "key_ready", "key_masked"].every((k) => k in r.data));
    ok("GET /config 不含明文 key", !JSON.stringify(r.data).includes(TEST_KEY));

    r = await jfetch("POST", PROXY + "/config", {
      base_url: MOCK + "/v1/chat/completions",   // 故意给完整端点，验证归一化
      model: "mock-model-a",
      api_key: TEST_KEY,
      timeout: 30,
    });
    ok("POST /config 200", r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 200));
    const cfg = r.data.config || {};
    ok("base_url 归一化（去 /chat/completions + 尾斜杠）", cfg.base_url === MOCK + "/v1", cfg.base_url);
    ok("model 写入", cfg.model === "mock-model-a", cfg.model);
    ok("timeout 写入", cfg.timeout === 30, String(cfg.timeout));
    ok("key_masked 掩码（前4后4）", cfg.key_masked === "sk-p****3456", cfg.key_masked);
    ok("响应不含明文 key", !JSON.stringify(r.data).includes(TEST_KEY));
    ok("restarted=false（热更新）", cfg.restarted === false);

    r = await jfetch("GET", PROXY + "/config");
    ok("GET 回读 base_url/model", r.data.base_url === MOCK + "/v1" && r.data.model === "mock-model-a");
    ok("GET 回读 key_ready=true", r.data.key_ready === true);
    ok("GET 回读 config_source=local", /llm_config\.local\.json/.test(r.data.config_source || ""), r.data.config_source);

    r = await jfetch("POST", PROXY + "/config", { base_url: MOCK + "/v1", api_key: "" });
    ok("api_key 留空 = 不修改", r.status === 200 && r.data.config.key_masked === "sk-p****3456", JSON.stringify(r.data).slice(0, 160));

    console.log("== A2. 非法输入 400 ==");
    const badCases = [
      [{ base_url: "ftp://h/v1" }, "http"],
      [{ base_url: "" }, "不能为空"],
      [{ model: "" }, "模型名"],
      [{ model: "bad model" }, "模型名"],
      [{ timeout: 1 }, "超时"],
      [{ timeout: "abc" }, "超时"],
      [{ api_key: "sk-has space" }, "API Key"],
    ];
    for (const [body, hint] of badCases) {
      const rr = await jfetch("POST", PROXY + "/config", body);
      ok("400 拒绝 " + JSON.stringify(body),
        rr.status === 400 && rr.data.ok === false && rr.data.code === "bad_config" &&
        String(rr.data.err || "").includes(hint), rr.status + " " + JSON.stringify(rr.data));
    }

    console.log("== B. 测试连接 + 模型/Key 透传 ==");
    r = await jfetch("POST", PROXY + "/config", { base_url: MOCK + "/v1", model: "mock-model-a", timeout: 30 });
    r = await jfetch("POST", PROXY + "/config_test", {}, 15000);
    ok("config_test 成功", r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 200));
    let last = (await jfetch("GET", MOCK + "/_last")).data.last || {};
    ok("mock 收到 /v1/chat/completions", last.path === "/v1/chat/completions", last.path);
    ok("model 透传", last.model === "mock-model-a", last.model);
    ok("Authorization 头已发送", /^Bearer sk\-p/.test(String(last.auth_masked || "")), last.auth_masked);

    console.log("== C. 保存后免重启 → /ask 立即生效 ==");
    r = await jfetch("POST", PROXY + "/ask", { moves: [[0, 0], [14, 14], [0, 14]], with_think: false }, 20000);
    ok("/ask 使用新 base_url 成功", r.data && r.data.ok === true && r.data.move, JSON.stringify(r.data).slice(0, 160));
    last = (await jfetch("GET", MOCK + "/_last")).data.last || {};
    ok("/ask 请求打到 mock 且 model 正确", last.path === "/v1/chat/completions" && last.model === "mock-model-a",
      last.path + " / " + last.model);

    console.log("== D. 错误分类 ==");
    await jfetch("POST", PROXY + "/config", { base_url: MOCK + "/k401/v1" });
    r = await jfetch("POST", PROXY + "/config_test", {}, 15000);
    const e401 = r.data || {};
    ok("401 → ok=false code=invalid_key", e401.ok === false && e401.code === "invalid_key", JSON.stringify(e401).slice(0, 220));
    ok("401 文案中文可读", /401/.test(e401.err || "") && /Key/.test(e401.err || ""), e401.err);
    ok("401 文案只含掩码 key", !String(e401.err || "").includes(TEST_KEY), e401.err);

    await jfetch("POST", PROXY + "/config", { base_url: MOCK + "/v404/v1" });
    r = await jfetch("POST", PROXY + "/config_test", {}, 15000);
    const e404 = r.data || {};
    ok("404 → code=not_found", e404.ok === false && e404.code === "not_found", JSON.stringify(e404).slice(0, 220));
    ok("404 文案提示 /v1 与模型名", /404/.test(e404.err || "") && /v1/.test(e404.err || ""), e404.err);

    await jfetch("POST", PROXY + "/config", { base_url: "http://no-such-host.invalid/v1" });
    r = await jfetch("POST", PROXY + "/config_test", {}, 15000);
    const eNet = r.data || {};
    ok("不可达 → code=unreachable", eNet.ok === false && eNet.code === "unreachable", JSON.stringify(eNet).slice(0, 220));

    await jfetch("POST", PROXY + "/config", { base_url: MOCK + "/slow/v1", timeout: 5 });
    r = await jfetch("POST", PROXY + "/config_test", {}, 20000);
    const eSlow = r.data || {};
    ok("超时 → code=timeout", eSlow.ok === false && eSlow.code === "timeout", JSON.stringify(eSlow).slice(0, 220));

    // 恢复到可用配置，供 UI 用例使用
    await jfetch("POST", PROXY + "/config", { base_url: MOCK + "/v1", model: "mock-model-ui", timeout: 12 });

    // ---------- E. 设置面板（无头浏览器） ----------
    console.log("== E. 设置面板 UI ==");
    api = await launch(pathToFileURL(path.join(ROOT, "index.html")).href);
    await navigate(api, pathToFileURL(path.join(ROOT, "index.html")).href, 2500);
    await api.evalJS("openSettings(); true;");
    await sleep(900);

    const filled = await api.evalJS(`(function(){
      var g = function(id){ var e=document.getElementById(id); return e?e.value:null; };
      return {open: !!document.querySelector('#settingsOverlay.on'),
              base:g('dspBaseUrl'), model:g('dspModel'), timeout:g('dspTimeout'),
              key:g('dspApiKey'), keyPh:document.getElementById('dspApiKey').placeholder,
              status:document.getElementById('dspStatus').textContent};
    })()`);
    ok("设置面板可打开", filled.open === true);
    ok("Base URL 回填", filled.base === MOCK + "/v1", JSON.stringify(filled.base));
    ok("模型名回填", filled.model === "mock-model-ui", String(filled.model));
    ok("超时回填", String(filled.timeout) === "12", String(filled.timeout));
    ok("Key 输入框为空（不回填明文）", filled.key === "", JSON.stringify(filled.key));
    ok("Key 占位提示已配置", /已配置/.test(filled.keyPh || ""), filled.keyPh);

    await api.evalJS("document.getElementById('dspTest').click(); true;");
    let uiStatus = "";
    for (let i = 0; i < 30; i++) {
      uiStatus = await api.evalJS("document.getElementById('dspStatus').textContent");
      if (/连接正常|失败|未启动/.test(uiStatus)) break;
      await sleep(500);
    }
    ok("测试连接 → 连接正常", /连接正常/.test(uiStatus), uiStatus);

    await api.evalJS(`(function(){
      document.getElementById('dspBaseUrl').value = '${MOCK}/v1/chat/completions';
      document.getElementById('dspModel').value = 'mock-model-ui2';
      document.getElementById('dspApiKey').value = '${TEST_KEY}';
      document.getElementById('dspTimeout').value = '20';
      document.getElementById('dspSave').click();
      return true;
    })()`);
    for (let i = 0; i < 20; i++) {
      uiStatus = await api.evalJS("document.getElementById('dspStatus').textContent");
      if (/已保存并生效|失败|不可/.test(uiStatus)) break;
      await sleep(400);
    }
    ok("保存 → 已保存并生效", /已保存并生效/.test(uiStatus), uiStatus);

    const after = (await jfetch("GET", PROXY + "/config")).data;
    ok("保存后代理配置更新", after.model === "mock-model-ui2" && after.timeout === 20 &&
      after.base_url === MOCK + "/v1", JSON.stringify(after).slice(0, 200));

    await api.evalJS("document.getElementById('dspApiKey').value=''; document.getElementById('dspSave').click(); true;");
    await sleep(1200);

    // Key 泄露检查：DOM / storage / console
    const leak = await api.evalJS(`(function(){
      var html = document.documentElement.outerHTML;
      var ls = ''; try { for (var i=0;i<localStorage.length;i++){ var k=localStorage.key(i); ls += k + '=' + localStorage.getItem(k); } } catch(e){}
      var ss = ''; try { for (var i=0;i<sessionStorage.length;i++){ var k=sessionStorage.key(i); ss += k + '=' + sessionStorage.getItem(k); } } catch(e){}
      return {html: html.indexOf('${TEST_KEY}') >= 0, storage: (ls+ss).indexOf('${TEST_KEY}') >= 0};
    })()`);
    const consoleText = api.consoleBuffer.map((c) => c.text).join("\n");
    ok("明文 Key 不在 DOM", leak.html === false);
    ok("明文 Key 不在 localStorage/sessionStorage", leak.storage === false);
    ok("明文 Key 不在 console", consoleText.indexOf(TEST_KEY) < 0);

    await api.evalJS("document.getElementById('settingsOverlay').scrollTop = 9999; true;");
    await sleep(300);
    await api.screenshot(path.join(SHOT_DIR, "settings_dsp.png"));
    await api.screenshot(path.join(SHOT_DIR, "settings_dsp_full.png"), true);
    ok("无页面异常", api.exceptions.length === 0, JSON.stringify(api.exceptions).slice(0, 200));

    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    if (fail) { console.log("失败项：\n - " + fails.join("\n - ")); process.exitCode = 1; }
  } catch (e) {
    console.log("脚本异常：" + (e && e.stack || e));
    process.exitCode = 2;
  } finally {
    if (api) api.close();
  }
})();
