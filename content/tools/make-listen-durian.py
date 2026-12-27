#!/usr/bin/env python3
"""榴莲 App 自己的随身听音频：开头只念「A1，第1课，第一次视频通话。」，不念专辑名「深度学习」（Josh 2026-09-30）。

拼接逻辑直接借合并版 ~/Desktop/APP/01English-Suite/scripts/make_listen_albums.py（英文一句 → 中文一句，
中文压低 4dB，句间 0.7 秒），只换掉开头课名那一句；合并版里「深度学习」专辑照旧念专辑名，互不影响。
输出在项目根 listen-out/durian/（不进 git），传到 durianenglish-media 的 listen/<bi|en>/，再写 src/content/listen.json。
文件名带内容哈希：旧文件留在桶里不动，已发出去的旧版 App 照样能播。

    python3 app/scripts/make-listen-durian.py            # 配课名 + 拼音频 + 写清单
    python3 app/scripts/make-listen-durian.py --upload   # 同上，再把新音频传到 R2
"""
import asyncio, importlib.util, json, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app-shared"
SUITE = Path.home() / "Desktop/APP/01English-Suite"
BASE = "https://durianenglish-media.joshlabs.app/"

spec = importlib.util.spec_from_file_location("suite_albums", SUITE / "scripts/make_listen_albums.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

_orig_intro = m.intro_text


def intro_text(album: str, les: dict) -> str:
    if album != "durian":
        return _orig_intro(album, les)
    return f"{les['no'].replace(' ', '，')}，{les['name']}。"


m.intro_text = intro_text
m.OUT = Path(__file__).resolve().parents[2] / "listen-out"   # 不写进合并版的输出目录


def tts_intros(lessons):
    import edge_tts
    m.ZH_DIR.mkdir(parents=True, exist_ok=True)
    todo = {intro_text("durian", l): m.zh_file(intro_text("durian", l)) for l in lessons}
    todo = {t: p for t, p in todo.items() if not p.exists()}
    print(f"{len(todo)} 条课名待配音（{m.ZH_VOICE}）", flush=True)

    async def one(sem, text, dst):
        async with sem:
            for attempt in range(4):
                try:
                    tmp = dst.with_suffix(".part")
                    await edge_tts.Communicate(text, m.ZH_VOICE).save(str(tmp))
                    if tmp.stat().st_size > 0:
                        tmp.rename(dst)
                        return
                except Exception as e:
                    if attempt == 3:
                        print(f"✗ {text} {e}", flush=True)
                await asyncio.sleep(2 * (attempt + 1))

    async def run():
        sem = asyncio.Semaphore(8)
        await asyncio.gather(*(one(sem, t, p) for t, p in todo.items()))

    asyncio.run(run())


def upload(files):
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
    print(f"上传完 {len(files)} 个，失败 {len(bad)} 个" + (f"：{bad[:3]}" if bad else ""), flush=True)
    return not bad


def main():
    lessons = m.ALBUMS["durian"]["collect"]()
    tts_intros(lessons)
    album = m.make_album("durian")
    rows = []
    for l in album["lessons"]:
        row = {k: l[k] for k in ("id", "no", "name", "level")}
        for mode in ("bi", "en"):
            row[mode] = {"src": l[mode]["src"].replace(f"{m.PREFIX}/durian/", "listen/"), "dur": l[mode]["dur"]}
        rows.append(row)

    if "--upload" in sys.argv:
        files = [m.OUT / "durian" / mode / Path(r[mode]["src"]).name for r in rows for mode in ("bi", "en")]
        if not upload(files):
            sys.exit("有文件没传上去，清单先不改；重跑本脚本会跳过已传的")

    out = {"version": 1, "base": BASE,
           "note": "由 app/scripts/make-listen-durian.py 生成（借合并版的拼接逻辑，开头不念专辑名）；重新生成后重跑本脚本",
           "lessons": rows}
    (APP / "listen.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"{len(rows)} 课 → src/content/listen.json", flush=True)


if __name__ == "__main__":
    main()
