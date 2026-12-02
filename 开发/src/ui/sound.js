/* ================================================================
   ui/sound：Web Audio 合成音效系统
   ================================================================ */
let soundOn = true;
var soundCtx = null;

function _getCtx(){
  if(!soundCtx){
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!AC) return null;
    soundCtx = new AC();
  }
  if(soundCtx.state === "suspended") soundCtx.resume();
  return soundCtx;
}

/* 落子音效：清脆的"嗒"声 */
function playStoneSound(){
  if(!soundOn) return;
  try{
    const ctx = _getCtx();
    if(!ctx) return;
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

/* 胜利音效：上行三音 */

/* 失败音效：下行两音 */

/* 提示音效：轻快的"叮"声 */
