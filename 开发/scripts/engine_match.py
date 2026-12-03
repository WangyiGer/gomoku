#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""engine_match.py —— 五子棋引擎棋力对弈台（fusion-2.0 棋力验证主工具）。

用途
====
用固定赛制量化自研融合引擎 fusion 的棋力，而不是凭感觉：
  * 新版 fusion vs 旧版 fusion_engine_v1（回归对照，证明升级确实变强）；
  * 新版 fusion vs 本地 Gomocup 引擎（rapfi / rapfi25，经本地代理 HTTP 调用）。

赛制：双方各执黑、白各 ``--games`` 局（默认每方 8 局，共 16 局/对），黑先；
步限 ``--max-moves``（默认 100，满盘判和）；任何引擎超时 / 异常 / 返回非法落点，
用一个合法空点兜底并记一次 illegal（绝不让单局卡死或崩掉整轮测试）。

用法
====
  # 新版 vs 旧版（纯进程内，不需启动代理，最快）
  python scripts/engine_match.py --a fusion --b fusion_v1 --games 8 --budget 800

  # 新版 vs rapfi 1 秒档（需先启动本地代理 gomoku_llm_server，端口 8766）
  python scripts/engine_match.py --a fusion --b rapfi --games 6 --budget 1000

可选引擎名：fusion / fusion_v1（进程内）；rapfi / rapfi25 / figrid / yixin / yixin18（HTTP）。
"""
import argparse
import json
import os
import random
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)                          # gomoku 根（v1 反向 import gomoku_llm_server）
for _p in (HERE, REPO):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from fusionlib.board import SIZE, new_board, check_win_at  # noqa: E402

HTTP_ENGINES = {"rapfi", "rapfi25", "figrid", "yixin", "yixin18"}
PROXY_URL = "http://127.0.0.1:8766/ask_engine"


def load_native(name):
    if name == "fusion":
        import fusion_engine as mod
        return mod
    if name == "fusion_v1":
        import fusion_engine_v1 as mod
        return mod
    raise KeyError(name)


def make_provider(name, budget, forbid, url):
    """返回 provider(moves) -> (r, c, ms)。"""
    if name in HTTP_ENGINES:
        def provider(moves):
            body = json.dumps({"moves": moves, "timeout": budget,
                               "engine": name, "forbid": bool(forbid),
                               "ultra": name == "rapfi25"}).encode("utf-8")
            req = urllib.request.Request(url, data=body,
                                         headers={"Content-Type": "application/json"})
            t0 = time.time()
            with urllib.request.urlopen(req, timeout=max(60, budget // 1000 + 30)) as resp:
                r = json.loads(resp.read().decode("utf-8"))
            ms = (time.time() - t0) * 1000
            if not r.get("ok"):
                raise RuntimeError("engine %s: %s" % (name, r.get("err")))
            return r["move"]["r"], r["move"]["c"], ms
        return provider

    mod = load_native(name)

    def provider(moves):
        t0 = time.time()
        fm = mod.fusion_move([list(x) for x in moves], forbid, budget)
        ms = (time.time() - t0) * 1000
        return fm["r"], fm["c"], ms
    return provider


def fallback_move(moves, rng):
    """引擎给出非法落点时的合法兜底：优先已有棋子邻域空点，否则随机空点。"""
    occ = set((r, c) for r, c in moves)
    near = []
    for (r, c) in list(occ):
        for dr in range(-1, 2):
            for dc in range(-1, 2):
                rr, cc = r + dr, c + dc
                if 0 <= rr < SIZE and 0 <= cc < SIZE and (rr, cc) not in occ:
                    near.append((rr, cc))
    if near:
        return rng.choice(near)
    empties = [(r, c) for r in range(SIZE) for c in range(SIZE) if (r, c) not in occ]
    return rng.choice(empties) if empties else (7, 7)


def opening_prefix(rng, open_plies):
    """生成确定性引擎下的多样化开局前缀，避免「多局=同一局重复」。

    黑第 1 手固定天元（标准）；其后 open_plies-1 手在中心 5x5（坐标 5..9）内
    交替随机落合法点，接近真实开局多样性，再交由引擎接管。返回 [[r,c],...]（黑先）。
    """
    occ = {(7, 7)}
    moves = [(7, 7)]
    center = [(r, c) for r in range(5, 10) for c in range(5, 10)]
    while len(moves) < open_plies:
        cand = [p for p in center if p not in occ]
        if not cand:
            break
        p = rng.choice(cand)
        occ.add(p)
        moves.append(p)
    return [list(p) for p in moves]


def play(black, white, providers, budget, forbid, max_moves, seed, open_plies=4):
    """下一局。black/white 为引擎名。返回 (winner_name 或 'draw', 手数, 统计)。"""
    rng = random.Random(seed)
    illegal = {black: 0, white: 0}
    timings = {black: [], white: []}
    board = new_board()
    moves = opening_prefix(rng, open_plies) if open_plies > 0 else []
    for i, (r, c) in enumerate(moves):
        board[r][c] = 1 if i % 2 == 0 else 2
    for i in range(len(moves), max_moves):
        name = black if i % 2 == 0 else white
        color = 1 if i % 2 == 0 else 2
        pt = None
        try:
            r, c, ms = providers[name](moves)
            timings[name].append(ms)
            if 0 <= r < SIZE and 0 <= c < SIZE and (r, c) not in set((x, y) for x, y in moves):
                pt = (r, c)
        except Exception as e:
            sys.stderr.write("    [%s] 走子异常: %s -> 兜底\n" % (name, e))
        if pt is None:
            illegal[name] += 1
            pt = fallback_move(moves, rng)
        moves.append(list(pt))
        board[pt[0]][pt[1]] = color
        if check_win_at(board, pt[0], pt[1]):
            return name, len(moves), illegal, timings
    return "draw", len(moves), illegal, timings


def percentile(xs, p):
    if not xs:
        return 0.0
    xs = sorted(xs)
    k = int(round((len(xs) - 1) * p))
    return xs[k]


def match(a, b, games, budget, forbid, max_moves, url, open_plies=4):
    """跑一轮 a/b 对弈，返回结构化统计（P2f 的 elo_rate.py 复用）。

    返回 dict：
      result  {a: 胜, b: 胜, "draw": 和}
      games   总对局数（= 2 × games）
      plies   每局手数
      illegal {引擎: 非法/兜底次数}
      timings {引擎: {p50, p95, max, n}}
      winrate {引擎: 胜率}
    """
    providers = {n: make_provider(n if n in HTTP_ENGINES else n, budget, forbid, url)
                 for n in (a, b)}
    # 顺序：A 执黑 games 局，再 A 执白 games 局
    pairings = [(a, b)] * games + [(b, a)] * games
    result = {a: 0, b: 0, "draw": 0}
    illegal = {a: 0, b: 0}
    timings = {a: [], b: []}
    plies = []
    for idx, (bk, wt) in enumerate(pairings):
        winner, n, ill, tm = play(bk, wt, providers, budget, forbid, max_moves,
                                  1000 + idx * 37, open_plies)
        side = "黑" if bk == a else "白"
        if winner in result:
            result[winner] += 1
        for k in ill:
            illegal[k] += ill[k]
        for k in tm:
            timings[k].extend(tm[k])
        plies.append(n)
        print("  局%2d  %s执%s vs %s执%s -> %s 胜（%d手）"
              % (idx + 1, bk, "黑", wt, "白", winner, n), flush=True)
    total = len(pairings)
    print("\n===== %s vs %s（budget=%dms forbid=%d，共%d局）=====" % (a, b, budget, forbid, total))
    print("  %s 胜 %d 局（%.0f%%）；%s 胜 %d 局（%.0f%%）；和 %d 局"
          % (a, result.get(a, 0), 100.0 * result.get(a, 0) / total,
             b, result.get(b, 0), 100.0 * result.get(b, 0) / total,
             result.get("draw", 0)))
    for n in (a, b):
        print("  %-10s 非法/兜底 %d 次；每手 P50 %.0fms / P95 %.0fms / max %.0fms"
              % (n, illegal[n], percentile(timings[n], 0.5),
                 percentile(timings[n], 0.95), max(timings[n] or [0])))
    print("  平均手数 %.1f" % (sum(plies) / float(len(plies))))
    return {
        "a": a, "b": b, "games": total,
        "result": result,
        "winrate": {a: result.get(a, 0) / float(total),
                    b: result.get(b, 0) / float(total)},
        "illegal": illegal,
        "plies": plies,
        "timings": {n: {"p50": percentile(timings[n], 0.5),
                        "p95": percentile(timings[n], 0.95),
                        "max": max(timings[n] or [0]),
                        "n": len(timings[n])} for n in (a, b)},
    }


def main():
    ap = argparse.ArgumentParser(description="五子棋引擎棋力对弈台")
    ap.add_argument("--a", default="fusion")
    ap.add_argument("--b", default="fusion_v1")
    ap.add_argument("--games", type=int, default=8, help="每方执黑局数（总对局=2×games）")
    ap.add_argument("--budget", type=int, default=800, help="每手思考预算 ms")
    ap.add_argument("--forbid", type=int, default=0, help="0 无禁手 / 1 有禁手")
    ap.add_argument("--max-moves", type=int, default=100)
    ap.add_argument("--open-plies", type=int, default=4,
                    help="随机开局前缀手数（黑1固定天元），0=都从天元开始（确定性会多局重复）")
    ap.add_argument("--url", default=PROXY_URL)
    args = ap.parse_args()
    match(args.a, args.b, args.games, args.budget, args.forbid, args.max_moves,
          args.url, args.open_plies)


if __name__ == "__main__":
    main()
