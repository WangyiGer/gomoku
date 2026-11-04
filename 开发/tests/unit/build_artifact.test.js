"use strict";
/**
 * build_artifact.test.js — 构建产物（index.html）结构完整性守门
 *
 * 本项目的唯一交付物是单文件 index.html（file:// 双击即用），
 * 历史事故集中在三类，本测试把它们变成可自动发现的失败：
 *   1. 外链混入（CDN 字体/脚本）→ 离线/内网不可用；
 *   2. 占位符未替换或 Worker 代码残留在模板 → 产物重复两份或功能缺失；
 *   3. JS 里 $("id") 引用了不存在的元素、或 id 重复 → 运行时静默失效。
 *
 * 纯文本静态校验，不需要浏览器，可在 CI 跑。
 * 前置：先执行 python build.py（index.html 是构建产物，禁止手改）。
 * 用法：node --test tests/unit/build_artifact.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const HTML_PATH = path.join(ROOT, "index.html");

let _cached = null;
function html() {
  if (_cached === null) {
    assert.ok(
      fs.existsSync(HTML_PATH),
      "index.html 不存在——单文件交付物必须存在，请先运行 python build.py"
    );
    _cached = fs.readFileSync(HTML_PATH, "utf8");
  }
  return _cached;
}
function count(re) {
  return (html().match(re) || []).length;
}
function allIds() {
  return [...html().matchAll(/\sid\s*=\s*"([^"]+)"/g)].map(m => m[1]);
}
/** 取出 <script ...> 与 </script> 之间的正文 */
function scriptSegments() {
  const h = html();
  const out = [];
  const open = /<script([^>]*)>/g;
  let m;
  while ((m = open.exec(h)) !== null) {
    const start = m.index + m[0].length;
    const end = h.indexOf("</script>", start);
    out.push({ attrs: m[1], body: end === -1 ? "" : h.slice(start, end) });
  }
  return out;
}

/* ---------- 1. 产物存在与体积 ---------- */
test("构建产物：index.html 存在且体积合理（>150KB，单文件内含全部逻辑）", () => {
  const size = Buffer.byteLength(html(), "utf8");
  assert.ok(size > 150 * 1024, "index.html 体积异常偏小：" + size + " 字节，疑似构建不完整");
});

/* ---------- 2. 占位符已全部替换 ---------- */
test("构建产物：模板占位符已全部替换（无 @@CSS@@ / @@WORKER@@ / @@MAIN@@ 残留）", () => {
  const left = ["@@CSS@@", "@@WORKER@@", "@@MAIN@"].filter(p => html().includes(p));
  assert.deepStrictEqual(left, [], "占位符未替换：" + left.join(", ") + "（检查 build.py 与 template.html 是否对应）");
});

/* ---------- 3. 无外链（离线可用） ---------- */
test("构建产物：无任何外链 src/href（file:// 离线可用）", () => {
  const ext = [...html().matchAll(/(?:src|href)\s*=\s*["'](https?:[^"']+)["']/gi)].map(m => m[1]);
  assert.deepStrictEqual(ext, [], "产物含外链资源，离线环境会失效：" + ext.join(", "));
});

