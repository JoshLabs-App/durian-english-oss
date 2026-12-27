#!/usr/bin/env python3
"""生成 build/course.json：全课程索引（四阶、顺序、状态、音频）。App 读它来加载课程。用法：python3 tools/build_course.py"""
import os, json, glob, re, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
levels = json.load(open(os.path.join(ROOT, "specs", "levels.json"), encoding="utf-8"))
stages = levels["stages"]
# 一阶顺序：001–008，011–070，009，010（ID 不改，顺序在这里定）
ORDER_OVERRIDE = {
    "1": [f"US-A1-{i:03d}" for i in range(1, 9)] + [f"US-A1-{i:03d}" for i in range(11, 71)] + ["US-A1-009", "US-A1-010"],
    # 050（2/12 周五，情人节的花）必须排在 049（2/14 周日，Super Bowl LXI）之前，否则时间倒流
    # 050（2/12 周五，情人节的花）排在 049（2/14 周日，Super Bowl LXI）之前；
    # 078（四月寄回请柬）排在 077（6/1 实习第一天）之前。故事时间倒流会露馅，ID 不动，只调顺序。
    "2": [f"US-A2-{i:03d}" for i in range(1, 49)] + ["US-A2-050", "US-A2-049"]
         + [f"US-A2-{i:03d}" for i in range(51, 77)] + ["US-A2-078", "US-A2-077"]
         + [f"US-A2-{i:03d}" for i in range(79, 97)],
}
lessons = {}
for lp in glob.glob(os.path.join(ROOT, "build", "US-*", "lesson.json")):
    d = json.load(open(lp, encoding="utf-8")); lid = d["id"]
    st = str(d.get("stage") or levels["stage_of_level"].get(d["level"], "?"))
    adir = os.path.join(os.path.dirname(lp), "audio")
    lessons[lid] = {"id": lid, "stage": st, "level": d["level"], "scene": d.get("scene", ""), "status": d.get("status", "draft"),
                    "version": d.get("version", ""), "audio_total_ms": d.get("audio_total_ms", 0),
                    "has_audio": os.path.exists(os.path.join(adir, "full.m4a")), "path": f"{lid}/lesson.json",
                    "sentences": sum(len(p["sentences"]) for p in d["paragraphs"]), "characters": d.get("characters", [])}
out = {"generated": datetime.datetime.now().isoformat(timespec="seconds"), "stages": []}
for sid, sp in stages.items():
    ids = [i for i in ORDER_OVERRIDE.get(sid, []) if i in lessons] if sid in ORDER_OVERRIDE else sorted(i for i, l in lessons.items() if l["stage"] == sid)
    ids += sorted(i for i, l in lessons.items() if l["stage"] == sid and i not in ids)
    items = [lessons[i] for i in ids]
    out["stages"].append({"stage": int(sid), "name": sp["name"], "levels": sp["levels"], "planned": sp["lessons"],
                          "written": len(items), "approved": sum(1 for l in items if l["status"] in ("approved", "published")),
                          "with_audio": sum(1 for l in items if l["has_audio"]), "lessons": items})
json.dump(out, open(os.path.join(ROOT, "build", "course.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
for s in out["stages"]:
    print(f"{s['name']}: 计划 {s['planned']}，已写 {s['written']}，已批准 {s['approved']}，有音频 {s['with_audio']}")
