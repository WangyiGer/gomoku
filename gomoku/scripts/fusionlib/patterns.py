# -*- coding: utf-8 -*-
"""棋型检测（含跳型）与禁手判定 —— 整个引擎的地基。

1:1 移植自浏览器端 src/core/rules.js（该实现经过残局库与自对弈验证），口径必须
与其完全一致；native_vs_js_check.py 会用数千随机局面与 JS threatOf 对拍，要求 100%
一致，故修改本文件前务必先跑对拍。

字符约定（与 JS 相同）：
    '1' 我方棋子   '0' 空点   '2' 对方棋子 / 棋盘外（墙等价于对方封堵）
"""

import re

from .board import SIZE, EMPTY, BLACK, WHITE, DIRS4, in_board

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


def line_score(line_str, color):
    """一条数字字符串（'0'/'1'/'2'）相对 color 的棋型分（含跳型）。

    与 rules.lineScore 一致：先把串重映射为 1=color / 2=对方 / 0=空，再按 PATTERNS
    从强到弱全局匹配，命中段替换为 '#' 避免重复计数。
    """
    # 稀疏快速预检：一条线上任一方都不足 2 子，则不可能形成二以上棋型，直接 0，
    # 省掉 14 条正则（评估被搜索高频调用，这是最大的廉价剪枝）。
    if line_str.count(str(color)) < 2 and line_str.count(str(3 - color)) < 2:
        return 0
    opp = 3 - color
    chars = []
    for ch in line_str:
        v = ord(ch) - 48 if ch in "012" else int(ch)
        if v == color:
            chars.append("1")
        elif v == opp:
            chars.append("2")
        else:
            chars.append("0")
    s = "".join(chars)
    score = 0
    for rx, val in PATTERNS:
        while True:
            m = rx.search(s)
            if not m:
                break
            score += val
            s = s[:m.start()] + ("#" * (m.end() - m.start())) + s[m.end():]
    return score


def has_four_pat(s):
    """9 格串内任一 5 格窗口含 4 个 '1' 与 1 个 '0'（冲四，含跳四 XX.XX / X.XXX）。"""
    for i in range(5):
        ones = 0
        zeros = 0
        for j in range(i, i + 5):
            if s[j] == "1":
                ones += 1
            elif s[j] == "0":
                zeros += 1
        if ones == 4 and zeros == 1:
            return True
    return False


def has_live_three_pat(s):
    """活三：直活三 01110，或两端开放的跳活三 10110 / 11010。"""
    if "01110" in s:
        return True
    for i in range(5):
        w = s[i:i + 5]
        if w == "10110" and (i == 0 or s[i - 1] == "0"):
            return True
        if w == "11010" and (i + 5 >= 9 or s[i + 5] == "0"):
            return True
    return False


def _line_string(board, r, c, dr, dc, color):
    """过 (r,c) 沿 (dr,dc) 取 k=-4..4 的 9 格串，越界 / 对方记 '2'。"""
    parts = []
    for k in range(-4, 5):
        rr, cc = r + dr * k, c + dc * k
        if not in_board(rr, cc):
            parts.append("2")
        else:
            v = board[rr][cc]
            parts.append("1" if v == color else ("0" if v == EMPTY else "2"))
    return "".join(parts)


def threat_of(board, r, c, color):
    """统计过 (r,c) 四条线的最强棋型（调用前 board[r][c] 须已置为 color）。

    返回 dict：five / fourOpen / fourRush / threeLive / threeSleep / twoLive 的方向计数。
    每方向只记最强一类，与 rules.threatOf 完全一致。
    """
    t = {"five": 0, "fourOpen": 0, "fourRush": 0,
         "threeLive": 0, "threeSleep": 0, "twoLive": 0}
    for dr, dc in DIRS4:
        s = _line_string(board, r, c, dr, dc, color)
        if re.search(r"11111", s):
            t["five"] += 1
        elif "011110" in s:
            t["fourOpen"] += 1
        elif has_four_pat(s):
            t["fourRush"] += 1
        elif has_live_three_pat(s):
            t["threeLive"] += 1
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


def threat_shape_view(board, r, c, color):
    """残局判定三档视图：{five, four(活四+冲四), openThree(含跳活三)}。"""
    t = threat_of(board, r, c, color)
    return {"five": t["five"],
            "four": t["fourOpen"] + t["fourRush"],
            "openThree": t["threeLive"]}


def is_forbidden(board, r, c):
    """黑棋禁手（仅对黑成立）：长连 / 双四 / 双三。移植自 rules.isForbidden。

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
