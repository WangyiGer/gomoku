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

/* ---- 整段同作用域编译：按 build.py 的注入顺序把主线程 / Worker 模块各自拼成一个 <script> 编译。
   逐文件 node --check 发现不了「跨文件重复 const/let/function」——它们拼进同一作用域才会
   SyntaxError（曾因 AI_REGISTRY 在 rules.js 与 ai_registry.js 各声明一次，导致整个主线程脚本
   在浏览器里瘫痪，而逐文件检查全绿）。vm.Script 只编译不执行，不需要 DOM / 浏览器环境。 ---- */
const vm = require("vm");
const buildPy = fs.readFileSync(path.join(ROOT, "build.py"), "utf8");
function buildParts(listName){
  const m = buildPy.match(new RegExp(listName + "\\s*=\\s*\\[([\\s\\S]*?)\\]"));
  if(!m){ process.stdout.write("无法从 build.py 解析 " + listName + "\n"); bad++; return []; }
  return Array.from(m[1].matchAll(/"([^"]+\.js)"/g), x => x[1]);
}
function bundleCheck(label, list){
  if(!list.length) return;
  const bundled = list.map(rel => fs.readFileSync(path.join(SRC, rel), "utf8")).join("\n;\n");
  try{
    new vm.Script(bundled, { filename: label + ".bundle.js" });
    process.stdout.write("[" + label + "] 拼接 " + list.length + " 个模块同作用域编译通过\n");
  }catch(e){
    bad++;
    process.stdout.write("[" + label + "] 拼接后同作用域语法错误（常见：跨文件重复 const/let/function）:\n" + e.message + "\n");
  }
}
bundleCheck("main", buildParts("MAIN_PARTS"));
bundleCheck("worker", buildParts("WORKER_PARTS"));

process.stdout.write(
  bad ? checked + " 个文件中 " + bad + " 个语法错误\n" : "全部 " + checked + " 个模块语法通过（含主线程/Worker 整段编译）\n"
);
process.exit(bad ? 1 : 0);
