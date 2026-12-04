"use strict";
/**
 * check_docs.js — 文档 / 代码事实一致性门禁
 *
 * 为什么需要它：本项目出过多次「代码改了、文档没改」的漂移，其中两次直接导致用户可见事故——
 *   1. AGENTS.md 写着「AI 三档」，实际 DIFF_CFG 有 6 档；
 *   2. template.html 少一个 </section>，残局视图被解析成 battle 的子节点，整个页面空白。
 * 这两类问题都能被本脚本自动抓到，不必等到人肉测试。
 *
 * 校验项：
 *   A. template.html 的 <section> 开闭数量必须相等，且与 #view-* 数量、.tab[data-view] 数量一致
 *   B. 每个 .tab[data-view] 都有对应的 #view-<name>
 *   C. #diffSeg 暴露的档位必须都在 DIFF_CFG 里；未暴露的只提示不失败
 *   D. AGENTS.md / INIT.md 声明的 AI 档数必须等于 DIFF_CFG 的档数，且不得再出现「三档」这类旧表述
 *   E. 端口：ai/remote_move.js 的 LLM_PROXY 必须等于 app/main.js 的 PROXY、等于代理默认端口
 *   F. #engSub 的引擎选项与代理 ENGINE_SPECS 必须一一对应（防「UI 有、代理没有」的死配置）
 *   G. battle.js 里出现的每个 engine 名都必须存在于 ENGINE_SPECS
 *   H. INIT.md 声明的课程/残局题/每日题/成就数量必须等于源码真实数量
 *   I. 关键文档的交叉指针齐备（ROADMAP / 测试报告）
 *
 * 用法：node scripts/check_docs.js        （退出码 0 通过 / 1 失败）
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadEnv } = require("../tests/helper");

const ROOT = path.join(__dirname, "..");
const PROJECT = path.join(ROOT, "..");
const problems = [];
const notes = [];

const rd = (p) => fs.readFileSync(p, "utf8");
const has = (p) => fs.existsSync(p);

// 阿拉伯数字 → 中文数字（本项目只用到个位）
const CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/* ---------- 读取源码事实 ---------- */
function loadFacts() {
  const localStorage = (function () {
    const m = {};
    return {
      getItem: (k) => (k in m ? m[k] : null),
      setItem: (k, v) => { m[k] = String(v); },
      removeItem: (k) => { delete m[k]; },
      key: (i) => Object.keys(m)[i] || null,
      get length() { return Object.keys(m).length; },
    };
  })();
  const noopEl = () => ({
    style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild() {}, addEventListener() {}, setAttribute() {}, removeAttribute() {},
    querySelectorAll: () => [], querySelector: () => null, getAttribute: () => null,
    textContent: "", innerHTML: "",
  });
  const sandbox = loadEnv([
    "core/consts.js", "core/constants.js", "core/rules.js",
    "features/review.js", "features/progress.js", "features/puzzle_data.js", "features/puzzle.js", "features/battle.js",
  ], {
    localStorage,
    document: {
      querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
      createElement: noopEl, addEventListener() {}, documentElement: { lang: "zh-CN" },
    },
    window: { addEventListener() {}, removeEventListener() {}, devicePixelRatio: 1 },
    navigator: { userAgent: "check_docs" },
  });
  const get = (expr) => vm.runInContext(expr, sandbox);
  return {
    diffKeys: get("Object.keys(DIFF_CFG)"),
    lessons: get("LESSONS.length"),
    puzzles: get("PUZZLE_SET.length"),
    daily: get("DAILY_PUZZLES.length"),
    achievements: get("ACHIEVEMENTS.length"),
    aiOptions: get("Object.keys(AI_OPTIONS)"),
  };
}

