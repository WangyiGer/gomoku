/* ================================================================
   更多弹窗动态渲染：擂台赛 + 战绩 + 新手引导（从 template.html 移到 JS）
   ================================================================ */
const MORE_OVERLAYS_HTML = `
<div class="compliance-mask" id="tournamentOverlay" role="dialog" aria-modal="true" aria-labelledby="tT">
  <div class="card compliance-box stats-box">
    <h2 id="tT">擂台赛</h2>
    <p class="compliance-sub">从入门到终极，连胜晋级。输一局则重新来过。</p>
    <div id="tournamentBody"></div>
    <div class="compliance-foot">
      <button class="btn primary" id="tournamentStart">开始/继续</button>
      <button class="btn" id="tournamentReset">重置进度</button>
      <button class="btn" id="tournamentClose">关闭</button>
    </div>
  </div>
</div>

<div class="compliance-mask" id="statsOverlay" role="dialog" aria-modal="true" aria-labelledby="statsTitle">
  <div class="card compliance-box stats-box">
    <h2 id="statsTitle">战绩 · 成就</h2>
    <p class="compliance-sub">基于本地对局记录统计，数据仅存于你的设备。</p>
    <div id="myStats" class="pr-empty"></div>
    <div class="compliance-foot">
      <button class="btn primary" id="statsClose">关闭</button>
    </div>
  </div>
</div>

<div class="compliance-mask" id="guideOverlay" role="dialog" aria-modal="true" aria-labelledby="gT">
  <div class="card compliance-box stats-box">
    <h2 id="gT">欢迎使用五子棋</h2>
    <p class="compliance-sub">快速了解核心功能，开始你的对弈之旅。</p>
    <div class="guide-list">
      <div class="guide-item">
        <div class="guide-icon">🎮</div>
        <div class="guide-content">
          <h3>对弈模式</h3>
          <p>四档 AI 难度：入门（浅搜）/ 进阶（深搜）/ 大师（大模型）/ 终极（冠军引擎）</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon">📚</div>
        <div class="guide-content">
          <h3>学习课程</h3>
          <p>14 课互动教程，从基础到高级，配合棋谱回放讲解</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon">🧩</div>
        <div class="guide-content">
          <h3>残局杀题</h3>
          <p>33 题九等难度，从连五到 VCF 连杀，训练战术思维</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon">🏆</div>
        <div class="guide-content">
          <h3>成就系统</h3>
          <p>13 项成就等待解锁，记录你的成长历程</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon">📊</div>
        <div class="guide-content">
          <h3>数据报告</h3>
          <p>胜率统计、分段位分析、进步趋势一目了然</p>
        </div>
      </div>
    </div>
    <div class="compliance-foot">
      <button class="btn primary" id="guideClose">开始对弈</button>
    </div>
  </div>
</div>`;

function injectMoreOverlays(){
  if($("tournamentOverlay")) return; // 已存在
  var template = document.createElement("template");
  template.innerHTML = MORE_OVERLAYS_HTML.trim();
  document.body.appendChild(template.content);
}
