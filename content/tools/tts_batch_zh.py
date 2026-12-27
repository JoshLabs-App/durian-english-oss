#!/usr/bin/env python3
"""批量预填中文对照轨缓存（提速用，逻辑同 tts_batch.py，但用于按角色分声的 zh_track）。用法：
  .../.venv-tts/bin/python tools/tts_batch_zh.py build/US-A1-001 build/US-A1-002 ... [--batch 16]
找出这些课里还没缓存的中文句（按 tts.py 的 zh_voice_for 规则挑音色），按音色分组批送 batch_generate，
结果按 tools/tts.py 完全相同的哈希键写进 build/.cache/，之后照常跑 tools/tts.py 拼接，全部命中缓存。
超长（读得拖沓，2026-09-07 发现的坑）重试与 tts.py 的 synth_zh 一致：按字数给上限，超了重试取最短，最多 4 轮。"""
import sys, os, json, hashlib, time
import numpy as np
import mlx.core as mx
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tts import SR, ROOT, wav_write, trim, max_seconds_zh, model, zh_voice_for, split_zh_parts

def key_of_zh(text, zv):
    return hashlib.sha1(f"qwen3-zh-t0.4-cap|{text}|{zv['speaker']}|{zv.get('instruct', '')}".encode()).hexdigest()

def finish(key, a, cache):
    out = os.path.join(cache, key + ".wav"); tmp = out + f".{os.getpid()}.tmp.wav"
    wav_write(tmp, a); os.replace(tmp, out)

def run_batch(jobs, B):
    """按 speaker 分组批送，返回 {key: audio}。"""
    out = {}
    m = model("custom")
    by_speaker = {}
    for j in jobs: by_speaker.setdefault(j["zv"]["speaker"], []).append(j)
    for speaker, js in by_speaker.items():
        for i in range(0, len(js), B):
            chunk = js[i:i + B]
            texts = [c["text"] for c in chunk]
            instructs = [c["zv"].get("instruct") or None for c in chunk]
            for r in m.batch_generate(texts=texts, voices=[speaker] * len(chunk), instructs=instructs,
                                       lang_code="chinese", temperature=0.4):
                out[chunk[r.sequence_idx]["key"]] = trim(np.array(r.audio, dtype=np.float32).reshape(-1))
            mx.clear_cache()  # 长进程里反复 batch_generate，GPU 缓存不清会一直涨（2026-09-07 涨到 36G 内存吃满）
    return out

def main(dirs, B=16):
    cache = os.path.join(ROOT, "build", ".cache"); os.makedirs(cache, exist_ok=True)
    jobs = {}
    for d in dirs:
        lp = os.path.join(d, "lesson.json")
        if not os.path.exists(lp): continue
        lesson = json.load(open(lp, encoding="utf-8"))
        for p in lesson["paragraphs"]:
            for s in p["sentences"]:
                if not s.get("zh"): continue
                seg_speakers = [g["speaker"] for g in s["segments"]]
                if len(set(seg_speakers)) == 1:
                    zh_parts = [(seg_speakers[0], s["zh"])]
                else:
                    zh_parts = split_zh_parts(s["zh"], s["segments"]) or [("narrator", s["zh"])]
                for role, text in zh_parts:
                    if not text.strip(): continue
                    zv = zh_voice_for(role)
                    key = key_of_zh(text, zv)
                    if key not in jobs and not os.path.exists(os.path.join(cache, key + ".wav")):
                        jobs[key] = {"key": key, "text": text, "zv": zv}
    jobs = list(jobs.values())
    print(f"待合成中文句 {len(jobs)} 个，来自 {len(dirs)} 课，批大小 {B}")
    if not jobs: return
    t0 = time.time()
    best = {}
    pending = jobs
    for attempt in range(4):
        got = run_batch(pending, B)
        nxt = []
        for j in pending:
            a = got.get(j["key"])
            if a is None: nxt.append(j); continue
            if j["key"] not in best or len(a) < len(best[j["key"]]): best[j["key"]] = a
            if len(a) / SR > max_seconds_zh(j["text"]): nxt.append(j)
        done_now = [j for j in pending if j not in nxt]
        for j in done_now: finish(j["key"], best[j["key"]], cache)
        print(f"  第 {attempt + 1} 轮：完成 {len(done_now)}，超长待重试 {len(nxt)}，累计 {time.time() - t0:.0f} 秒")
        pending = nxt
        if not pending: break
    for j in pending:
        print(f"  WARN 四次仍偏慢，取最短：「{j['text'][:30]}」"); finish(j["key"], best[j["key"]], cache)
    dt = time.time() - t0
    print(f"OK 批量完成 {len(jobs)} 句，{dt:.0f} 秒，平均 {dt / len(jobs):.2f} 秒/句")

if __name__ == "__main__":
    B = int(sys.argv[sys.argv.index("--batch") + 1]) if "--batch" in sys.argv else 8
    args = [a for a in sys.argv[1:] if a.startswith("build/")]
    main(args, B)
