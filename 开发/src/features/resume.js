/* ================================================================
   中途续盘 / 自动暂存（features/resume.js）
   ----------------------------------------------------------------
   功能：
     1. 对局进行中防抖（400ms）把局面草稿写入 localStorage（键 gomoku_draft，
        不纳入备份白名单）；board 不入库，靠 history 逐手重放。
     2. 启动时 / 切回对局视图时检测有效草稿，弹窗询问是否续盘；每次会话只提示一次。
     3. 终局 / 放弃 / 推演局（_whatif）不产生草稿；损坏草稿与 7 天以上过期草稿
        静默清除，不弹窗、不报错。

   依赖：Game（features/game.js）、checkWinAt/inBoard/newBoard（core/rules.js）、
         $（core/constants.js）、DIFF_CFG（core/rules.js）。
   对外 API（全局函数，game.js / views.js 以 typeof 保护调用）：
     resumeSchedule()  落子 / 悔棋 / 让子后钩子：条件满足则防抖写盘，否则清草稿
     resumeClear()     删除草稿（终局 / 放弃时钩子调用）
     resumeLoad()      解析 + 校验草稿；无效则清除并返回 null
     resumeOffer()     检测草稿并展示续盘弹窗（启动后 ~300ms / 切回对局视图时调用）

   约束：ES5（var / function）；不新增依赖；不联网；不依赖 main.js 主动调用。
   ================================================================ */

var RESUME_KEY = "gomoku_draft";
var RESUME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;   // 草稿保留 7 天
var RESUME_DEBOUNCE_MS = 400;                       // 写盘防抖窗口

var _resumeTimerId = null;   // 防抖定时器句柄
var _resumeOffered = false;  // 每次会话只提示一次
var _resumeBound = false;    // 按钮绑定幂等标志


/* ---- 内部：读原始草稿（不做合法性校验）；无 / 解析失败返回 null ---- */
function resumeReadDraftRaw(){
  try{
    if(typeof localStorage === "undefined") return null;
    var raw = localStorage.getItem(RESUME_KEY);
    if(!raw) return null;
    var data = JSON.parse(raw);
    return (data && typeof data === "object") ? data : null;
  }catch(e){ return null; }
}

/* ---- 内部：草稿是否过期（无时间戳视为过期） ---- */
function resumeIsExpired(d){
  var ts = Number(d && d.ts);
  if(!ts) return true;
  return (Date.now() - ts) > RESUME_MAX_AGE_MS;
}

/* ---- 内部：当前对局是否具备写草稿条件 ---- */
function resumeIsEligible(){
  if(typeof Game === "undefined" || !Game) return false;
  if(Game._whatif) return false;                 // 推演局不产生草稿
  return !!(Game.started && !Game.over && Game.history && Game.history.length > 0);
}

/* ---- 内部：立即把当前局面写入草稿 ---- */
function resumeWriteDraft(){
  try{
    var draft = {
      ts: Date.now(),
      mode: Game.mode,
      playerColor: Game.playerColor,
      difficulty: Game.difficulty,
      engName: Game._engName || null,
      forbid: !!Game.forbid,
      style: Game.style,
      timerEnabled: !!Game._timerEnabled,
      timeLimit: Game._timeLimit,
      pTime: Game._playerTime,
      aTime: Game._aiTime,
      history: Game.history.map(function(m){
        return { r: m.r, c: m.c, color: m.color };
      })
    };
    localStorage.setItem(RESUME_KEY, JSON.stringify(draft));
  }catch(e){ /* localStorage 不可用（隐私模式等）静默，不影响对局 */ }
}

/* 删除草稿（终局 / 放弃 / 主动放弃时由 game.js 钩子调用） */
function resumeClear(){
  try{
    if(typeof localStorage !== "undefined") localStorage.removeItem(RESUME_KEY);
  }catch(e){}
  if(_resumeTimerId){
    clearTimeout(_resumeTimerId);
    _resumeTimerId = null;
  }
}

