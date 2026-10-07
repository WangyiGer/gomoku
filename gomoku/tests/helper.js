"use strict";
/**
 * tests/helper.js — 单测公共加载器
 * 用 vm 直接加载 src/ 分层模块（不依赖构建产物），注入最小浏览器 mock，
 * 返回含全部被测函数的上下文沙箱。
 */
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");

function rd(rel) {
  return fs.readFileSync(path.join(SRC, ...rel.split("/")), "utf8");
}

/* 加载一组模块（按依赖顺序拼接，同作用域执行），返回沙箱对象 */
function loadEnv(parts, extra) {
  const code = parts.map(rd).join("\n");
  const sandbox = Object.assign(
    {
      // 最小浏览器/全局 mock；按需在 extra 中覆盖
      Game: { over: false, win: null, forbid: false, history: [], board: null, turn: 1 },
      Math,
      JSON,
      Date,
      console,
    },
    extra || {}
  );
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox;
}

/* 标准空棋盘 */
function emptyBoard() {
  return Array.from({ length: 15 }, () => new Array(15).fill(0));
}

/* 按 [r,c] 列表放子（color 默认黑），返回棋盘 */
function placeCells(cells, color) {
  const b = emptyBoard();
  for (const [r, c] of cells) b[r][c] = color || 1;
  return b;
}

// 纯常量 + UI 工具 + 规则/评估（重构后胜负/禁手/评估统一在 core/rules.js）
const CORE_PARTS = ["core/consts.js", "core/constants.js", "core/rules.js"];
// Worker 段依赖（consts + rules 由 build.py 同源注入，单测需手动拼上）
const WORKER_PARTS = ["core/consts.js", "core/rules.js", "ai/worker.js"];

module.exports = { rd, loadEnv, emptyBoard, placeCells, CORE_PARTS, WORKER_PARTS, SRC, ROOT };
