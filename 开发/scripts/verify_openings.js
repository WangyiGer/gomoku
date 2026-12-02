"use strict";
/* ================================================================
   verify_openings.js — 开局定式题库离线一致性校验（node，无第三方依赖）

   校验项：
     1. 黑1 必须是天元 (7,7)；白2 与黑1 的切比雪夫距离必须 = 1；
     2. seq 三手坐标互不重复、均在盘内；color 合法；
     3. 与 src/ai/worker.js `_BASE_OPENINGS` 交叉验证：同名 base 开局
        （去掉「·旋90/180/270」后缀）的 third 必须等于本式黑3，
        或为其 0/90/180/270° 旋转之一（旋转算法与 worker `_rot` 一致）；
     4. options 中 ok=1 / ok=0 的点都在盘内，且不与 seq 已有子冲突；
     5. ok=1 集合对「保持前三手棋形不变的 D4 对称变换」封闭
        （旋转/镜像后等价点仍在集合内），否则给出提示；
     6. 分组合法性：直指白2 正交相邻、斜指白2 斜向相邻；id 唯一；tier 1..9。

   用法：node scripts/verify_openings.js
   退出码：0 全部 PASS（仅允许第 5 项提示）；1 存在 FAIL。
   ================================================================ */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");
const rd = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

const N = 15;
const CENTER = 7;
const inB = (r, c) => r >= 0 && r < N && c >= 0 && c < N;

/* 与 worker `_rot` 完全一致的顺时针 90° 旋转（绕天元） */
function rot(r, c, k) {
  for (let i = 0; i < k; i++) { const nr = c, nc = N - 1 - r; r = nr; c = nc; }
  return [r, c];
}
/* D4 全部 8 个变换：4 次旋转 + 镜像（竖轴反射）后再旋转 */
function d4Transforms() {
  const list = [];
  for (let k = 0; k < 4; k++) {
    list.push({ name: "rot" + k, f: (r, c) => rot(r, c, k) });
  }
  const mv = (r, c) => [r, N - 1 - c];
  for (let k = 0; k < 4; k++) {
    list.push({ name: "mirror" + k, f: (r, c) => { const p = mv(r, c); return rot(p[0], p[1], k); } });
  }
  return list;
}

/* ---- 载入 worker 段（consts + rules + worker），取 _BASE_OPENINGS ---- */
const sb = { Math, JSON, Date, console, postMessage() {}, onmessage: null };
vm.createContext(sb);
vm.runInContext(rd("core/consts.js") + "\n" + rd("core/rules.js") + "\n" + rd("ai/worker.js"), sb);
const BASE = vm.runInContext("_BASE_OPENINGS", sb);

/* ---- 载入题库 ---- */
const dataSb = { Math, JSON, Date, console };
vm.createContext(dataSb);
vm.runInContext(rd("features/opening_data.js"), dataSb);
const SET = vm.runInContext("OPENING_SET", dataSb);

/* base 名归一：去掉旋转后缀 */
function baseName(n) { return n.replace(/·旋\d+$/, ""); }
const byBase = {};
for (const b of BASE) byBase[baseName(b.name)] = b;

/* 棋形集合（带颜色），用于对称变换不变性判定 */
function seqKey(s) { return s.map((m) => m.r + "," + m.c + "," + m.color).sort().join("|"); }
function applyTransform(seq, f) {
  return seq.map((m) => { const p = f(m.r, m.c); return { r: p[0], c: p[1], color: m.color }; });
}

const results = [];
let failCount = 0;

