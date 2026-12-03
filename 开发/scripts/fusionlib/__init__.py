# -*- coding: utf-8 -*-
"""fusionlib —— 五子棋自研原生引擎（fusion）的实现库。

Author: WangyiGer
Project: 五子棋 AI（从零实现）

设计目标
========
把浏览器端 Worker（src/ai/worker.js + src/core/rules.js）中经过自对弈与残局库
验证的成熟算法，忠实重建到纯 Python 标准库实现，并修复旧版 scripts/fusion_engine.py
的缺陷（漏跳型、VCT 应手不全、置换表跨层被清空、叶节点延伸不规范、无开局库、
搜索不感知禁手等）。

运行时（被 gomoku_llm_server 的 fusion 分支调用）**只跑本库，不启动任何外部引擎
exe、不联网、不引第三方依赖**；rapfi 等外部引擎仅在离线阶段当老师做参数校准 /
开局库蒸馏 / 棋力回归。

模块分层（自底向上，动一层必须回归下一层）：
    board.py       棋盘 / 坐标 / 胜负 / 确定性 64 位 Zobrist
    patterns.py    棋型检测（成五/活四/冲四/活三/眠三/活二，含跳型）+ 禁手
    evaluate.py    局面静态评估（线扫描棋型含跳型 + 位置权重 + 机动性）
    candidates.py  候选点生成与威胁点枚举（成五 / 冲四 / 活三点）
    solver.py      VCF / VCT 强制杀搜索（显式枚举防守应手）
    search.py      迭代加深 alpha-beta（置换表 / killer / history / PV / aspiration / 延伸）
    openings.py    开局库（专业开局 + 旋转对称展开）
    engine.py      决策编排 choose_move / 兼容入口 fusion_move

对外入口见 engine.fusion_move / engine.choose_move，由 __init__ 转出。
"""

# 顶层便捷导出
from .engine import choose_move, fusion_move, ENGINE_VERSION  # noqa: F401

__all__ = ["choose_move", "fusion_move", "ENGINE_VERSION"]
