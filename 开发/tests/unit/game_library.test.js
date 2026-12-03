"use strict";
/* 我的棋谱库：筛选、重放棋盘、日期/结果标签必须确定性且不越界。 */
const { test } = require("node:test");
const assert = require("node:assert");
const { loadEnv, CORE_PARTS } = require("../helper");

const env = loadEnv(CORE_PARTS.concat(["features/game_library.js"]));

function rec(id, result, ts, moves, extra) {
  const r = { id, result, ts, moves, total: moves.length };
  return Object.assign(r, extra || {});
}

test("glFilterGames：全部/胜/负/和筛选且保持原顺序", () => {
  const games = [
    rec("g1", "win", 1, [[7, 7, 1]]),
    rec("g2", "lose", 2, [[7, 7, 1], [8, 8, 2]]),
    rec("g3", "draw", 3, [[7, 7, 1], [8, 8, 2], [9, 9, 1]]),
    rec("g4", "win", 4, [[7, 7, 1], [8, 8, 2], [9, 9, 1], [10, 10, 2]])
  ];
  assert.deepEqual(env.glFilterGames(games, "all").map(g => g.id), ["g1", "g2", "g3", "g4"]);
  assert.deepEqual(env.glFilterGames(games, "win").map(g => g.id), ["g1", "g4"]);
  assert.deepEqual(env.glFilterGames(games, "lose").map(g => g.id), ["g2"]);
  assert.deepEqual(env.glFilterGames(games, "draw").map(g => g.id), ["g3"]);
  assert.deepEqual(env.glFilterGames(null, "win"), []);
});

test("glFilterGames：难度/执色组合筛选，双人单独归组", () => {
  const games = [
    rec("g1", "win", 1, [[7, 7, 1]], { mode: "ai", difficulty: "hard", playerColor: 1 }),
    rec("g2", "lose", 2, [[7, 7, 1]], { mode: "ai", difficulty: "easy", playerColor: 2 }),
    rec("g3", "draw", 3, [[7, 7, 1]], { mode: "pvp", difficulty: null, playerColor: 1 }),
    rec("g4", "win", 4, [[7, 7, 1]], { mode: "ai", difficulty: "hard", playerColor: 2 })
  ];
  assert.deepEqual(env.glFilterGames(games, "all", "hard").map(g => g.id), ["g1", "g4"]);
  assert.deepEqual(env.glFilterGames(games, "all", "pvp").map(g => g.id), ["g3"]);
  assert.deepEqual(env.glFilterGames(games, "all", "all", "2").map(g => g.id), ["g2", "g4"]);
  assert.deepEqual(env.glFilterGames(games, "win", "hard", "2").map(g => g.id), ["g4"]);
  assert.deepEqual(env.glFilterGames(games, "lose", "pvp").map(g => g.id), []);
  assert.deepEqual(env.glFilterGames(games, "all", "all", "all").map(g => g.id), ["g1", "g2", "g3", "g4"]);
});

test("glRemoveGames：按字符串/数字 id 删除，保持原顺序，未知 id 不误删", () => {
  const games = [rec(1, "win", 1, [[7, 7, 1]]), rec("2", "lose", 2, [[7, 7, 1]]), rec(3, "draw", 3, [[7, 7, 1]])];
  assert.deepEqual(env.glRemoveGames(games, [1, "3"]).map(g => g.id), ["2"]);
  assert.deepEqual(env.glRemoveGames(games, ["nope"]).map(g => g.id), [1, "2", 3]);
  assert.deepEqual(env.glRemoveGames(null, [1]), []);
});

test("glSgfForGame：SGF 头、坐标方向、胜负与规则可回读", () => {
  const g = rec("g1", "win", new Date(2026, 11, 3, 9, 5).getTime(),
    [[7, 7, 1], [8, 8, 2], [7, 8, 1]], {
      mode: "ai", difficulty: "hard", playerColor: 1, winner: 1, forbid: 1
    });
  const s = env.glSgfForGame(g);
  assert.match(s, /^\(;GM\[4\]FF\[4\]/);
  assert.match(s, /RU\[Renju\]/);
  assert.match(s, /RE\[B\+\]/);
  assert.match(s, /DT\[2026-12-03\]/);
  assert.match(s, /PB\[玩家\]PW\[AI\]/);
  assert.match(s, /C\[进阶 · 执黑 · 3 手 · 禁手\]/);
  assert.match(s, /;B\[hh\];W\[ii\];B\[ih\]/);
  assert.equal(env.glSgfForGame({ moves: [] }), "");
  assert.equal(env.glSgfCollection([g, { moves: [] }]).split("(;").length - 1, 1);
  assert.equal(env.glSgfEsc("a]b\\c"), "a\\]b\\\\c");
});

test("glBoardAt：只重放前 n 手，后续为空；坏坐标忽略", () => {
  const moves = [
    [7, 7, 1],
    [7, 8, 2],
    [8, 8, 1],
    [99, 99, 2],
    [6, 6, 2]
  ];
  const b0 = env.glBoardAt(moves, 0);
  assert.equal(b0[7][7], 0);
  const b2 = env.glBoardAt(moves, 2);
  assert.equal(b2[7][7], 1);
  assert.equal(b2[7][8], 2);
  assert.equal(b2[8][8], 0);
  const bAll = env.glBoardAt(moves, 99);
  assert.equal(bAll[8][8], 1);
  assert.equal(bAll[6][6], 2);
  assert.equal(bAll[99] && bAll[99][99], undefined);
});

test("glDate/glResultLabel：固定格式与中文结果", () => {
  assert.equal(env.glResultLabel("win"), "胜");
  assert.equal(env.glResultLabel("lose"), "负");
  assert.equal(env.glResultLabel("draw"), "和");
  assert.equal(env.glResultLabel("other"), "—");
  const d = new Date(2026, 11, 3, 9, 5).getTime();
  assert.equal(env.glDate(d), "12-03 09:05");
  assert.equal(env.glDate("bad"), "—");
});

test("glFindGame：按字符串 id 查找，未知返回 null", () => {
  env.GameLib.games = [rec(1001, "win", 1, [[7, 7, 1]])];
  assert.equal(env.glFindGame(1001).id, 1001);
  assert.equal(env.glFindGame("1001").id, 1001);
  assert.equal(env.glFindGame("nope"), null);
});
