"use strict";   /* 全局严格模式（原 ai_worker_client.js 空壳的职责） */
/* ================================================================
   core/constants：UI 侧基础工具。
   纯常量与棋盘工具（SIZE/EMPTY/BLACK/WHITE/DIRS/inBoard/oppOf/LABELS）
   已抽到 core/consts.js（主线程与 Worker 共用，见 build.py 注入顺序）。
   ================================================================ */
const $ = id => document.getElementById(id);
const colorName = c => c===BLACK ? "黑方" : "白方";
