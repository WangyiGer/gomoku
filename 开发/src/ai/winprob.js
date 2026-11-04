/* ================================================================
   ai/winprob：实时胜率（线扫描棋型评分 + sigmoid 映射，供胜率条/复盘曲线）
   评估栈（getLines/PATTERNS/lineScore/evaluateFor/winProbRaw）、
   totalStones、DIFF_CFG 已统一到 core/rules.js（主线程/Worker 同源）。
   此处仅保留依赖 Game 状态的 UI 层胜率封装。
   ================================================================ */
function winProb(board, me){
  if(Game.over && Game.win){
    return Game.win.color === 0 ? 0.5 : (Game.win.color === me ? 1 : 0);
  }
  return winProbRaw(board, me);
}
