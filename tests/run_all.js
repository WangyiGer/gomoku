"use strict";
/**
 * run_all.js — 一键跑全部测试（跨平台）
 *   1. 前端单测（core 规则/禁手 + winprob 棋型/胜率）
 *   2. Worker/主线程镜像一致性测试（读 index.html，需先 python build.py）
 *   3. Python 代理纯逻辑测试
 * 用法：node tests/run_all.js
 */
const { execFileSync } = require("child_process");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let failed = 0;

function run(name, cmd, args) {
  process.stdout.write("\n=== " + name + " ===\n");
  try {
    execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
    process.stdout.write("[PASS] " + name + "\n");
  } catch (e) {
    process.stdout.write("[FAIL] " + name + "\n");
    failed++;
  }
}

const py = process.env.PYTHON_EXE || "python";

run("前端单测（规则/禁手/棋型/胜率/AI决策）", "node", [
  "--test",
  "tests/unit/core.test.js",
  "tests/unit/winprob.test.js",
  "tests/unit/rules.test.js",
  "tests/unit/ai_decision.test.js",
]);
run("Worker/主线程一致性", "node", ["tests/test_consistency.js"]);
run("Python 代理逻辑", py, ["tests/test_llm_server.py"]);

process.stdout.write(failed ? "\n" + failed + " 组测试失败\n" : "\n全部测试通过\n");
process.exit(failed ? 1 : 0);
