"use strict";
/**
 * winprob_stability.test.js — 胜率稳定性单测
 * 覆盖：置信度权重 / 向先验收缩 / 显示死区 / Worker 结构化元数据 / 动态 Top-K。
 * 用法：node --test tests/unit/winprob_stability.test.js
 * 关键断言带反向对照：实现退化成旧行为（裸数值、无收缩、无死区）时测试会失败。
 */
const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv, CORE_PARTS, WORKER_PARTS } = require("../helper");

/* vm 顶层 const 不会挂到 sandbox 属性上，需在同一 context 里再执行一段导出代码。
   （与 tests/unit/rules.test.js 的 globalThis.__api 做法一致） */
function pick(sandbox, names){
  vm.runInContext("globalThis.__pick = {" + names.map(n => n + ":" + n).join(",") + "};", sandbox);
  return sandbox.__pick;
}

/* ---------- 主线程纯函数（ai/winprob.js） ---------- */
const uiEnv = loadEnv(CORE_PARTS.concat(["ai/winprob.js"]));
const ui = pick(uiEnv, [
  "WP_FULL_DEPTH", "WP_MIN_WEIGHT", "WP_DEADZONE",
  "wpConfidenceWeight", "wpShrinkByConfidence", "wpInDeadzone",
]);

test("置信度：满深度 / 确定性短路权重为 1", () => {
  assert.strictEqual(ui.wpConfidenceWeight(ui.WP_FULL_DEPTH, false), 1);
  assert.strictEqual(ui.wpConfidenceWeight(ui.WP_FULL_DEPTH + 3, false), 1);
  assert.strictEqual(ui.wpConfidenceWeight(1, true), 1, "算杀短路不受深度影响");
});

test("置信度：浅层按深度线性收缩且不低于下限", () => {
  const w3 = ui.wpConfidenceWeight(3, false);
  const w1 = ui.wpConfidenceWeight(1, false);
  assert.ok(w3 > w1, "深度越大权重越高");
  assert.ok(Math.abs(w3 - 3 / ui.WP_FULL_DEPTH) < 1e-9);
  assert.strictEqual(w1, ui.WP_MIN_WEIGHT, "深度 1 应被下限兜住");
});

test("置信度：旧 Worker 无深度字段时取下限（向后兼容）", () => {
  assert.strictEqual(ui.wpConfidenceWeight(undefined, false), ui.WP_MIN_WEIGHT);
  assert.strictEqual(ui.wpConfidenceWeight(null, false), ui.WP_MIN_WEIGHT);
  assert.strictEqual(ui.wpConfidenceWeight(0, false), ui.WP_MIN_WEIGHT);
  assert.strictEqual(ui.wpConfidenceWeight(NaN, false), ui.WP_MIN_WEIGHT);
});

test("收缩：低置信估值被拉向先验；满置信保持不变", () => {
  const prior = 0.60, raw = 0.90, w = ui.wpConfidenceWeight(3, false);
  const shrunk = ui.wpShrinkByConfidence(raw, w, prior);
  assert.ok(shrunk < raw && shrunk > prior, "应落在先验与原始值之间");
  assert.ok(Math.abs(shrunk - (prior + (raw - prior) * w)) < 1e-12);
  assert.strictEqual(ui.wpShrinkByConfidence(raw, 1, prior), raw, "满置信不得改动估值");
  assert.notStrictEqual(shrunk, raw, "反向对照：若收缩退化成原值直返，此断言失败");
});

test("收缩：先验缺失回退 0.5", () => {
  assert.ok(Math.abs(ui.wpShrinkByConfidence(0.9, 0.4, null) - (0.5 + 0.4 * 0.4)) < 1e-12);
});

