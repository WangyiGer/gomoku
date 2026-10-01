/* ================================================================
   ui/llm_status：大模型状态指示灯、自动重连、难度分段同步
   ================================================================ */
async function checkLLMProxy(){
  const result = { ok:false, state:"off", text:"未连接 · 本局自动兜底本地 AI", model:"" };
  let timer = null;
  try{
    const ctl = new AbortController();
    timer = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch(LLM_PROXY + "/health?fast=1&_=" + Date.now(), {
      method: "GET",
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if(!res.ok) return result;
    const h = await res.json();
    result.model = h.model || "";
    if(!h.key_ready){
      result.text = "API Key 未配置 · 本局自动兜底本地 AI";
      return result;
    }
    if(h.api_ok === false){
      result.text = h.err ? "API 校验失败：" + h.err : "API 校验失败 · 本局自动兜底本地 AI";
      return result;
    }
    result.ok = true;
    result.state = "on";
    result.text = "大模型已连接" + (result.model ? "（" + result.model + "）" : "");
    return result;
  }catch(e){ clearTimeout(timer); return result; }
}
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
  if(Game.difficulty !== "dsp"){
    st.hidden = true;
    return;
  }
  st.hidden = false;
  updateLLMStatus("checking", "检测大模型服务…");
  checkLLMProxy().then(info => {
    if(Game.difficulty !== "dsp") return;
    updateLLMStatus(info.state, info.text);
    if(!info.ok){
      clearTimeout(Game._llmRetryTimer);
      Game._llmRetryTimer = setTimeout(function(){
        if(Game.difficulty === "dsp") checkLLMStatusUI();
      }, 10000);
    }
  });
}
function updateDiffSeg(diff){
  Game.difficulty = diff;
  document.querySelectorAll("#diffSeg .seg-item").forEach(x => {
    x.classList.toggle("active", x.dataset.diff === diff);
  });
  renderGameUI();
  const st = $("llmStatus");
  if(st) st.hidden = diff !== "dsp";
  const es = $("engSub");
  if(es) es.hidden = diff !== "eng";
  if(diff === "dsp"){
    Game._llmFail = 0;
    checkLLMStatusUI();
  }
  if(Game.mode === "ai"){
    $("gameHint").textContent = diff === "dsp"
      ? "大师·大模型模式：请先启动本地代理服务（五子棋.bat）；未连接时本局自动兜底本地算法。"
      : diff === "eng"
      ? "地狱·离线引擎模式：" + (ENGINE_LABELS[Game._engName] || "本地引擎") + "，无需联网，经代理自动启动，可切换下方引擎。"
      : diff === "ultra"
      ? "终极·不限时长：Rapfi 2025 冠军引擎全力深度推演（通常数十秒）。思考时可在等待面板猜下一手，或点「放弃等待」随时脱身。"
      : "入门·本地算法模式：本地搜索 AI，无需联网、无需代理，打开即玩。";
  }
}
function switchEngine(name){
  if(!ENGINE_LABELS[name]) return;
  Game._engName = name;
  document.querySelectorAll("#engSub .eng-sub-item").forEach(x => {
    x.classList.toggle("active", x.dataset.eng === name);
  });
  if(Game.difficulty === "eng" && Game.mode === "ai"){
    $("gameHint").textContent = "离线引擎模式：" + (ENGINE_LABELS[name] || name) + "，无需联网，经代理自动启动。";
  }
  toast("离线引擎已切换为「" + (ENGINE_LABELS[name] || name) + "」");
}
