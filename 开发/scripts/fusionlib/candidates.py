# -*- coding: utf-8 -*-
"""候选点生成与威胁点枚举（移植 Worker _wrCandidates / _wrWinMoves /
_wrVcfMoves / _wrVctMoves / _wrScanThreats / _countLiveFour）。

候选只取已有棋子 2 格邻域内空点（保住跳型关键点，不收敛到 1 格）；基础启发分
不调用 threat_of（廉价），威胁点枚举（VCF/VCT）才做落子棋型判定。

性能（fusion-2.1）：
1. _collect 是全引擎第一热点（每个搜索节点、每次 win_moves 都要调用）。旧实现
   每次分配两张 15×15 数组，并对每个邻格调用 in_board / max / abs。现改为
   「预计算邻格表 + 脏格时间戳复用缓冲」：只清零本次真正写过的格子，坐标、边界
   判断、距离权重全部查表。输出顺序与分值与旧版逐项一致（同分排序依赖收集顺序）。
2. win_moves / vcf_moves / vct_moves 原本各自扫描一遍全盘威胁（一次约 10ms）。
   现合并成一次 `_scan`：一遍 _collect 同时产出三个结果，并按 (Zobrist, 颜色)
   缓存。引擎每手要连续调用三者，算杀（VCT）递归里也会重复访问同一局面，
   合并 + 缓存后这部分开销降到原来的 1/3 左右。
3. 缓冲区改为线程局部：代理是多线程的，模块级脏格数组会被并发写坏。
"""

import threading

from .board import (SIZE, EMPTY, BLACK, WHITE, DIRS4, NEIGH2, NEIGH2F, RAY4F,
                    in_board, check_win_at, compute_hash)
from .patterns import (threat_of, is_forbidden, line_strs_at, major_threat_strs,
                       has_four_pat)

WR_MIN_HEUR = 3.0

