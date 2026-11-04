# -*- coding: utf-8 -*-
"""引擎读取续读脚本：扫描引擎目录的可读文本 → 更新进度 JSON（断点续读用）。
用法：python read_engine.py
- 列出所有新增/变更的可读文本文件（status 变 可读未读 或新增）
- 下次会话：读 docs/research/engine_research.md + 本脚本输出，就知道还差哪些没读
"""
import io, json, os, sys, time

# 脚本位于 gomoku/docs/research/：上溯三层到 gomoku/
GOMOKU = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS = os.path.join(GOMOKU, "docs", "research")
PROGRESS = os.path.join(DOCS, "engine_reading_progress.json")
RESEARCH = os.path.join(DOCS, "engine_research.md")
ENGINE_DIRS = ["engine_rapfi", "engine_rapfi25", "engine_yixin", "engine_figrid", "engine_embryo"]
TEXT_EXT = {".txt", ".toml", ".md", ".cfg", ".ini", ".json", ".log", ".yaml", ".yml", ".conf"}

def load_progress():
    try:
        return json.load(io.open(PROGRESS, encoding="utf-8"))
    except Exception:
        return {"files": {}, "下一步": []}

def scan():
    prog = load_progress()
    files = prog.setdefault("files", {})
    changed = []
    now = time.strftime("%Y-%m-%d %H:%M")
    for d in ENGINE_DIRS:
        base = os.path.join(GOMOKU, d)
        if not os.path.isdir(base):
            continue
        for root, dirs, names in os.walk(base):
            dirs[:] = [x for x in dirs if x != "__pycache__"]
            for n in names:
                p = os.path.join(root, n)
                rel = os.path.relpath(p, GOMOKU).replace("\\", "/")
                ext = os.path.splitext(n)[1].lower()
                st = files.get(rel, {}).get("status", "")
                if ext in TEXT_EXT:
                    # 文本类：未记录或原来就是可读未读 → 保持提醒；新增文本 → 标 可读未读
                    if st != "已读":
                        if rel not in files:
                            files[rel] = {"status": "可读未读", "note": "新增文本文件，待读"}
                            changed.append(rel)
                        elif st == "可读未读":
                            changed.append(rel)  # 仍未读，继续提醒
                else:
                    if rel not in files:
                        files[rel] = {"status": "二进制", "note": "非文本"}

    prog["更新时间"] = now
    json.dump(prog, io.open(PROGRESS, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    print("== 引擎读取进度（断点续读）==")
    print("进度文件: %s" % PROGRESS)
    print("研究存档: %s（已读内容都在里面）" % RESEARCH)
    todo = [k for k, v in files.items() if v.get("status") == "可读未读"]
    print("\n【待读文本】%d 个:" % len(todo))
    for k in sorted(todo):
        print("  - %s" % k)
    if not todo:
        print("  （无——所有可读文本已读完）")
    print("\n【本次新增/仍待读】%d 个:" % len(changed))
    for k in sorted(changed):
        print("  - %s" % k)
    print("\n共记录 %d 个文件（含二进制）" % len(files))

if __name__ == "__main__":
    scan()
