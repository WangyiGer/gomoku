"use strict";
/**
 * selfplay_queue.test.js — 后台自对弈队列单测（P2-9 v3）
 * 覆盖：状态/引擎标签、配置收敛（局数/时限钳制、trace 语义）、进度钳制、
 * 运行中优先于排队中、结果摘要只展示数字。
 * 用法：node --test tests/unit/selfplay_queue.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv } = require("../helper");

const env = loadEnv(["features/selfplay_queue.js"]);
function pick(names) {
  vm.runInContext("globalThis.__p = {" + names.map(n => n + ":" + n).join(",") + "};", env);
  return env.__p;
}

test("状态与引擎标签：已知值可读，未知值原样降级", () => {
  const p = pick(["spqStatusLabel", "spqEngineLabel"]);
  assert.strictEqual(p.spqStatusLabel("running"), "运行中");
  assert.strictEqual(p.spqStatusLabel("done"), "已完成");
  assert.strictEqual(p.spqStatusLabel("cancelled"), "已取消");
  assert.strictEqual(p.spqStatusLabel("weird"), "weird");
  assert.strictEqual(p.spqEngineLabel("rapfi25"), "Rapfi 2025");
  assert.strictEqual(p.spqEngineLabel("yixin18"), "弈心 2018");
  assert.strictEqual(p.spqEngineLabel("unknown"), "unknown");
  assert.strictEqual(p.spqEngineLabel(null), "—");
});

test("配置收敛：局数 1-81、时限 100-300000，非法值回退默认", () => {
  const p = pick(["spqNormalizeConfig"]);
  const cfg = p.spqNormalizeConfig({ black_ai: "fusion", white_ai: "figrid", games: "999", timeout_ms: "1", forbid: 1, save_games: true });
  assert.strictEqual(cfg.black_ai, "fusion");
  assert.strictEqual(cfg.white_ai, "figrid");
  assert.strictEqual(cfg.games, 81);
  assert.strictEqual(cfg.timeout_ms, 100);
  assert.strictEqual(cfg.forbid, true);
  assert.strictEqual(cfg.save_games, true);
  assert.strictEqual(cfg.trace, "line");

  const fallback = p.spqNormalizeConfig({ games: "abc", timeout_ms: null, save_games: false });
  assert.strictEqual(fallback.games, 1);
  assert.strictEqual(fallback.timeout_ms, 2000);
  assert.strictEqual(fallback.black_ai, "rapfi");
  assert.strictEqual(fallback.white_ai, "yixin18");
  assert.strictEqual(fallback.trace, "none", "不保存样本时必须显式 none");
});

test("进度钳制：done 不超过 total，total 至少为 1", () => {
  const p = pick(["spqProgress"]);
  const a = p.spqProgress({ done: 3, total: 10 });
  assert.strictEqual(a.done, 3); assert.strictEqual(a.total, 10); assert.strictEqual(a.pct, 30);
  const b = p.spqProgress({ done: 99, total: 3 });
  assert.strictEqual(b.done, 3); assert.strictEqual(b.total, 3); assert.strictEqual(b.pct, 100);
  const c = p.spqProgress({ done: -2, total: 0 });
  assert.strictEqual(c.done, 0); assert.strictEqual(c.total, 1); assert.strictEqual(c.pct, 0);
});

test("当前任务：运行中优先于排队中，其次取最新", () => {
  const p = pick(["spqActiveJob"]);
  const jobs = [
    { id: 9, status: "queued" },
    { id: 8, status: "done" },
    { id: 7, status: "running" },
  ];
  assert.strictEqual(p.spqActiveJob(jobs).id, 7);
  assert.strictEqual(p.spqActiveJob([{ id: 9, status: "queued" }, { id: 8, status: "done" }]).id, 9);
  assert.strictEqual(p.spqActiveJob([{ id: 8, status: "done" }]), null);
  assert.strictEqual(p.spqActiveJob([]), null);
});

test("结果摘要：只拼接数字，缺失字段不产生 undefined", () => {
  const p = pick(["spqSummary"]);
  assert.strictEqual(p.spqSummary({ result: { stats: { black_wins: 3, white_wins: 1, draws: 0 } } }), "黑 3 · 白 1 · 和 0");
  const full = p.spqSummary({ result: { stats: { black_wins: 1, white_wins: 0, draws: 0, illegal: 1, saved: 1, duplicates: 1, save_errors: 1 } } });
  assert.strictEqual(full, "黑 1 · 白 0 · 和 0 · 异常 1 · 入库 1 · 重复 1 · 写库失败 1");
  assert.strictEqual(p.spqSummary({}), "");
  assert.strictEqual(p.spqSummary(null), "");
});
