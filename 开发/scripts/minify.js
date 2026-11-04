/* build.py 的压缩步：node scripts/minify.js <index.html> [out.html]
   用 terser 压缩 Worker 段与主线程段两个 <script>，并压缩 <style> 与 HTML 空白。
   产出 index.min.html（部署用），不覆盖开发版 index.html。
   产物尾部写入 `<!-- min-build src-sha256=XXXX -->` 构建戳，供 build.py / make_dist.py
   判断它是否落后于 index.html（历史事故：压缩版落后一天并整体缺一个功能模块）。
   需先 npm i -D terser；未安装时 build.py 会提示跳过并告警。 */
"use strict";
const fs = require("fs");
const crypto = require("crypto");

(async () => {
  const input = process.argv[2];
  const output = process.argv[3] || input + ".min";
  const raw = fs.readFileSync(input, "utf8");
  let html = raw;
  // 构建戳：记录压缩所依据的 index.html 内容哈希。build.py / make_dist.py 用它
  // 判断 index.min.html 是否落后（历史事故：压缩版落后一天且整体缺一个功能模块）。
  const srcHash = crypto.createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 16);

  let minify;
  try { ({ minify } = require("terser")); }
  catch (e) { console.error("terser 未安装，先执行: npm i -D terser"); process.exit(1); }

  // Worker 段
  const wm = html.match(/<script type="text\/worker"[^>]*>([\s\S]*?)<\/script>/);
  if (wm) {
    const out = await minify(wm[1], { compress: true, mangle: true });
    if (out.error) { console.error("worker minify error:", out.error); process.exit(1); }
    html = html.replace(wm[0], wm[0].replace(wm[1], out.code));
  }

  // 主线程段（只压缩，不 mangle 顶层全局——主线程函数供事件/调试引用，保守起见关 mangle）
  const mm = html.match(/<script>([\s\S]*?)<\/script>/);
  if (mm) {
    const out = await minify(mm[1], { compress: true, mangle: false, toplevel: false });
    if (out.error) { console.error("main minify error:", out.error); process.exit(1); }
    html = html.replace(mm[0], mm[0].replace(mm[1], out.code));
  }

  // CSS：压缩连续空白（保留 content 字符串内语义的风险极低，本项目无依赖空白 content）
  const cssm = html.match(/<style>([\s\S]*?)<\/style>/);
  if (cssm) html = html.replace(cssm[0], cssm[0].replace(cssm[1], cssm[1].replace(/\s*\n\s*/g, " ").replace(/ {2,}/g, " ")));

  // HTML 层：标签间空白压缩（无可感知内容依赖缩进）
  html = html.replace(/>\s+</g, "><");

  fs.writeFileSync(output, html + "\n<!-- min-build src-sha256=" + srcHash + " -->\n", "utf8");
  console.log(output + " -> " + html.length + " bytes (was " + fs.statSync(input).size + "), src-sha256=" + srcHash);
})();
