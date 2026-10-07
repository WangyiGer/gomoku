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
function playWinSound(){
  if(!soundOn) return;
  try{
    const ctx = _getCtx();
    if(!ctx) return;
    const t = ctx.currentTime;
    const freqs = [523, 659, 784]; // C5, D5, E5
    freqs.forEach(function(f, i){
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t + i * 0.12);
      gain.gain.setValueAtTime(0.2, t + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.12 + 0.15);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t + i * 0.12); osc.stop(t + i * 0.12 + 0.16);
    });
  }catch(e){ /* 忽略音频错误 */ }
}

/* 失败音效：下行两音 */
function playLoseSound(){
  if(!soundOn) return;
  try{
    const ctx = _getCtx();
    if(!ctx) return;
    const t = ctx.currentTime;
    const freqs = [440, 330]; // A4, E4
    freqs.forEach(function(f, i){
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, t + i * 0.15);
      gain.gain.setValueAtTime(0.2, t + i * 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.15 + 0.2);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t + i * 0.15); osc.stop(t + i * 0.15 + 0.21);
    });
  }catch(e){ /* 忽略音频错误 */ }
}

/* 提示音效：轻快的"叮"声 */
function playHintSound(){
  if(!soundOn) return;
  try{
    const ctx = _getCtx();
    if(!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(880, t);
    gain.gain.setValueAtTime(0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.21);
  }catch(e){ /* 忽略音频错误 */ }
}
