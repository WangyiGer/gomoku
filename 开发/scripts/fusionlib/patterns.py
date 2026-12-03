# -*- coding: utf-8 -*-
"""棋型检测（含跳型）与禁手判定 —— 整个引擎的地基。

与浏览器端 src/core/rules.js 保持同一套判定口径（该实现经过残局库与自对弈验证），
本文件必须与其完全一致；native_vs_js_check.py 会用数千随机局面与 JS threatOf 对拍，
要求 100% 一致，故修改本文件前务必先跑对拍。

字符约定（与 JS 相同）：
    '1' 我方棋子   '0' 空点   '2' 对方棋子 / 棋盘外（墙等价于对方封堵）
"""

import re

from .board import SIZE, EMPTY, BLACK, WHITE, DIRS4, DIR_IDX, LINE4, in_board

# 线扫描棋型 -> 分值，顺序即匹配优先级（长 / 强棋型在前，匹配后 mark 成 '#'，
# 防止短模式吞掉长模式——这是棋型检测最大的坑）。与 rules.PATTERNS 完全一致。
PATTERNS = [
    (re.compile(r"11111"), 10_000_000),          # 五连
    (re.compile(r"011110"), 1_000_000),           # 活四
    (re.compile(r"011112|211110"), 65_000),       # 冲四
    (re.compile(r"011101|10111|11011|11101"), 50_000),   # 断四
    (re.compile(r"01110"), 15_000),               # 活三（直）
    (re.compile(r"010110|011010"), 13_500),       # 活三（跳）
    (re.compile(r"001110|011100"), 5_000),        # 半活三
    (re.compile(r"010112|011012|211010"), 1_300),  # 眠三（跳）
    (re.compile(r"211100|001112"), 1_000),        # 眠三
    (re.compile(r"10011|11001|10101"), 800),      # 断三
    (re.compile(r"001100|0010100"), 800),         # 活二
    (re.compile(r"010010"), 640),                 # 活二（远跳）
    (re.compile(r"21100|00112"), 100),            # 眠二
    (re.compile(r"001010|010100"), 80),           # 半眠二
]

# threat_of 返回字段顺序
THREAT_FIELDS = ("five", "fourOpen", "fourRush", "threeLive", "threeSleep", "twoLive")

_CS = ("0", "1", "2")
# 原始数字串 -> 相对 color 的串：1=我方 2=对方 0=空
_TRANS = {2: str.maketrans("012", "021")}
# 格子原始值(0/1/2) -> 该方视角字符
_MAP = (("0", "1", "2"), ("0", "2", "1"))


# 线分缓存：同一条线在搜索里会被反复评估（转置、相邻局面共用线），
# 14 条正则 × 58 条线是评估里最贵的一段，命中缓存后只剩一次字典查找。
_LS_CACHE = {}
_LS_LIMIT = 200000

# 已成型威胁分类（与 evaluate._SHAPE_GROUPS 同口径，按强度从高到低匹配）
_SHAPE_RX = (
    (re.compile(r"11111"),),
    (re.compile(r"011110"),),
    (re.compile(r"011112|211110|011101|10111|11011|11101"),),
    (re.compile(r"01110|010110|011010"),),
)
_SHAPE_CACHE = {}
_SHAPE_LIMIT = 200000


def reset_line_cache():
    _LS_CACHE.clear()


def line_score(line_str, color):
    """一条数字字符串（'0'/'1'/'2'）相对 color 的棋型分（含跳型）。

    与 rules.lineScore 一致：先把串重映射为 1=color / 2=对方 / 0=空，再按 PATTERNS
    从强到弱全局匹配，命中段替换为 '#' 避免重复计数。
    """
    key = (line_str, color)
    cached = _LS_CACHE.get(key)
    if cached is not None:
        return cached
    # 稀疏快速预检：一条线上任一方都不足 2 子，则不可能形成二以上棋型，直接 0，
    # 省掉 14 条正则（评估被搜索高频调用，这是最大的廉价剪枝）。
    if line_str.count(_CS[color]) < 2 and line_str.count(_CS[3 - color]) < 2:
        _LS_CACHE[key] = 0
        return 0
    # 重映射用 str.translate（C 实现）：color=1 时是恒等映射，直接复用原串
    s = line_str if color == 1 else line_str.translate(_TRANS[2])
    score = 0
    for rx, val in PATTERNS:
        while True:
            m = rx.search(s)
            if not m:
                break
            score += val
            s = s[:m.start()] + ("#" * (m.end() - m.start())) + s[m.end():]
    if len(_LS_CACHE) > _LS_LIMIT:
        _LS_CACHE.clear()
    _LS_CACHE[key] = score
    return score


