/* ================================================================
   设置面板动态渲染：从 template.html 移到 JS，减少模板体积
   ================================================================ */
const SETTINGS_HTML = `
<div class="compliance-mask" id="settingsOverlay" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">
  <div class="card compliance-box settings-box">
    <h2 id="settingsTitle">设置</h2>
    <p class="compliance-sub">个性化外观与音效，修改即时生效并自动保存。</p>
    <div class="settings-section">
      <div class="row-label">新手引导</div>
      <button class="btn" id="btnViewGuide" style="width:100%;">查看新手引导</button>
    </div>
    <div class="settings-section">
      <div class="row-label">棋盘主题</div>
      <div class="theme-pick" id="boardThemePick">
        <button class="tp ink active" data-theme="ink"><span class="sw"></span>星夜</button>
        <button class="tp wood" data-theme="wood"><span class="sw"></span>榧木</button>
        <button class="tp star locked" data-theme="star" data-req="10"><span class="sw"></span>紫宸<span class="lock-req">10胜</span></button>
        <button class="tp neon locked" data-theme="neon" data-req="50"><span class="sw"></span>霓虹<span class="lock-req">50胜</span></button>
        <button class="tp jade locked" data-theme="jade" data-req="100"><span class="sw"></span>翡翠<span class="lock-req">100胜</span></button>
      </div>
    </div>
    <div class="settings-section">
      <div class="sound-toggle">
        <span>落子音效</span>
        <button class="switch on" id="soundSwitch" role="switch" aria-checked="true"></button>
      </div>
    </div>
    <div class="settings-section">
      <div class="row-label">成长数据备份（换机 / 清缓存不丢战绩）</div>
      <div style="display:flex;gap:8px;">
        <button class="btn" id="btnExportBackup" style="flex:1;">导出备份</button>
        <button class="btn" id="btnImportBackup" style="flex:1;">导入备份</button>
      </div>
      <input type="file" id="backupFileInput" accept="application/json,.json" style="display:none;">
      <p class="compliance-sub" style="margin-top:8px;">包含对局、残局进度与错题、擂台赛、主题偏好；不含账号与合规授权（换机需重新同意）。</p>
    </div>
    <div class="settings-section">
      <div class="row-label">大模型（DSP）</div>
      <div class="dsp-form">
        <label class="dsp-field"><span>Base URL</span>
          <input id="dspBaseUrl" class="dsp-input" type="text" inputmode="url"
                 placeholder="https://token.sensenova.cn/v1" autocomplete="off" spellcheck="false"></label>
        <label class="dsp-field"><span>模型名</span>
          <input id="dspModel" class="dsp-input" type="text" placeholder="deepseek-v4-pro"
                 autocomplete="off" spellcheck="false"></label>
        <label class="dsp-field"><span>API Key</span>
          <input id="dspApiKey" class="dsp-input" type="password" placeholder="已配置，留空不修改"
                 autocomplete="new-password"></label>
        <label class="dsp-field"><span>超时（秒）</span>
          <input id="dspTimeout" class="dsp-input" type="number" min="5" max="300" step="1"></label>
      </div>
      <div class="dsp-actions">
        <button class="btn primary" id="dspSave" style="flex:1;">保存</button>
        <button class="btn" id="dspTest" style="flex:1;">测试连接</button>
      </div>
      <p class="dsp-status" id="dspStatus">需要本地代理（先启动 五子棋.bat）</p>
    </div>
    <div class="compliance-foot">
      <button class="btn primary" id="settingsClose">关闭</button>
    </div>
  </div>
</div>`;

function injectSettingsPanel(){
  if($("settingsOverlay")) return; // 已存在
  var template = document.createElement("template");
  template.innerHTML = SETTINGS_HTML.trim();
  document.body.appendChild(template.content.firstChild);
  bindDspSettings();
}


/* ================================================================
   P2h 模型自定义配置：Base URL / 模型名 / API Key / 超时
   - Key 只随 POST /config 一次性提交，绝不写 localStorage / DOM 属性 / console；
   - 代理未启动时只影响本区块的提示，其他设置项照常可用。
   ================================================================ */
var DSP_PROXY = "http://127.0.0.1:8766";

function dspSetStatus(text, kind){
  var el = $("dspStatus");
  if(!el) return;
  el.textContent = text;
  el.className = "dsp-status" + (kind ? " dsp-" + kind : "");
}

function dspRequest(path, opts){
  /* 统一超时：GET 4s；POST 保存 6s；测试连接 12s（代理侧 chat 8s + 余量） */
  var ms = (opts && opts.ms) || 4000;
  var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  var timer = setTimeout(function(){ if(ctrl) ctrl.abort(); }, ms);
  var init = { method: (opts && opts.method) || "GET", cache: "no-store" };
  if(opts && opts.body !== undefined){
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(opts.body);
  }
  if(ctrl) init.signal = ctrl.signal;
  return fetch(DSP_PROXY + path, init).then(function(r){
    return r.json().catch(function(){ return { ok:false, err:"代理返回了非 JSON（HTTP " + r.status + "）" }; })
      .then(function(j){ j._status = r.status; return j; });
  }).finally(function(){ clearTimeout(timer); });
}

