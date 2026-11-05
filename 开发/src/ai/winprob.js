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

/* ================================================================
   胜率稳定性：置信度收缩 + 显示死区（纯函数，主线程与单测共用）
   ----------------------------------------------------------------
   提示词中的「访问次数 / 模拟次数」是 MCTS 的置信度口径；本项目是
   迭代加深 αβ + VCF/VCT，故用「本轮实际完成的完整搜索深度」作为等价置信度：
   时间预算耗尽导致只完成浅层时，估值更应向先验（上一手已采纳值）收缩，
   避免「同样的局面、不同的评估结果」在曲线上表现为虚假波动。
   算杀 / 终局短路属于确定性结论，置信度恒为 1，不参与收缩。
   ================================================================ */
const WP_FULL_DEPTH = 6;       // 达到该深度即满置信（250ms 预算常态完成 4~6 层）
const WP_MIN_WEIGHT = 0.40;    // 最低保留权重：即使深度 1 也不完全丢弃新信息
const WP_DEADZONE   = 0.015;   // 显示死区 ±1.5%：小于此变化不刷新显示值

function wpConfidenceWeight(depth, forced){
  if(forced) return 1;
  if(!Number.isFinite(depth) || depth <= 0) return WP_MIN_WEIGHT;   // 兼容无深度字段的旧响应
  return Math.max(WP_MIN_WEIGHT, Math.min(1, depth / WP_FULL_DEPTH));
}
function wpShrinkByConfidence(prob, weight, prior){
  const p0 = Number.isFinite(prior) ? prior : 0.5;
  return p0 + (prob - p0) * weight;
}
/* 死区相对「上一次已采纳的目标」判定，而非当前显示值：
   否则连续多次 <1.5% 的同向变化会被逐次丢弃，造成永久滞后。 */
function wpInDeadzone(target, applied){
  return Number.isFinite(applied) && Math.abs(target - applied) < WP_DEADZONE;
}
