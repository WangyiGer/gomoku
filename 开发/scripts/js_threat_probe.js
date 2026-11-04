// 离线对拍探针：在与前端同源的 consts.js + rules.js 上计算 threatOf，
// 供 scripts/native_vs_js_check.py 校验 Python 移植是否 100% 一致。
// 用法：node js_threat_probe.js <cases.json> <out.json>
// cases.json = { cases:[ { board:15x15(0/1/2), probes:[{r,c,color}] } ] }
//   探针会临时把 (r,c) 置为 color 再调用 threatOf（与 Python 侧口径一致）。
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const root = path.join(__dirname, '..');
const ctx = { console: console, Math: Math, Date: Date, JSON: JSON };
vm.createContext(ctx);
for (const f of ['src/core/consts.js', 'src/core/rules.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
}
vm.runInContext('globalThis.__threatOf = function(b,r,c,color){ return threatOf(b,r,c,color); };', ctx);

const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = [];
for (const cs of data.cases) {
  const b = cs.board;
  for (const p of cs.probes) {
    b[p.r][p.c] = p.color;
    const t = ctx.__threatOf(b, p.r, p.c, p.color);
    b[p.r][p.c] = 0;
    out.push([t.five, t.fourOpen, t.fourRush, t.threeLive, t.threeSleep, t.twoLive]);
  }
}
fs.writeFileSync(process.argv[3], JSON.stringify(out));
process.stderr.write('probed=' + out.length + '\n');
