"use strict";
/**
 * opening.test.js — 开局定式训练确定性单测
 *
 * 覆盖：
 *   1. 数据完整性：条数 ≥4、id 唯一、group ∈ {直指,斜指}、askAt/turn/tier 合法；
 *   2. 对称封闭：ok=1 集合在「保持前三手棋形不变的 D4 变换」下封闭；
 *   3. 判定函数：ok=1 命中识别、ok=0 错误示范识别、最佳应手选取；
 *   4. SRS 契约：桩被以正确 meta 调用；SRS 缺失时静默降级不抛错；
 *   5. 掌握度判定：无 SRS → false；srsGet stage≥3 → 已掌握。
 *
 * 用法：node --test tests/unit/opening.test.js
 */
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("vm");
const { loadEnv } = require("../helper");

const N = 15;
const CENTER = 7;

function makeEl() {
  return {
    textContent: "", innerHTML: "", style: {}, className: "",
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, appendChild(c) { return c; }, removeChild() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 420, height: 420 }),
    querySelectorAll: () => [], querySelector: () => null,
  };
}

function makeEnv() {
  const doc = {
    createElement: () => makeEl(),
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById: () => null,
    addEventListener() {},
  };
  const sandbox = loadEnv(
    ["core/consts.js", "core/rules.js", "features/opening_data.js", "features/opening.js"],
    {
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      UIC: { gold: "#e8c584" },
      renderCanvas() {},
      boardMetrics: () => ({ pad: 0, cell: 28 }),
      newBoard: () => Array.from({ length: N }, () => new Array(N).fill(0)),
      $: () => null,
    }
  );
  return sandbox;
}

/* ---- D4 变换（与 verify_openings.js / worker _rot 同口径） ---- */
function rot(r, c, k) {
  for (let i = 0; i < k; i++) { const nr = c, nc = N - 1 - r; r = nr; c = nc; }
  return [r, c];
}
function d4Transforms() {
  const list = [];
  for (let k = 0; k < 4; k++) list.push({ name: "rot" + k, f: (r, c) => rot(r, c, k) });
  const mv = (r, c) => [r, N - 1 - c];
  for (let k = 0; k < 4; k++) {
    list.push({ name: "mirror" + k, f: (r, c) => { const p = mv(r, c); return rot(p[0], p[1], k); } });
  }
  return list;
}
const seqKey = (seq) => seq.map((m) => m.r + "," + m.c + "," + m.color).sort().join("|");
const applyT = (seq, f) => seq.map((m) => { const p = f(m.r, m.c); return { r: p[0], c: p[1], color: m.color }; });

test("数据：条数 ≥4、id 唯一、分组与字段合法", () => {
  const env = makeEnv();
  const SET = vm.runInContext("OPENING_SET", env);
  assert.ok(SET.length >= 4, "首批至少 4 式");
  const ids = new Set();
  for (const op of SET) {
    assert.ok(!ids.has(op.id), "id 重复: " + op.id);
    ids.add(op.id);
    assert.ok(["直指", "斜指"].includes(op.group), op.name + " 分组非法: " + op.group);
    assert.equal(op.askAt, 3, op.name + " askAt 应为 3");
    assert.equal(op.turn, 2, op.name + " turn 应为 2（执白）");
    assert.ok(op.tier >= 1 && op.tier <= 9, op.name + " tier 越界");
    assert.equal(op.seq.length, 3, op.name + " seq 三手");
    assert.equal(op.seq[0].r, CENTER);
    assert.equal(op.seq[0].c, CENTER);
    assert.ok(op.options.some((o) => o.ok === 1), op.name + " 至少一个 ok=1");
    assert.ok(op.idea && op.idea.length, op.name + " 缺 idea");
    assert.ok(op.source && op.source.length, op.name + " 缺 source");
  }
});

test("对称：ok=1 集合在棋形不变 D4 变换下封闭", () => {
  const env = makeEnv();
  const SET = vm.runInContext("OPENING_SET", env);
  for (const op of SET) {
    const ok = new Set(op.options.filter((o) => o.ok === 1).map((o) => o.r + "," + o.c));
    const inv = d4Transforms().filter((t) => seqKey(applyT(op.seq, t.f)) === seqKey(op.seq));
    for (const t of inv) {
      for (const k of ok) {
        const [r, c] = k.split(",").map(Number);
        const p = t.f(r, c);
        const occupied = op.seq.some((m) => m.r === p[0] && m.c === p[1]);
        if (p[0] < 0 || p[0] >= N || p[1] < 0 || p[1] >= N || occupied) continue;
        assert.ok(ok.has(p[0] + "," + p[1]),
          op.name + " 在 " + t.name + " 下不封闭: " + k + " → " + p.join(","));
      }
    }
  }
});

test("判定：ok=1 命中识别；ok=0 识别；最佳应手选取", () => {
  const env = makeEnv();
  const SET = vm.runInContext("OPENING_SET", env);
  const op = SET[0];
  const good = op.options.find((o) => o.ok === 1);
  const bad = op.options.find((o) => o.ok === 0);

  const hitGood = env.openingFindOption(op, good.r, good.c);
  assert.equal(hitGood.ok, 1);
  const hitBad = env.openingFindOption(op, bad.r, bad.c);
  assert.equal(hitBad.ok, 0);
  assert.equal(env.openingFindOption(op, 0, 0), null);

  const best = env.openingBestOption(op);
  assert.equal(best.ok, 1);
  assert.ok(op.options.some((o) => o.r === best.r && o.c === best.c && o.ok === 1));
});

test("SRS：桩以正确 meta 调用；无 SRS 时静默降级", () => {
  const env = makeEnv();
  const calls = [];
  env.srsReview = (id, correct, meta) => calls.push({ id, correct, meta });

  env.openingReview("opn-kagetsu", true, { kind: "opening", tier: 2, tags: ["opening", "花月"], label: "花月" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, "opn-kagetsu");
  assert.equal(calls[0].correct, true);
  assert.equal(calls[0].meta.kind, "opening");
  assert.deepEqual(calls[0].meta.tags, ["opening", "花月"]);

  /* 删除 SRS 桩：不应抛错 */
  delete env.srsReview;
  assert.doesNotThrow(() => env.openingReview("opn-kagetsu", false, { kind: "opening" }));
});

test("掌握度：无 SRS → false；srsGet stage≥3 → 已掌握", () => {
  const env = makeEnv();
  assert.equal(env.openingMastered("opn-kagetsu"), false);

  env.srsGet = () => ({ stage: 3, ease: 2.5, interval: 5, right: 4, wrong: 0 });
  assert.equal(env.openingMastered("opn-kagetsu"), true);

  env.srsGet = () => ({ stage: 1, ease: 2, interval: 1, right: 1, wrong: 1 });
  assert.equal(env.openingMastered("opn-kagetsu"), false);

  /* srsMastered 优先 */
  env.srsMastered = () => true;
  assert.equal(env.openingMastered("opn-kagetsu"), true);
});

test("坐标：openingCoord 输出字母列 + 数字行", () => {
  const env = makeEnv();
  assert.equal(env.openingCoord(7, 7), "H8");
  assert.equal(env.openingCoord(0, 0), "A15");
  assert.equal(env.openingCoord(14, 14), "O1");
});
