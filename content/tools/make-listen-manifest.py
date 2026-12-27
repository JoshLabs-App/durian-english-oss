#!/usr/bin/env python3
"""随身听清单：把合并版生成好的「深度学习」专辑转成本 App 用的 src/content/listen.json。

音频本身由 ~/Desktop/APP/01English-Suite/scripts/make_listen_albums.py --only durian 拼接
（英文一句 → 中文一句，中文压低 4dB，句间 0.7 秒，开头念课名），输出在那边的 listen-out/durian/。
本 App 独立运行：音频传到自己的桶 durianenglish-media 的 listen/<bi|en>/ 下，不借合并版的桶。

    python3 scripts/make-listen-manifest.py            # 只刷新清单
    python3 scripts/make-listen-manifest.py --upload   # 顺便把还没传的音频传到 durianenglish-media
"""
import json, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app-shared"
SUITE = Path.home() / "Desktop/APP/01English-Suite"
BASE = "https://durianenglish-media.joshlabs.app/"


def main():
    albums = json.loads((SUITE / "shell/listen/albums.json").read_text())
    d = next(a for a in albums["albums"] if a["key"] == "durian")
    rows = []
    for l in d["lessons"]:
        row = {k: l[k] for k in ("id", "no", "name", "level")}
        for m in ("bi", "en"):
            row[m] = {"src": l[m]["src"].replace("listen/albums/durian/", "listen/"), "dur": l[m]["dur"]}
        rows.append(row)
    out = {"version": 1, "base": BASE,
           "note": "由 01English-Suite/scripts/make_listen_albums.py --only durian 生成的音频；重新生成后用 app/scripts/make-listen-manifest.py 刷新本文件",
           "lessons": rows}
    (APP / "listen.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"{len(rows)} 课 → src/content/listen.json")

    if "--upload" in sys.argv:
        files = sorted((SUITE / "listen-out/durian").glob("*/*.m4a"))

        def put(f):
            key = f"listen/{f.parent.name}/{f.name}"
            ok = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-I", BASE + key],
                                capture_output=True, text=True).stdout == "200"
            if ok:
                return key, True
            r = subprocess.run(["npx", "wrangler", "r2", "object", "put", f"durianenglish-media/{key}", "--file", str(f),
                                "--content-type", "audio/mp4", "--cache-control", "public, max-age=31536000, immutable",
                                "--remote"], capture_output=True, text=True)
            return key, r.returncode == 0

        with ThreadPoolExecutor(8) as ex:
            bad = [k for k, ok in ex.map(put, files) if not ok]
        print(f"上传完，失败 {len(bad)} 个" + (f"：{bad[:3]}" if bad else ""))


if __name__ == "__main__":
    main()
