"use strict";
/**
 * drop_anim.test.js — 落子微动效单测（P0）
 * 覆盖：缩放曲线连续性/边界钳制、仅对局页触发、同一手不重播、新一手重播、悔棋不误触发。
 * 用法：node --test tests/unit/drop_anim.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv, emptyBoard } = require("../helper");

const rafCalls = [];
const env = loadEnv(["core/consts.js", "core/constants.js", "ui/board_render.js"], {
  requestAnimationFrame() { rafCalls.push("raf"); return rafCalls.length; },
  cancelAnimationFrame() { rafCalls.push("cancel"); },
});
function pick(names) {
  vm.runInContext("globalThis.__p = {" + names.map(n => n + ":" + n).join(",") + "};", env);
  return env.__p;
}
function reset() {
  env._stopDropAnim();
  env._dropLastKey = null;
  rafCalls.length = 0;
}
const rafCount = () => rafCalls.filter(x => x === "raf").length;

test("缩放曲线：起点放大、终点归 1、单调递减且 ease-out", () => {
  const p = pick(["DROP_PEAK", "DROP_DURATION", "dropScaleAt"]);
  assert.ok(p.DROP_PEAK > 1 && p.DROP_DURATION > 0);
  assert.strictEqual(p.dropScaleAt(0), p.DROP_PEAK);
  assert.strictEqual(p.dropScaleAt(1), 1);
  let prev = p.dropScaleAt(0);
  for (let i = 1; i <= 20; i++) {
    const s = p.dropScaleAt(i / 20);
    assert.ok(s <= prev + 1e-12, "缩放应单调不增");
    assert.ok(s >= 1 - 1e-12, "不得小于 1");
    prev = s;
  }
  assert.ok(p.dropScaleAt(0.5) < 1 + (p.DROP_PEAK - 1) * 0.5, "ease-out 应比线性更快收敛");
  assert.strictEqual(p.dropScaleAt(-1), p.DROP_PEAK, "下界钳制");
  assert.strictEqual(p.dropScaleAt(2), 1, "上界钳制");
});

test("非对局页（animate 缺省）不启动动效", () => {
  const p = pick(["_syncDropAnim"]);
  reset();
  const b = emptyBoard(); b[7][7] = 1;
  p._syncDropAnim({}, b, { lastMove: { r: 7, c: 7 } }, false);
  assert.strictEqual(rafCount(), 0);
  assert.strictEqual(env._dropScale, 1);
});

test("对局页新落子启动动效，首帧即为放大态", () => {
  const p = pick(["_syncDropAnim", "DROP_PEAK"]);
  reset();
  const b = emptyBoard(); b[7][7] = 1;
  p._syncDropAnim({}, b, { lastMove: { r: 7, c: 7 }, animate: true }, false);
  assert.ok(rafCount() >= 1, "应请求动画帧");
  assert.strictEqual(env._dropScale, p.DROP_PEAK);
  assert.ok(env._dropTarget && env._dropTarget.r === 7 && env._dropTarget.c === 7);
});

test("同一手重复重绘（主题切换/resize）不重播动效", () => {
  const p = pick(["_syncDropAnim"]);
  reset();
  const b = emptyBoard(); b[7][7] = 1;
  const opts = { lastMove: { r: 7, c: 7 }, animate: true };
  p._syncDropAnim({}, b, opts, false);
  rafCalls.length = 0;
  p._syncDropAnim({}, b, opts, false);
  assert.strictEqual(rafCount(), 0, "反向对照：若依赖 lastMove 就重播，此断言失败");
  assert.strictEqual(env._dropScale, 1);
});

test("新一手（坐标/子数变化）会重新播放", () => {
  const p = pick(["_syncDropAnim", "_dropKey"]);
  reset();
  const b = emptyBoard(); b[7][7] = 1;
  const k1 = p._dropKey(b, { r: 7, c: 7 });
  p._syncDropAnim({}, b, { lastMove: { r: 7, c: 7 }, animate: true }, false);
  b[7][8] = 2;
  const k2 = p._dropKey(b, { r: 7, c: 8 });
  assert.notStrictEqual(k1, k2, "局面键须随子数变化");
  rafCalls.length = 0;
  p._syncDropAnim({}, b, { lastMove: { r: 7, c: 8 }, animate: true }, false);
  assert.ok(rafCount() >= 1);
});

test("悔棋后 lastMove 指向空点：不触发、状态归零", () => {
  const p = pick(["_syncDropAnim"]);
  reset();
  const b = emptyBoard(); b[7][7] = 1;
  p._syncDropAnim({}, b, { lastMove: { r: 6, c: 6 }, animate: true }, false);
  assert.strictEqual(rafCount(), 0);
  assert.strictEqual(env._dropScale, 1);
  assert.strictEqual(env._dropTarget, null);
});

test("盲棋（lastMove=null）不触发，避免暴露刚落子归属", () => {
  const p = pick(["_syncDropAnim"]);
  reset();
  const b = emptyBoard(); b[7][7] = 1;
  p._syncDropAnim({}, b, { lastMove: null, animate: true }, false);
  assert.strictEqual(rafCount(), 0);
  assert.strictEqual(env._dropScale, 1);
});
