/* ================================================================
   SRS（间隔重复调度）—— 功能 2 的地基
   ------------------------------------------------------------
   为什么单独成模块：残局 / 开局定式 / 每日挑战三种教学模式共用同一套
   「答对拉长间隔、答错回到 1 天」的调度，界面各自只负责出题与判定。
   本模块是**纯逻辑 + localStorage**，不碰 DOM，可在 node 单测里直接跑。

   数据（localStorage["gomoku_srs"]，进备份白名单）：
     { [itemId]: { id, kind:"puzzle"|"opening"|"daily"|"custom",
                   tier:1..9, tags:["vcf","hard",...], label:"",
                   stage:0..7, ease:1.3..2.8, interval:天,
                   due:ms, last:ms, right:n, wrong:n } }

   调度（SM-2 简化，和设计文档 §3.2 一致）：
     答对 → stage+1；interval = stage1:1 天 / stage2:3 天 / stage3:7 天 / 之后 interval*ease；
     答错 / 看答案 → stage=0、interval=1、ease 下调；
     due = now + interval 天。
   旧数据迁移：gomoku_puzzle_wrong（旧值是 [id,...]）在首次加载时归一化为
   stage=0、due=now 的记录，旧错题不丢（旧键本身保留，残局「只看错题」继续用）。
   ================================================================ */

var SRS_KEY = "gomoku_srs";
var SRS_LEGACY_WRONG_KEY = "gomoku_puzzle_wrong";
var SRS_STAGE_MAX = 7;
var SRS_MASTER_STAGE = 3;        // stage >= 3（间隔 7 天）视为已掌握
var SRS_EASE_MIN = 1.3;
var SRS_EASE_MAX = 2.8;
var SRS_DAY_MS = 86400000;
var SRS_DEFAULT_EASE = 2.5;
var SRS_WEAK_SCORE = 60;         // 五维低于此分算弱项
var SRS_QUEUE_DEFAULT = 5;

function srsNow(){ return Date.now(); }

