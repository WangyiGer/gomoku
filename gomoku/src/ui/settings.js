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
        <button class="tp wood active" data-theme="wood"><span class="sw"></span>榧木</button>
        <button class="tp ink" data-theme="ink"><span class="sw"></span>墨石</button>
        <button class="tp star locked" data-theme="star" data-req="10"><span class="sw"></span>星空<span class="lock-req">10胜</span></button>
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
  
  document.querySelectorAll("#boardThemePick .tp").forEach(function(btn){
    var req = parseInt(btn.dataset.req);
    if(req && wins >= req){
      btn.classList.remove("locked");
    } else {
      btn.classList.add("locked");
    }
  });
}

/* 在打开设置时调用 */
function _origOpenSettings(){
  if(typeof openSettings === "function") return openSettings;
  return function(){};
}

// 覆写 openSettings 以在打开时检查解锁
var _settingsOrigOpen = window.openSettings;
if(_settingsOrigOpen){
  window.openSettings = function(){
    updateThemeLocks();
    _settingsOrigOpen.apply(this, arguments);
  };
}