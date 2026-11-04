"use strict";   /* 全局严格模式（原 ai_worker_client.js 空壳的职责） */
/* ================================================================
   core/constants：UI 侧基础工具。
   纯常量与棋盘工具（SIZE/EMPTY/BLACK/WHITE/DIRS/inBoard/oppOf/LABELS）
   已抽到 core/consts.js（主线程与 Worker 共用，见 build.py 注入顺序）。
   ================================================================ */
const $ = id => document.getElementById(id);
const colorName = c => c===BLACK ? "黑方" : "白方";

/* Canvas 不识别 CSS 变量，UI 层通用绘制色集中于此，与 styles.css :root 设计令牌对齐。
   注意：BOARD_THEMES 各主题的 accent 是主题专属色、puzzle 难度分级为刻意多色，均不在此列。 */
const UIC = {
  gold: "#e8c584", goldDeep: "#97702f",
  red: "#e0685a", green: "#7cc79a", cyan: "#6fd6e8",
};
