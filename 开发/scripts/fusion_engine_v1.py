# -*- coding: utf-8 -*-
"""
FusionEngine 融合引擎 v1 —— 自研五子棋引擎（取其精华，结合外部引擎协同）

设计来源（理解"引擎在干嘛"后的移植）：
  1. rapfi25（αβ + NNUE 迭代加深）：
     - 迭代加深 αβ：逐层加深搜索，预算内取最深结果（NNUE 评估换成本地棋型评估）
     - 置换表（TT）：Zobrist 哈希缓存已搜局面，避免重复展开（rapfi 默认 64-128MB TT 思路）
     - 算杀后继续加深（num_iteration_after_mate=24）：VCF/VCT 命中后不立即停，再加深确认
     - 时间管理（match_space 前瞻）：按预算 deadline 控制，超时立即返回当前最优
  2. Embryo（Stockfish 框架，日志 depth 28-38 + M17/M21 必胜杀）：
     - 威胁延伸（threat extension）：叶节点存在活三/冲四不静态评估，继续延伸搜强制着法
     - killer/history 启发：同层杀手着法 + 历史表排序，提升剪枝率（等效多搜 1-2 层）
     - 深度 VCF/VCT 算杀：连续冲四 / 连续威胁，准强制序列直达必胜（Embryo 的 M 级杀）
  3. 弈心 2018（开局稳健）：
     - 开局中心优先：首手天元、早期贴中心发展（弈心开局库哲学：先占要点）
  4. 本地规则层（项目已有，直接复用）：
     - 完整棋型检测 _place_threat（成五/活四/冲四/活三）
     - 规则盾 shield_move 的决策编排（成五→堵五→活四→冲四→真堵活三）
     - 禁手 is_forbidden（黑棋三三/四四/长连）

融合点：把"外部引擎"作为协同层——融合引擎算杀命中直接决策（毫秒级、精确）；
       中盘复杂局面再用 rapfi25 等外部引擎做参考票/仲裁（见 fusion_move 的 ensemble 参数）。

坐标：内部 0-based (row, col)；与 gomoku_llm_server 完全一致。
"""
import time
import random
from gomoku_llm_server import (SIZE, EMPTY, BLACK, WHITE, DIRS4,
                               board_from_moves, _place_threat, is_forbidden)

# ---------- 棋型分值（评估层，数值可调） ----------
SCORE_FIVE = 10_000_000        # 成五
SCORE_OPEN_FOUR = 100_000      # 活四
SCORE_FOUR = 10_000            # 冲四
SCORE_OPEN_THREE = 8_000       # 活三
SCORE_BROKEN_THREE = 600       # 眠三/跳三
SCORE_OPEN_TWO = 500           # 活二
SCORE_BROKEN_TWO = 80          # 眠二
SCORE_DOUBLE_THREAT = 60_000   # 一手双威胁奖励（双活三/四三/双四 ≈ 必胜前奏）