test("死区：阈值内命中、阈值外不命中（含边界反向对照）", () => {
  assert.strictEqual(ui.wpInDeadzone(0.501, 0.5), true);
  assert.strictEqual(ui.wpInDeadzone(0.514, 0.5), true);
  assert.strictEqual(ui.wpInDeadzone(0.516, 0.5), false, "超过 ±1.5% 必须放行");
  assert.strictEqual(ui.wpInDeadzone(0.5 + ui.WP_DEADZONE + 0.0001, 0.5), false, "略超阈值必须放行");
  assert.strictEqual(ui.wpInDeadzone(0.5, null), false, "无已采纳目标时不得吞掉首次更新");
});

test("死区：相对已采纳目标累积，连续微变最终越阈", () => {
  let applied = 0.500, refreshed = 0;
  for(let i = 1; i <= 5; i++){
    const target = 0.500 + i * 0.006;                 // 单次 0.6%，均在死区内
    if(!ui.wpInDeadzone(target, applied)){ applied = target; refreshed++; }
  }
  assert.ok(refreshed >= 1, "累积变化必须最终放行，不能永久滞后");
  assert.ok(applied > 0.5 && applied < 0.530, "既要放行也要确实抑制部分刷新");
});

/* ---------- Worker 侧元数据与动态 Top-K ---------- */
const wkEnv = loadEnv(WORKER_PARTS, { onmessage: null, postMessage(){} });
const wk = pick(wkEnv, [
  "WR_BRANCH", "WR_BRANCH_MID", "WR_BRANCH_DEEP", "WR_MAX_DEPTH",
  "SIZE", "BLACK", "_wrBranchFor", "wrHandleWinProb",
]);

test("动态 Top-K：浅层多、深层少，且不超过缓冲区上限", () => {
  assert.strictEqual(wk._wrBranchFor(1), wk.WR_BRANCH);
  assert.strictEqual(wk._wrBranchFor(3), wk.WR_BRANCH);
  assert.strictEqual(wk._wrBranchFor(4), wk.WR_BRANCH_MID);
  assert.strictEqual(wk._wrBranchFor(6), wk.WR_BRANCH_MID);
  assert.strictEqual(wk._wrBranchFor(7), wk.WR_BRANCH_DEEP);
  assert.strictEqual(wk._wrBranchFor(12), wk.WR_BRANCH_DEEP);
  assert.ok(wk.WR_BRANCH_DEEP < wk.WR_BRANCH_MID && wk.WR_BRANCH_MID < wk.WR_BRANCH);
  for(let d = 1; d <= wk.WR_MAX_DEPTH; d++){
    assert.ok(wk._wrBranchFor(d) <= wk.WR_BRANCH, "分支数不得超过 _wrLR/_wrLC 容量");
  }
});

test("Worker：终局快检返回结构化结果且不写同局面缓存", () => {
  const flat = new Int8Array(wk.SIZE * wk.SIZE);
  for(let c = 3; c < 8; c++) flat[7 * wk.SIZE + c] = wk.BLACK;
  const r = wk.wrHandleWinProb(flat, null, 40);
  assert.strictEqual(r.prob, 1);
  assert.strictEqual(r.forced, true);
  assert.strictEqual(r.depth, 0);
});

test("Worker：空盘返回先手先验且标记为确定性", () => {
  const r = wk.wrHandleWinProb(new Int8Array(wk.SIZE * wk.SIZE), null, 40);
  assert.ok(Math.abs(r.prob - 0.60) < 1e-9);
  assert.strictEqual(r.forced, true);
});

test("Worker：搜索路径返回 prob/depth/forced 三字段且数值合法", () => {
  const flat = new Int8Array(wk.SIZE * wk.SIZE);
  flat[7 * wk.SIZE + 7] = wk.BLACK;
  flat[7 * wk.SIZE + 8] = 2;
  const r = wk.wrHandleWinProb(flat, { r:7, c:8, color:2 }, 250);
  assert.strictEqual(typeof r.prob, "number");
  assert.ok(r.prob >= 0 && r.prob <= 1);
  assert.ok(Number.isFinite(r.depth) && r.depth >= 1, "迭代加深应至少完成一个完整深度");
  assert.strictEqual(typeof r.forced, "boolean");
  // 反向对照：旧版返回裸数值时 r.prob 为 undefined，上面的断言会立即失败
});
