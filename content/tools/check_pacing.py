#!/usr/bin/env python3
"""全量停顿候选清单：扫描 build/*/lesson.json，列出同一说话人连续说话、
且未标注停顿（既没有 [[pause]] 也没有 [[pause:0]]，即 sentence 里没有 beat_ms 字段）的边界。
用法：
  python3 tools/check_pacing.py           # 全部课程
  python3 tools/check_pacing.py US-A2-001 # 单课
逐条人工审视：需要停顿就在 lessons/<ID>.md 正文对应位置插入 [[pause]] / [[pause:900]]，
判定不需要就写 [[pause:0]]（标记为已审），改完重跑 tools/make.sh 重新导出+配音。
规则定义与导出时的实时提示共用 tools/export_lesson.py 的 pacing_candidates()。"""
import sys, os, json, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from export_lesson import pacing_candidates

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def main(ids):
    build_dir = os.path.join(ROOT, "build")
    targets = ids or sorted(os.path.basename(d) for d in glob.glob(os.path.join(build_dir, "*")) if os.path.isdir(d))
    total = 0
    for lid in targets:
        lp = os.path.join(build_dir, lid, "lesson.json")
        if not os.path.exists(lp):
            print(f"SKIP {lid}：没有 build/{lid}/lesson.json，先跑 export_lesson.py"); continue
        lesson = json.load(open(lp, encoding="utf-8"))
        cands = pacing_candidates(lesson["paragraphs"])
        if not cands: continue
        print(f"== {lid} ({len(cands)})")
        for pi, sid, who in cands:
            sent = next(s for p in lesson["paragraphs"] for s in p["sentences"] if s["id"] == sid)
            print(f"  第 {pi} 段 {sid}「{who}」：{sent['text'][:60]}")
        total += len(cands)
    print(f"\n共 {total} 处候选待审（见 specs/lesson_schema.md「停顿标记」）")

if __name__ == "__main__":
    main(sys.argv[1:])
