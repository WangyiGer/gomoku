#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""elo_rate.py —— 引擎等级分（Bradley-Terry）离线拟合。

用途
====
把 engine_match.py 的两两对弈结果汇总成一个统一的 Elo 榜：
  * 每个引擎两两对局（随机开局、双方交换黑白）；
  * 用 Bradley-Terry 逻辑模型迭代拟合相对强度；
  * 以 --anchor 引擎为基准（默认第一台引擎）换算成 Elo 分；
  * 只写 data/elo.json，供页面「AI 对战 → 引擎等级分」只读展示。

用法
====
  # 最快验证（纯进程内，不需要代理）
  python scripts/elo_rate.py --engines fusion,fusion_v1 --games 2 --budget 200

  # 三引擎完整榜（rapfi25 需要先启动本地代理 8766）
  python scripts/elo_rate.py --engines fusion,rapfi25,figrid --games 6 --budget 1000

注意
====
* 对局数越大越稳；每对 2×games 局，N 台引擎共 C(N,2) 对，耗时会相乘。
* 结果不是绝对棋力，只反映本赛制（预算/禁手/开局）下的相对强弱。
"""
import argparse
import itertools
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
for _p in (HERE, REPO):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from engine_match import HTTP_ENGINES, PROXY_URL, match  # noqa: E402

NATIVE_ENGINES = {"fusion", "fusion_v1"}
ALL_ENGINES = NATIVE_ENGINES | HTTP_ENGINES


def fit_bt(pairs, engines, rounds=400):
    """Bradley-Terry：P(i 胜 j) = sigmoid(theta_i - theta_j)，梯度上升 + 每轮中心化。

    pairs: [(i, j, i 胜局数, 有效局数)]，和棋不计入 n。
    """
    theta = {e: 0.0 for e in engines}
    for _ in range(rounds):
        grad = {e: 0.0 for e in engines}
        cnt = {e: 0.0 for e in engines}
        for i, j, w, n in pairs:
            p = 1.0 / (1.0 + math.exp(-(theta[i] - theta[j])))
            g = w - n * p
            grad[i] += g
            grad[j] -= g
            cnt[i] += n
            cnt[j] += n
        for e in engines:
            if cnt[e] > 0:
                theta[e] += grad[e] / cnt[e]
        mean = sum(theta.values()) / float(len(theta))
        for e in engines:
            theta[e] -= mean
    return theta


def rd_of(n):
    """近似不确定度：局数越少越大，下限 40。"""
    return int(max(40, round(350.0 / math.sqrt(n + 1))))


def main():
    ap = argparse.ArgumentParser(description="引擎 Elo 评级（Bradley-Terry）")
    ap.add_argument("--engines", default="fusion,rapfi25",
                    help="逗号分隔，可选：" + ",".join(sorted(ALL_ENGINES)))
    ap.add_argument("--games", type=int, default=4,
                    help="每对每方执黑局数（一对共 2×games 局）")
    ap.add_argument("--budget", type=int, default=800, help="每手思考预算 ms")
    ap.add_argument("--forbid", type=int, default=0, help="0 无禁手 / 1 有禁手")
    ap.add_argument("--max-moves", type=int, default=100)
    ap.add_argument("--open-plies", type=int, default=4)
    ap.add_argument("--url", default=PROXY_URL)
    ap.add_argument("--anchor", default="", help="基准引擎，默认第一台")
    ap.add_argument("--anchor-elo", type=int, default=2000, help="基准引擎的 Elo")
    ap.add_argument("--out", default=os.path.join(REPO, "data", "elo.json"))
    ap.add_argument("--rounds", type=int, default=400, help="BT 迭代轮数")
    args = ap.parse_args()

    engines = [e.strip() for e in args.engines.split(",") if e.strip()]
    if len(engines) < 2:
        print("至少需要 2 台引擎才能拟合相对等级分", file=sys.stderr)
        return 2
    unknown = [e for e in engines if e not in ALL_ENGINES]
    if unknown:
        print("未知引擎：%s\n可选：%s" % (",".join(unknown), ",".join(sorted(ALL_ENGINES))),
              file=sys.stderr)
        return 2
    anchor = args.anchor.strip() or engines[0]
    if anchor not in engines:
        print("--anchor 必须是 --engines 中的一台", file=sys.stderr)
        return 2

    totals = {e: {"games": 0, "wins": 0, "illegal": 0} for e in engines}
    pairs = []
    failures = []
    t0 = time.time()
    combos = list(itertools.combinations(engines, 2))
    for idx, (a, b) in enumerate(combos):
        print("\n[%d/%d] %s vs %s ..." % (idx + 1, len(combos), a, b), flush=True)
        try:
            st = match(a, b, args.games, args.budget, args.forbid,
                       args.max_moves, args.url, args.open_plies)
        except Exception as e:
            print("  跳过（对局失败）：%s" % e, file=sys.stderr)
            failures.append({"a": a, "b": b, "err": str(e)})
            continue
        n = st["games"]
        result = st["result"]
        wa, wb = result.get(a, 0), result.get(b, 0)
        draws = result.get("draw", 0)
        valid = n - draws
        if valid > 0:
            pairs.append((a, b, wa, valid))
        for e, w in ((a, wa), (b, wb)):
            totals[e]["games"] += n
            totals[e]["wins"] += w
            totals[e]["illegal"] += st["illegal"].get(e, 0)

    if not pairs:
        print("\n没有任何有效对局，未写入 %s" % args.out, file=sys.stderr)
        return 1

    theta = fit_bt(pairs, engines, rounds=args.rounds)
    scale = 400.0 / math.log(10.0)
    base = theta[anchor]
    ranked = sorted(engines, key=lambda e: theta[e], reverse=True)
    payload = {
        "updated": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "method": "Bradley-Terry logistic fit on engine_match results",
        "anchor": anchor,
        "anchor_elo": args.anchor_elo,
        "config": {"games_per_side": args.games, "budget_ms": args.budget,
                   "forbid": args.forbid, "max_moves": args.max_moves,
                   "open_plies": args.open_plies},
        "engines": {},
        "failures": failures,
    }
    for e in ranked:
        t = totals[e]
        payload["engines"][e] = {
            "elo": int(round(args.anchor_elo + (theta[e] - base) * scale)),
            "n": t["games"],
            "wins": t["wins"],
            "illegal": t["illegal"],
            "rd": rd_of(t["games"]),
        }

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir and not os.path.isdir(out_dir):
        os.makedirs(out_dir)
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, args.out)

    print("\n===== Elo 评级（anchor=%s @ %d）=====" % (anchor, args.anchor_elo))
    for e in ranked:
        d = payload["engines"][e]
        print("  %-10s %4d Elo  ｜ %d 局 %d 胜 ｜ 非法/兜底 %d ｜ ±%d"
              % (e, d["elo"], d["n"], d["wins"], d["illegal"], d["rd"]))
    print("  用时 %.1fs，已写入 %s" % (time.time() - t0, args.out))
    if failures:
        print("  有 %d 对引擎失败，详见 JSON 的 failures" % len(failures))
    return 0


if __name__ == "__main__":
    sys.exit(main())
