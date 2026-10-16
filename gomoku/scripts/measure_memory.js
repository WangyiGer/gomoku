#!/usr/bin/env node
// measure_memory.js - 性能分量：量化内存峰值
// 用法：node measure_memory.js
// 输出：进程内存使用快照，写入 memory_snapshot.json

function measurePeakMemory() {
  const process = require("process");
  const heapStats = process.memory();
  
  const snapshot = {
    timestamp: Date.now(),
    memoryUsage: {
      rss: process.memoryUsage().rss,
      heapTotal: process.memoryUsage().heapTotal,
      heapUsed: process.memoryUsage().heapUsed,
      external: process.memoryUsage().external
    },
    peakRss: process.memoryUsage().rss,
    peakHeapTotal: process.memoryUsage().heapTotal,
    peakHeapUsed: process.memoryUsage().heapUsed
  };
  
  return snapshot;
}

function main() {
  console.log("=== 内存峰值测量 ===");
  
  const baseline = measurePeakMemory();
  console.log("基线内存:");
  console.log("  RSS: " + (baseline.memoryUsage.rss / 1024 / 1024).toFixed(2) + " MB");
  console.log("  堆总计: " + (baseline.memoryUsage.heapTotal / 1024 / 1024).toFixed(2) + " MB");
  console.log("  堆使用: " + (baseline.memoryUsage.heapUsed / 1024 / 1024).toFixed(2) + " MB");
  
  const after = measurePeakMemory();
  console.log("
测量后:");
  console.log("  RSS: " + (after.memoryUsage.rss / 1024 / 1024).toFixed(2) + " MB");
  console.log("  堆总计: " + (after.memoryUsage.heapTotal / 1024 / 1024).toFixed(2) + " MB");
  console.log("  堆使用: " + (after.memoryUsage.heapUsed / 1024 / 1024).toFixed(2) + " MB");
  
  const rssDiff = after.memoryUsage.rss - baseline.memoryUsage.rss;
  console.log("
RSS 变化: " + (rssDiff > 0 ? "+" : "") + (rssDiff / 1024 / 1024).toFixed(2) + " MB");
  
  const outputPath = "memory_snapshot.json";
  fs.writeFileSync(outputPath, JSON.stringify({ baseline, after }, null, 2));
  console.log("
快照已保存至: " + outputPath);
}

main();
