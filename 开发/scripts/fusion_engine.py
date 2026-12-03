# -*- coding: utf-8 -*-
"""fusion_engine.py —— 兼容入口 shim（fusion-2.4）。

Author: WangyiGer

真正实现已迁移到同目录包 ``fusionlib/``：
    board.py      棋盘 / 坐标 / 64 位确定性 Zobrist
    patterns.py   棋型检测（含跳型）+ 禁手
    evaluate.py   全盘线扫描静态评估（位置 / 机动性）
    candidates.py 候选点与威胁点枚举
    solver.py     VCF / VCT 强制杀
    search.py     迭代加深 negamax αβ（TT / killer / history / PV / aspiration）
    openings.py   专业开局库（旋转对称展开）
    engine.py     决策编排（choose_move / fusion_move）

本文件只保留历史导入路径 ``from fusion_engine import fusion_move``，让代理
gomoku_llm_server.py 与 PyInstaller 打包无需改动调用方式。
旧 v1 实现保留在 ``fusion_engine_v1.py``，仅供棋力回归对照，运行时不再使用。
"""

import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from fusionlib.engine import (   # noqa: E402
    fusion_move,
    choose_move as _choose_move,
    ENGINE_VERSION,
)


def choose_move(board, me, budget_ms=1500, forbid=0, report=False):
    """兼容旧 v1 签名 (board, me, budget_ms, forbid, report)。

    注意：该入口只有当前棋盘、没有着法顺序，因此不会触发依赖手数的开局库；
    需要开局库请按历史着法调用 fusion_move(moves, forbid, budget_ms, report)。
    """
    return _choose_move(board, me, budget_ms=budget_ms, forbid=forbid,
                        history=[], want_report=report)


__all__ = ["fusion_move", "choose_move", "ENGINE_VERSION"]