# 坐标与位置奖励都查表：_collect 是全引擎调用最频繁的函数，省掉每次 divmod 与
# 两个 abs、一次 max（原实现每候选点都算一遍）。
_RC = [(i // SIZE, i % SIZE) for i in range(SIZE * SIZE)]
_POSB = [6.0 - max(abs(i // SIZE - 7), abs(i % SIZE - 7)) * 0.3
         for i in range(SIZE * SIZE)]

_local = threading.local()

# 合并扫描缓存：key=(Zobrist, color) -> (wins, vcf_sorted, vct_sorted)
_SCAN_CACHE = {}
_SCAN_LIMIT = 3000


def _scratch():
    """线程局部的脏格缓冲：(分值表, 时间戳表, 代计数器)。"""
    s = getattr(_local, "scratch", None)
    if s is None:
        s = ([0.0] * (SIZE * SIZE), [0] * (SIZE * SIZE), [0])
        _local.scratch = s
    return s


def must_block_points(flat, opp, opp_stones):
    """所有「对方 >=3 连的延长线」空点集合（活三/冲四必堵点）。

    旧实现在候选循环里对每个点做 4 方向射线扫描（每次 _collect 约 32µs，占其六成）。
    等价改写为「遍历对方棋子的极大连续段，把段长累加到段两端的空点上」：空点两侧
    段长之和 >=3 即必堵（旧口径 = 该点两侧连续对方子数相加，含「两边各一段、中间
    夹一个空点」的跳三）。对方棋子通常只有 10~20 个，远比候选点（70~90）少。
    """
    acc = {}
    rays = RAY4F
    for si in opp_stones:
        for di, (pos_ray, neg_ray) in enumerate(rays[si]):
            if neg_ray and flat[neg_ray[0]] == opp:
                continue                     # 不是该方向连续段的起点，跳过（段只数一次）
            f = 0
            for j in pos_ray:
                if flat[j] != opp:
                    break
                f += 1
            L = 1 + f                        # 该极大段长度
            if f < len(pos_ray):
                j = pos_ray[f]               # 段尾延长点
                key = j * 4 + di             # 按方向分别累计：跨方向的连子不能相加
                acc[key] = acc.get(key, 0) + L
            if neg_ray:
                j = neg_ray[0]               # 段首延长点
                key = j * 4 + di
                acc[key] = acc.get(key, 0) + L
    return {key >> 2 for key, c in acc.items() if c >= 3}


def _collect(board, me, flat=None, stones=None):
    """收集 2 格邻域空点并打基础启发分，返回按分降序的 [(r, c, h)]（不 cap、不滤禁手）。

    flat / stones 是可选加速通道：搜索里由 EvalState 维护的扁平棋盘与棋子下标表，
    省掉每次「扫 225 格找子」与二维寻址。两者必须与 board 同步（EvalState 保证），
    不传则内部现建一份扁平表，输出与传表时逐项一致。
    """
    opp = 3 - me
    if flat is None:
        flat = [v for row in board for v in row]
    H, stamp, gen_box = _scratch()
    gen_box[0] += 1
    gen = gen_box[0]
    items = []
    opp_stones = []
    nb2 = NEIGH2F
    if stones is None:
        stone_iter = [i for i in range(SIZE * SIZE) if flat[i]]
    else:
        stone_iter = sorted(stones)     # 行优先顺序 = 旧实现的全盘扫描顺序，保证同分次序不变
    for si in stone_iter:
        if flat[si] == me:
            w_near = 12                  # 3 * 4
            w_far = 3
        else:
            w_near = 8                   # 2 * 4
            w_far = 2
            opp_stones.append(si)
        for (j, is_near) in nb2[si]:
            if flat[j]:
                continue
            if stamp[j] != gen:
                stamp[j] = gen
                H[j] = 0.0
                items.append(j)
            H[j] += w_near if is_near else w_far

    blocks = must_block_points(flat, opp, opp_stones) if opp_stones else ()
    posb = _POSB
    rc = _RC
    scored = []
    for idx in items:
        h = H[idx] + posb[idx]
        # 对方 >=3 连延长线 = 活三/冲四必堵点，高权防止被己方邻域高分挤出候选
        if idx in blocks:
            h += 200000.0
        # 注：成五 / 堵五不在此对每点落子判定（那是搜索热点、且与 win_moves 重复）；
        # 成五由 engine/win_moves 显式处理，搜索树内由落子后的 check_win_at 单点判定。
        scored.append((rc[idx][0], rc[idx][1], h))

    scored.sort(key=lambda x: x[2], reverse=True)
    return scored


def _win_points(board, color):
    """只找一步成五点：四向连续子计数（>=5 即成五），不建串、不做棋型判定。

    五是纯连续棋型（不存在跳五），射线计数与 check_win_at / 串内 "11111"
    完全等价。VCF 递归里 win_moves(对方)/win_moves(我方) 每个节点各调一次，
    旧版为此付出整盘棋型分类的代价；现在只付每候选约 8~16 次扁平表取值。
    遍历顺序 = _collect 顺序，输出与完整扫描的 wins 逐项一致。
    """
    flat = [v for row in board for v in row]
    rays = RAY4F
    wins = []
    for (r, c, _hh) in _collect(board, color, flat=flat):
        si = r * SIZE + c
        for pos_ray, neg_ray in rays[si]:
            cnt = 1
            for j in pos_ray:
                if flat[j] != color:
                    break
                cnt += 1
            if cnt >= 5:
                wins.append((r, c))
                break
            for j in neg_ray:
                if flat[j] != color:
                    break
                cnt += 1
            if cnt >= 5:
                wins.append((r, c))
                break
    return wins


def _scan(board, color, full=True):
    """按需扫描：wins（射线快判）/ VCF / VCT 候选，按 (局面, 颜色) 缓存。

    fusion-2.4 热路径改造（剖析显示本函数占真实对局 69% 累计时间）：
    1. **懒分类**：win_moves 只要成五点，用 _win_points 射线快判，不做棋型
       分类；vcf_moves / vct_moves 才触发完整分类。缓存条目 [wins, vcf, vct]，
       vcf/vct 为 None 表示尚未分类，后续按需补齐。VCF 递归每节点 2 次
       win_moves 不再付整盘分类成本。
    2. **一次建串**：完整分类里每候选只建一次 4 条 9 格串（旧版 check_win_at
       射线 + threat_of 内部重复建串）；成五用串内 "11111"（9 格窗必含中心子，
       与 check_win_at 等价）；串内己方子数 < 3 的候选不可能成三/四，直接跳过
       棋型判定——布局期绝大多数候选在此出局。
    候选遍历顺序、分类与排序逻辑不变，输出与旧版逐项一致
    （scripts/verify_scan_equiv.py 守门）。
    """
    h = compute_hash(board)
    key = (h, color)
    got = _SCAN_CACHE.get(key)
    if got is not None and (got[1] is not None or not full):
        return got

    if not full:
        res = [_win_points(board, color), None, None]
    else:
        wins = []
        vcf = []
        vct = []
        for (r, c, _hh) in _collect(board, color):
            board[r][c] = color
            strs = line_strs_at(board, r, c, color)
            board[r][c] = EMPTY
            five = False
            hot = False
            for s in strs:
                n = s.count("1")
                if n >= 5 and "11111" in s:
                    five = True
                    break
                if n >= 3:
                    hot = True
            if five:
                wins.append((r, c))
                vcf.append((r, c, 1e9))
                vct.append((r, c, 1e9))
                continue
            if not hot:
                continue
            th = major_threat_strs(strs)
            fo = th["fourOpen"]
            fr = th["fourRush"]
            tl = th["threeLive"]
            if fo >= 1:
                vcf.append((r, c, 1e8 + fo * 1e7))
                vct.append((r, c, 1e8))
            elif fr >= 1:
                vcf.append((r, c, 1e7 + fr * 1e6))
                vct.append((r, c, 1e7 + tl * 1e6))
            elif tl >= 1:
                vct.append((r, c, 1e6))

        vcf.sort(key=lambda x: x[2], reverse=True)
        vct.sort(key=lambda x: x[2], reverse=True)
        res = [wins,
               [(r, c) for (r, c, _s) in vcf],
               [(r, c) for (r, c, _s) in vct]]
    if len(_SCAN_CACHE) > _SCAN_LIMIT:
        _SCAN_CACHE.clear()
    _SCAN_CACHE[key] = res
    return res


def reset_scan_cache():
    _SCAN_CACHE.clear()


def candidate_moves(board, limit, me, forbid=0, flat=None, stones=None):
    """排序 + 弱阈丢弃 + cap 后的候选坐标列表；renju 下黑棋过滤禁手点。"""
    scored = _collect(board, me, flat=flat, stones=stones)
    out = []
    for (r, c, h) in scored:
        if h < WR_MIN_HEUR:
            break
        if forbid and me == BLACK and is_forbidden(board, r, c):
            continue
        out.append((r, c))
        if len(out) >= limit:
            break
    return out


def win_moves(board, color):
    """color 一步成五的全部空点（去重，成五点在 renju 下对黑也合法，不过滤禁手）。"""
    return list(_scan(board, color, full=False)[0])


def vcf_moves(board, color):
    """VCF 候选：落子后成五 / 活四 / 冲四（含断四）的点，按威胁强度降序。"""
    return list(_scan(board, color)[1])


def vct_moves(board, color, cap=8):
    """VCT 候选：落子后成五 / 活四 / 冲四 / 活三的点，按强度降序并 cap。"""
    return _scan(board, color)[2][:cap]


def scan_threats(board, color):
    """快判一手是否能成四三 / 双冲四（候选点落子后统计）。"""
    t = {"fourThree": 0, "doubleFour": 0}
    for (r, c, _h) in _collect(board, color):
        board[r][c] = color
        th = threat_of(board, r, c, color)
        board[r][c] = EMPTY
        if th["fourRush"] >= 2:
            t["doubleFour"] = 1
        if th["fourRush"] >= 1 and th["threeLive"] >= 1:
            t["fourThree"] = 1
    return t


def count_live_four(board, color):
    """全盘已成型活四（011110）的数量（线扫描，命中段 mark 防重复）。"""
    cnt = 0
    from .evaluate import get_lines
    for line in get_lines(board):
        s = []
        for ch in line:
            v = ord(ch) - 48
            s.append("1" if v == color else ("2" if v == (3 - color) else "0"))
        s = "".join(s)
        while "011110" in s:
            i = s.index("011110")
            cnt += 1
            s = s[:i] + "######" + s[i + 6:]
    return cnt
