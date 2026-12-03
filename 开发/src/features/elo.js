/* ================================================================
   P2f · 等级分（Elo）与自适应对手
   ------------------------------------------------------------
   1) 玩家 Elo：复用 progress.js 的 computeSkill（逐局 Elo 更新 + 走子质量微调），
      这里只补充不确定度（RD）、执黑/执白战绩与「是否已定级」；
   2) 自适应对手：按玩家 Elo 选择预期胜率最接近 50% 的档位，
      带滞回区间，避免赢一局就跳档、输一局就降档；
   3) 引擎评级榜：读取代理 GET /elo（data/elo.json），只展示离线脚本产出的结果。
   ------------------------------------------------------------
   设计约束：
   · 默认不把 dsp（大模型）纳入自动调度——网络/费用/非确定性会污染评级；
   · 自适应只是「开局前选档」，不改变四档本身的搜索参数；
   · 玩家仍可随时手动点档位，手动选择会关闭自适应（选项显式可见）。
   ================================================================ */
var ELO_ADAPTIVE_KEY = "gomoku_adaptive";
var ELO_RD_SCALE = 350;        // RD 近似：350 / sqrt(n+1)
var ELO_RD_MIN = 35;
var ADAPT_MARGIN = 120;        // 当前档与最近档差距在 120 Elo 内才考虑保持
var ADAPT_KEEP_LO = 0.32;      // 但当前档预期胜率必须落在 32%–68%，否则说明明显不匹配
var ADAPT_KEEP_HI = 0.68;
var ADAPT_CANDIDATES = [
  { diff: "easy",  elo: 800 },
  { diff: "hard",  elo: 1400 },
  { diff: "ultra", elo: 2600 }
];

/* 玩家等级分摘要：elo 为纯 Elo 更新值，rating 为含走子质量微调的展示分 */
function eloPlayerSummary(games){
  games = Array.isArray(games) ? games : [];
  var skill = computeSkill(games);
  var byColor = { "1": { n: 0, w: 0 }, "2": { n: 0, w: 0 } };
  for(var i = 0; i < games.length; i++){
    var g = games[i] || {};
    var pc = g.playerColor === 2 ? 2 : 1;
    var b = byColor[String(pc)];
    b.n++;
    if(g.result === "win") b.w++;
  }
  var rd = Math.round(Math.max(ELO_RD_MIN, ELO_RD_SCALE / Math.sqrt(games.length + 1)));
  return {
    elo: skill.elo,
    rating: skill.rating,
    rd: rd,
    n: games.length,
    provisional: games.length < PROVISIONAL_GAMES,
    byColor: byColor,
    rank: skill.rank
  };
}

