"use strict";
/**
 * selfplay_queue.test.js — 后台自对弈队列单测（P2-9 v3 / v3.1）
 * 覆盖：状态/引擎标签、配置收敛（局数/时限钳制、trace 语义）、进度钳制、
 * 运行中优先于排队中、结果摘要只展示数字、错误文案归一化、请求超时与 HTTP 错误。
 * 用法：node --test tests/unit/selfplay_queue.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const { loadEnv } = require("../helper");

const env = loadEnv(["features/selfplay_queue.js"]);
function pickFrom(context, names) {
  vm.runInContext("globalThis.__p = {" + names.map(n => n + ":" + n).join(",") + "};", context);
  return context.__p;
}
function pick(names) {
  return pickFrom(env, names);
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

test("配置收敛：局数 1-50、时限 100-300000，非法值回退默认", () => {
  const p = pick(["spqNormalizeConfig"]);
  const cfg = p.spqNormalizeConfig({ black_ai: "fusion", white_ai: "figrid", games: "999", timeout_ms: "1", forbid: 1, save_games: true });
  assert.strictEqual(cfg.black_ai, "fusion");
  assert.strictEqual(cfg.white_ai, "figrid");
  assert.strictEqual(cfg.games, 50);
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

test("错误文案：超时 / 404 / 服务端 err / 网络失败分别可读", () => {
  const p = pick(["spqErrorText"]);
  assert.strictEqual(p.spqErrorText({ name: "AbortError" }), "代理响应超时，请稍后重试");
  assert.strictEqual(p.spqErrorText({ status: 404 }), "当前代理版本不支持后台队列");
  assert.strictEqual(p.spqErrorText({ status: 500, data: { err: "boom" } }), "代理返回错误：boom");
  assert.strictEqual(p.spqErrorText({ status: 502 }), "代理返回 HTTP 502");
  assert.strictEqual(p.spqErrorText(null), "代理未连接，启动代理后可查看后台任务");
});

test("已保存棋谱：只取有 game_id 的对局，并生成可读标签", () => {
  const p = pick(["spqSavedGames", "spqGameLabel"]);
  const job = {
    result: {
      games: [
        { game_id: 5, winner: 1, total: 19 },
        { winner: 2, total: 20 },
        { game_id: 7, winner: 0, total: 225 },
      ],
    },
  };
  const saved = p.spqSavedGames(job);
  assert.strictEqual(saved.length, 2);
  assert.strictEqual(saved[0].index, 0);
  assert.strictEqual(saved[0].game.game_id, 5);
  assert.strictEqual(saved[1].index, 2);
  assert.strictEqual(p.spqGameLabel(saved[0].game, 0), "第 1 局 · 黑胜 · 19 手");
  assert.strictEqual(p.spqGameLabel(saved[1].game, 2), "第 3 局 · 和棋 · 225 手");
  assert.strictEqual(p.spqSavedGames(null).length, 0);
  assert.strictEqual(p.spqSavedGames({ result: {} }).length, 0);
});

test("请求超时：AbortController 中止挂起的 fetch", async () => {
  const ctx = loadEnv(["features/selfplay_queue.js"], {
    AbortController,
    setTimeout,
    clearTimeout,
    LLM_PROXY: "http://test",
    fetch: function(url, opts) {
      return new Promise(function(resolve, reject) {
        opts.signal.addEventListener("abort", function() {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    },
  });
  const p = pickFrom(ctx, ["spqPost"]);
  await assert.rejects(
    p.spqPost("/selfplay/jobs", { limit: 1 }, 30),
    function(err) { return err && err.name === "AbortError"; }
  );
});

test("HTTP 错误：保留状态码与服务端错误体", async () => {
  const ctx = loadEnv(["features/selfplay_queue.js"], {
    AbortController,
    setTimeout,
    clearTimeout,
    LLM_PROXY: "http://test",
    fetch: async function() {
      return {
        ok: false, status: 404,
        json: async function() { return { ok: false, err: "not found" }; },
      };
    },
  });
  const p = pickFrom(ctx, ["spqPost"]);
  await assert.rejects(
    p.spqPost("/selfplay/jobs", {}, 1000),
    function(err) { return err && err.status === 404 && err.data && err.data.err === "not found"; }
  );
});
