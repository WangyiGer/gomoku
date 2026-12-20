/* ================================================================
   scripts/check_dist.js — 分发包一键自检
   校验分发目录文件完整性、引擎齐全、index 与源码产物是否同步。
   用法：node scripts/check_dist.js [分发包路径]
         默认路径：项目根/正式版（make_dist.py 生成）
   退出码：0 全部通过 / 1 有失败项
   ================================================================ */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");           // <repo-root>
const DIST = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, "正式版");

const ENGINES = ["engine_figrid", "engine_rapfi", "engine_rapfi25", "engine_yixin"];
const REQUIRED_FILES = [
  ["index.html",           "前端单文件（构建产物）"],
  ["gomoku_server.exe",    "代理服务 exe"],
  ["llm_config.json",      "大模型配置"],
  ["llm_prompts.json",     "提示词"],
  ["gomoku.ico",           "应用图标"],
  ["启动五子棋.vbs",       "独立窗口启动器"],
  ["安装到桌面.vbs",       "桌面快捷方式安装器"],
  ["五子棋.bat",            "一键启动脚本"],
  ["使用说明.txt",           "使用文档"],
];

let pass = 0, fail = 0;
function ok(name, detail) { pass++; console.log("  ✅ " + name + (detail ? "  " + detail : "")); }
function bad(name, detail) { fail++; console.log("  ❌ " + name + (detail ? "  " + detail : "")); }

console.log("\n================ 分发包自检 ================");
console.log("目标目录: " + DIST);
console.log("");

// 0. 目录存在
if (!fs.existsSync(DIST) || !fs.statSync(DIST).isDirectory()) {
  bad("目录存在", DIST + " 不存在或不是目录");
  console.log("\n结果: " + fail + " 项失败");
  process.exit(1);
}
ok("目录存在");

// 1. 必需文件
console.log("\n--- 必需文件 ---");
for (const [f, desc] of REQUIRED_FILES) {
  const p = path.join(DIST, f);
  if (!fs.existsSync(p)) { bad(f, desc); continue; }
  const size = fs.statSync(p).size;
  ok(f, desc + "  " + (size/1024).toFixed(1) + "K");
}

// 2. 引擎目录（每个需含 .exe）
console.log("\n--- 引擎目录 ---");
for (const e of ENGINES) {
  const dir = path.join(DIST, e);
  if (!fs.existsSync(dir)) { bad(e, "目录缺失"); continue; }
  const exe = fs.readdirSync(dir).find(x => x.toLowerCase().endsWith(".exe"));
  if (!exe) { bad(e, "缺 exe"); continue; }
  const sz = fs.statSync(path.join(dir, exe)).size;
  ok(e, exe + "  " + (sz/1024/1024).toFixed(1) + "MB");
}

// 3. llm_config.json 可解析 + key 状态
console.log("\n--- 配置校验 ---");
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(DIST, "llm_config.json"), "utf8"));
  const keyLen = String(cfg.api_key || "").length;
  if (keyLen === 0) ok("llm_config.json", "api_key 为空（✅ 安全，未泄露明文 key）");
  else if (keyLen < 10) bad("llm_config.json", "api_key 疑似无效（长度 " + keyLen + "）");
  else ok("llm_config.json", "api_key 已配置（长度 " + keyLen + "）");
} catch (e) { bad("llm_config.json", "解析失败: " + e.message); }

// 4. index.html 与源码产物同步性（sha 对比）
console.log("\n--- 产物同步性 ---");
const distIdx = path.join(DIST, "index.html");
const srcIdx = path.join(ROOT, "开发", "index.html");
if (fs.existsSync(distIdx) && fs.existsSync(srcIdx)) {
  const da = require("crypto").createHash("sha256").update(fs.readFileSync(distIdx)).digest("hex");
  const sa = require("crypto").createHash("sha256").update(fs.readFileSync(srcIdx)).digest("hex");
  if (da === sa) ok("index.html", "与源码产物 sha 一致（已同步）");
  else bad("index.html", "与源码产物不一致（sha 不同，需重新分发）");
} else { bad("index.html 对比", "缺一侧文件"); }

// 5. 本机真实配置不得混入分发包（G2 门槛）
console.log("\n--- 密钥隔离 ---");
if (fs.existsSync(path.join(DIST, "llm_config.local.json"))) {
  bad("llm_config.local.json", "分发包内出现本机真实配置，必须移除");
} else {
  ok("llm_config.local.json", "未混入分发目录");
}

// 5. gomoku_server.exe 与源码代理是否同源（可选提示）
const distExe = path.join(DIST, "gomoku_server.exe");
if (fs.existsSync(distExe)) {
  const sz = fs.statSync(distExe).size;
  console.log("  ℹ  gomoku_server.exe 大小 " + (sz/1024/1024).toFixed(1) + "MB（编译产物，不做 sha 对比）");
}

// 6. 结果汇总
console.log("\n================ 结果 ================");
const total = pass + fail;
if (fail === 0) {
  console.log("✅ 全部 " + total + " 项通过 — 分发包完整可用");
} else {
  console.log("❌ " + fail + "/" + total + " 项失败 — 请修复后重新分发");
}
process.exit(fail === 0 ? 0 : 1);