/* 自适应选档：returns { difficulty, expected, playerElo, rd, provisional, reason } */
function adaptivePick(games, opts){
  opts = opts || {};
  var list = ADAPT_CANDIDATES.slice();
  if(opts.allowDsp) list.push({ diff: "dsp", elo: 2000 });
  var s = eloPlayerSummary(games);
  var pc = opts.playerColor === 2 ? 2 : 1;
  var edge = opts.forbid ? FIRST_HAND_EDGE_FORBID : FIRST_HAND_EDGE_FREE;
  /* 对手等效 Elo 与 progress._oppElo 同口径：玩家执黑时对手等效降 edge */
  function oppEff(c){ return c.elo + (pc === 1 ? -edge : edge); }
  function expected(c){ return 1 / (1 + Math.pow(10, (oppEff(c) - s.elo) / 400)); }
  var targetBase = s.elo + (pc === 1 ? edge : -edge);
  var best = null;
  for(var i = 0; i < list.length; i++){
    var d = Math.abs(list[i].elo - targetBase);
    if(!best || d < best.d) best = { c: list[i], d: d };
  }
  /* 滞回：当前档离目标不超过「最近档 + 120 Elo」，且对当前档的预期胜率仍在
     32%–68% 内，才保持；否则即使差距不大也要换成更匹配的档位。 */
  if(opts.current){
    for(var j = 0; j < list.length; j++){
      if(list[j].diff !== opts.current) continue;
      var curD = Math.abs(list[j].elo - targetBase);
      var curE = expected(list[j]);
      if(curD <= best.d + ADAPT_MARGIN && curE >= ADAPT_KEEP_LO && curE <= ADAPT_KEEP_HI){
        best = { c: list[j], d: curD };
      }
      break;
    }
  }
  var exp = expected(best.c);
  var label = (typeof DIFF_CFG !== "undefined" && DIFF_CFG[best.c.diff]) ? DIFF_CFG[best.c.diff].label : best.c.diff;
  var reason;
  var gapNote = (exp < 0.35 || exp > 0.65) ? "；档位跨度较大，已选最接近五五开的一档" : "";
  if(s.provisional){
    reason = "对局样本不足，先按「" + label + "」匹配；再下几局后评级会更准。";
  }else{
    reason = "你的 Elo 约 " + s.elo + "，选择「" + label + "」预计胜率 " +
             Math.round(exp * 100) + "%（目标约 50%" + gapNote + "）。";
  }
  return { difficulty: best.c.diff, expected: exp, playerElo: s.elo, rd: s.rd,
           provisional: s.provisional, reason: reason, allowDsp: !!opts.allowDsp };
}

function eloAdaptiveOn(){
  try{ return localStorage.getItem(ELO_ADAPTIVE_KEY) === "1"; }
  catch(e){ return false; }
}

function eloSetAdaptive(on){
  try{ localStorage.setItem(ELO_ADAPTIVE_KEY, on ? "1" : "0"); }catch(e){}
  eloSyncAdaptiveUI();
}

/* 同步开关高亮与提示文案（设置/对局页共用） */
function eloSyncAdaptiveUI(){
  var box = (typeof $ === "function") ? $("adaptiveSeg") : null;
  var on = eloAdaptiveOn();
  if(box){
    var items = box.querySelectorAll(".seg-item");
    for(var i = 0; i < items.length; i++){
      var isOn = items[i].dataset.adaptive === "1";
      items[i].classList.toggle("active", isOn === on);
      items[i].setAttribute("aria-pressed", isOn === on ? "true" : "false");
    }
  }
  var hint = (typeof $ === "function") ? $("adaptiveHint") : null;
  if(!hint) return;
  if(!on){
    hint.textContent = "关闭时按你手动选择的档位开局。";
    return;
  }
  var games = (typeof _loadLocalGames === "function") ? _loadLocalGames() : [];
  var pick = adaptivePick(games, {
    playerColor: (typeof Game !== "undefined" && Game.playerColor === 2) ? 2 : 1,
    forbid: (typeof Game !== "undefined" && Game.forbid),
    current: (typeof Game !== "undefined") ? Game.difficulty : "easy"
  });
  hint.textContent = pick.reason;
}

/* 开局前应用：开启时改写 Game.difficulty，返回选择说明；关闭返回 null */
function eloApplyAdaptive(){
  if(!eloAdaptiveOn()) return null;
  /* 双人模式不需要匹配 AI 难度，避免把「你的 Elo」提示带进 PVP */
  if(typeof Game !== "undefined" && Game.mode && Game.mode !== "ai") return null;
  var games = (typeof _loadLocalGames === "function") ? _loadLocalGames() : [];
  var pick = adaptivePick(games, {
    playerColor: (typeof Game !== "undefined" && Game.playerColor === 2) ? 2 : 1,
    forbid: (typeof Game !== "undefined" && Game.forbid),
    current: (typeof Game !== "undefined") ? Game.difficulty : "easy"
  });
  if(typeof Game !== "undefined") Game.difficulty = pick.difficulty;
  if(typeof updateDiffSeg === "function") updateDiffSeg(pick.difficulty);
  if(typeof eloSyncAdaptiveUI === "function") eloSyncAdaptiveUI();
  return pick;
}

