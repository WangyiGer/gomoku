/* ================================================================
   ui/sound：Web Audio 合成落子音效
   ================================================================ */
/* 简单落子音效（Web Audio 合成） */
let soundOn = true;
function playStoneSound(){
  if(!soundOn) return;
  try{
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!AC) return;
    const ctx = soundCtx || (soundCtx = new AC());
    if(ctx.state === "suspended") ctx.resume();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    gain.gain.setValueAtTime(0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.1);
  }catch(e){ /* 忽略音频错误 */ }
}
