#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""assemble_dist.py — 兼容入口，统一转交 make_dist.py

历史上这里负责从零组装旧的「五子棋分发包/」，但正式发布目录已经统一为
「正式版/」，且 make_dist.py 现在会自动补齐引擎、提示词、启动器和空 Key
配置。保留本文件只为兼容旧命令，避免两套打包逻辑继续漂移。

用法：
  python scripts/assemble_dist.py            # 等价于 make_dist.py 完整发布
  python scripts/assemble_dist.py --force    # 先删除正式版目录再重建（谨慎）
  python scripts/assemble_dist.py --check    # 只校验，不修改
  python scripts/assemble_dist.py --public   # 兼容旧参数；正式版始终使用空 Key
"""
import argparse
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import make_dist


def main():
    ap = argparse.ArgumentParser(description="兼容入口：转交 make_dist.py")
    ap.add_argument("--public", action="store_true", help="兼容旧参数；正式版始终空 Key")
    ap.add_argument("--force", action="store_true", help="删除正式版目录后重建")
    ap.add_argument("--check", action="store_true", help="只校验同步状态，不修改")
    args = ap.parse_args()

    if args.check:
        ok, problems = make_dist.status()
        if ok:
            print("[OK] 正式版已与构建产物同步")
            return 0
        print("[未同步] 发现 %d 个问题：" % len(problems))
        for p in problems:
            print("  - " + p)
        return 1

    if args.force and os.path.isdir(make_dist.DIST_DIR):
        print("删除旧正式版目录：%s" % make_dist.DIST_DIR)
        shutil.rmtree(make_dist.DIST_DIR)

    print("assemble_dist.py 已统一转交 make_dist.py；--public 默认生效（空 Key）。")
    make_dist.sync(False)
    ok, problems = make_dist.status()
    if not ok:
        print("[失败] 生成后仍有问题：")
        for p in problems:
            print("  - " + p)
        return 1
    print("[OK] 正式版与 zip 已生成并校验通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
