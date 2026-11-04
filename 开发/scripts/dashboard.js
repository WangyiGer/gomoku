"use strict";
/**
 * scripts/dashboard.js — 对局数据看板：查询 gomoku_games.db 输出 Markdown 报告
 * 用法：node scripts/dashboard.js [--output report.md]
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DB = path.join(__dirname, "..", "gomoku_games.db");
const oi = process.argv.indexOf("--output");
const outputFile = (oi >= 0 ? process.argv[oi + 1] : null);

// 生成 Python 查询脚本并执行
function query(sql){
  const py = [
    "import sqlite3, json, sys",
    "conn = sqlite3.connect(sys.argv[1])",
    "conn.row_factory = sqlite3.Row",
    "cur = conn.cursor()",
    "cur.execute(sys.argv[2])",
    "rows = [dict(r) for r in cur.fetchall()]",
    "print(json.dumps(rows))",
    "conn.close()"
  ].join("\n");
  const tmp = path.join(__dirname, "_tmp_dash_q.py");
  fs.writeFileSync(tmp, py);
  try{
    const out = execFileSync("python", [tmp, DB, sql], { encoding: "utf8", timeout: 10000 });
    return JSON.parse(out.trim());
  }catch(e){
    return [];
  }finally{
    try{ fs.unlinkSync(tmp); }catch(e2){}
  }
}

const lines = [];
const p = (s) => lines.push(s);

p("# 对局数据看板");
p("");
p("> 生成时间: " + new Date().toISOString().slice(0, 19).replace("T", " "));
p("");

// 总览
const total = query("SELECT COUNT(*) as n FROM games WHERE deleted=0");
const totalN = (total[0] && total[0].n) || 0;
const resultCount = query("SELECT result, COUNT(*) as n FROM games WHERE deleted=0 GROUP BY result");

p("## 总览");
p("");
p("| 指标 | 值 |");
p("|---|---|");
p("| 总对局数 | " + totalN + " |");
for(const r of resultCount){
  p("| " + r.result + " | " + r.n + (totalN > 0 ? "（" + (r.n/totalN*100).toFixed(1) + "%）" : "") + " |");
}
p("");

// 引擎分布
const engineDist = query("SELECT COALESCE(black_ai,'未记录') as eng, COUNT(*) as n FROM games WHERE deleted=0 GROUP BY eng ORDER BY n DESC");
if(engineDist.length){
  p("## 引擎使用分布（黑方）");
  p("");
  p("| 引擎 | 局数 | 占比 |");
  p("|---|---|---|");
  for(const r of engineDist){
    p("| " + r.eng + " | " + r.n + " | " + (r.n/totalN*100).toFixed(1) + "% |");
  }
  p("");
}

// 难度推断（从引擎名映射：local→本地AI, eng/rapfi*/yixin*→离线引擎, dsp→大模型）
const diffMapping = [
  ["local", "本地 AI"],
  ["dsp", "大模型"],
  ["ultra", "终极"],
];
const engineToDiff = (eng) => {
  if(!eng || eng === "未记录") return "未知";
  if(eng === "local") return "本地 AI（easy/medium/hard）";
  if(eng === "dsp") return "大模型（dsp）";
  if(eng === "eng" || eng.startsWith("rapfi") || eng.startsWith("yixin") || eng === "figrid") return "离线引擎（eng/ultra）";
  return eng;
};
const diffDist = query("SELECT COALESCE(black_ai,'未记录') as eng, COUNT(*) as n FROM games WHERE deleted=0 GROUP BY eng ORDER BY n DESC");
if(diffDist.length){
  p("## 难度/引擎分布（推断）");
  p("");
  p("| 类别 | 局数 | 占比 |");
  p("|---|---|---|");
  for(const r of diffDist){
    p("| " + engineToDiff(r.eng) + " | " + r.n + " | " + (r.n/totalN*100).toFixed(1) + "% |");
  }
  p("");
}

// 胜率按引擎类别
const winByEng = query("SELECT COALESCE(black_ai,'未记录') as eng, COUNT(*) as total, SUM(CASE WHEN result='win' THEN 1 ELSE 0 END) as wins FROM games WHERE deleted=0 GROUP BY eng ORDER BY total DESC");
if(winByEng.length){
  p("## 各引擎胜率（黑方视角）");
  p("");
  p("| 引擎 | 局数 | 胜局 | 胜率 |");
  p("|---|---|---|---|");
  for(const r of winByEng){
    const rate = r.total > 0 ? (r.wins/r.total*100).toFixed(1) : "0.0";
    p("| " + r.eng + " | " + r.total + " | " + r.wins + " | " + rate + "% |");
  }
  p("");
}

// 最近 10 局
const recent = query("SELECT ts, COALESCE(black_ai,'-') as ba, COALESCE(white_ai,'-') as wa, result, total, COALESCE(json_extract(meta, '$.diff'), '-') as diff FROM games WHERE deleted=0 ORDER BY id DESC LIMIT 10");
if(recent.length){
  p("## 最近 10 局");
  p("");
  p("| 时间 | 黑方 | 白方 | 结果 | 手数 | 难度 |");
  p("|---|---|---|---|---|---|");
  for(const r of recent){
    const t = r.ts ? new Date(r.ts * 1000).toLocaleString("zh-CN", {month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}) : "-";
    p("| " + t + " | " + r.ba + " | " + r.wa + " | " + r.result + " | " + r.total + " | " + r.diff + " |");
  }
  p("");
}

// 禁手统计
const forbidDist = query("SELECT forbid, COUNT(*) as n FROM games WHERE deleted=0 GROUP BY forbid");
if(forbidDist.length > 1){
  p("## 禁手规则统计");
  p("");
  p("| 禁手 | 局数 |");
  p("|---|---|");
  for(const r of forbidDist){
    p("| " + (r.forbid === 1 ? "有禁手" : "无禁手") + " | " + r.n + " |");
  }
  p("");
}

const report = lines.join("\n");
if(outputFile){
  fs.writeFileSync(outputFile, report);
  process.stdout.write("看板已保存到 " + outputFile + "\n");
}
process.stdout.write(report);