/* 落子 / 悔棋 / 让子后钩子：400ms 防抖写盘；不满足条件（未开始 / 终局 / 推演局）则清掉 */
function resumeSchedule(){
  if(!resumeIsEligible()){ resumeClear(); return; }
  if(_resumeTimerId) clearTimeout(_resumeTimerId);
  _resumeTimerId = setTimeout(function(){
    _resumeTimerId = null;
    if(resumeIsEligible()) resumeWriteDraft();
    else resumeClear();
  }, RESUME_DEBOUNCE_MS);
}

/* 页面隐藏 / 关闭兜底：绕过防抖立即写一次。
   注意：不够条件时**不删除**草稿——卸载路径可能发生在「刚打开还没开局」的页面，
   此时删草稿会把上一局留下的、正等着用户选择续盘的草稿抹掉。
   草稿的清除只走显式路径：endGame（终局）与 resumeDiscard（放弃）。 */
function resumeFlushNow(){
  if(_resumeTimerId){ clearTimeout(_resumeTimerId); _resumeTimerId = null; }
  if(resumeIsEligible()) resumeWriteDraft();
}

/* 解析 + 校验草稿；无效（结构损坏 / 空谱 / 越界 / 重复占位 / 手别连续 /
   中途已终局 / 过期）一律静默清除并返回 null。 */
function resumeLoad(){
  var d = resumeReadDraftRaw();
  if(!d) return null;
  var history = d.history;
  if(!Array.isArray(history) || history.length === 0){ resumeClear(); return null; }
  if(resumeIsExpired(d)){ resumeClear(); return null; }

  var board = newBoard();
  var prevColor = 0;
  for(var i = 0; i < history.length; i++){
    var m = history[i];
    if(!m || typeof m.r !== "number" || typeof m.c !== "number" || typeof m.color !== "number"){
      resumeClear(); return null;
    }
    if(!inBoard(m.r, m.c)){ resumeClear(); return null; }
    if(m.color !== BLACK && m.color !== WHITE){ resumeClear(); return null; }
    if(board[m.r][m.c] !== EMPTY){ resumeClear(); return null; }            // 重复占位
    if(i === 0){
      if(m.color !== BLACK){ resumeClear(); return null; }                    // 首手必须黑
    }else if(m.color === prevColor){ resumeClear(); return null; }            // 手别不能连续
    board[m.r][m.c] = m.color;
    var w = checkWinAt(board, m.r, m.c);
    if(w){ resumeClear(); return null; }                                     // 中途已终局 → 损坏草稿
    prevColor = m.color;
  }
  return d;
}

/* ---- 内部：弹窗文案「检测到 N 手未下完的一局（模式 / 难度 / 禁手 / 剩时）」 ---- */
function resumeDescribe(d){
  var n = (d.history || []).length;
  var modeText = d.mode === "pvp" ? "双人对战" : "人机对战";
  var diffText = "";
  if(d.mode !== "pvp"){
    var cfg = (typeof DIFF_CFG !== "undefined" && DIFF_CFG[d.difficulty]) ? DIFF_CFG[d.difficulty].label : d.difficulty;
    diffText = cfg ? (" / 难度 " + cfg) : "";
  }
  var forbidText = d.forbid ? " / 禁手" : " / 自由规则";
  var timeText = "";
  if(d.timerEnabled){
    var left = Math.max(0, Math.floor(Number(d.pTime) || 0));
    var mm = Math.floor(left / 60);
    var ss = left % 60;
    timeText = " / 剩时 " + mm + ":" + (ss < 10 ? "0" + ss : ss);
  }
  return "检测到 " + n + " 手未下完的一局（" + modeText + diffText + forbidText + timeText + "）";
}

/* ---- 内部：隐藏续盘弹窗 ---- */
function resumeHideOverlay(){
  var overlay = $("resumeOverlay");
  if(overlay) overlay.classList.remove("on");
}