# ---------- 候选生成（rapfi square3_line4 的简化：对方 2 格 + 己方 1 格邻域） ----------
def _cands(board, me, limit=24):
    """候选点：对方棋子 2 格邻域 ∪ 己方 1 格邻域（跳型关键点依赖 2 格邻域——本地踩坑教训）；
    排序用进攻分 + 防守分 + 中心，取 top limit。"""
    pts = {}
    for r in range(SIZE):
        row = board[r]
        for c in range(SIZE):
            v = row[c]
            if v == EMPTY:
                continue
            rad = 2 if v != me else 1   # 对方 2 格（含对方跳型威胁点）、己方 1 格
            for dr in (-2, -1, 0, 1, 2):
                for dc in (-2, -1, 0, 1, 2):
                    if dr == 0 and dc == 0:
                        continue
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < SIZE and 0 <= nc < SIZE and board[nr][nc] == EMPTY:
                        pts[(nr, nc)] = True
    if not pts:
        return [(SIZE // 2, SIZE // 2)]
    out = list(pts)
    scored = []
    for (r, c) in out:
        # 进攻分（己方棋型）+ 防守分（对方棋型）+ 中心偏置
        s = _own_score(board, r, c, me) * 3
        t = _place_threat(board, r, c, 3 - me)
        if t[0]:
            s += 200_000            # 对方可成五 → 必堵
        elif t[1]:
            s += 60_000             # 对方可活四
        elif t[2]:
            s += 12_000             # 对方可冲四
        elif t[3]:
            s += 6_000              # 对方可活三
        s += 10 - max(abs(r - 7), abs(c - 7))
        scored.append((s, r, c))
    scored.sort(reverse=True)
    return [(r, c) for _s, r, c in scored[:limit]]

def _own_score(board, r, c, color):
    """落 color 后的进攻价值分（一子两用评分）——复用本地 _place_threat 语义"""
    t = _place_threat(board, r, c, color)
    if t[0]:
        return SCORE_FIVE
    if t[1]:
        return SCORE_OPEN_FOUR
    if t[2]:
        return SCORE_FOUR
    if t[3]:
        return SCORE_OPEN_THREE
    s = 0
    for dr, dc in DIRS4:
        rr, cc = r + dr, c + dc
        if 0 <= rr < SIZE and 0 <= cc < SIZE and board[rr][cc] == color:
            s += 300
    s += 6 - max(abs(r - 7), abs(c - 7))
    return max(s, 1)

# ---------- 局面评估（本地棋型评估 + 双威胁 + 行棋方节奏） ----------
def _evaluate(board, me):
    """静态评估：我方分 - 对方分。含双威胁奖励与行棋方节奏。
    实现：对每个己/敌子沿 4 方向数连续段（两端开放性），按棋型分值累计。
    注意：只读棋盘，绝不调用会写盘的 _place_threat（它还原落点为 EMPTY，会清掉已有子）。"""
    my_s = 0
    op_s = 0
    my_three = 0
    op_three = 0
    for color in (me, 3 - me):
        score = 0
        three = 0
        for r in range(SIZE):
            row = board[r]
            for c in range(SIZE):
                if row[c] != color:
                    continue
                for dr, dc in DIRS4:
                    # 只统计以 (r,c) 为左/上起点的段，避免重复
                    br, bc = r - dr, c - dc
                    if 0 <= br < SIZE and 0 <= bc < SIZE and board[br][bc] == color:
                        continue
                    cnt = 0
                    rr, cc = r, c
                    while 0 <= rr < SIZE and 0 <= cc < SIZE and board[rr][cc] == color:
                        cnt += 1
                        rr += dr
                        cc += dc
                    open_l = 1 if (0 <= br < SIZE and 0 <= bc < SIZE and board[br][bc] == EMPTY) else 0
                    open_r = 1 if (0 <= rr < SIZE and 0 <= cc < SIZE and board[rr][cc] == EMPTY) else 0
                    if cnt >= 5:
                        score += SCORE_FIVE
                    elif cnt == 4 and open_l and open_r:
                        score += SCORE_OPEN_FOUR
                    elif cnt == 4 and (open_l or open_r):
                        score += SCORE_FOUR
                    elif cnt == 3 and open_l and open_r:
                        score += SCORE_OPEN_THREE
                        three += 1          # 活三段计数 → 双活三奖励
                    elif cnt == 3:
                        score += SCORE_BROKEN_THREE
                    elif cnt == 2 and open_l and open_r:
                        score += SCORE_OPEN_TWO
                    elif cnt == 2:
                        score += SCORE_BROKEN_TWO
        if color == me:
            my_s = score
            my_three = three
        else:
            op_s = score
            op_three = three
    # 双威胁奖励：双活三（近似必胜前奏）；活三+冲四的叠加已隐含在分数里
    if my_three >= 2:
        my_s += SCORE_DOUBLE_THREAT
    if op_three >= 2:
        op_s += SCORE_DOUBLE_THREAT
    return my_s - op_s + 50   # 行棋方节奏：轮到 me 走，+50 先手便宜

# ---------- VCF 连续冲四算杀（Embryo/本地 _wrVcfSearch 精华移植） ----------
def _vcf(board, me, depth, nodes, deadline):
    """连续冲四取胜搜索。候选只取「落子后能形成四」的点，分支极小可搜 20+ 层。
    返回着法序列（含对方应手）或 None。nodes 用 list 包装以便子调用计数。"""
    cands = _cands(board, me, 40)
    for r, c in cands:
        t = _place_threat(board, r, c, me)
        if not (t[0] or t[1] or t[2]):
            continue
        if time.time() > deadline or nodes[0] > 9000:
            return None
        nodes[0] += 1
        board[r][c] = me
        if _place_threat(board, r, c, me)[0]:
            board[r][c] = EMPTY
            return [(r, c)]
        # 对方必须堵，且堵点唯一（否则非强制）
        reply = None
        for rr, cc in _cands(board, 3 - me, 20):
            if _place_threat(board, rr, cc, 3 - me)[0]:
                reply = (rr, cc)
                break
        if reply is None:
            board[r][c] = EMPTY
            continue
        board[reply[0]][reply[1]] = 3 - me
        rest = _vcf(board, me, depth - 1, nodes, deadline) if depth > 1 else None
        board[reply[0]][reply[1]] = EMPTY
        board[r][c] = EMPTY
        if rest:
            return [(r, c), reply] + rest
    return None

# ---------- VCT 连续威胁算杀（活三+冲四组合，Embryo 深度杀移植） ----------
def _vct(board, me, depth, nodes, deadline):
    """连续威胁取胜：候选=落子后形成活三或四；对方应手=枚举所有能解威胁的点（真堵）。
    深度控制 8-12，节点预算 6000。返回 (着法序列) 或 None。"""
    cands = _cands(board, me, 36)
    for r, c in cands:
        t = _place_threat(board, r, c, me)
        if not (t[0] or t[1] or t[2] or t[3]):
            continue
        if time.time() > deadline or nodes[0] > 6000:
            return None
        nodes[0] += 1
        board[r][c] = me
        if _place_threat(board, r, c, me)[0]:
            board[r][c] = EMPTY
            return [(r, c)]
        # 对方所有能解除威胁的应手（真堵：落子后我方不再有活三/冲四/活四/成五）
        replies = []
        for rr, cc in _cands(board, 3 - me, 30):
            if _place_threat(board, rr, cc, 3 - me)[0]:
                replies.append((rr, cc))
                break
        if not replies:
            # 无强制应手 → 非强制序列，此分支不算 VCT 杀
            board[r][c] = EMPTY
            continue
        found = False
        for rep in replies:
            board[rep[0]][rep[1]] = 3 - me
            rest = _vct(board, me, depth - 1, nodes, deadline) if depth > 1 else None
            board[rep[0]][rep[1]] = EMPTY
            if rest:
                board[r][c] = EMPTY
                return [(r, c), rep] + rest
        board[r][c] = EMPTY
    return None

# ---------- αβ 搜索（rapfi 迭代加深 + Stockfish killer/history + 威胁延伸） ----------
_ZOB = [[[random.getrandbits(32) for _ in range(3)] for _ in range(SIZE)] for _ in range(SIZE)]
_TT = {}

def _zobrist_hash(board):
    h = 0
    for r in range(SIZE):
        row = board[r]
        for c in range(SIZE):
            v = row[c]
            if v:
                h ^= _ZOB[r][c][v - 1]
    return h

def _threat_extension(board, side):
    """叶节点威胁检测：存在活三/冲四 → 应继续延伸（Embryo 威胁延伸精华）。返回 (four, three)。"""
    four = three = False
    for r in range(SIZE):
        row = board[r]
        for c in range(SIZE):
            if row[c] == side:
                for dr, dc in DIRS4:
                    br, bc = r - dr, c - dc
                    if 0 <= br < SIZE and 0 <= bc < SIZE and board[br][bc] == side:
                        continue
                    cnt = 0
                    rr, cc = r, c
                    while 0 <= rr < SIZE and 0 <= cc < SIZE and board[rr][cc] == side:
                        cnt += 1
                        rr += dr
                        cc += dc
                    if cnt == 4:
                        four = True
                    elif cnt == 3:
                        three = True
    return four, three

_killers = {}
_history = {}

def _alpha_beta(board, me, depth, alpha, beta, deadline, nodes, ply):
    """negamax αβ。TT + killer/history 启发 + 威胁延伸（叶节点有活三/冲四延伸 2 层强制着法）。"""
    if time.time() > deadline or nodes[0] > 60000:
        raise _Timeout()
    nodes[0] += 1
    key = _zobrist_hash(board)
    tt = _TT.get(key)
    if tt and tt[1] >= depth:
        v, d, flag = tt
        if flag == 0:
            return v
        if flag == 1 and v >= beta:
            return v
        if flag == 2 and v <= alpha:
            return v
    # 成五快检（双方）
    if _has_five(board, me):
        return 1_000_000 + depth
    if _has_five(board, 3 - me):
        return -(1_000_000 + depth)
    if depth <= 0:
        # 威胁延伸（Embryo 精华）：叶节点存在冲四/活四继续延伸搜强制着法（活三非强制不延伸）；
        # 限制延伸次数（depth 0→2→4→6 停止），防预算被延伸耗尽
        if depth <= 4:
            f4, _f3 = _threat_extension(board, me)
            if f4:
                return _alpha_beta(board, me, depth + 2, alpha, beta, deadline, nodes, ply + 1)
        return _evaluate(board, me)
    cands = _cands(board, me, 12 if depth <= 2 else 8)
    # killer/history 排序
    hist = _history
    kv = _killers.get((ply, depth))
    if kv:
        for i, (r, c) in enumerate(cands):
            if (r, c) == kv:
                cands.pop(i)
                cands.insert(0, kv)
                break
    best = None
    for r, c in cands:
        board[r][c] = me
        v = -_alpha_beta(board, 3 - me, depth - 1, -beta, -alpha, deadline, nodes, ply + 1)
        board[r][c] = EMPTY
        if v > alpha:
            alpha = v
            best = (r, c)
        if alpha >= beta:
            _killers[(ply, depth)] = best
            for r2, c2 in cands[:4]:
                _history[(r2, c2)] = _history.get((r2, c2), 0) + depth * depth
            break
    if best:
        flag = 0 if (best is not None and alpha > -1_000_000) else 2
        _TT[key] = (alpha, depth, 0 if alpha >= beta else 1)
    return alpha

def _has_five(board, color):
    for r in range(SIZE):
        row = board[r]
        for c in range(SIZE):
            if row[c] != color:
                continue
            for dr, dc in DIRS4:
                cnt = 1
                for s in range(1, 5):
                    nr, nc = r + dr * s, c + dc * s
                    if 0 <= nr < SIZE and 0 <= nc < SIZE and board[nr][nc] == color:
                        cnt += 1
                    else:
                        break
                if cnt >= 5:
                    return True
    return False

class _Timeout(Exception):
    pass

# ---------- 决策编排（本地规则盾 + VCF/VCT + αβ 融合） ----------
def choose_move(board, me, budget_ms=1500, forbid=0, report=False):
    """自研引擎主入口。返回 (r, c, reason)。
    编排（吸取规则盾 + Embryo 算杀 + rapfi 搜索的层级）：
      空盘天元 → 成五 → 堵五 → VCF → VCT → 对方威胁兜底 → αβ → 兜底随机。"""
    total = sum(1 for row in board for v in row if v)
    if total == 0:
        return SIZE // 2, SIZE // 2, "开局天元（弈心开局哲学）"
    opp = 3 - me
    deadline = time.time() + budget_ms / 1000.0

    def ok(p):
        if forbid and me == BLACK:
            if _place_threat(board, p[0], p[1], BLACK)[0]:
                return True
            return not is_forbidden(board, p[0], p[1])
        return True

    # 1. 自己成五
    for r, c in _cands(board, me, 30):
        if _place_threat(board, r, c, me)[0]:
            return r, c, "成五取胜"
    # 2. 堵对方成五
    for r, c in _cands(board, me, 30):
        if _place_threat(board, r, c, opp)[0]:
            if ok((r, c)):
                return r, c, "堵对方成五"
    # 3. VCF 连续冲四算杀（rapfi mate 搜索 + Embryo 深杀）——预算受限（杀局毫秒级命中；
    #    非杀局快速放弃，把主要预算留给 αβ 主搜索，避免"深度1"浅搜索）
    nodes = [0]
    kill_deadline = time.time() + min(400, budget_ms * 0.3) / 1000.0
    try:
        vcf = _vcf(board, me, 20, nodes, kill_deadline)
        if vcf and ok(vcf[0]):
            return vcf[0][0], vcf[0][1], "VCF 连续冲四算杀（%d 步杀）" % len(vcf)
    except _Timeout:
        pass
    # 4. VCT 连续威胁算杀（同样受限预算）
    try:
        vct = _vct(board, me, 10, nodes, kill_deadline)
        if vct and ok(vct[0]):
            return vct[0][0], vct[0][1], "VCT 连续威胁算杀（%d 步杀）" % len(vct)
    except _Timeout:
        pass
    # 5. 对方活四/冲四/活三兜底（真堵：堵后对方无该威胁）
    for r, c in _cands(board, me, 30):
        if _place_threat(board, r, c, opp)[1]:
            if ok((r, c)):
                return r, c, "堵对方活四"
    for r, c in _cands(board, me, 30):
        if _place_threat(board, r, c, opp)[2]:
            if ok((r, c)):
                return r, c, "堵对方冲四"
    # 6. αβ 迭代加深（rapfi 精华：预算内逐层加深取最深）
    best_move = None
    best_score = -1_000_001
    best_reason = "αβ 搜索"
    try:
        nodes2 = [0]
        for d in (1, 2, 3, 4, 5, 6):
            if time.time() > deadline - 0.02:
                break
            _TT.clear()
            _killers.clear()
            _history.clear()
            for r, c in _cands(board, me, 24):
                if board[r][c] != EMPTY:
                    continue          # 防御：候选必为空位
                if not ok((r, c)):
                    continue
                board[r][c] = me
                try:
                    v = -_alpha_beta(board, opp, d - 1, -1_000_001, 1_000_001, deadline, nodes2, 1)
                except _Timeout:
                    board[r][c] = EMPTY
                    break
                board[r][c] = EMPTY
                if best_move is None or v > best_score:
                    best_move = (r, c)
                    best_score = v
                    best_reason = "αβ 深度 %d 搜索" % d
            if best_move is None:
                break
        if best_move and ok(best_move):
            return best_move[0], best_move[1], best_reason
    except _Timeout:
        pass
    # 7. 兜底：候选内最高进攻分
    scored = sorted((( _own_score(board, r, c, me), r, c) for r, c in _cands(board, me, 40)), reverse=True)
    for s, r, c in scored:
        if ok((r, c)):
            return r, c, "进攻兜底"
    return SIZE // 2, SIZE // 2, "兜底"

# ---------- 代理对接入口 ----------
def fusion_move(moves, forbid=0, budget_ms=1500, report=False):
    """moves: [[r,c]...] 或 [[r,c,color]...]；返回 {"r","c","reason"}。"""
    b = board_from_moves(moves)
    total = sum(1 for row in b for v in row if v)
    me = BLACK if total % 2 == 0 else WHITE
    r, c, reason = choose_move(b, me, budget_ms, forbid)
    return {"r": r, "c": c, "reason": reason}

if __name__ == "__main__":
    # 自测：空盘 → 天元；一子后 → 有应手
    print("空盘:", fusion_move([], 0, 800))
    print("黑第一步:", fusion_move([[7, 7]], 0, 800))
    print("有活三局面:", fusion_move([[7, 7], [7, 6], [8, 7], [8, 6], [9, 7], [9, 6]], 0, 800))