function srsLoad(){
  try{
    var raw = localStorage.getItem(SRS_KEY);
    var obj = raw ? JSON.parse(raw) : {};
    if(!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    return obj;
  }catch(e){ return {}; }
}
function srsSave(map){
  try{ localStorage.setItem(SRS_KEY, JSON.stringify(map || {})); }catch(e){}
}

/* 归一化：把任意旧/残缺记录补成完整结构；meta 存在时用最新元信息覆盖标签 */
function srsBlank(id, meta){
  meta = meta || {};
  return {
    id: String(id),
    kind: meta.kind || "puzzle",
    tier: (meta.tier | 0) || 0,
    tags: (meta.tags && meta.tags.length) ? meta.tags.slice(0, 8) : [],
    label: meta.label || "",
    data: meta.data || null,
    stage: 0, ease: SRS_DEFAULT_EASE, interval: 1,
    due: srsNow(), last: 0, right: 0, wrong: 0,
  };
}
function srsNormalize(raw, id, meta){
  var rec = srsBlank(id, meta);
  var k;
  if(raw && typeof raw === "object"){
    for(k in raw){
      if(!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      rec[k] = raw[k];
    }
  }
  rec.id = String(id);
  rec.kind = String(rec.kind || "puzzle");
  rec.tier = (rec.tier | 0) || 0;
  if(!Array.isArray(rec.tags)) rec.tags = [];
  rec.label = rec.label ? String(rec.label) : "";
  rec.stage = Math.max(0, Math.min(SRS_STAGE_MAX, rec.stage | 0));
  rec.ease = Math.max(SRS_EASE_MIN, Math.min(SRS_EASE_MAX, Number(rec.ease) || SRS_DEFAULT_EASE));
  rec.interval = Math.max(1, Math.round(Number(rec.interval) || 1));
  rec.due = Number(rec.due) || srsNow();
  rec.last = Number(rec.last) || 0;
  rec.right = rec.right | 0;
  rec.wrong = rec.wrong | 0;
  if(meta){
    if(meta.kind) rec.kind = String(meta.kind);
    if(meta.tier) rec.tier = meta.tier | 0;
    if(meta.label) rec.label = String(meta.label);
    if(meta.data) rec.data = meta.data;
    if(meta.tags && meta.tags.length){
      for(k = 0; k < meta.tags.length; k++){
        var t = String(meta.tags[k]);
        if(rec.tags.indexOf(t) < 0) rec.tags.push(t);
      }
      rec.tags = rec.tags.slice(0, 8);
    }
  }
  return rec;
}

function srsGet(id){
  var key = String(id);
  var map = srsLoad();
  if(!Object.prototype.hasOwnProperty.call(map, key)) return null;
  return srsNormalize(map[key], key, null);
}

function srsMastered(id){
  var rec = srsGet(id);
  return !!(rec && rec.stage >= SRS_MASTER_STAGE);
}

/* 答对后推进到第 stage 阶段时的间隔（天） */
function srsIntervalFor(stage, ease, prevInterval){
  if(stage <= 1) return 1;
  if(stage === 2) return 3;
  if(stage === 3) return 7;
  var e = Number(ease) || SRS_DEFAULT_EASE;
  var base = Math.max(7, Math.round(Number(prevInterval) || 7));
  return Math.max(7, Math.min(180, Math.round(base * e)));
}

/* 记录一次答题。correct=true 答对；false 答错 / 看答案 / 超时 */
function srsReview(id, correct, meta){
  var key = String(id);
  var map = srsLoad();
  var rec = srsNormalize(map[key], key, meta);
  var now = srsNow();
  if(correct){
    rec.stage = Math.min(SRS_STAGE_MAX, (rec.stage | 0) + 1);
    rec.interval = srsIntervalFor(rec.stage, rec.ease, rec.interval);
    rec.ease = Math.min(SRS_EASE_MAX, Math.round((rec.ease + 0.05) * 1000) / 1000);
    rec.right = (rec.right | 0) + 1;
  }else{
    rec.stage = 0;
    rec.interval = 1;
    rec.ease = Math.max(SRS_EASE_MIN, Math.round((rec.ease - 0.2) * 1000) / 1000);
    rec.wrong = (rec.wrong | 0) + 1;
  }
  rec.last = now;
  rec.due = now + rec.interval * SRS_DAY_MS;
  map[key] = rec;
  srsSave(map);
  return rec;
}

/* ---------- P2 复盘练习：把一局里的关键失误变成可重放的 SRS 卡片 ---------- */
function srsDrillKey(data){
  var s = String((data && data.n) || 0) + "|" + String((data && data.turn) || 0) + "|";
  (data && data.history ? data.history : []).forEach(function(m){
    s += m.r + "," + m.c + "," + m.color + ";";
  });
  var h = 2166136261;
  for(var i = 0; i < s.length; i++){
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/* 新建或复用一张复盘练习卡（同一局面不重复建，保留已有 SRS 进度）。
   data: { history, turn, n, diff, forbid, answer:{r,c} } */
function srsUpsertDrill(data, label, tags){
  if(!data || !Array.isArray(data.history)) return null;
  var key = "drill:" + srsDrillKey(data);
  var map = srsLoad();
  var meta = { kind: "drill", label: label || "复盘练习", tags: tags || ["复盘"], data: data };
  var rec = srsNormalize(map[key], key, meta);
  if(!map[key]){
    rec.due = srsNow();
    rec.last = 0;
  }
  map[key] = rec;
  srsSave(map);
  return rec;
}

/* 到期的复盘练习（按 due 升序） */
function srsDrills(limit){
  var due = srsDueList(0).filter(function(r){ return r.kind === "drill" && r.data; });
  if(limit > 0) return due.slice(0, limit);
  return due;
}
function srsDrillCount(){ return srsDrills(0).length; }

/* 到期队列（due 升序；limit 缺省取全部） */
function srsDueList(limit){
  var map = srsLoad();
  var now = srsNow();
  var out = [];
  for(var k in map){
    if(!Object.prototype.hasOwnProperty.call(map, k)) continue;
    var rec = srsNormalize(map[k], k, null);
    if(rec.due <= now) out.push(rec);
  }
  out.sort(function(a, b){ return (a.due - b.due) || (a.stage - b.stage); });
  if(limit > 0) return out.slice(0, limit);
  return out;
}
function srsDueCount(){ return srsDueList(0).length; }

/* 题目类到期数（「今日复习」按钮口径）：只统计能进入残局队列的题，
   避免复盘练习/开局定式等其它 kind 把题数撑大。 */
function srsPuzzleDueCount(){
  var all = srsAllPuzzles(), ids = {}, n = 0, i;
  for(i = 0; i < all.length; i++) ids[String(all[i].id)] = 1;
  var due = srsDueList(0);
  for(i = 0; i < due.length; i++){ if(ids[String(due[i].id)]) n++; }
  return n;
}

/* 旧错题（id 数组，或 {id} 对象数组）迁移到 SRS；幂等，已在表里的不重复建 */
function srsMigrateLegacy(){
  var map = srsLoad();
  var list = [];
  try{
    var raw = localStorage.getItem(SRS_LEGACY_WRONG_KEY);
    list = raw ? JSON.parse(raw) : [];
  }catch(e){ list = []; }
  if(!Array.isArray(list)) return 0;
  var added = 0;
  for(var i = 0; i < list.length; i++){
    var x = list[i];
    var id = (x && typeof x === "object") ? x.id : x;
    if(id === null || id === undefined || id === "") continue;
    var key = String(id);
    if(Object.prototype.hasOwnProperty.call(map, key)) continue;
    var rec = srsBlank(key, { kind: "puzzle" });
    rec.wrong = 1;
    rec.due = srsNow();
    map[key] = rec;
    added++;
  }
  if(added) srsSave(map);
  return added;
}

/* 题目 → 标签：残局题按杀型与难度打标，供弱项加权选题 */
function srsPuzzleTags(p){
  var tags = ["puzzle"];
  if(!p) return tags;
  if(p.kill === 1) tags.push("vcf");
  else if(p.kill === 2) tags.push("vct");
  else tags.push("make");
  var d = p.diff | 0;
  tags.push(d <= 3 ? "basic" : (d <= 6 ? "mid" : "hard"));
  return tags;
}

/* 五维 → 弱项标签（确定性映射，不含随机）
   映射口径（可落地近似，写在这里便于复核）：
     开局弱 → 开局定式；中盘弱 → vct（连续威胁的攻防转换）；
     残局弱 → vcf / vct（算杀）；防守弱 → vcf / make（必须抢先连杀，等价防守反击）；
     进攻弱 → make / vct。 */
var SRS_DIM_TAGS = {
  opening: ["opening"],
  midgame: ["vct", "mid"],
  endgame: ["vcf", "vct", "hard"],
  defense: ["vcf", "make"],
  attack: ["make", "vct"]
};
function srsWeakTags(dims){
  var out = [];
  if(!Array.isArray(dims)) return out;
  for(var i = 0; i < dims.length; i++){
    var d = dims[i];
    if(!d || d.low) continue;
    var score = Number(d.score);
    if(!(score < SRS_WEAK_SCORE)) continue;
    var tags = SRS_DIM_TAGS[d.key] || [];
    var w = (SRS_WEAK_SCORE - score) / SRS_WEAK_SCORE;
    for(var j = 0; j < tags.length; j++){
      var hit = null;
      for(var k = 0; k < out.length; k++){ if(out[k].tag === tags[j]) hit = out[k]; }
      if(hit){ if(w > hit.weight) hit.weight = w; }
      else out.push({ tag: tags[j], weight: w, dim: d.key });
    }
  }
  out.sort(function(a, b){ return b.weight - a.weight; });
  return out;
}

/* 全部可见题库（内置 + 研究室自定义），与残局视图同口径 */
function srsAllPuzzles(){
  var all = [];
  if(typeof PUZZLE_ALL !== "undefined" && PUZZLE_ALL) all = all.concat(PUZZLE_ALL);
  if(typeof _loadCustomPuzzles === "function"){
    try{ all = all.concat(_loadCustomPuzzles()); }catch(e){}
  }
  return all;
}

/* 自适应队列：到期错题 → 弱项推荐 → 未做过的新题（难度升序）
   返回 { items:[{id,source:"due"|"weak"|"new"}], due, weak, fresh } */
function srsAdaptiveQueue(limit, dims){
  var cap = (limit > 0) ? limit : SRS_QUEUE_DEFAULT;
  var all = srsAllPuzzles();
  var byId = {};
  for(var i = 0; i < all.length; i++) byId[String(all[i].id)] = all[i];
  var picked = {}, out = [];
  function push(p, source){
    if(!p) return;
    var key = String(p.id);
    if(picked[key]) return;
    picked[key] = 1;
    out.push({ id: key, source: source });
  }
  var due = srsDueList();
  for(var a = 0; a < due.length && out.length < cap; a++){
    if(byId[due[a].id]) push(byId[due[a].id], "due");
  }
  var dueN = out.length;
  var weak = srsWeakTags(dims);
  for(var b = 0; b < weak.length && out.length < cap; b++){
    for(var c = 0; c < all.length && out.length < cap; c++){
      var p = all[c];
      if(picked[String(p.id)]) continue;
      if(srsPuzzleTags(p).indexOf(weak[b].tag) < 0) continue;
      push(p, "weak");
    }
  }
  var weakN = out.length - dueN;
  var fresh = [];
  for(var d = 0; d < all.length; d++){
    if(!picked[String(all[d].id)] && !srsGet(all[d].id)) fresh.push(all[d]);
  }
  fresh.sort(function(x, y){ return (x.diff | 0) - (y.diff | 0); });
  for(var e = 0; e < fresh.length && out.length < cap; e++) push(fresh[e], "new");
  for(var f = 0; f < all.length && out.length < cap; f++) push(all[f], "new");
  return { items: out, due: dueN, weak: weakN, fresh: out.length - dueN - weakN };
}

/* 题目标题（用于队列提示；找不到时退回 id） */

/* 概览：到期数 / 总记录数 / 已掌握数 */
function srsSummary(){
  var map = srsLoad();
  var due = 0, total = 0, mastered = 0, now = srsNow();
  for(var k in map){
    if(!Object.prototype.hasOwnProperty.call(map, k)) continue;
    var rec = srsNormalize(map[k], k, null);
    total++;
    if(rec.due <= now) due++;
    if(rec.stage >= SRS_MASTER_STAGE) mastered++;
  }
  return { due: due, total: total, mastered: mastered };
}

/* 模块加载即迁移旧错题（幂等、静默；check_docs 的 vm 沙箱没有 localStorage 时跳过） */
(function(){
  try{ if(typeof localStorage !== "undefined") srsMigrateLegacy(); }catch(e){}
})();