/* 手动点档位时关闭自适应，避免「显示自动、实际按手动」的歧义 */
function eloDisableAdaptive(){
  if(!eloAdaptiveOn()) return false;
  try{ localStorage.setItem(ELO_ADAPTIVE_KEY, "0"); }catch(e){}
  eloSyncAdaptiveUI();
  if(typeof toast === "function") toast("已切换为手动选择 AI 难度");
  return true;
}

/* 引擎评级榜：GET /elo（只读，代理未启动/无数据都给可读提示） */
function renderEloBoard(){
  var box = (typeof $ === "function") ? $("btElo") : null;
  if(!box) return;
  if(typeof fetch !== "function" || typeof LLM_PROXY === "undefined"){
    box.textContent = "当前环境不支持读取评级";
    return;
  }
  box.textContent = "正在读取评级…";
  fetch(LLM_PROXY + "/elo", { method: "GET" })
    .then(function(r){ return r.json(); })
    .then(function(res){
      if(!res || !res.ok) throw new Error((res && res.err) || "读取失败");
      var data = res.data;
      if(!data || !data.engines){
        box.innerHTML = '<div class="bt-elo-empty">暂无评级数据。运行 ' +
          '<code>python scripts/elo_rate.py</code> 生成 data/elo.json 后刷新。</div>';
        return;
      }
      var rows = [];
      for(var k in data.engines){
        if(!Object.prototype.hasOwnProperty.call(data.engines, k)) continue;
        var e = data.engines[k] || {};
        rows.push({ name: k, elo: Math.round(e.elo || 0), n: e.n || 0, rd: Math.round(e.rd || 0) });
      }
      rows.sort(function(a, b){ return b.elo - a.elo; });
      var labelMap = { "fusion_v1": "融合 v1" };
      var html = rows.map(function(r){
        var label = (typeof AI_OPTIONS !== "undefined" && AI_OPTIONS[r.name]) ? AI_OPTIONS[r.name] : (labelMap[r.name] || r.name);
        return '<div class="row"><span>' + label + '</span><span><b>' + r.elo +
          '</b> Elo · ' + r.n + ' 局 · ±' + r.rd + '</span></div>';
      }).join("");
      var stamp = data.updated ? new Date(data.updated).toLocaleString() + " · " : "";
      box.innerHTML = html + '<div class="bt-elo-foot">' + stamp + '样本越少误差越大</div>';
    })
    .catch(function(e){
      box.textContent = "读取评级失败：" + (e && e.message ? e.message : e);
    });
}

/* 绑定自适应开关（幂等；入口按钮只在有 #adaptiveSeg 的对局页存在） */
function bindEloUI(){
  var box = (typeof $ === "function") ? $("adaptiveSeg") : null;
  if(box && !box._bound){
    box._bound = true;
    box.addEventListener("click", function(ev){
      var b = ev.target.closest(".seg-item");
      if(!b) return;
      var turnOn = b.dataset.adaptive === "1";
      if(turnOn === eloAdaptiveOn()){ eloSyncAdaptiveUI(); return; }
      if(typeof Game !== "undefined" && Game.started && !Game.over &&
         !confirm("切换自适应对手将在新对局生效，当前对局将作废。确认？")) return;
      eloSetAdaptive(turnOn);
      if(typeof Game !== "undefined" && Game.started && !Game.over && typeof resetGame === "function") resetGame();
      if(turnOn && typeof toast === "function"){
        var hint = (typeof $ === "function") ? $("adaptiveHint") : null;
        if(hint) toast(hint.textContent);
      }
    });
  }
  eloSyncAdaptiveUI();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    ELO_ADAPTIVE_KEY: ELO_ADAPTIVE_KEY,
    eloPlayerSummary: eloPlayerSummary,
    adaptivePick: adaptivePick,
    eloAdaptiveOn: eloAdaptiveOn,
    eloSetAdaptive: eloSetAdaptive
  };
}
