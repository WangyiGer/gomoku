/* ================================================================
   开局定式训练 · 题库（OPENING_SET）
   ----------------------------------------------------------------
   坐标：内部 0-based (row, col)，天元 (7,7)；seq 顺序 = 黑1、白2、黑3。
   color：1 黑 / 2 白；askAt=3 表示第 4 手（白4）提问；turn=2 玩家执白。

   数据可信度口径（禁止编造）：
   - 分组（直指/斜指）：以《中国五子棋竞赛规则(2013)》指定开局清单为准，
     并与日本連珠社ルールブック 26 珠型图相互核对；来源 URL 见每条 source。
   - 前三手几何：与 src/ai/worker.js `_BASE_OPENINGS` 交叉验证——黑3 坐标
     必须等于同名 base 开局的 third（或其 0/90/180/270° 旋转之一），
     由 scripts/verify_openings.js 离线校验。
   - ok=1 应手：严格取自 worker 同名 base 开局 b5 表的白4 键（引擎实战在用的
     应手候选）；**仅当棋形在某个 D4 变换下自映射时**（如寒星关于纵轴对称）才补入
     镜像等价点——花月/浦月/恒星/残月的棋形无对称不变轴，故不得凭「看起来对称」加点。
     ok=0 为典型错误示范。
   - 首批仅收录 worker 库中可交叉验证、且分组可查权威来源的 5 式；
     疏星（规则书黑3 与 worker third 旋转系不符）、角田月（非标准 26 开局）
     已剔除，原因见 scripts/verify_openings.js 运行报告与交付说明。
   ================================================================ */

