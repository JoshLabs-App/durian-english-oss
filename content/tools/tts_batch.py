#!/usr/bin/env python3
"""批量预填配音缓存（提速用）。用法（mlx-audio 的 venv）：
  .../.venv-tts/bin/python tools/tts_batch.py build/US-A2-078 build/US-A2-079 ... [--batch 8]
只做一件事：找出这些课里还没缓存的英文片段，按音色分组成批送 Qwen3 的 batch_generate，
结果按 tools/tts.py 完全相同的哈希键写进 build/.cache/。之后照常跑 tools/tts.py 拼接，全部命中缓存。
分组规则：内置音色（旁白、Wei、Mike、Lian、Mr. Brown）可以混在一批，每条各带说话人与语气；
克隆音色（Emily、Jess、路人）一批只能共用一个参考音，按参考音各自成批。
超长重试与 tts.py 一致：前两轮带等级风格指令，后两轮不带，取最短。中文轨不在这里做（Kokoro 本来就快）。"""
import sys, os, json, hashlib, subprocess, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tts import VOICES, ENG, SR, ROOT, wav_write, trim, max_seconds, model, voice_for

def key_of(text, v, level):
    vkey = v.get("speaker", "ref:" + v.get("ref", "")) + "|" + v.get("instruct", "") + "|" + VOICES["style_by_level"].get(level, "")
    return hashlib.sha1(f"qwen3|{text}|{vkey}|{VOICES['tempo_by_level'].get(level, 1.0)}".encode()).hexdigest()

def finish(job, a, cache):
    """变速 + 原子写入缓存。"""
    tempo = VOICES["tempo_by_level"].get(job["level"], 1.0)
    out = os.path.join(cache, job["key"] + ".wav"); tmp = out + f".{os.getpid()}.tmp.wav"
    if abs(tempo - 1.0) > 1e-3:
        raw = tmp + ".raw.wav"; wav_write(raw, a)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", raw, "-filter:a", f"atempo={tempo}", "-ar", str(SR), tmp], check=True); os.remove(raw)
    else:
        wav_write(tmp, a)
    os.replace(tmp, out)

def run_custom(jobs, use_style, B):
    """内置音色：每条各自 speaker + instruct。返回 {key: audio}"""
    out = {}
    m = model("custom")
    for i in range(0, len(jobs), B):
        chunk = jobs[i:i+B]
        texts = [j["text"] for j in chunk]
        voices = [j["v"]["speaker"] for j in chunk]
        instructs = [" ".join(x for x in (j["v"].get("instruct", ""), VOICES["style_by_level"].get(j["level"], "") if use_style else "") if x).strip() or None for j in chunk]
        for r in m.batch_generate(texts=texts, voices=voices, instructs=instructs, lang_code="english"):
            out[chunk[r.sequence_idx]["key"]] = trim(np.array(r.audio, dtype=np.float32).reshape(-1))
    return out

def run_clone(ref, jobs, B):
    out = {}
    m = model("base")
    design = json.load(open(os.path.join(ROOT, ENG["ref_dir"], "_design.json"), encoding="utf-8"))
    ref_path = os.path.join(ROOT, ENG["ref_dir"], ref + ".wav")
    if not os.path.exists(ref_path): raise SystemExit(f"FAIL 参考音不存在：{ref_path}")
    for i in range(0, len(jobs), B):
        chunk = jobs[i:i+B]
        for r in m.batch_generate(texts=[j["text"] for j in chunk], ref_audio=ref_path, ref_text=design["seed_text"], lang_code="english"):
            out[chunk[r.sequence_idx]["key"]] = trim(np.array(r.audio, dtype=np.float32).reshape(-1))
    return out

def main(dirs, B=8):
    cache = os.path.join(ROOT, "build", ".cache"); os.makedirs(cache, exist_ok=True)
    jobs = {}
    for d in dirs:
        lesson = json.load(open(os.path.join(d, "lesson.json"), encoding="utf-8")); level = lesson["level"]
        for p in lesson["paragraphs"]:
            for s in p["sentences"]:
                for g in s["segments"]:
                    v = voice_for(g["speaker"]); k = key_of(g["text"], v, level)
                    if k not in jobs and not os.path.exists(os.path.join(cache, k + ".wav")):
                        jobs[k] = {"key": k, "text": g["text"], "v": v, "level": level}
    jobs = list(jobs.values())
    print(f"待合成英文片段 {len(jobs)} 个，来自 {len(dirs)} 课，批大小 {B}")
    if not jobs: return
    t0 = time.time()
    best = {}  # key -> shortest audio so far
    pending = jobs
    for attempt in range(4):
        use_style = attempt < 2
        custom = [j for j in pending if "speaker" in j["v"]]
        clones = {}
        for j in pending:
            if "ref" in j["v"]: clones.setdefault(j["v"]["ref"], []).append(j)
        got = {}
        if custom: got.update(run_custom(custom, use_style, B))
        for ref, js in clones.items(): got.update(run_clone(ref, js, B))
        nxt = []
        for j in pending:
            a = got.get(j["key"])
            if a is None: nxt.append(j); continue
            if j["key"] not in best or len(a) < len(best[j["key"]]): best[j["key"]] = a
            if len(a) / SR > max_seconds(j["text"]): nxt.append(j)
        done_now = [j for j in pending if j not in nxt]
        for j in done_now: finish(j, best[j["key"]], cache)
        print(f"  第 {attempt+1} 轮：完成 {len(done_now)}，超长待重试 {len(nxt)}，累计 {time.time()-t0:.0f} 秒")
        pending = nxt
        if not pending: break
    for j in pending:
        print(f"  WARN 四次仍超长，取最短：「{j['text'][:40]}」"); finish(j, best[j["key"]], cache)
    dt = time.time() - t0
    print(f"OK 批量完成 {len(jobs)} 片段，{dt:.0f} 秒，平均 {dt/len(jobs):.2f} 秒/片段")

if __name__ == "__main__":
    B = int(sys.argv[sys.argv.index("--batch") + 1]) if "--batch" in sys.argv else 8
    args = [a for a in sys.argv[1:] if a.startswith("build/")]
    main(args, B)
