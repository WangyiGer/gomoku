"use strict";
/* ================================================================
   core/consts：纯常量与棋盘工具（主线程与 AI Worker 同源注入）
   依赖：无。被 core/rules.js、ai/worker.js 及主线程各模块使用。
   注意：本文件同时注入主线程段与 Worker 段，两侧必须保持一致——
   但因为是同一份文件，天然一致，无需手动镜像。
   ================================================================ */
const SIZE = 15;
const EMPTY = 0, BLACK = 1, WHITE = 2;
const DIRS = [[0,1],[1,0],[1,1],[1,-1]];
const inBoard = (r,c) => r>=0 && r<SIZE && c>=0 && c<SIZE;
const oppOf = c => c===BLACK ? WHITE : BLACK;
const LABELS = "ABCDEFGHIJKLMNO";