def line_shapes(line_str, color):
    """一条线相对 color 的**已成型**威胁计数：(five, fourOpen, fourRush, threeLive)。

    与 evaluate._line_shape_counts 同口径：强模式先匹配并把命中段 mark 成 '#'，
    避免活四 011110 被重复算成活三 01110。按 (线串, 颜色) 记忆化——搜索里同一条
    线在相邻局面会反复出现，命中后只剩一次字典查找。
    """
    key = (line_str, color)
    got = _SHAPE_CACHE.get(key)
    if got is not None:
        return got
    s = line_str if color == 1 else line_str.translate(_TRANS[2])
    counts = []
    for pats in _SHAPE_RX:
        n = 0
        for rx in pats:
            while True:
                m = rx.search(s)
                if not m:
                    break
                n += 1
                s = s[:m.start()] + ("#" * (m.end() - m.start())) + s[m.end():]
        counts.append(n)
    out = tuple(counts)
    if len(_SHAPE_CACHE) > _SHAPE_LIMIT:
        _SHAPE_CACHE.clear()
    _SHAPE_CACHE[key] = out
    return out


def has_four_pat(s):
    """9 格串内任一 5 格窗口含 4 个 '1' 与 1 个 '0'（冲四，含跳四 XX.XX / X.XXX）。

    等价改写：这样的 5 窗口必是下面 5 种排列之一，全部走 C 层子串查找，比逐窗口
    数数快 5~8 倍。刻意不用 "1111" 粗判——"11111"（成五）也含 1111，会被误判成
    四，导致禁手判定把成五当成双四。
    """
    return ("11110" in s or "01111" in s or "11101" in s
            or "11011" in s or "10111" in s)


def has_live_three_pat(s):
    """活三：直活三 01110，或两端开放的跳活三 10110 / 11010（与旧实现逐字等价）。"""
    return ("01110" in s or "010110" in s or "110100" in s
            or s.startswith("10110") or s.endswith("11010"))


def _line_string(board, r, c, dr, dc, color):
    """过 (r,c) 沿 (dr,dc) 取 k=-4..4 的 9 格串，越界 / 对方记 '2'。"""
    return _line_string_cells(board, LINE4[r * SIZE + c][DIR_IDX[(dr, dc)]], color)


def _line_string_cells(board, cells, color):
    """按预计算的 9 格坐标取串（热路径：省掉 9 次 in_board 与坐标乘法）。"""
    m = _MAP[color - 1]
    return "".join([("2" if cell is None else m[board[cell[0]][cell[1]]])
                    for cell in cells])