for (const op of SET) {
  const errs = [];
  const notes = [];

  /* 2. seq 基本合法性 */
  if (!Array.isArray(op.seq) || op.seq.length !== 3) errs.push("seq 必须为 3 手");
  const seen = {};
  (op.seq || []).forEach((m, i) => {
    if (!inB(m.r, m.c)) { errs.push("第" + (i + 1) + "手越界 " + m.r + "," + m.c); return; }
    const k = m.r + "," + m.c;
    if (seen[k]) errs.push("第" + (i + 1) + "手与前面落子重复 " + k);
    seen[k] = 1;
    if (m.color !== 1 && m.color !== 2) errs.push("第" + (i + 1) + "手 color 非法: " + m.color);
  });

  const b1 = op.seq[0], w2 = op.seq[1], b3 = op.seq[2];

  /* 1. 黑1 天元；白2 距离 */
  if (b1 && (b1.r !== CENTER || b1.c !== CENTER)) errs.push("黑1 不在天元: " + b1.r + "," + b1.c);
  if (w2) {
    const cheb = Math.max(Math.abs(w2.r - CENTER), Math.abs(w2.c - CENTER));
    if (cheb !== 1) errs.push("白2 与黑1 切比雪夫距离=" + cheb + "（应为 1）");
  }

  /* 6. 分组与白2 方向一致性 */
  if (op.group !== "直指" && op.group !== "斜指") {
    errs.push("group 非法: " + op.group);
  } else if (w2) {
    const dr = w2.r - CENTER, dc = w2.c - CENTER;
    const orth = dr === 0 || dc === 0;
    const diag = Math.abs(dr) === 1 && Math.abs(dc) === 1;
    if (op.group === "直指" && !orth) errs.push("直指开局白2 应正交相邻，实际 dr=" + dr + " dc=" + dc);
    if (op.group === "斜指" && !diag) errs.push("斜指开局白2 应斜向相邻，实际 dr=" + dr + " dc=" + dc);
  }

  /* 6. 其他字段 */
  if (typeof op.id !== "string" || !op.id) errs.push("id 缺失");
  if (!(op.tier >= 1 && op.tier <= 9)) errs.push("tier 必须在 1..9: " + op.tier);
  if (op.askAt !== 3) errs.push("askAt 应为 3（白4 提问），实际 " + op.askAt);
  if (op.turn !== 2) errs.push("turn 应为 2（玩家执白），实际 " + op.turn);

  /* 3. 与 worker _BASE_OPENINGS 交叉验证黑3 */
  const base = byBase[op.name];
  if (!base) {
    errs.push("worker _BASE_OPENINGS 中找不到同名开局「" + op.name + "」");
  } else {
    const rotThirds = [0, 1, 2, 3].map((k) => rot(base.third[0], base.third[1], k));
    const hit = rotThirds.some((p) => p[0] === b3.r && p[1] === b3.c);
    if (!hit) {
      errs.push("黑3 " + b3.r + "," + b3.c + " 与 worker base third " +
        base.third.join(",") + " 的 4 个旋转均不符: " +
        rotThirds.map((p) => p.join(",")).join(" / "));
    }
  }

  /* 4. options 合法性 */
  const occupied = {};
  (op.seq || []).forEach((m) => { occupied[m.r + "," + m.c] = 1; });
  const okSet = {};
  let okCount = 0, badCount = 0;
  (op.options || []).forEach((o) => {
    if (!inB(o.r, o.c)) { errs.push("应手越界 " + o.r + "," + o.c); return; }
    if (occupied[o.r + "," + o.c]) errs.push("应手落在已有子上 " + o.r + "," + o.c);
    if (o.ok === 1) { okCount++; okSet[o.r + "," + o.c] = 1; }
    else if (o.ok === 0) { badCount++; }
    else errs.push("option.ok 非法: " + o.ok);
    if (!o.note || !o.note.length) errs.push("应手缺 note: " + o.r + "," + o.c);
  });
  if (okCount === 0) errs.push("ok=1 应手为空");

  /* 5. 对称封闭性：找出保持棋形不变的 D4 变换，检查 ok 集合在其下封闭 */
  const d4 = d4Transforms();
  const invariance = d4.filter((t) => seqKey(applyTransform(op.seq, t.f)) === seqKey(op.seq));
  for (const t of invariance) {
    for (const k in okSet) {
      const [r, c] = k.split(",").map(Number);
      const p = t.f(r, c);
      if (!inB(p[0], p[1]) || occupied[p[0] + "," + p[1]]) continue;
      if (!okSet[p[0] + "," + p[1]]) {
        errs.push("ok=1 集合在对称变换 " + t.name + " 下不封闭：" + k + " → " + p.join(","));
      }
    }
  }
  if (invariance.length === 0) notes.push("棋形无 D4 对称不变轴，封闭性免校");
  else notes.push("对称不变变换: " + invariance.map((t) => t.name).join(","));

  results.push({ op, errs, notes, okCount, badCount });
  if (errs.length) failCount++;
}

/* id 唯一性 */
const idSeen = {};
for (const op of SET) {
  if (idSeen[op.id]) { failCount++; results.push({ op, errs: ["id 重复: " + op.id], notes: [] }); }
  idSeen[op.id] = 1;
}

/* ---- 输出表格 ---- */
process.stdout.write("开局定式题库校验：共 " + SET.length + " 式\n");
process.stdout.write("============================================================\n");
for (const r of results) {
  const status = r.errs.length ? "FAIL" : "PASS";
  if (r.errs.length) failCount = failCount;
  process.stdout.write("[" + status + "] " + r.op.name + "（" + r.op.group + " · tier" + r.op.tier +
    "） ok=" + r.okCount + " 错=" + r.badCount + "\n");
  for (const n of r.notes || []) process.stdout.write("       · " + n + "\n");
  for (const e of r.errs) process.stdout.write("       ✗ " + e + "\n");
}
process.stdout.write("============================================================\n");
const pass = results.length - failCount;
process.stdout.write("结果：PASS " + pass + " / FAIL " + failCount + "\n");

if (failCount > 0) process.exit(1);
process.stdout.write("全部校验通过（对称封闭性已按棋形不变轴核对）\n");
process.exit(0);
