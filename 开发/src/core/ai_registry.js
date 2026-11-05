/* ================================================================
   AI_REGISTRY：AI 注册表单点化
   - 每个 AI 档位一条记录
   - 包含：id, label, kind, engine, timeout, depth
   - 消除 template.html、ENGINE_LABELS、AI_OPTIONS、battle 代码里的重复定义
   ================================================================ */
const AI_REGISTRY = [
  {
    id: "easy",
    label: "入门",
    desc: "Worker 浅搜 3 层",
    kind: "local",
    engine: null,
    timeout: 2000,
    depth: 3,
    color: "#4a9",
    icon: "🌱"
  },
  {
    id: "hard",
    label: "进阶",
    desc: "Worker 深搜 4 层",
    kind: "local",
    engine: null,
    timeout: 5000,
    depth: 4,
    color: "#4cf",
    icon: "🌿"
  },
  {
    id: "dsp",
    label: "大师",
    desc: "大模型 SenseNova（无 Key 时兜底本地）",
    kind: "llm",
    engine: null,
    timeout: 45000,
    depth: 0,
    color: "#f80",
    icon: "🌳"
  },
  {
    id: "ultra",
    label: "终极",
    desc: "外部引擎不限时长（Rapfi 2025）",
    kind: "engine",
    engine: "rapfi25",
    timeout: 300000,
    depth: 0,
    color: "#f44",
    icon: "🔥"
  }
];

/* 引擎列表（用于 ultra 档引擎选择） */
const ENGINE_REGISTRY = [
  { id: "rapfi", label: "弈心 Rapfi（NNUE 深度搜索）", icon: "🎯" },
  { id: "rapfi25", label: "Rapfi 2025（Gomocup 冠军）", icon: "🏆" },
  { id: "figrid", label: "图格里德 FIGRID（NNUE α-β）", icon: "🎮" },
  { id: "yixin", label: "Rapfi 别名（与 Rapfi 同引擎，非 Yixin）", icon: "👑" },
  { id: "yixin18", label: "弈心 2018（真本尊）", icon: "📚" },
  { id: "fusion", label: "融合·自研（本地算杀+搜索）", icon: "🧩" },
  { id: "vote", label: "多引擎会诊（融合+引擎投票）", icon: "🗳️" }
];

/* 辅助函数 */
function getAIOption(id){
  return AI_REGISTRY.find(a => a.id === id);
}

function getEngineLabel(engineId){
  const e = ENGINE_REGISTRY.find(x => x.id === engineId);
  return e ? e.label : engineId;
}