def threat_of(board, r, c, color, need_minor=True):
    """统计过 (r,c) 四条线的最强棋型（调用前 board[r][c] 须已置为 color）。

    返回 dict：five / fourOpen / fourRush / threeLive / threeSleep / twoLive 的方向计数。
    每方向只记最强一类，与 rules.threatOf 完全一致。

    need_minor=False 是给候选扫描（_scan / leaf_has_four）用的快路径：调用方只关心
    「成五 / 活四 / 冲四 / 活三」这四档，命中不了就没必要再算眠三与活二——省掉每方向
    5 个 5 格窗口的 Python 循环，实测 threat_of 从 ~25µs 降到 ~11µs（这条路径占
    fusion 全部 threat_of 调用的 95% 以上）。
    """
    t = {"five": 0, "fourOpen": 0, "fourRush": 0,
         "threeLive": 0, "threeSleep": 0, "twoLive": 0}
    for cells in LINE4[r * SIZE + c]:
        s = _line_string_cells(board, cells, color)
        # 成五用 C 层子串判定，比 re.search 快约 3 倍（语义完全相同）
        if "11111" in s:
            t["five"] += 1
        elif "011110" in s:
            t["fourOpen"] += 1
        elif has_four_pat(s):
            t["fourRush"] += 1
        elif has_live_three_pat(s):
            t["threeLive"] += 1
        elif not need_minor:
            continue
        else:
            sleep3 = False
            for i in range(5):
                o = 0
                z = 0
                for j in range(i, i + 5):
                    if s[j] == "1":
                        o += 1
                    elif s[j] == "0":
                        z += 1
                if o == 3 and z == 1:
                    sleep3 = True
                    break
            if sleep3:
                t["threeSleep"] += 1
            elif "0110" in s:
                t["twoLive"] += 1
    return t


def place_threat(board, r, c, color):
    """临时在空点 (r,c) 落 color，返回其 threat_of，再还原（不修改入参）。"""
    board[r][c] = color
    try:
        return threat_of(board, r, c, color)
    finally:
        board[r][c] = EMPTY


def line_strs_at(board, r, c, color):
    """过 (r,c) 四条线的 9 格串（调用前 board[r][c] 须已置 color）。

    供热路径一次建串、多处复用：_scan 旧实现对每个候选先 check_win_at（射线 +
    in_board）再 threat_of（内部重新建一遍同样的 4 条串），同一份串建了两次。
    """
    return tuple(_line_string_cells(board, cells, color)
                 for cells in LINE4[r * SIZE + c])


def major_threat_strs(strs):
    """用已建好的 4 条线串做四档威胁计数，与 threat_of(need_minor=False) 完全同口径。

    每方向只记最强一类（five > fourOpen > fourRush > threeLive），眠三/活二恒 0。
    所有被检棋型（长 5/6 格）在 9 格串里必然覆盖中心落子点，因此调用方可先用
    「串内己方子数 < 3 则不可能成三/四」做廉价粗筛，不会漏判。
    """
    five = fo = fr = tl = 0
    for s in strs:
        if "11111" in s:
            five += 1
        elif "011110" in s:
            fo += 1
        elif has_four_pat(s):
            fr += 1
        elif has_live_three_pat(s):
            tl += 1
    return {"five": five, "fourOpen": fo, "fourRush": fr,
            "threeLive": tl, "threeSleep": 0, "twoLive": 0}


def threat_shape_view(board, r, c, color):
    """残局判定三档视图：{five, four(活四+冲四), openThree(含跳活三)}。"""
    t = threat_of(board, r, c, color)
    return {"five": t["five"],
            "four": t["fourOpen"] + t["fourRush"],
            "openThree": t["threeLive"]}


def is_forbidden(board, r, c):
    """黑棋禁手（仅对黑成立）：长连 / 双四 / 双三。与 rules.isForbidden 同一判定口径。

    调用前 (r,c) 须为空；函数临时置黑、判定后还原。白棋永不禁手。
    """
    if board[r][c] != EMPTY:
        return False
    board[r][c] = BLACK
    try:
        fours = 0
        threes = 0
        for dr, dc in DIRS4:
            cnt = 1
            rr, cc = r - dr, c - dc
            while in_board(rr, cc) and board[rr][cc] == BLACK:
                cnt += 1
                rr -= dr
                cc -= dc
            rr, cc = r + dr, c + dc
            while in_board(rr, cc) and board[rr][cc] == BLACK:
                cnt += 1
                rr += dr
                cc += dc
            if cnt >= 6:
                return True
            s = _line_string(board, r, c, dr, dc, BLACK)
            if has_four_pat(s):
                fours += 1
            if has_live_three_pat(s):
                threes += 1
        return fours >= 2 or threes >= 2
    finally:
        board[r][c] = EMPTY
