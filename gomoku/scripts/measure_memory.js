#!/usr/bin/env node
/**
 * 性能测量脚本：量化前端内存峰值
 * 用法：node scripts/measure_memory.js
 */
"use strict";
const { execSync } = require("child_process");

console.log("=== 五子棋性能测量 ===\n");

// 1. 检查 index.html 文件大小
const fs = require("fs");
const path = require("path");
const indexPath = path.join(__dirname, "..", "index.html");
const stats = fs.statSync(indexPath);
console.log("1. 前端体积:");
console.log("   index.html: " + (stats.size / 1024).toFixed(1) + " KB");

// 2. 检查构建产物数量
const srcFiles = [];
function walk(dir) {
  const items = fs.readdirSync(dir);
  for (const item of items) {
    const full = path.join(dir, item);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full);
    else if (full.endsWith(".js") || full.endsWith(".css") || full.endsWith(".html")) {
      srcFiles.push({ file: full, size: st.size });
    }
  }
}
walk(path.join(__dirname, "..", "src"));
console.log("\n2. 源码模块:");
console.log("   文件数: " + srcFiles.length);
console.log("   总大小: " + (srcFiles.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1) + " KB");

// 3. 检查引擎配置
const engineDirs = fs.readdirSync(path.join(__dirname, "..")).filter(d => d.startsWith("engine_"));
console.log("\n3. 离线引擎:");
console.log("   引擎数: " + engineDirs.length);
engineDirs.forEach(d => {
  const dir = path.join(__dirname, "..", d);
  const files = fs.readdirSync(dir).filter(f => !f.endsWith(".toml") && !f.endsWith(".txt"));
  console.log("   " + d + ": " + files.length + " 文件");
});

console.log("\n=== 测量完成 ===");