var OPENING_SET = [
  {
    id: "opn-kagetsu",
    name: "花月",
    group: "直指",
    tier: 2,
    seq: [
      { r: 7, c: 7, color: 1 },
      { r: 6, c: 7, color: 2 },
      { r: 6, c: 8, color: 1 }
    ],
    askAt: 3,
    turn: 2,
    options: [
      { r: 7, c: 8, ok: 1, note: "贴住黑3，守住右侧要点" },
      { r: 8, c: 9, ok: 1, note: "斜向展开，牵制黑棋先手" },
      { r: 9, c: 7, ok: 1, note: "下方呼应天元，兼顾防守" },
      { r: 5, c: 6, ok: 0, note: "远离黑子，黑棋轻松连片成势" },
      { r: 9, c: 9, ok: 0, note: "漏防斜二，黑棋顺势走成活三" }
    ],
    idea: "黑3 斜二取势，白4 须贴近黑子限制其展开",
    source: "日本連珠社ルールブック D04 花月（https://archive.renjusha.net/renju/ruleBook.html）；分组据《中国五子棋竞赛规则(2013)》直指清单（http://www.rifchina.com/m/view.php?aid=6963）；应手取自 worker _BASE_OPENINGS 花月 b5 表"
  },
  {
    id: "opn-hogetsu",
    name: "浦月",
    group: "斜指",
    tier: 2,
    seq: [
      { r: 7, c: 7, color: 1 },
      { r: 6, c: 8, color: 2 },
      { r: 8, c: 8, color: 1 }
    ],
    askAt: 3,
    turn: 2,
    options: [
      { r: 7, c: 8, ok: 1, note: "紧贴黑3，封锁向上线路" },
      { r: 6, c: 6, ok: 1, note: "左上拦挡，限制斜向联络" },
      { r: 9, c: 8, ok: 1, note: "下方临近呼应，护住要点" },
      { r: 5, c: 7, ok: 0, note: "距离过远，黑棋无人限制轻松展开" },
      { r: 9, c: 9, ok: 0, note: "漏防斜向，黑棋连片即成好形" }
    ],
    idea: "黑3 斜二向下，白4 临近拦挡、不让黑棋轻松连片",
    source: "日本連珠社ルールブック I7 浦月（https://archive.renjusha.net/renju/ruleBook.html）；分组据《中国五子棋竞赛规则(2013)》斜指清单（http://www.rifchina.com/m/view.php?aid=6963）；应手取自 worker _BASE_OPENINGS 浦月 b5 表"
  },
  {
    id: "opn-kansei",
    name: "寒星",
    group: "直指",
    tier: 3,
    seq: [
      { r: 7, c: 7, color: 1 },
      { r: 6, c: 7, color: 2 },
      { r: 5, c: 7, color: 1 }
    ],
    askAt: 3,
    turn: 2,
    options: [
      { r: 5, c: 8, ok: 1, note: "右侧临近拦挡，压住黑棋跳二" },
      { r: 5, c: 9, ok: 1, note: "右上呼应，封锁纵向展开" },
      { r: 4, c: 7, ok: 1, note: "正面拦住黑棋直跳二" },
      { r: 6, c: 9, ok: 1, note: "右侧远处牵制，防黑斜向联络" },
      { r: 5, c: 6, ok: 1, note: "镜像等价·左侧临近拦挡" },
      { r: 5, c: 5, ok: 1, note: "镜像等价·左上呼应防守" },
      { r: 6, c: 5, ok: 1, note: "镜像等价·左侧牵制要点" },
      { r: 7, c: 9, ok: 0, note: "放过纵向扩展，黑棋顺势走成活三" },
      { r: 4, c: 5, ok: 0, note: "距离主战场过远，拦挡落空" }
    ],
    idea: "黑3 直跳二，白4 须在两侧临近拦挡",
    source: "日本連珠社ルールブック D01 寒星（https://archive.renjusha.net/renju/ruleBook.html）；分组据《中国五子棋竞赛规则(2013)》直指清单（http://www.rifchina.com/m/view.php?aid=6963）；应手取自 worker _BASE_OPENINGS 寒星 b5 表"
  },
  {
    id: "opn-kosei",
    name: "恒星",
    group: "斜指",
    tier: 4,
    seq: [
      { r: 7, c: 7, color: 1 },
      { r: 6, c: 8, color: 2 },
      { r: 7, c: 9, color: 1 }
    ],
    askAt: 3,
    turn: 2,
    options: [
      { r: 7, c: 8, ok: 1, note: "贴住黑3，封锁横向线路" },
      { r: 8, c: 7, ok: 1, note: "左下呼应，限制斜向展开" },
      { r: 8, c: 8, ok: 1, note: "下方临近守住中心点" },
      { r: 9, c: 7, ok: 1, note: "下方呼应天元，兼顾攻防" },
      { r: 6, c: 9, ok: 0, note: "漏防横向，黑棋连片成势" },
      { r: 9, c: 9, ok: 0, note: "远离主战场，黑棋轻松展开" }
    ],
    idea: "黑3 横跳二取势，白4 贴住封锁线路",
    source: "日本連珠社ルールブック I3 恒星（https://archive.renjusha.net/renju/ruleBook.html）；分组据《中国五子棋竞赛规则(2013)》斜指清单（http://www.rifchina.com/m/view.php?aid=6963）；应手取自 worker _BASE_OPENINGS 恒星 b5 表"
  },
  {
    id: "opn-zangetsu",
    name: "残月",
    group: "直指",
    tier: 3,
    seq: [
      { r: 7, c: 7, color: 1 },
      { r: 6, c: 7, color: 2 },
      { r: 6, c: 9, color: 1 }
    ],
    askAt: 3,
    turn: 2,
    options: [
      { r: 7, c: 9, ok: 1, note: "下方贴住黑3，守住右侧" },
      { r: 7, c: 6, ok: 1, note: "左侧临近呼应，限制斜向联络" },
      { r: 8, c: 10, ok: 1, note: "右下牵制，防黑远端展开" },
      { r: 6, c: 6, ok: 0, note: "放过斜向联络，黑棋走成好形" },
      { r: 8, c: 8, ok: 0, note: "距黑3 过远，拦挡落空" }
    ],
    idea: "黑3 桂马形展开，白4 贴近要点牵制",
    source: "日本連珠社ルールブック D05 残月（https://archive.renjusha.net/renju/ruleBook.html）；分组据《中国五子棋竞赛规则(2013)》直指清单（http://www.rifchina.com/m/view.php?aid=6963）；应手取自 worker _BASE_OPENINGS 残月 b5 表"
  }
];
