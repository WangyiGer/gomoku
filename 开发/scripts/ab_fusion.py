#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""ab_fusion.py —— fusionlib 改动前后自对弈回归（新版 vs git HEAD 基线）。

基线自动从 git HEAD 提取到 logs/fusion23_baseline/fusionlib/（字节级 git show，
不经 shell 重编码），以独立包名 fusionlib_base 加载，与当前 fusionlib 同进程
对弈：两套模块、两套缓存/TT，互不污染。

赛制与 engine_match 一致：A 执黑 --games 局 + A 执白 --games 局，随机开局前缀
（种子 1000+idx*37），步限 --max-moves，非法落点兜底。复用 engine_match.play。

判定（经验库口径）：新版胜率 >= 旧版即达标（纯提速改动预期持平——同预算下
新版搜得更深，可能略优）；明显变弱（如 0:N）立即回查。

用法：
  python scripts/ab_fusion.py --games 4 --budget 400
  python scripts/ab_fusion.py --games 4 --budget 400 --json logs/ab_fusion_result.json
"""
import argparse
import importlib
import importlib.util
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
for _p in (HERE, REPO):
    if _p not in sys.path:
        sys.path.insert(0, _p)

BASELINE_DIR = os.path.join(REPO, "logs", "fusion23_baseline", "fusionlib")


def ensure_baseline():
    """从 git HEAD 提取基线 fusionlib（缺哪个补哪个，字节级写入）。"""
    os.makedirs(BASELINE_DIR, exist_ok=True)
    names = [f for f in os.listdir(os.path.join(HERE, "fusionlib"))
             if f.endswith(".py")]
    for name in names:
        dst = os.path.join(BASELINE_DIR, name)
        if os.path.exists(dst) and os.path.getsize(dst) > 0:
            continue
        r = subprocess.run(
            ["git", "show", "HEAD:./scripts/fusionlib/" + name],
            cwd=REPO, capture_output=True)
        if r.returncode != 0:
            raise SystemExit("git show 失败 %s: %s"
                             % (name, r.stderr.decode("utf-8", "replace")))
        with open(dst, "wb") as f:
            f.write(r.stdout)
    print("基线就绪：%s（%d 个模块，来自 git HEAD）" % (BASELINE_DIR, len(names)))


def load_baseline_pkg():
    """以 fusionlib_base 包名加载基线目录（相对导入在包内自洽）。"""
    init = os.path.join(BASELINE_DIR, "__init__.py")
    spec = importlib.util.spec_from_file_location(
        "fusionlib_base", init,
        submodule_search_locations=[BASELINE_DIR])
    mod = importlib.util.module_from_spec(spec)
    sys.modules["fusionlib_base"] = mod
    spec.loader.exec_module(mod)
    return importlib.import_module("fusionlib_base.engine")


def make_pkg_provider(engine_mod, budget, forbid):
    def provider(moves):
        t0 = time.time()
        fm = engine_mod.fusion_move([list(x) for x in moves], forbid, budget)
        ms = (time.time() - t0) * 1000.0
        return fm["r"], fm["c"], ms
    return provider


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--games", type=int, default=4, help="每方执黑局数（总=2×games）")
    ap.add_argument("--budget", type=int, default=400)
    ap.add_argument("--forbid", type=int, default=0)
    ap.add_argument("--max-moves", type=int, default=100)
    ap.add_argument("--open-plies", type=int, default=4)
    ap.add_argument("--seed-base", type=int, default=1000,
                    help="开局种子基数（1000+idx*37）；换基数=换一批开局，扩大样本用")
    ap.add_argument("--json", default=None)
    args = ap.parse_args()

    ensure_baseline()
    import fusionlib.engine as cur_engine
    base_engine = load_baseline_pkg()
    import engine_match as EM

    print("新版 %s vs 基线 %s（budget=%dms forbid=%d 每方%d局）"
          % (cur_engine.ENGINE_VERSION, base_engine.ENGINE_VERSION,
             args.budget, args.forbid, args.games), flush=True)
    providers = {
        "new": make_pkg_provider(cur_engine, args.budget, args.forbid),
        "base": make_pkg_provider(base_engine, args.budget, args.forbid),
    }
    pairings = [("new", "base")] * args.games + [("base", "new")] * args.games
    result = {"new": 0, "base": 0, "draw": 0}
    illegal = {"new": 0, "base": 0}
    timings = {"new": [], "base": []}
    plies = []
    games_log = []
    for idx, (bk, wt) in enumerate(pairings):
        winner, n, ill, tm = EM.play(bk, wt, providers, args.budget, args.forbid,
                                     args.max_moves, args.seed_base + idx * 37,
                                     args.open_plies)
        result[winner] += 1
        for k in ill:
            illegal[k] += ill[k]
        for k in tm:
            timings[k].extend(tm[k])
        plies.append(n)
        games_log.append({"game": idx + 1, "black": bk, "white": wt,
                          "winner": winner, "plies": n})
        print("  局%2d  %s执黑 vs %s执白 -> %s 胜（%d手）"
              % (idx + 1, bk, wt, winner, n), flush=True)
    total = len(pairings)
    print("\n===== A/B 回归（共%d局）=====" % total)
    print("  新版胜 %d / 基线胜 %d / 和 %d" % (result["new"], result["base"], result["draw"]))
    for n in ("new", "base"):
        print("  %-5s 非法/兜底 %d 次；每手 P50 %.0fms / P95 %.0fms"
              % (n, illegal[n], EM.percentile(timings[n], 0.5),
                 EM.percentile(timings[n], 0.95)))
    ok = result["new"] >= result["base"]
    print("  判定：%s（新版胜局 >= 基线胜局）" % ("PASS" if ok else "FAIL-回查"))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump({"new_version": cur_engine.ENGINE_VERSION,
                       "base_version": base_engine.ENGINE_VERSION,
                       "budget": args.budget, "forbid": args.forbid,
                       "result": result, "illegal": illegal, "plies": plies,
                       "games": games_log, "pass": ok}, f,
                      ensure_ascii=False, indent=2)
        print("已写入 " + args.json)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()