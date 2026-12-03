"use strict";
/* P2f 等级分与自适应对手：执色统计、见习标记、选档与滞回。
   只测纯函数，不碰 DOM / localStorage。 */
const { test } = require("node:test");
const assert = require("node:assert");
const { loadEnv } = require("../helper");

const env = loadEnv([
  "core/consts.js", "core/constants.js", "core/rules.js",
  "features/progress.js", "features/elo.js"
]);

function game(result, playerColor, difficulty) {
  return { result: result, playerColor: playerColor, difficulty: difficulty || "hard", total: 7 };
}
function repeat(n, g) {
  const arr = [];
  for (let i = 0; i < n; i++) arr.push(Object.assign({}, g));
  return arr;
}

test("eloPlayerSummary：执黑/执白分开计数，样本不足标记见习", () => {
  const games = [
    game("win", 1), game("loss", 1),
    game("win", 2), game("win", 2)
  ];
  const s = env.eloPlayerSummary(games);
  assert.equal(s.n, 4);
  assert.equal(s.byColor["1"].n, 2);
  assert.equal(s.byColor["1"].w, 1);
  assert.equal(s.byColor["2"].n, 2);
  assert.equal(s.byColor["2"].w, 2);
  assert.equal(s.provisional, true, "4 局应仍为见习");
  assert.ok(s.rd > 100, "小样本 RD 应偏大，实际 " + s.rd);
  assert.ok(Number.isFinite(s.elo), "elo 必须是数字");
});

test("eloPlayerSummary：满 5 局后不再见习，RD 随局数下降", () => {
  const few = env.eloPlayerSummary(repeat(3, game("win", 1)));
  const many = env.eloPlayerSummary(repeat(30, game("win", 1)));
  assert.equal(few.provisional, true);
  assert.equal(many.provisional, false);
  assert.ok(many.rd < few.rd, "局数越多 RD 应越小：" + many.rd + " < " + few.rd);
});

test("adaptivePick：低分选入门，高分选终极，默认不选大模型", () => {
  const low = env.adaptivePick(repeat(12, game("loss", 1, "hard")), { playerColor: 1 });
  assert.equal(low.difficulty, "easy", "连败后应降到入门，实际 " + low.difficulty);
  assert.ok(low.expected > 0.3 && low.expected < 0.8, "期望胜率应接近 50%，实际 " + low.expected);

  const high = env.adaptivePick(repeat(40, game("win", 1, "ultra")), { playerColor: 1 });
  assert.equal(high.difficulty, "ultra", "高分应匹配终极，实际 " + high.difficulty);
  assert.notEqual(high.difficulty, "dsp", "默认自动调度不得使用大模型");
  assert.match(high.reason, /Elo/);
});

test("adaptivePick：当前档匹配合理时保持，明显过弱则必须换档（滞回 + 胜率带）", () => {
  const fair = repeat(15, game("win", 1, "hard"));    // Elo 与进阶基本持平
  const keep = env.adaptivePick(fair, { playerColor: 1, current: "hard" });
  assert.equal(keep.difficulty, "hard", "匹配合理时应保持进阶，实际 " + keep.difficulty);

  /* Elo 约 1115 对入门预期约 88%：即使分档距离在滞回范围内，也不能继续留入门 */
  const tooWeak = repeat(6, game("win", 1, "hard"));
  const move = env.adaptivePick(tooWeak, { playerColor: 1, current: "easy" });
  assert.equal(move.difficulty, "hard", "对入门胜率过高时应升到进阶，实际 " + move.difficulty);
});

test("adaptivePick：显式允许时才可选中大师档", () => {
  const games = repeat(30, game("win", 1, "dsp"));   // Elo 约 1900
  const no = env.adaptivePick(games, { playerColor: 1 });
  assert.notEqual(no.difficulty, "dsp");
  const yes = env.adaptivePick(games, { playerColor: 1, allowDsp: true });
  assert.ok(["easy", "hard", "dsp", "ultra"].includes(yes.difficulty));
});

test("adaptivePick：执白与禁手会改变目标分，但仍返回合法档位", () => {
  const games = repeat(8, game("win", 1, "hard"));
  const black = env.adaptivePick(games, { playerColor: 1, forbid: false });
  const white = env.adaptivePick(games, { playerColor: 2, forbid: true });
  assert.ok(["easy", "hard", "ultra"].includes(black.difficulty));
  assert.ok(["easy", "hard", "ultra"].includes(white.difficulty));
  assert.ok(Number.isFinite(white.expected));
});
