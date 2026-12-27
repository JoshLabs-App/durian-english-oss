#!/usr/bin/env python3
"""把每个 segment 的时长回填进 build/<ID>/lesson.json。

为什么要它：一句话里混了旁白和引语时（"Passport, please," the officer says...），
App 把它拆成两块显示，但高亮是按句给的，两块同时点亮——因为 lesson.json 只有整句的
duration_ms，不知道旁白念到哪、引语从哪开始。每段的音频本来就是单独合成、单独进缓存的，
时长是现成的，这里只做读取和回填，不重新合成、不碰音频文件。

用法：
  python3 tools/backfill_segment_ms.py                 # 全库
  python3 tools/backfill_segment_ms.py build/US-A2-001 # 指定课
  python3 tools/backfill_segment_ms.py --dry-run

前提：跑过 tts.py，且 build/.cache 里还留着对应片段的 wav。缓存被清过的课会被跳过并列出来
（要补就重跑那几课的 tts.py）。段与段之间还有 specs/audio.json 的 gap_segment_s，
App 侧算位置时要把它加上，这里不写进 json——间隔的真源只有 audio.json 一处。
"""
import sys, os, json, glob, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reconcat import ROOT, VOICES, SR, CACHE, cache_key, voice_for, read_wav


def rebuild(build_dir, dry=False):
    lp = os.path.join(build_dir, "lesson.json")
    lesson = json.load(open(lp, encoding="utf-8"))
    level = lesson["level"]
    changed = missing = 0
    for p in lesson["paragraphs"]:
        for s in p["sentences"]:
            segs = s.get("segments") or []
            if len(segs) < 2:
                # 单段句：段时长就是整句时长，写上省得 App 分两种情况
                if segs and segs[0].get("duration_ms") != s.get("duration_ms"):
                    segs[0]["duration_ms"] = s.get("duration_ms"); changed += 1
                continue
            for g in segs:
                try:
                    cw = os.path.join(CACHE, cache_key(g["text"], voice_for(g["speaker"]), level) + ".wav")
                except KeyError:
                    missing += 1; continue
                if not os.path.exists(cw):
                    missing += 1; continue
                ms = int(len(read_wav(cw)) / SR * 1000)
                if g.get("duration_ms") != ms:
                    g["duration_ms"] = ms; changed += 1
    if not dry and changed:
        json.dump(lesson, open(lp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    return changed, missing


def main(argv):
    dry = "--dry-run" in argv
    dirs = [a for a in argv if not a.startswith("--")] or sorted(
        os.path.dirname(p) for p in glob.glob(os.path.join(ROOT, "build", "US-*", "lesson.json")))
    total = 0; short = []
    for d in dirs:
        changed, missing = rebuild(d, dry)
        total += changed
        if missing: short.append((os.path.basename(d), missing))
    print(f"{'（dry-run）' if dry else ''}回填 {total} 段，共 {len(dirs)} 课")
    if short:
        print(f"缓存缺片段的课 {len(short)} 门（重跑这几课的 tts.py 即可）：")
        for lid, n in short[:10]:
            print(f"  {lid}: 缺 {n} 段")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
