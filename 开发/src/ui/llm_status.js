/* ================================================================
   ui/llm_status：大模型状态指示灯、自动重连、难度分段同步
   ================================================================ */
async function checkLLMProxy(){
  const result = { ok:false, state:"off", text:"未连接 · 本局自动兜底本地 AI", model:"" };
  let timer = null;
  try{
    const ctl = new AbortController();
    timer = setTimeout(() => ctl.abort(), 5000);
    // 不强制真实调 API（probe=1 会卡 5-12 秒）：代理在 PROBE_CACHE TTL 内秒回，首次失败/未连接才深探
    const res = await fetch(LLM_PROXY + "/health?fast=1&_=" + Date.now(), {
      method: "GET",
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if(!res.ok) return result;
    const h = await res.json();
    result.model = h.model || "";
    if(!h.key_ready){
      result.text = "本地服务在线 · API Key 未配置 · 本局由本地 AI 兜底";
      return result;
    }
    if(h.api_ok === false){
      result.text = h.err ? "API 校验失败：" + h.err : "API 校验失败 · 本局自动兜底本地 AI";
      return result;
    }
    result.ok = true;
    result.state = "on";
    result.text = "云端大模型可用" + (result.model ? "（" + result.model + "）" : "");
    return result;
  }catch(e){ clearTimeout(timer); return result; }
}
/* 大模型服务状态指示灯 */
function updateLLMStatus(state, text){
  const st = $("llmStatus");
  if(!st) return;
  st.classList.remove("on","off","checking");
  if(state) st.classList.add(state);
  $("llmStatusText").textContent = text || "";
}
function checkLLMStatusUI(){
  const st = $("llmStatus");
  if(!st) return;
  const diff = Game.difficulty;
  // 云端大模型档：探测代理 + Key + 真实 API 可用性
  if(diff === "dsp"){
    st.hidden = false;
    updateLLMStatus("checking", "检测大模型服务…");
    checkLLMProxy().then(info => {
      if(Game.difficulty !== "dsp") return;
      updateLLMStatus(info.state, info.text);
      // 自动重连：未连接时每 10s 自动重测（解决「先开页面、代理后起」，
      // 或代理重启后状态灯一直停在不联网的问题），连接成功后停止。
      if(!info.ok){
        clearTimeout(Game._llmRetryTimer);
        Game._llmRetryTimer = setTimeout(function(){
          if(Game.difficulty === "dsp") checkLLMStatusUI();
        }, 10000);
      }
    });
    return;
  }
  // 离线引擎档（终极 ultra）：只看本地代理进程在不在线（引擎经它拉起）
  if(diff === "ultra"){
    st.hidden = false;
    updateLLMStatus("checking", "检测本地引擎代理…");
    ProxyHealth.get(true).then(function(r){
      if(Game.difficulty !== "ultra") return;
      if(r.state === "online"){
        const name = ENGINE_LABELS[Game._engName] || "Rapfi 2025 冠军引擎";
        updateLLMStatus("on", "本地引擎代理已连接（" + name + " 待命）");
      }else{
        updateLLMStatus("off", "引擎代理未启动 · 本手内置算法兜底（用桌面「五子棋」启动）");
      }
    });
    // 代理离线时，ProxyHealth 后台复检恢复后刷新一次状态灯
    clearTimeout(Game._engStatusTimer);
    Game._engStatusTimer = setTimeout(function re(){
      if(Game.difficulty !== "ultra") return;
      if(ProxyHealth.state() !== "online"){ Game._engStatusTimer = setTimeout(re, 5000); return; }
      const name = ENGINE_LABELS[Game._engName] || "Rapfi 2025 冠军引擎";
      updateLLMStatus("on", "本地引擎代理已连接（" + name + " 待命）");
    }, 5000);
    return;
  }
  // 纯本地算法档（easy/hard）：不需要代理，不显示状态灯
  st.hidden = true;
}
/* 难度说明文案：数据驱动（取 DIFF_CFG 的 label），新增档位不必再补三元分支 */
function diffHintText(diff){
  const label = (typeof DIFF_CFG !== "undefined" && DIFF_CFG[diff] && DIFF_CFG[diff].label) || "AI";
  if(diff === "dsp"){
    return "大师（大模型·特色对手）：需启动本地服务并配置 API Key；强度不与本地搜索档位简单排序，云端不可用时由本地 AI 接管。";
  }
  if(diff === "ultra"){
    return "终极·不限时长：" + (ENGINE_LABELS[Game._engName] || "Rapfi 2025 冠军引擎") + " 全力深度推演（通常数十秒），可在下方切换引擎。思考时可在等待面板猜下一手，或点「放弃等待」随时脱身。";
  }
  return label + "·本地算法模式：本地搜索 AI，无需联网、无需代理，打开即玩。";
}

/* 同步难度分段控件状态（含 AI 自动回退时） */
function updateDiffSeg(diff){
  Game.difficulty = diff;
  document.querySelectorAll("#diffSeg .seg-item").forEach(x => {
    x.classList.toggle("active", x.dataset.diff === diff);
  });
  renderGameUI();
  const es = $("engSub");
  if(es) es.hidden = diff !== "ultra";
  // 大模型档与离线引擎档都显示连接状态灯并立即探测；纯本地档由检测函数自行隐藏
  if(diff === "dsp"){
    Game._llmFail = 0;   // 主动切换大模型：重置连续失败计数
  }
  if(diff === "dsp" || diff === "ultra"){
    checkLLMStatusUI();
  }else{
    const st0 = $("llmStatus");
    if(st0) st0.hidden = true;
  }
  if(diff === "ultra" && typeof warmEngine === "function"){
    warmEngine(Game._engName || "rapfi25", ULTRA_TIMEOUT_MS);
  }
  if(Game.mode === "ai"){
    $("gameHint").textContent = diffHintText(diff);
  }
}
/* 离线引擎档内的引擎切换（Rapfi / FIGRID） */
function switchEngine(name){
  if(!ENGINE_LABELS[name]) return;
  Game._engName = name;
  document.querySelectorAll("#engSub .eng-sub-item").forEach(x => {
    x.classList.toggle("active", x.dataset.eng === name);
  });
  if(Game.difficulty === "ultra" && Game.mode === "ai"){
    $("gameHint").textContent = "终极引擎已切换：" + (ENGINE_LABELS[name] || name) + "，无需联网，经代理自动启动。";
    if(typeof warmEngine === "function") warmEngine(name, ULTRA_TIMEOUT_MS);
  }
  toast("离线引擎已切换为「" + (ENGINE_LABELS[name] || name) + "」");
}
