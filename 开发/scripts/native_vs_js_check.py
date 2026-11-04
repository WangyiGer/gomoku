# -*- coding: utf-8 -*-
"""P0 棋型地基对拍：Python fusionlib.patterns.threat_of 必须与浏览器端
src/core/rules.js 的 threatOf 在数千个随机构造局面上 100% 一致。

做法：Python 用固定种子生成随机半盘局面 + 随机探测点（每点分别以黑/白视角临时
落子），写出 JSON；Node 在同源 consts+rules 上计算 threatOf 输出；Python 逐点比对
六个棋型计数字段。任何不一致都打印首个分歧并以非零码退出。

用法：python scripts/native_vs_js_check.py [局面数，默认2000]
"""

import json
import os
import random
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from fusionlib.board import SIZE, EMPTY, BLACK, WHITE, new_board, neighborhood_empty  # noqa: E402
from fusionlib.patterns import threat_of, THREAT_FIELDS  # noqa: E402


def gen_cases(n_cases, rng, probes_per_case=10):
    cases = []
    for _ in range(n_cases):
        board = new_board()
        n_moves = rng.randint(4, 70)
        to_play = BLACK
        for _ in range(n_moves):
            empties = neighborhood_empty(board, 2)
            if not empties:
                break
            r, c = empties[rng.randrange(len(empties))]
            board[r][c] = to_play
            to_play = WHITE if to_play == BLACK else BLACK
        empties = neighborhood_empty(board, 2)
        rng.shuffle(empties)
        probes = []
        for (r, c) in empties[:probes_per_case]:
            # 同一空点分别以黑、白视角探测，覆盖两种 color 与越界墙情形
            probes.append({"r": r, "c": c, "color": BLACK})
            probes.append({"r": r, "c": c, "color": WHITE})
        cases.append({"board": board, "probes": probes})
    return cases


def python_results(cases):
    out = []
    for cs in cases:
        b = cs["board"]
        for p in cs["probes"]:
            r, c, color = p["r"], p["c"], p["color"]
            b[r][c] = color
            t = threat_of(b, r, c, color)
            b[r][c] = EMPTY
            out.append([t[k] for k in THREAT_FIELDS])
    return out


def main():
    n_cases = int(sys.argv[1]) if len(sys.argv) > 1 else 2000
    node = shutil.which("node")
    if not node:
        print("[SKIP] 未找到 node，跳过 JS 对拍（请在装有 Node 的环境运行 P0 门）")
        return 2

    rng = random.Random(20261003)
    cases = gen_cases(n_cases, rng)
    n_probes = sum(len(cs["probes"]) for cs in cases)

    tmpdir = tempfile.gettempdir()
    in_path = os.path.join(tmpdir, "fe_cases.json")
    out_path = os.path.join(tmpdir, "fe_js_out.json")
    with open(in_path, "w", encoding="utf-8") as f:
        json.dump({"cases": cases}, f)

    probe_js = os.path.join(HERE, "js_threat_probe.js")
    proc = subprocess.run([node, probe_js, in_path, out_path],
                          cwd=ROOT, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        print("[FAIL] Node 探针执行失败")
        print(proc.stderr)
        return 1
    with open(out_path, "r", encoding="utf-8") as f:
        js_out = json.load(f)

    py_out = python_results(cases)
    if len(js_out) != len(py_out):
        print("[FAIL] 探测数不一致 JS=%d PY=%d" % (len(js_out), len(py_out)))
        return 1

    mismatches = 0
    first = None
    idx = 0
    for cs in cases:
        for p in cs["probes"]:
            j = js_out[idx]
            py = py_out[idx]
            if j != py:
                mismatches += 1
                if first is None:
                    first = (p, j, py)
            idx += 1

    print("局面数=%d 探测点=%d（每点黑白两视角）" % (n_cases, n_probes))
    if mismatches:
        print("[FAIL] 不一致 %d 处；首个分歧：" % mismatches)
        p, j, py = first
        print("  point=%s color=%s" % ((p["r"], p["c"]), "黑" if p["color"] == BLACK else "白"))
        print("  字段顺序=%s" % (THREAT_FIELDS,))
        print("  JS=%s" % j)
        print("  PY=%s" % py)
        return 1
    print("[PASS] Python threat_of 与 JS threatOf 100%% 一致（%d 探测点）" % n_probes)
    return 0


if __name__ == "__main__":
    sys.exit(main())
