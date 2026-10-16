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
}
function closeSettings(){
  var m = $("settingsOverlay");
  if(m) m.classList.remove("on");
}
window.openSettings = openSettings;
window.closeSettings = closeSettings;