/* ---------- A/B：模板结构 ---------- */
function checkTemplate(tpl) {
  const open = (tpl.match(/<section\b/g) || []).length;
  const close = (tpl.match(/<\/section>/g) || []).length;
  if (open !== close) {
    problems.push(
      "src/template.html：<section> 开标签 " + open + " 个、</section> 闭标签 " + close +
      " 个，数量不等 —— 少写一个 </section> 会让后面的视图被解析成前一视图的子节点，" +
      "切页时父级 display:none 会导致整页空白（历史事故）"
    );
  }
  const views = [];
  let m;
  const reView = /<section[^>]*\bid="(view-[a-z0-9]+)"/g;
  while ((m = reView.exec(tpl))) views.push(m[1]);
  const tabs = [];
  const reTab = /<button[^>]*\bdata-view="([a-z0-9]+)"/g;
  while ((m = reTab.exec(tpl))) if (tabs.indexOf(m[1]) < 0) tabs.push(m[1]);

  /* 一级导航与二级入口可以指向同一视图：#library 是 #view-report 内棋谱卡的深链。
     这里校验“每个入口有可达目标”，不再要求按钮数与 section 数机械相等。 */
  const aliases = { library: "view-report" };
  for (const t of tabs) {
    const target = aliases[t] || ("view-" + t);
    if (views.indexOf(target) < 0) {
      problems.push("入口 data-view=\"" + t + "\" 没有对应的 #" + target + " 区块");
    }
  }
  for (const v of views) {
    if (tabs.indexOf(v.replace(/^view-/, "")) < 0) {
      problems.push(v + " 区块没有对应的 data-view 入口（用户无法进入）");
    }
  }
  const topMatch = tpl.match(/<nav[^>]*id="topNav"[^>]*>([\s\S]*?)<\/nav>/);
  const topTabs = [];
  if (topMatch) {
    const reTop = /data-view="([a-z0-9]+)"/g;
    while ((m = reTop.exec(topMatch[1]))) topTabs.push(m[1]);
  }
  const expectedTop = ["game", "learn", "library", "report"];
  if (topTabs.join("/") !== expectedTop.join("/")) {
    problems.push("一级导航应为 " + expectedTop.join("/") + "，实际为 " + (topTabs.join("/") || "未找到"));
  }
  notes.push("模板结构：<section> " + open + "/" + close + " 平衡，" + views.length + " 个视图，" + tabs.length + " 类入口（含棋谱别名）");
  return { views, tabs };
}

/* ---------- C：难度档位 ---------- */
function checkDiff(tpl, diffKeys) {
  // 按 id 定位、不绑定 class（diffSeg 用过 .seg 也用过 .seg.seg-grid，写死 class 会漏）
  const blk = tpl.match(/<div[^>]*\bid="diffSeg"[^>]*>([\s\S]*?)<\/div>/);
  const ui = [];
  if (blk) {
    let m;
    const re = /data-diff="([a-z0-9]+)"/g;
    while ((m = re.exec(blk[1]))) ui.push(m[1]);
  }
  if (!ui.length) {
    problems.push("src/template.html：没找到 #diffSeg 的档位（data-diff）");
    return { ui, hidden: [] };
  }
  const unknown = ui.filter((d) => diffKeys.indexOf(d) < 0);
  if (unknown.length) problems.push("#diffSeg 暴露了 DIFF_CFG 里不存在的档位：" + unknown.join("/"));
  // 反向也要管：DIFF_CFG 有、界面没放 = 已实现的档位用户点不到（历史上 medium/hard 就这样漂了很久）
  const hidden = diffKeys.filter((d) => ui.indexOf(d) < 0);
  if (hidden.length) {
    problems.push("难度档位未全部暴露：#diffSeg 缺 " + hidden.join("/") +
      "（DIFF_CFG 有 " + diffKeys.length + " 档，界面只放了 " + ui.length + " 档）——" +
      "已实现的档位用户点不到，属功能缺失");
  }
  notes.push("难度档位：#diffSeg 暴露 " + ui.length + "/" + diffKeys.length + " 档（" + ui.join("/") + "）");
  return { ui, hidden };
}

/* ---------- D：AI 档数表述 ---------- */
function checkAiTierDocs(diffKeys) {
  const cn = CN[diffKeys.length] || String(diffKeys.length);
  const agents = rd(path.join(ROOT, "AGENTS.md"));
  const init = rd(path.join(ROOT, "INIT.md"));

  if (/AI\s*三档/.test(agents) || /AI\s*三档/.test(init)) {
    problems.push("文档仍写着「AI 三档」——实际 DIFF_CFG 是 " + diffKeys.length + " 档（" + diffKeys.join("/") + "）");
  }
  if (agents.indexOf("AI " + cn + "档") < 0) {
    problems.push("AGENTS.md 未声明「AI " + cn + "档」，与 DIFF_CFG 的 " + diffKeys.length + " 档不一致");
  }
  if (init.indexOf(cn + "档 AI") < 0 && init.indexOf(cn + "档") < 0) {
    problems.push("INIT.md 未声明「" + cn + "档 AI」，与 DIFF_CFG 的 " + diffKeys.length + " 档不一致");
  }
  for (const k of diffKeys) {
    if (agents.indexOf("`" + k + "`") < 0) {
      problems.push("AGENTS.md 的档位清单里缺 " + k + "（DIFF_CFG 有但文档未列）");
    }
  }
  notes.push("AI 档位：DIFF_CFG " + diffKeys.length + " 档（" + diffKeys.join("/") + "），文档表述一致");
}

