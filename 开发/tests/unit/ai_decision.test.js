"use strict";
/**
 * ai_decision.test.js — AI 决策单测（worker.js 本地算法）
 * 覆盖：threatOf 棋型计数、killerMove 成五/堵五优先、
 *       aiMove 活四必胜、VCF 杀棋、禁手不下禁点。
 * 用法：node --test tests/unit/ai_decision.test.js
 */
const test = require("node:test");
const assert = require("node:assert");
const { loadEnv, emptyBoard } = require("../helper");

/* worker.js 依赖 consts + rules（由 build.py 同源注入主线程/Worker，单测需手动拼上） */
const env = loadEnv(["core/consts.js", "core/rules.js", "ai/worker.js"]);
const { threatOf, killerMove, aiMove, isForbidden } = env;
const BLACK = 1, WHITE = 2, EMPTY = 0;

/* 以 [r,c] 列表按颜色放子 */
function boardWith(cells, color){
  const b = emptyBoard();
  for(const [r, c] of cells) b[r][c] = color;
  return b;
}
/* 落子并威胁扫描（threatOf 把 r,c 计入自身，需先落子再调） */
function threatAt(b, r, c, color){
  b[r][c] = color;
  const t = threatOf(b, r, c, color);
  b[r][c] = EMPTY;
  return t;
}

/* ---------- threatOf 棋型计数 ---------- */
test("threatOf：五连", () => {
  const b = boardWith([[7,5],[7,6],[7,7],[7,8]], BLACK);
  const t = threatAt(b, 7, 9, BLACK);   // 补 (7,9) 成五连
  assert.ok(t.five >= 1, "五连应计 five，实际 " + JSON.stringify(t));
});

test("threatOf：活四", () => {
  const b = boardWith([[7,6],[7,7],[7,8]], BLACK);
  const t = threatAt(b, 7, 9, BLACK);   // _1111_ 活四
  assert.strictEqual(t.fourOpen, 1, "应计 1 个活四，实际 " + JSON.stringify(t));
});

test("threatOf：冲四（一端被堵）", () => {
  const b = boardWith([[7,6],[7,7],[7,8]], BLACK);
  b[7][5] = WHITE;                     // 堵住左端
  const t = threatAt(b, 7, 9, BLACK);  // 1111 左堵右空 → 冲四
  assert.strictEqual(t.fourRush, 1, "应计 1 个冲四，实际 " + JSON.stringify(t));
});

test("threatOf：活三", () => {
  const b = boardWith([[7,6],[7,7]], BLACK);
  const t = threatAt(b, 7, 8, BLACK);  // _111_ 活三
  assert.strictEqual(t.threeLive, 1, "应计 1 个活三，实际 " + JSON.stringify(t));
});

/* ---------- killerMove：成五 / 堵五优先 ---------- */
test("killerMove：己方一手成五优先返回", () => {
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], BLACK);   // 活四
  const k = killerMove(b, BLACK);
  assert.ok(k && k.type === "win", "应返回 win 成五点，实际 " + JSON.stringify(k));
  assert.ok(k.move[0] === 7 && (k.move[1] === 5 || k.move[1] === 10), "成五点应在端点，实际 " + k.move);
});

test("killerMove：对方唯一成五点被堵", () => {
  // 白横向四连 (7,6)(7,7)(7,8)(7,9)，(7,5) 被黑占 → 白唯一成五点 (7,10)
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], WHITE);
  b[7][5] = BLACK;
  const k = killerMove(b, BLACK);
  assert.ok(k && k.type === "block", "应返回 block 堵点，实际 " + JSON.stringify(k));
  assert.ok(k.move[0] === 7 && k.move[1] === 10, "应堵唯一成五点 (7,10)，实际 " + k.move);
});

/* ---------- aiMove：活四必胜 ---------- */
test("aiMove：黑活四一轮成五", () => {
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], BLACK);
  const m = aiMove(b, BLACK, "hard", [], 0);
  assert.ok(m, "应返回落点");
  assert.ok(m.r === 7 && (m.c === 5 || m.c === 10), "应补两端成五，实际 " + m.r + "," + m.c);
});

test("aiMove：堵对方活四", () => {
  // 白活四 (7,6)(7,7)(7,8)(7,9)，黑须堵 (7,5) 或 (7,10)
  const b = boardWith([[7,6],[7,7],[7,8],[7,9]], WHITE);
  const m = aiMove(b, BLACK, "hard", [], 0);
  assert.ok(m, "应返回堵点");
  assert.ok(m.r === 7 && (m.c === 5 || m.c === 10), "应堵活四端点，实际 " + m.r + "," + m.c);
});

