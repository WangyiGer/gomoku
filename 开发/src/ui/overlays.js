/* ================================================================
   弹窗动态渲染：合规 + 每日挑战（从 template.html 移到 JS）
   ================================================================ */
const OVERLAYS_HTML = `
<div class="compliance-mask" id="complianceOverlay" role="dialog" aria-modal="true" aria-labelledby="complianceTitle">
  <div class="card compliance-box">
    <h2 id="complianceTitle">隐私与协议</h2>
    <div class="compliance-tabs">
      <button class="active" data-sec="privacy">隐私政策</button>
      <button data-sec="agreement">用户协议</button>
      <button data-sec="collect">数据采集</button>
    </div>
    <div class="compliance-body">
      <div class="sec active" id="sec-privacy">
        <p>1. 本程序为本地单机应用，全部数据（对局记录、胜率轨迹、战绩统计）默认仅保存在你的设备本地浏览器中，<b>不会上传到任何服务器</b>。</p>
        <p>2. 大模型「大师」难度与 AI 对战通过本地代理调用你在设置面板配置的大模型服务，仅发送当前对局的棋盘坐标用于走子决策；不发送任何个人身份信息。</p>
        <p>3. 你可以在「数据采集」页随时关闭对局记录的本地保存。</p>
      </div>
      <div class="sec" id="sec-agreement">
        <p>1. 本程序仅供个人学习与娱乐使用，不得用于任何商业或违法违规用途。</p>
        <p>2. 使用过程中请适度游戏、注意休息；未成年人请在监护人指导下使用。</p>
        <p>3. 因第三方服务（大模型、离线引擎）不可用导致的异常，本程序不承担连带责任。</p>
      </div>
      <div class="sec" id="sec-collect">
        <p>本程序默认在本地保存你的对局记录（落子序列、胜率轨迹），用于战绩统计与学习复盘。可随时关闭：</p>
        <div class="compliance-switch">
          <span>允许本地保存对局记录</span>
          <button class="switch on" id="complianceCollect" role="switch" aria-checked="true"></button>
        </div>
        <p style="margin-top:10px;color:var(--sub);font-size:12px;">事件与错误日志仅用于本地排查，同样可通过「导出日志」获取。</p>
      </div>
    </div>
    <div class="compliance-foot">
      <button class="btn primary" id="complianceAgree">我已阅读并同意</button>
      <button class="btn" id="complianceClose">暂不同意</button>
    </div>
  </div>
</div>

<div class="compliance-mask" id="dailyOverlay" role="dialog" aria-modal="true" aria-labelledby="dailyTitle">
  <div class="card compliance-box daily-box">
    <h2 id="dailyTitle">每日挑战</h2>
    <p class="compliance-sub" id="dailyHint"></p>
    <div class="daily-board"><canvas id="dailyCanvas" width="420" height="420" role="img" aria-label="每日挑战棋盘，点选你的落子后按确定"></canvas></div>
    <p class="daily-answer" id="dailyAnswer"></p>
    <p class="daily-result" id="dailyResult"></p>
    <div class="compliance-foot">
      <button class="btn primary" id="dailySubmit">确定落子</button>
      <button class="btn" id="dailyReview" title="先完成到期错题的间隔重复复习">先复习到期错题</button>
      <button class="btn" id="dailyClose">关闭</button>
    </div>
  </div>
</div>`;

function injectOverlays(){
  if($("complianceOverlay")) return; // 已存在
  var template = document.createElement("template");
  template.innerHTML = OVERLAYS_HTML.trim();
  document.body.appendChild(template.content);
}
