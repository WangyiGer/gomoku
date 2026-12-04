/* ================================================================
   AI_REGISTRY：AI 注册表单点化
   - 每个 AI 档位一条记录
   - 包含：id, label, kind, engine, timeout, depth
   - 消除 template.html、ENGINE_LABELS、AI_OPTIONS、battle 代码里的重复定义
   ================================================================ */
const AI_REGISTRY = [
  {
    id: "easy",
    label: "陪练",
    desc: "轻松局，会留出机会",
    kind: "local",
    engine: null,
    timeout: 2000,
    depth: 3,
    color: "#4a9",
    icon: "🌱"
  },
  {
    id: "hard",
    label: "对手",
    desc: "标准强度，会抓漏",
    kind: "local",
    engine: null,
    timeout: 5000,
    depth: 4,
    color: "#4cf",
    icon: "🌿"
  },
  {
    id: "dsp",
    label: "大模型",
    desc: "风格化对手，需配置 OpenAI 兼容服务",
    kind: "llm",
    engine: null,
    timeout: 45000,
    depth: 0,
    color: "#f80",
    icon: "🌳"
  },
  {
    id: "ultra",
    label: "极限",
    desc: "离线长考，具体引擎只在高级设置选择",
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
  { id: "yixin18", label: "弈心 2018（六连冠引擎）", icon: "📚" },
  { id: "fusion", label: "融合·自研（本地算杀+搜索）", icon: "🧩" },
  { id: "vote", label: "多引擎会诊（融合+引擎投票）", icon: "🗳️" }
];

/* 辅助函数 */