/* ---------- aiMove：VCF 杀棋（连续冲四强制胜） ---------- */
test("aiMove：VCF 局面先手冲四缺口", () => {
  // 黑两路三连各自带缺口：横 (6,7)(6,8)(6,9) 缺 (6,6)；纵 (7,6)(8,6)(9,6) 缺 (10,6)
  // 黑下任缺成冲四，白必堵；两步 VCF 后成五。aiMove 应返回其中一路缺口。
  const b = boardWith([[6,7],[6,8],[6,9],[7,6],[8,6],[9,6]], BLACK);
  const m = aiMove(b, BLACK, "hard", [], 0);
  assert.ok(m, "应返回杀棋点");
  const ok1 = m.r === 6 && m.c === 6;
  const ok2 = m.r === 10 && m.c === 6;
  assert.ok(ok1 || ok2, "应返回杀棋点 (6,6) 或 (10,6)，实际 " + m.r + "," + m.c);
  // 落点确为黑强杀棋型（双活四 / 活四 / 冲四，白无法一手防完）
  const t = threatAt(b, m.r, m.c, BLACK);
  assert.ok(t.fourOpen >= 1 || t.fourRush >= 1, "落点应形成活四或冲四，实际 " + JSON.stringify(t));
});

/* ---------- aiMove：禁手下黑棋不落禁手点 ---------- */
test("aiMove：禁手下黑棋 33 禁点被排除", () => {
  // 黑 (5,7)(6,7) 与 (7,5)(7,6)：落 (7,7) 同时形成两个活三 = 三三禁手
  const b = boardWith([[5,7],[6,7],[7,5],[7,6]], BLACK);
  assert.ok(isForbidden(b, 7, 7), "前提：该点确为三三禁手");
  const m = aiMove(b, BLACK, "hard", [], 1);   // forbid=1
  assert.ok(m, "应返回落点");
  assert.ok(!(m.r === 7 && m.c === 7), "禁手点 (7,7) 不应被下，实际 " + m.r + "," + m.c);
});

/* ---------- threatOf：跳/断棋形威胁（历史盲点回归） ----------
   threatOf 历史只数"过该点的连续段"，漏判跳冲四(XX.XX / X.XXX，缺口可成五)
   与跳活三(010110 / 011010)。修复后须与 lineScore 的 PATTERNS 对齐：
   缺口可成五 ⇒ 冲四(fourRush)；跳活三 ⇒ threeLive。
   影响：_wrVcfMoves / _wrVctMoves / _wrScanThreats / killerMove 全依赖 threatOf。 */
test("threatOf：跳冲四 XX.XX（缺口可成五）", () => {
  // 黑 (7,6)(7,7)(7,9) 后落 (7,10) ⇒ 形 XX.XX，补 (7,8) 成五 ⇒ 冲四
  const b = boardWith([[7,6],[7,7],[7,9]], BLACK);
  const t = threatAt(b, 7, 10, BLACK);
  assert.ok(t.fourRush >= 1, "跳冲四 XX.XX 应计 fourRush，实际 " + JSON.stringify(t));
});
test("threatOf：跳冲四 X.XXX（10111）", () => {
  // 黑 (7,8)(7,9)(7,10) 后落 (7,6) ⇒ 形 X.XXX，补 (7,7) 成五 ⇒ 冲四
  const b = boardWith([[7,8],[7,9],[7,10]], BLACK);
  const t = threatAt(b, 7, 6, BLACK);
  assert.ok(t.fourRush >= 1, "跳冲四 X.XXX 应计 fourRush，实际 " + JSON.stringify(t));
});
test("threatOf：跳活三 011010", () => {
  // 黑 (7,6)(7,7) 后落 (7,9) ⇒ 0XX0X0 = 011010 跳活三（可延展成活四）
  const b = boardWith([[7,6],[7,7]], BLACK);
  const t = threatAt(b, 7, 9, BLACK);
  assert.ok(t.threeLive >= 1, "跳活三 011010 应计 threeLive，实际 " + JSON.stringify(t));
});
test("threatOf：跳活三 010110", () => {
  // 黑 (7,10)(7,11) 后落 (7,8) ⇒ 0X0XX0 = 010110 跳活三
  const b = boardWith([[7,10],[7,11]], BLACK);
  const t = threatAt(b, 7, 8, BLACK);
  assert.ok(t.threeLive >= 1, "跳活三 010110 应计 threeLive，实际 " + JSON.stringify(t));
});
test("threatOf：连续形不回归（活四/冲四仍正确）", () => {
  const b = boardWith([[7,6],[7,7],[7,8]], BLACK);
  assert.strictEqual(threatAt(b, 7, 9, BLACK).fourOpen, 1, "连续活四仍应计 fourOpen=1");
  const b2 = boardWith([[7,6],[7,7],[7,8]], BLACK); b2[7][5] = WHITE;
  assert.strictEqual(threatAt(b2, 7, 9, BLACK).fourRush, 1, "连续冲四仍应计 fourRush=1");
});
