"use strict";
/* ai/remote_move.warmEngine：引擎切换时只发一次预热请求，不阻塞 UI；
   fusion/vote 是进程内算法，不应产生 /warm_engine 请求。 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadEnv } = require("../helper");

function makeEnv(difficulty, forbid) {
  const calls = [];
  const sandbox = loadEnv(["ai/remote_move.js"], {
    Game: { difficulty: difficulty, forbid: forbid, history: [], _engName: "rapfi25" },
    fetch: function (url, opts) {
      calls.push({ url: url, opts: opts });
      return Promise.resolve({ ok: true });
    },
  });
  return { sandbox: sandbox, calls: calls };
}

test("warmEngine 发 POST /warm_engine，终极档带 300000ms", () => {
  const { sandbox, calls } = makeEnv("ultra", true);
  sandbox.warmEngine("rapfi25");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/warm_engine$/);
  assert.equal(calls[0].opts.method, "POST");
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(body, { engine: "rapfi25", timeout: 300000, forbid: 1 });
});

test("warmEngine 普通档使用 5000ms，并允许显式覆盖", () => {
  const a = makeEnv("hard", false);
  a.sandbox.warmEngine("rapfi");
  assert.equal(JSON.parse(a.calls[0].opts.body).timeout, 5000);
  assert.equal(JSON.parse(a.calls[0].opts.body).forbid, 0);

  const b = makeEnv("ultra", false);
  b.sandbox.warmEngine("figrid", 12345);
  assert.equal(JSON.parse(b.calls[0].opts.body).timeout, 12345);
});

test("warmEngine 跳过 fusion / vote / 空引擎", () => {
  const { sandbox, calls } = makeEnv("ultra", false);
  sandbox.warmEngine("fusion");
  sandbox.warmEngine("vote");
  sandbox.warmEngine("");
  assert.equal(calls.length, 0);
});

test("warmEngine 的网络失败被吞掉，不影响走子", async () => {
  let rejected = 0;
  const sandbox = loadEnv(["ai/remote_move.js"], {
    Game: { difficulty: "ultra", forbid: false },
    fetch: function () {
      rejected++;
      return Promise.reject(new Error("offline"));
    },
  });
  assert.doesNotThrow(() => sandbox.warmEngine("rapfi25"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rejected, 1);
});
