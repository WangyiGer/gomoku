"use strict";
/* A1 开局库验证：OPENINGS 经天元旋转生成后，黑3/白4/黑5 坐标必须合法、
   黑5 应手在对应局面下不得为黑棋禁手点、白4/黑3 不得占位重复。 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv, emptyBoard, WORKER_PARTS } = require("../helper");

/* const 声明的 OPENINGS / EMPTY / BLACK / WHITE 走全局词法环境，不挂 sandbox 属性；需在上下文内求值取得 */
const env = loadEnv(WORKER_PARTS);
const OPENINGS = vm.runInContext("OPENINGS", env);
const EMPTY = vm.runInContext("EMPTY", env);
const BLACK = vm.runInContext("BLACK", env);
const WHITE = vm.runInContext("WHITE", env);
const inB = (r, c) => r >= 0 && r < 15 && c >= 0 && c < 15;

test("A1 开局库：blackThird 含 10 基础×4 旋转=40 个，坐标合法且非天元", () => {
  assert.equal(OPENINGS.blackThird.length, 40, "基础 10 开局 × 4 旋转应为 40");
  for (const o of OPENINGS.blackThird) {
    assert.ok(inB(o.pos[0], o.pos[1]), o.name + " 黑3 坐标越界");
    assert.ok(!(o.pos[0] === 7 && o.pos[1] === 7), o.name + " 黑3 落在天元");
    assert.ok(o.name && o.name.length, "开局名缺失");
  }
});

test("A1 开局库：white4 键与候选坐标合法、不占天元/黑3", () => {
  for (const k in OPENINGS.white4) {
    const [r, c] = k.split(",").map(Number);
    assert.ok(inB(r, c), "white4 键越界 " + k);
    assert.ok(!(r === 7 && c === 7), "white4 键在天元 " + k);
    for (const [pr, pc] of OPENINGS.white4[k]) {
      assert.ok(inB(pr, pc), "white4 候选越界 " + k);
      assert.ok(!(pr === 7 && pc === 7), "white4 候选在天元 " + k);
      assert.ok(!(pr === r && pc === c), "white4 候选与黑3 重合 " + k);
    }
  }
});

test("A1 开局库：black5 应手合法、空位、非黑棋禁手点", () => {
  for (const nm in OPENINGS.black5) {
    const third = OPENINGS.blackThird.find(o => o.name === nm);
    assert.ok(third, nm + " 无对应 blackThird 条目");
    for (const w4k in OPENINGS.black5[nm]) {
      const [w4r, w4c] = w4k.split(",").map(Number);
      assert.ok(inB(w4r, w4c), nm + " 白4键越界 " + w4k);
      assert.ok(!(w4r === third.pos[0] && w4c === third.pos[1]), nm + " 白4 与黑3 重合 " + w4k);
      for (const [pr, pc] of OPENINGS.black5[nm][w4k]) {
        assert.ok(inB(pr, pc), nm + " 黑5越界 " + w4k + "->" + pr + "," + pc);
        // 重建局面：天元黑 + 黑3 + 白4，黑5 候选须为空位且非禁手
        const b = emptyBoard();
        b[7][7] = BLACK;
        b[third.pos[0]][third.pos[1]] = BLACK;
        b[w4r][w4c] = WHITE;
        assert.equal(b[pr][pc], EMPTY, nm + " 黑5 落在已有子上 " + w4k + "->" + pr + "," + pc);
        assert.ok(!env.isForbidden(b, pr, pc), nm + " 黑5 是禁手点 " + w4k + "->" + pr + "," + pc);
      }
    }
  }
});
