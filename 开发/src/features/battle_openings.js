/* ================================================================
   AI 对战开局采样池
   - 旧版只有 12 个固定首手，100 局会反复回到同一批局面，A/B 样本不独立。
   - 这里扩到棋盘中心 9×9 的 81 个首手，并用固定种子洗牌：
     同一批次的第 0..80 局依次使用不同首手；A/B 两轮按局序配对时开局完全一致。
   - 固定顺序而不是每局随机，是为了让「版本 A 100 局 → 版本 B 100 局」可复现、
     可配对；否则两个版本会拿到不同开局，胜率差里混入开局噪声。
   ================================================================ */
const BATTLE_OPENINGS = (function(){
  const pts = [];
  for(let r = 3; r <= 11; r++){
    for(let c = 3; c <= 11; c++) pts.push([r, c]);
  }
  let seed = 20261203;
  for(let i = pts.length - 1; i > 0; i--){
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const t = pts[i]; pts[i] = pts[j]; pts[j] = t;
  }
  return pts;
})();

/* 第 index 局的首手（循环使用；负数也能安全取模） */
function battleOpeningFor(index){
  if(!BATTLE_OPENINGS.length) return [7, 7];
  const n = BATTLE_OPENINGS.length;
  return BATTLE_OPENINGS[((index % n) + n) % n];
}
