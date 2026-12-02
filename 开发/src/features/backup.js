/* ================================================================
   成长数据备份 / 恢复（换机、清缓存不丢战绩）
   - 导出：把本地成长相关 localStorage 打包成一个 JSON 文件下载
   - 导入：校验为本产品备份后按键合并——对局/错题等数组去重合并，
           进度/统计/擂台等对象以本机已有值优先浅合并，主题等标量仅在本机为空时采用
   - 纯前端、离线、不联网；不备份合规同意状态（换机需重新同意隐私协议）
   - 入口按钮在设置面板「成长数据备份」，事件在 document 上委托（面板为动态注入）
   ================================================================ */

/* 纳入备份的本地键白名单（对局也是成就/段位/胜率的数据来源，故一并备份） */
var GROWTH_KEYS = [
  "gomoku_games",            // 人机 / 双人对局记录
  "gomoku_tournament",       // 擂台赛进度
  "gomoku_puzzle_progress",  // 残局闯关进度
  "gomoku_puzzle_wrong",     // 残局错题本
  "gomoku_puzzle_stats",     // 残局连续答题统计
  "gomoku_custom_puzzles",   // 研究室保存的自定义残局题
  "gomoku_srs",              // SRS 间隔复习记录（残局 / 开局 / 每日共用）
  "gomoku_board_theme",      // 棋盘主题偏好
  "gomoku_guide_seen"        // 新手引导是否已看
];
var BACKUP_MAGIC = "gomoku-growth-backup";
var BACKUP_VERSION = 1;
var GROWTH_GAMES_KEEP = 100;  // 与 saveGameRecord 的本地存档上限保持一致

function _gbRead(key){ try{ return localStorage.getItem(key); }catch(e){ return null; } }
function _gbWrite(key, val){ try{ localStorage.setItem(key, val); }catch(e){} }
function _gbParse(raw, fallback){
  try{ var v = JSON.parse(raw); return (v === null || v === undefined) ? fallback : v; }
  catch(e){ return fallback; }
}
function _gbIsEmpty(raw){
  return raw === null || raw === undefined || raw === "" || raw === "[]" || raw === "{}";
}
function _gbPad2(n){ n = String(n); return n.length < 2 ? "0" + n : n; }

/* 导出：打包非空成长键为单个 JSON 并触发下载 */
function exportGrowthBackup(){
  try{
    var data = {};
    var nonEmpty = 0;
    for(var i = 0; i < GROWTH_KEYS.length; i++){
      var k = GROWTH_KEYS[i];
      var raw = _gbRead(k);
      if(!_gbIsEmpty(raw)){ data[k] = raw; nonEmpty++; }
    }
    if(!nonEmpty){
      if(typeof toast === "function") toast("暂无成长数据可备份，先下几局或做几道残局吧");
      return;
    }
    var payload = {
      magic: BACKUP_MAGIC, version: BACKUP_VERSION, app: "gomoku",
      exportedAt: new Date().toISOString(), data: data
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var d = new Date();
    var name = "gomoku-backup-" + d.getFullYear() + _gbPad2(d.getMonth() + 1) + _gbPad2(d.getDate()) + ".json";
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 3000);
    if(typeof toast === "function") toast("成长备份已导出（对局 / 残局 / 擂台 / 主题）");
  }catch(e){
    if(typeof toast === "function") toast("导出失败：" + (e.message || e));
  }
}

/* 通用数组合并去重：keyFn 给出元素唯一键，保留首次出现顺序（本机在前） */
function _gbMergeArray(oldArr, impArr, keyFn){
  var seen = {};
  var out = [];
  var pushUniq = function(arr){
    for(var i = 0; i < arr.length; i++){
      var key = keyFn(arr[i]);
      if(!Object.prototype.hasOwnProperty.call(seen, key)){ seen[key] = 1; out.push(arr[i]); }
    }
  };
  pushUniq(oldArr);
  pushUniq(impArr);
  return out;
}

/* 对局唯一键：优先 id，其次 ts，最后落子序列内容指纹 */
function _gbGameKey(g){
  if(g && g.id) return "id:" + g.id;
  if(g && g.ts) return "ts:" + g.ts;
  return "mv:" + JSON.stringify((g && g.moves) || []);
}

/* 错题唯一键：元素可能是字符串 id 或对象 */
function _gbWrongKey(x){
  if(x && typeof x === "object") return "w:" + (x.id !== undefined ? String(x.id) : JSON.stringify(x));
  return "w:" + String(x);
}

/* 普通对象浅合并：本机已有键优先，导入值只补缺失键（不回退本机较新进度） */
function _gbMergeObj(oldObj, impObj){
  var out = {};
  var k;
  for(k in impObj){ if(Object.prototype.hasOwnProperty.call(impObj, k)) out[k] = impObj[k]; }
  for(k in oldObj){ if(Object.prototype.hasOwnProperty.call(oldObj, k)) out[k] = oldObj[k]; }
  return out;
}

