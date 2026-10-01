"use strict";
/**
 * check_syntax.js — 构建前语法门禁：对 src/ 下全部 .js 跑 node --check
 * 用法：node scripts/check_syntax.js
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");
let bad = 0, checked = 0;

(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      walk(p);
    } else if (e.name.endsWith(".js")) {
      checked++;
      try {
        execFileSync("node", ["--check", p], { stdio: "pipe" });
      } catch (x) {
        process.stdout.write("语法错误: " + path.relative(SRC, p) + "\n");
        if (x.stderr) process.stdout.write(x.stderr.toString() + "\n");
        bad++;
      }
    }
  }
})(SRC);

process.stdout.write(
  bad ? checked + " 个文件中 " + bad + " 个语法错误\n" : "全部 " + checked + " 个模块语法通过\n"
);
process.exit(bad ? 1 : 0);