/* ---- 内部：续盘 / 放弃按钮绑定（幂等，可重复进入） ---- */
function resumeBindButtons(){
  if(_resumeBound) return;
  var cont = $("resumeContinue");
  var disc = $("resumeDiscard");
  if(!cont || !disc) return;
  _resumeBound = true;
  cont.addEventListener("click", resumeContinue);
  disc.addEventListener("click", resumeDiscard);
}

/* 检测草稿并展示续盘弹窗；启动后 ~300ms 与切回对局视图时调用。
   当前已有进行中对局（Game.started === true）不弹；每次会话只提示一次。 */
function resumeOffer(){
  if(_resumeOffered) return;
  if(typeof Game === "undefined" || !Game) return;
  if(Game.started === true) return;
  var d = resumeLoad();
  if(!d) return;
  _resumeOffered = true;
  resumeBindButtons();
  var info = $("resumeInfo");
  var overlay = $("resumeOverlay");
  if(info) info.textContent = resumeDescribe(d);
  if(overlay) overlay.classList.add("on");
}

/* 「继续这局」：按草稿 loadPosition 重放，恢复计时与分段高亮，进入对局视图。
   注意：loadPosition 内部会 resetGame 并重置计时，必须在其后覆盖计时字段。 */
function resumeContinue(){
  var d = resumeLoad();
  var overlay = $("resumeOverlay");
  if(!d){ if(overlay) overlay.classList.remove("on"); return; }

  var hist = d.history;
  var last = hist[hist.length - 1];
  var nextTurn = last.color === BLACK ? WHITE : BLACK;
  var cfg = {
    history: hist,
    turn: nextTurn,
    mode: d.mode === "pvp" ? "pvp" : "ai",
    playerColor: d.playerColor === WHITE ? WHITE : BLACK,
    difficulty: d.difficulty,
    engName: d.engName || undefined,
    forbid: !!d.forbid,
    style: d.style || undefined
  };
  if(typeof loadPosition !== "function") return;
  loadPosition(cfg);

  // loadPosition 已 resetGame 并重置计时，这里覆盖回草稿里的剩余时间
  Game._timerEnabled = !!d.timerEnabled;
  Game._timeLimit = Number(d.timeLimit) || 180;
  Game._playerTime = Number(d.pTime);
  if(isNaN(Game._playerTime)) Game._playerTime = Game._timeLimit;
  Game._aiTime = Number(d.aTime);
  if(isNaN(Game._aiTime)) Game._aiTime = Game._timeLimit;
  if(typeof renderTimerUI === "function") renderTimerUI();
  if(Game._timerEnabled && !Game.over && typeof startGameTimer === "function") startGameTimer();

  // loadPosition 已同步 mode/side/diff/forbid；风格分段高亮兜底同步一次
  if(typeof _syncSegActive === "function" && cfg.style){
    _syncSegActive("styleSeg", "style", Game.style);
  }

  if(overlay) overlay.classList.remove("on");
  if(typeof showView === "function") showView("game");
  // 续盘成功：草稿落袋为安，后续落子 / 悔棋由 resumeSchedule 重新写盘
  resumeClear();
}

/* 「放弃」：清草稿 + 隐藏遮罩 */
function resumeDiscard(){
  resumeClear();
  resumeHideOverlay();
}

/* ---- 初始化：按钮绑定 + 启动延迟询问 + 隐藏 / 关闭兜底写盘（幂等，不依赖 main.js） ---- */
(function resumeInit(){
  function resumeStart(){
    resumeBindButtons();
    setTimeout(function(){ if(typeof resumeOffer === "function") resumeOffer(); }, 300);
    if(typeof document !== "undefined" && document.addEventListener){
      document.addEventListener("visibilitychange", function(){
        if(document.visibilityState === "hidden") resumeFlushNow();
      });
    }
    if(typeof window !== "undefined" && window.addEventListener){
      window.addEventListener("beforeunload", resumeFlushNow);
    }
  }
  if(typeof document === "undefined") return;
  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", resumeStart);
  }else{
    resumeStart();
  }
})();
