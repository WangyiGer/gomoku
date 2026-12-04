/* ================================================================
   更多弹窗动态渲染：擂台赛 + 战绩 + 新手引导（从 template.html 移到 JS）
   ================================================================ */
const MORE_OVERLAYS_HTML = `
<div class="compliance-mask" id="tournamentOverlay" role="dialog" aria-modal="true" aria-labelledby="tT">
  <div class="card compliance-box stats-box">
    <h2 id="tT">擂台赛</h2>
    <p class="compliance-sub">从陪练到极限，连胜晋级。输一局则重新来过。</p>
    <div id="tournamentBody"></div>
    <div class="compliance-foot">
      <button class="btn primary" id="tournamentStart">开始/继续</button>
      <button class="btn" id="tournamentReset">重置进度</button>
      <button class="btn" id="tournamentClose">关闭</button>
    </div>
  </div>
</div>

<div class="compliance-mask" id="guideOverlay" role="dialog" aria-modal="true" aria-labelledby="gT">
  <div class="card compliance-box stats-box">
    <h2 id="gT">欢迎使用五子棋</h2>
    <p class="compliance-sub">快速了解核心功能，开始你的对弈之旅。</p>
    <div class="guide-list">
      <div class="guide-item">
        <div class="guide-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.99-.5 2.7-1.2L9.46 15.73a2 2 0 0 1 1.54-.73h2a2 2 0 0 1 1.54.73l1.76 2.07c.71.7 1.7 1.2 2.7 1.2a3 3 0 0 0 3-3c0-1.544-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.152A4 4 0 0 0 17.32 5z"/></svg></div>
        <div class="guide-content">
          <h3>对弈模式</h3>
          <p>四档对手强度：陪练（会留机会）/ 对手（会抓漏）/ 大模型（需配置）/ 极限（离线长考）</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg></div>
        <div class="guide-content">
          <h3>学习课程</h3>
          <p>14 课互动教程，从基础到高级，配合棋谱回放讲解</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l.232.232A2.5 2.5 0 0 1 18.2 12.2H15"/><path d="M10 16.2v-2.94a1 1 0 0 0-1.447-.895l-1.12.56a1 1 0 0 1-1.34-.447 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-.232.232A2.5 2.5 0 0 0 5.8 21.2H9"/><path d="m12.6 7.4-1.2 1.2"/><path d="M13.8 10.8 10 14.6"/></svg></div>
        <div class="guide-content">
          <h3>残局杀题</h3>
          <p>107 题九等难度，从连五到 VCF 连杀，训练战术思维</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg></div>
        <div class="guide-content">
          <h3>成就系统</h3>
          <p>13 项成就等待解锁，记录你的成长历程</p>
        </div>
      </div>
      <div class="guide-item">
        <div class="guide-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg></div>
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
