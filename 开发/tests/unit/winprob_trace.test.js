"use strict";
/* 终局胜率轨迹对齐：快速连下时旧 Worker 结果会被 seq 丢弃，存档前必须补齐到 history 长度。 */
const { test } = require("node:test");
const assert = require("node:assert");
const { loadEnv, CORE_PARTS } = require("../helper");

const env = loadEnv(CORE_PARTS.concat(["ui/play_ui.js"]));

test("_padWinProbTrace：尾部缺失补最终结果，已有精算值不覆盖", () => {
  env.Game.history = [{}, {}, {}];
  env.Game._probTrace = [0.61];
  env._padWinProbTrace(1);                 // 黑胜
  assert.deepEqual(env.Game._probTrace, [0.61, 1, 1]);
});

test("_padWinProbTrace：白胜补 0、和棋补 0.5", () => {
  env.Game.history = [{}, {}, {}, {}];
  env.Game._probTrace = [0.4];
  env._padWinProbTrace(2);
  assert.deepEqual(env.Game._probTrace, [0.4, 0, 0, 0]);
  env.Game._probTrace = [0.4, 0.3];
  env._padWinProbTrace(0);
  assert.deepEqual(env.Game._probTrace, [0.4, 0.3, 0.5, 0.5]);
});

test("_padWinProbTrace：已对齐不重复追加；空棋谱不做任何事", () => {
  env.Game.history = [{}, {}];
  env.Game._probTrace = [0.5, 0.7];
  env._padWinProbTrace(1);
  assert.deepEqual(env.Game._probTrace, [0.5, 0.7]);
  env.Game.history = [];
  env.Game._probTrace = [];
  env._padWinProbTrace(1);
  assert.deepEqual(env.Game._probTrace, []);
});
