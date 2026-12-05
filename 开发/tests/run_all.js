"use strict";
/**
 * run_all.js — 一键跑全部测试（跨平台）
 *   1. 前端单测（构建产物结构 + core 规则/禁手 + winprob 棋型/胜率 + AI 决策）
 *   2. Worker/主线程镜像一致性测试（读 index.html，需先 python build.py）
 *   3. Python 代理纯逻辑测试
 *   4. 自对弈冒烟（AI 崩溃/挂死）
 *   5. 文档/代码事实一致性门禁（scripts/check_docs.js）
 * 注意：第 1、2 步都读 index.html，运行前请先 python build.py（构建产物禁止手改）。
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

run("文档/代码事实一致性（档位数/端口/引擎/视图结构/数量/指针）", "node", ["scripts/check_docs.js"]);
run("前端单测（构建产物结构/离线自检 + 规则/禁手/棋型/胜率/AI决策/开局库/每日挑战 + 端到端业务逻辑）", "node", [
  "--test",
  "tests/unit/build_artifact.test.js",
  "tests/unit/logic_flow.test.js",
  "tests/unit/puzzle.test.js",
  "tests/unit/core.test.js",
  "tests/unit/winprob.test.js",
  "tests/unit/winprob_stability.test.js",
  "tests/unit/drop_anim.test.js",
  "tests/unit/rules.test.js",
  "tests/unit/ai_decision.test.js",
  "tests/unit/openings.test.js",
  "tests/unit/daily.test.js",
  "tests/unit/editor.test.js",
  "tests/unit/report_review.test.js",
  "tests/unit/game_library.test.js",
  "tests/unit/srs.test.js",
  "tests/unit/backup.test.js",
  "tests/unit/resume.test.js",
  "tests/unit/whatif.test.js",
  "tests/unit/opening.test.js",
  "tests/unit/elo.test.js",
  "tests/unit/battle_openings.test.js",
  "tests/unit/selfplay_queue.test.js",
  "tests/unit/warm_engine.test.js",
  "tests/unit/winprob_trace.test.js",
  "tests/unit/training.test.js",
]);
run("Worker/主线程一致性", "node", ["tests/test_consistency.js"]);
run("Python 代理逻辑", py, ["tests/test_llm_server.py"]);
run("自对弈冒烟（hard 2 局，验 AI 不崩）", "node", ["scripts/selfplay_regression.js", "--games", "2", "--diff", "hard"]);

process.stdout.write(failed ? "\n" + failed + " 组测试失败\n" : "\n全部测试通过\n");
process.exit(failed ? 1 : 0);