test("构建产物：CSS 无 @import / url(http...) 外链（字体走系统本地字体）", () => {
  assert.strictEqual(count(/@import/g), 0, "产物含 CSS @import 外链");
  assert.strictEqual(count(/url\(\s*["']?https?:/g), 0, "产物含 CSS url(http...) 外链（如字体 CDN）");
});

/* ---------- 4. 脚本段结构 ---------- */
test("构建产物：脚本段结构为主线程 1 段 + Worker 2 段（含 ai-worker）", () => {
  const segs = scriptSegments();
  assert.strictEqual(segs.length, 3, "脚本段数量应为 3，实际 " + segs.length + "（模板残留会导致产物重复）");
  const plain = segs.filter(s => !/type\s*=\s*"text\/worker"/.test(s.attrs));
  const workers = segs.filter(s => /type\s*=\s*"text\/worker"/.test(s.attrs));
  assert.strictEqual(plain.length, 1, "主线程脚本段应恰好 1 段，实际 " + plain.length);
  assert.strictEqual(workers.length, 2, "内联 Worker 段应恰好 2 段，实际 " + workers.length);
  assert.ok(workers.some(s => /id\s*=\s*"ai-worker"/.test(s.attrs)), "缺少 id=\"ai-worker\" 的 AI Worker 段");
  for (const s of segs) assert.ok(s.body.trim().length > 1000, "存在近乎空的脚本段，疑似构建截断");
});

test("构建产物：AI Worker 段含关键算法符号（威胁/排序/评估）", () => {
  const seg = scriptSegments().find(s => /id\s*=\s*"ai-worker"/.test(s.attrs));
  assert.ok(seg, "未找到 ai-worker 段");
  for (const sym of ["function threatOf", "function _fastRunThreat", "function aiMove", "function isForbidden"]) {
    assert.ok(seg.body.includes(sym), "AI Worker 段缺少符号：" + sym);
  }
});

test("构建产物：同源注入——规则函数在主线程与 Worker 段各 1 处", () => {
  assert.strictEqual(count(/function isForbidden/g), 2, "isForbidden 应被同源注入 2 处（主线程 + Worker）");
  assert.strictEqual(count(/function checkWinAt/g), 2, "checkWinAt 应被同源注入 2 处（主线程 + Worker）");
  assert.strictEqual(count(/function threatOf/g), 2, "threatOf 已移入 core/rules.js，应被同源注入 2 处（主线程 + Worker），保证残局判定与 AI 搜索同口径");
});

/* ---------- 5. DOM 引用完整性 ---------- */
test("构建产物：id 属性无重复", () => {
  const ids = allIds();
  const dup = [...new Set(ids.filter((v, i) => ids.indexOf(v) !== i))];
  assert.deepStrictEqual(dup, [], "存在重复 id（getElementById 只会命中第一个）：" + dup.join(", "));
});

test("构建产物：$() 引用的元素 id 全部存在", () => {
  const ids = new Set(allIds());
  const refs = new Set([...html().matchAll(/(?<![\w$])\$\s*\(\s*["']([A-Za-z0-9_-]+)["']\s*\)/g)].map(m => m[1]));
  assert.ok(refs.size > 50, "$() 引用数量异常偏少（" + refs.size + "），疑似 UI 代码未注入");
  const missing = [...refs].filter(x => !ids.has(x));
  assert.deepStrictEqual(missing, [], "$() 引用了不存在的元素 id：" + missing.join(", "));
});

test("构建产物：querySelector(All)('#id ...') 引用的元素 id 全部存在", () => {
  const ids = new Set(allIds());
  const refs = new Set(
    [...html().matchAll(/querySelector(?:All)?\(\s*["']#([A-Za-z0-9_-]+)[\s"']/g)].map(m => m[1])
  );
  const missing = [...refs].filter(x => !ids.has(x));
  assert.deepStrictEqual(missing, [], "querySelector 引用了不存在的元素 id：" + missing.join(", "));
});

/* ---------- 6. Worker 启动方式（file:// 必须用 Blob 内联） ---------- */
test("构建产物：Worker 以 Blob 内联启动（file:// 协议下可用）", () => {
  assert.ok(count(/new Worker\(/g) >= 1, "未找到 Worker 启动代码");
  assert.ok(
    /createObjectURL\(\s*new Blob\(/.test(html()),
    "AI Worker 未使用 Blob 内联启动，file:// 下单文件交付会失败"
  );
  assert.ok(
    !/new Worker\(\s*["'][^"']*\.js["']/.test(html()),
    "存在 new Worker(\"*.js\") 的外链式启动，file:// 下不可用"
  );
});
