#!/usr/bin/env python3
"""灾后恢复专用：content/build 本地丢了之后，从 R2（已经传上去的生产音频）
把 audio/*.m4a 下载回 build/<ID>/audio/，配合 lesson.json 的本地副本（从
app/src/content 抢救回来的）一起把本地构建目录重新拼起来。跳过 404（没传过的课）。
用法：python3 tools/restore_audio_from_r2.py"""
import json, os, sys
import urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, "build")
BASE = "https://durianenglish-media.joshlabs.app/lessons"

def files_for(lesson):
    out = set()
    if lesson.get("audio_full"):
        out.add(lesson["audio_full"])
    for p in lesson["paragraphs"]:
        for s in p["sentences"]:
            if s.get("audio"): out.add(s["audio"])
            if s.get("audio_zh"): out.add(s["audio_zh"])
    return sorted(out)

def download(lid, rel):
    url = f"{BASE}/{lid}/{rel}"
    dest = os.path.join(BUILD, lid, rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "curl/8.0"})  # 没有 UA 会被 Cloudflare 拦 403
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read()
        open(dest, "wb").write(data)
        return ("ok", lid, rel)
    except urllib.error.HTTPError as e:
        return ("missing" if e.code == 404 else "error", lid, rel, e.code)
    except Exception as e:
        return ("error", lid, rel, str(e))

def main():
    jobs = []
    for lid in sorted(os.listdir(BUILD)):
        lp = os.path.join(BUILD, lid, "lesson.json")
        if not os.path.isfile(lp): continue
        lesson = json.load(open(lp, encoding="utf-8"))
        for rel in files_for(lesson):
            jobs.append((lid, rel))
    print(f"{len(jobs)} 个文件待下载")
    ok = missing = error = 0
    errors = []
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(download, lid, rel) for lid, rel in jobs]
        for i, fut in enumerate(as_completed(futs), 1):
            res = fut.result()
            if res[0] == "ok": ok += 1
            elif res[0] == "missing": missing += 1
            else: error += 1; errors.append(res)
            if i % 500 == 0: print(f"  {i}/{len(jobs)}")
    print(f"完成：成功 {ok}，404 跳过 {missing}，出错 {error}")
    for e in errors[:20]: print(" ", e)

if __name__ == "__main__":
    main()