/* SRS 记录合并：逐题比较 last（最近复习时间），较新的一份胜出；只补本机缺的题。
   不能整对象浅合并——那样换了机器会把已推进的 stage 覆盖回旧值。 */
function _gbMergeSrs(oldObj, impObj){
  var out = {};
  var k;
  for(k in impObj){ if(Object.prototype.hasOwnProperty.call(impObj, k)) out[k] = impObj[k]; }
  for(k in oldObj){
    if(!Object.prototype.hasOwnProperty.call(oldObj, k)) continue;
    var a = out[k], b = oldObj[k];
    var la = (a && Number(a.last)) || 0, lb = (b && Number(b.last)) || 0;
    out[k] = (lb >= la) ? b : a;
  }
  return out;
}

/* 按白名单把备份 data 合并进 localStorage，返回新增数量汇报 */
function _gbApplyBackup(data){
  var report = { games: 0, wrong: 0 };
  for(var i = 0; i < GROWTH_KEYS.length; i++){
    var k = GROWTH_KEYS[i];
    if(!Object.prototype.hasOwnProperty.call(data, k)) continue;   // 只接受白名单键
    var impVal = _gbParse(data[k], null);
    var oldVal = _gbParse(_gbRead(k), null);

    if(k === "gomoku_games" && Array.isArray(impVal)){
      var oldGames = Array.isArray(oldVal) ? oldVal : [];
      var mergedGames = _gbMergeArray(oldGames, impVal, _gbGameKey);
      report.games = Math.max(0, mergedGames.length - oldGames.length);
      if(mergedGames.length > GROWTH_GAMES_KEEP) mergedGames = mergedGames.slice(-GROWTH_GAMES_KEEP);
      _gbWrite(k, JSON.stringify(mergedGames));
    } else if(k === "gomoku_puzzle_wrong" && Array.isArray(impVal)){
      var oldWrong = Array.isArray(oldVal) ? oldVal : [];
      var mergedWrong = _gbMergeArray(oldWrong, impVal, _gbWrongKey);
      report.wrong = Math.max(0, mergedWrong.length - oldWrong.length);
      _gbWrite(k, JSON.stringify(mergedWrong));
    } else if(k === "gomoku_srs" && impVal && typeof impVal === "object" && !Array.isArray(impVal)){
      var baseSrs = (oldVal && typeof oldVal === "object" && !Array.isArray(oldVal)) ? oldVal : {};
      _gbWrite(k, JSON.stringify(_gbMergeSrs(baseSrs, impVal)));
    } else if(impVal && typeof impVal === "object" && !Array.isArray(impVal)){
      var base = (oldVal && typeof oldVal === "object" && !Array.isArray(oldVal)) ? oldVal : {};
      _gbWrite(k, JSON.stringify(_gbMergeObj(base, impVal)));
    } else {
      /* 标量（主题、引导标记）：仅当本机为空时采用导入值，不覆盖本机当前选择 */
      if(_gbIsEmpty(_gbRead(k))) _gbWrite(k, String(impVal));
    }
  }
  return report;
}

/* 导入：读取用户选择的备份文件 → 校验 magic → 合并 → 刷新界面 */
function importGrowthBackup(file){
  if(!file) return;
  var reader = new FileReader();
  reader.onload = function(){
    var p;
    try{ p = JSON.parse(reader.result); }
    catch(e){ if(typeof toast === "function") toast("导入失败：备份文件已损坏或不是 JSON"); return; }
    if(!p || p.magic !== BACKUP_MAGIC || !p.data || typeof p.data !== "object"){
      if(typeof toast === "function") toast("文件不是有效的五子棋成长备份");
      return;
    }
    try{
      var r = _gbApplyBackup(p.data);
      if(typeof toast === "function"){
        toast("备份已导入：新增对局 " + r.games + " 局、错题 " + r.wrong + " 道");
      }
      if(typeof updateThemeLocks === "function") updateThemeLocks();
    }catch(e){
      if(typeof toast === "function") toast("导入失败：" + (e.message || e));
    }
  };
  reader.onerror = function(){ if(typeof toast === "function") toast("读取备份文件失败"); };
  reader.readAsText(file);
}

/* 事件委托：设置面板是动态注入的，直接在 document 上绑定一次即可 */
(function(){
  function bindBackup(){
    document.addEventListener("click", function(e){
      if(!e.target || !e.target.closest) return;
      if(e.target.closest("#btnExportBackup")){ exportGrowthBackup(); return; }
      if(e.target.closest("#btnImportBackup")){
        var fi = document.getElementById("backupFileInput");
        if(fi) fi.click();
      }
    });
    document.addEventListener("change", function(e){
      if(e.target && e.target.id === "backupFileInput"){
        if(e.target.files && e.target.files[0]) importGrowthBackup(e.target.files[0]);
        e.target.value = "";   // 复位，允许再次选择同一个文件
      }
    });
  }
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindBackup);
  else bindBackup();
})();