function dspOffline(err){
  dspSetStatus("代理未启动：请先运行 五子棋.bat 或 python gomoku_llm_server.py"
    + (err ? "（" + err + "）" : ""), "err");
}

function dspFill(cfg){
  if(!cfg) return;
  if(cfg.base_url && $("dspBaseUrl")) $("dspBaseUrl").value = cfg.base_url;
  if(cfg.model && $("dspModel")) $("dspModel").value = cfg.model;
  if(cfg.timeout && $("dspTimeout")) $("dspTimeout").value = cfg.timeout;
  if($("dspApiKey")) $("dspApiKey").value = "";   // 明文 Key 永不回填
  var envFixed = (cfg.env_override || []).indexOf("api_key") >= 0;
  if($("dspApiKey")){
    $("dspApiKey").disabled = envFixed;
    $("dspApiKey").placeholder = envFixed
      ? "由系统环境变量 SENSENOVA_API_KEY 固定，面板不可改"
      : (cfg.key_ready ? "已配置，留空不修改" : "未配置，请填写");
  }
  window._dspEnvOverride = cfg.env_override || [];
}

/* 打开设置面板时回填（GET /config，只含掩码） */
function dspLoad(){
  dspSetStatus("正在读取配置…");
  dspRequest("/config", { ms: 4000 }).then(function(j){
    if(j && j.ok){
      dspFill(j);
      var envFixed = (j.env_override || []).indexOf("api_key") >= 0;
      if(envFixed){
        dspSetStatus("已配置（Key 由系统环境变量 SENSENOVA_API_KEY 固定，面板改动不生效）", "warn");
      }else{
        dspSetStatus(j.key_ready
          ? ("已配置：" + j.model + "（key " + (j.key_masked || "****") + "）")
          : "未配置 API Key：大模型档暂时不可用", j.key_ready ? "ok" : "warn");
      }
    }else{
      dspSetStatus((j && j.err) || "读取配置失败", "err");
    }
  }).catch(function(e){ dspOffline(e && e.name === "AbortError" ? "超时" : (e && e.message)); });
}

function dspCollect(){
  var body = {
    base_url: ($("dspBaseUrl") || {}).value || "",
    model: ($("dspModel") || {}).value || "",
    timeout: parseInt(($("dspTimeout") || {}).value, 10) || 0
  };
  var key = ($("dspApiKey") || {}).value || "";
  if(key) body.api_key = key;      // 留空 = 不修改，连字段都不发
  return body;
}

function dspSave(){
  var body = dspCollect();
  dspSetStatus("正在保存…");
  dspRequest("/config", { method: "POST", body: body, ms: 6000 }).then(function(j){
    if(j && j.ok && j.config){
      dspFill(j.config);
      var notes = j.config.notes || [];
      if(notes.length){
        dspSetStatus(notes[0], "warn");     // 环境变量优先：如实说明，不谎称已生效
      }else{
        dspSetStatus("已保存并生效（无需重启）", "ok");
      }
    }else{
      dspSetStatus((j && j.err) || "保存失败", "err");
    }
  }).catch(function(e){ dspOffline(e && e.name === "AbortError" ? "超时" : (e && e.message)); });
}

function dspTest(){
  dspSetStatus("正在测试连接…");
  dspRequest("/config_test", { method: "POST", body: {}, ms: 12000 }).then(function(j){
    if(j && j.ok){
      dspSetStatus("连接正常：" + j.model + "（" + (j.ms || 0) + " ms）", "ok");
    }else{
      dspSetStatus((j && j.err) || "连接失败", "err");
    }
  }).catch(function(e){ dspOffline(e && e.name === "AbortError" ? "超时" : (e && e.message)); });
}

function bindDspSettings(){
  var save = $("dspSave"), test = $("dspTest");
  if(save) save.addEventListener("click", dspSave);
  if(test) test.addEventListener("click", dspTest);
}


/* 主题解锁检查：根据胜场数更新 locked 状态 */
function updateThemeLocks(){
  var wins = 0;
  try{
    var games = JSON.parse(localStorage.getItem("gomoku_games") || "[]");
    for(var i=0; i<games.length; i++){
      if(games[i].result === "win") wins++;
    }
  }catch(e){}
  
  // 无 data-req 的主题（星夜/榧木）永不锁定；其余按胜场解锁
  function refresh(sel){
    document.querySelectorAll(sel).forEach(function(btn){
      var req = parseInt(btn.dataset.req);
      if(!req) return;
      btn.classList.toggle("locked", wins < req);
    });
  }
  refresh("#boardThemePick .tp");
  refresh("#boardSkin .skin-item");
}

/* 打开 / 关闭设置面板（具名全局入口，供齿轮按钮及其他模块调用）。
   打开时刷新棋盘主题解锁状态（按累计胜场解锁星空 / 霓虹 / 翡翠）。
   面板由 injectSettingsPanel() 动态注入，main.js 在所有 bind*UI 之前完成注入。 */
function openSettings(){
  updateThemeLocks();
  var m = $("settingsOverlay");
  if(m) m.classList.add("on");
  if(typeof dspLoad === "function") dspLoad();   // P2h：回填大模型配置（掩码）
}
function closeSettings(){
  var m = $("settingsOverlay");
  if(m) m.classList.remove("on");
}
window.openSettings = openSettings;
window.closeSettings = closeSettings;