/* ---------- E：端口 ---------- */
function checkPort() {
  const remote = rd(path.join(ROOT, "src", "ai", "remote_move.js"));
  const main = rd(path.join(ROOT, "src", "app", "main.js"));
  const server = rd(path.join(ROOT, "gomoku_llm_server.py"));
  const pick = (src, re, label) => {
    const m = src.match(re);
    if (!m) { problems.push(label + " 里找不到端口定义"); return null; }
    return m[1];
  };
  const p1 = pick(remote, /LLM_PROXY\s*=\s*"http:\/\/127\.0\.0\.1:(\d+)"/, "src/ai/remote_move.js");
  const p2 = pick(main, /var PROXY\s*=\s*"http:\/\/127\.0\.0\.1:(\d+)"/, "src/app/main.js");
  const p3 = pick(server, /LLM_PORT"?\)?\s*,\s*(\d+)|"port"\s*:\s*(\d+)|PORT\s*=\s*(\d+)/, "gomoku_llm_server.py");
  if (p1 && p2 && p1 !== p2) {
    problems.push("端口不一致：ai/remote_move.js 的 LLM_PROXY=:" + p1 + "，app/main.js 的 PROXY=:" + p2 + "（改端口要两处同改）");
  }
  if (p1 && p3 && p1 !== p3) {
    problems.push("端口不一致：前端 LLM_PROXY=:" + p1 + "，代理默认端口=:" + p3);
  }
  notes.push("端口：前端 :" + p1 + " / main.js :" + p2 + " / 代理 :" + (p3 || "?"));
  return p1;
}

/* ---------- F/G：引擎注册 ---------- */
function checkEngines(tpl, aiOptions) {
  // 代理 ENGINE_SPECS 的键
  const py = rd(path.join(ROOT, "gomoku_llm_server.py"));
  const blk = py.match(/ENGINE_SPECS\s*=\s*\{([\s\S]*?)\n\}/);
  const specs = [];
  if (blk) {
    let m;
    const re = /^\s{4}"([a-z0-9_]+)"\s*:\s*\{/gm;
    while ((m = re.exec(blk[1]))) specs.push(m[1]);
  }
  if (!specs.length) problems.push("无法从 gomoku_llm_server.py 解析 ENGINE_SPECS");

  // 代理对某些引擎做了特判（不走 ENGINE_SPECS，例如自研 fusion 直接本地函数调用）——
  // 这些名字同样是对外可用的引擎，必须计入合法集合。
  const special = [];
  {
    let m;
    const re = /engine_name\s*==\s*"([a-z0-9_]+)"/g;
    while ((m = re.exec(py))) special.push(m[1]);
  }
  const valid = specs.concat(special.filter((s2) => specs.indexOf(s2) < 0));

  // #engSub 的 UI 选项（同样按 id 定位）
  const ui = [];
  const eblk = tpl.match(/<div[^>]*\bid="engSub"[^>]*>([\s\S]*?)<\/div>/);
  if (eblk) {
    let m;
    const re = /data-eng="([a-z0-9_]+)"/g;
    while ((m = re.exec(eblk[1]))) ui.push(m[1]);
  }
  for (const e of ui) {
    if (valid.indexOf(e) < 0) problems.push("#engSub 暴露了代理不认识的引擎：" + e + "（代理只有 " + valid.join("/") + "）");
  }
  for (const e of specs) {
    if (ui.indexOf(e) < 0) problems.push("代理有引擎 " + e + "，但 #engSub 没暴露（用户用不到）");
  }

  notes.push("引擎：代理 " + specs.length + " 个子进程引擎（" + specs.join("/") + "）+ " +
    special.length + " 个特判引擎（" + special.join("/") + "）；#engSub 暴露 " + ui.length + " 个");

  // battle.js 里引用的 engine 名（AI_OPTIONS 的 fus → "fusion" 这类映射）
  const battle = rd(path.join(ROOT, "src", "features", "battle.js"));
  const used = new Set();
  let m;
  const re = /engine:\s*"([a-z0-9_]+)"/g;
  while ((m = re.exec(battle))) used.add(m[1]);
  for (const e of used) {
    if (valid.indexOf(e) < 0) {
      problems.push("battle.js 里 engine:\"" + e + "\" 在代理中不存在 —— 该选项一旦被点到就会「未知引擎」报错");
    }
  }
  const notInUi = [...used].filter((e) => ui.indexOf(e) < 0 && specs.indexOf(e) >= 0);
  if (notInUi.length) {
    notes.push("引擎提示：battle.js 引用了 " + notInUi.join("/") + "，但 #engSub（对局页）未暴露；" +
      "AI 对战页的 battleBlackSeg/battleWhiteSeg 是否覆盖请另行确认");
  }
  return { specs, special, ui, aiOptions };
}

/* ---------- H：题库/课程数量 ---------- */
function checkCounts(init, facts) {
  const pairs = [
    ["课程", facts.lessons, /(\d+)\s*课/],
    ["残局杀题", facts.puzzles, /残局杀题[^\d]{0,12}(\d+)\s*题|(\d+)\s*题，走棋型判定/],
    ["每日挑战", facts.daily, /每日挑战[^\d]{0,20}(\d+)\s*题|从\s*(\d+)\s*题里出题/],
    ["成就", facts.achievements, /(\d+)\s*项成就/],
  ];
  const found = {};
  for (const [name, real, re] of pairs) {
    const m = init.match(re);
    const v = m ? parseInt(m[1] || m[2], 10) : null;
    found[name] = { real, doc: v };
    if (v === null) {
      notes.push("数量提示：INIT.md 未声明" + name + "数量（源码为 " + real + "）");
    } else if (v !== real) {
      problems.push("INIT.md 声明的" + name + "数量 " + v + " 与源码实际 " + real + " 不符");
    }
  }
  notes.push("数量：" + Object.entries(found).map(([k, v]) => k + " 文档" + (v.doc === null ? "未声明" : v.doc) + "/实际" + v.real).join("，"));
  return found;
}

/* ---------- I：交叉指针 ---------- */
function checkPointers() {
  const targets = [
    ["INIT.md", path.join(ROOT, "INIT.md")],
    ["gomoku/README.md", path.join(ROOT, "README.md")],
    ["docs/ARCHITECTURE.md", path.join(ROOT, "docs", "ARCHITECTURE.md")],
    ["docs/DEVELOPMENT.md", path.join(ROOT, "docs", "DEVELOPMENT.md")],
    ["AGENTS.md", path.join(ROOT, "AGENTS.md")],
  ];
  for (const [label, p] of targets) {
    if (!has(p)) { problems.push("文档缺失：" + label); continue; }
    if (rd(p).indexOf("ROADMAP.md") < 0) {
      problems.push(label + " 没有指向 docs/ROADMAP.md 的指针（接手者会找不到路线图）");
    }
  }
  const roadmap = path.join(ROOT, "docs", "ROADMAP.md");
  if (!has(roadmap)) problems.push("docs/ROADMAP.md 不存在");
  else if (rd(roadmap).indexOf("## 15.") < 0) problems.push("docs/ROADMAP.md 缺 §15 进度追踪（每轮改动都要更新它）");

  const report = path.join(ROOT, "docs", "TEST_REPORT_FULL_20261003.md");
  if (!has(report)) problems.push("docs/TEST_REPORT_FULL_20261003.md 不存在（全量测试报告）");

  for (const [label, p] of [["INIT.md", path.join(ROOT, "INIT.md")], ["gomoku/README.md", path.join(ROOT, "README.md")]]) {
    if (has(p) && rd(p).indexOf("ROADMAP.md") >= 0 && rd(p).indexOf("TEST_REPORT_FULL") < 0) {
      notes.push("指针提示：" + label + " 未指向全量测试报告 TEST_REPORT_FULL_*");
    }
  }

  // 指针表链接 ↔ 文件存在：SCORING.md 的记录里点名要求过（曾为不存在的 README 写指针而门禁漏检）。
  // 规则：逐个 Markdown 链接解析，按该文档自身所在目录解析相对路径，外链与纯锚点跳过。
  const linkDocs = [
    ["INIT.md", path.join(ROOT, "INIT.md")],
    ["AGENTS.md", path.join(ROOT, "AGENTS.md")],
    ["README.md", path.join(ROOT, "README.md")],
    ["docs/ROADMAP.md", path.join(ROOT, "docs", "ROADMAP.md")],
    ["docs/待完成/README.md", path.join(ROOT, "docs", "待完成", "README.md")],
    ["docs/SCORING.md", path.join(ROOT, "docs", "SCORING.md")],   // v1.0 补 B：迁入仓库后纳入校验（原先在外层，是门禁盲区）
  ];
  const broken = [];
  let checked = 0;
  for (const [label, p] of linkDocs) {
    if (!has(p)) continue;
    const dir = path.dirname(p);
    const text = rd(p);
    let m;
    const re = /\[([^\]]*)\]\(([^)\s]+)\)/g;
    while ((m = re.exec(text))) {
      const target = m[2];
      if (/^[a-z]+:/i.test(target) || target.startsWith("#")) continue;   // 外链 / 纯锚点
      const clean = target.replace(/[#?].*$/, "");
      if (!clean || clean.endsWith("/")) continue;                         // 目录链接不校验
      checked++;
      if (!fs.existsSync(path.resolve(dir, clean))) broken.push(label + " → " + target);
    }
  }
  if (broken.length) {
    problems.push("文档指针表存在失效链接（" + broken.length + " 处）：" + broken.join("、") +
      " —— 表里有但文件不存在，接手者会点空");
  }
  notes.push("交叉指针：5 份关键文档均已指向 ROADMAP.md；Markdown 链接存在性校验 " + checked + " 条，失效 " + broken.length + " 条");
}

/* ---------- J：顶层函数重名（后定义者胜出，会静默覆盖前一个） ---------- */
function checkShadowing() {
  const found = [];
  const scan = (label, text, re) => {
    const seen = new Map();
    text.split("\n").forEach((line, i) => {
      const m = line.match(re);
      if (!m) return;
      const name = m[1];
      if (seen.has(name)) found.push(label + " 的 " + name + "（L" + seen.get(name) + " 与 L" + (i + 1) + "）");
      else seen.set(name, i + 1);
    });
    return seen.size;
  };

  // Python：同名 def 后定义者胜出，不留任何警告 —— 本轮就因此让入参校验静默失效过
  const py = rd(path.join(ROOT, "gomoku_llm_server.py"));
  const pyCount = scan("gomoku_llm_server.py", py, /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);

  // JS：src/ 是拼接成同一个作用域的，同名 function 声明同样会覆盖
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  let jsCount = 0;
  for (const f of walk(path.join(ROOT, "src")).filter((f) => f.endsWith(".js"))) {
    const rel = f.replace(ROOT + "/", "").replace(/\\/g, "/");
    jsCount += scan(rel, rd(f), /^(?:async\s+)?function\s+([A-Za-z_$]\w*)\s*\(/);
  }

  if (found.length) {
    problems.push("顶层函数重名（后定义者胜出、会静默覆盖前一个）：" + found.join("、") +
      " —— Python/JS 都不会报错，只能靠这条门禁挡住");
  }
  notes.push("顶层函数：Python " + pyCount + " 个 + src/ JS " + jsCount + " 个，无重名");
  return found;
}

/* ---------- 执行 ---------- */
let facts;
try {
  facts = loadFacts();
} catch (e) {
  process.stdout.write("无法加载 src/ 模块读取事实：" + e.message + "\n");
  process.exit(1);
}

const tpl = rd(path.join(ROOT, "src", "template.html"));
checkTemplate(tpl);
const diff = checkDiff(tpl, facts.diffKeys);
checkAiTierDocs(facts.diffKeys);
checkPort();
checkEngines(tpl, facts.aiOptions);
checkCounts(rd(path.join(ROOT, "INIT.md")), facts);
checkPointers();
checkShadowing();

process.stdout.write("\n--- 事实快照 ---\n");
for (const n of notes) process.stdout.write("  · " + n + "\n");

if (problems.length) {
  process.stdout.write("\n文档/代码一致性检查失败（" + problems.length + " 项）：\n");
  for (const p of problems) process.stdout.write("  ✗ " + p + "\n");
  process.stdout.write("\n修完再跑一次；这些断言都是历史上真出过事故的地方。\n");
  process.exit(1);
}
process.stdout.write("\n文档/代码一致性检查通过\n");
process.exit(0);
