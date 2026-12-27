#!/usr/bin/env python3
"""Qwen3-TTS 分角色配音（2026-09-05 起，英文不再用 Kokoro）。用法（必须用 mlx-audio 的 venv）：
  /Users/you/Desktop/APP/01Unlearn-English/a-decade-apart/scripts/.venv-tts/bin/python tools/tts.py build/US-A2-001
读 build/<ID>/lesson.json 的 segments，按 specs/voices.json 分配音色：
  - {"speaker": ..., "instruct": ...}  → Qwen3 CustomVoice 内置音色 + 逐句语气指令
  - {"ref": name}                     → Qwen3 Base 克隆 specs/voices/<name>.wav
中文对照也走 Qwen3 CustomVoice（zh_track，2026-09-06 从 Kokoro 换过来）。逐句合成 audio/sXX.m4a 与 audio/full.m4a，回填 duration_ms。
按（引擎+文本+音色+指令+变速）哈希缓存，文本没变不重合成。"""
import sys, os, json, hashlib, subprocess
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOICES = json.load(open(os.path.join(ROOT, "specs", "voices.json"), encoding="utf-8"))
ENG = VOICES["engine"]
SR = 24000

def wav_read(path):
    from scipy.io import wavfile
    sr, a = wavfile.read(path)
    if a.ndim > 1: a = a.mean(axis=1)
    if a.dtype == np.int16: a = a.astype(np.float32) / 32768.0
    elif a.dtype == np.int32: a = a.astype(np.float32) / 2147483648.0
    else: a = a.astype(np.float32)
    return a, sr

def wav_write(path, a, sr=SR):
    from scipy.io import wavfile
    wavfile.write(path, sr, np.clip(a, -1, 1).astype(np.float32))

_models = {}
def model(kind):
    if kind not in _models:
        from mlx_audio.tts.utils import load_model
        name = {"custom": ENG["custom_model"], "base": ENG["base_model"]}[kind]
        _models[kind] = load_model(name)
    return _models[kind]

def collect(gen):
    return np.concatenate([np.array(r.audio, dtype=np.float32).reshape(-1) for r in gen])

def trim(a, thresh=0.01, pad=0.08):
    """切掉头尾静音，保留 pad 秒余量。"""
    idx = np.where(np.abs(a) > thresh)[0]
    if len(idx) == 0: return a
    lo = max(0, idx[0] - int(SR * pad)); hi = min(len(a), idx[-1] + int(SR * pad))
    return a[lo:hi]

def normalize(a, target_rms=0.1, max_gain=3.0):
    """按响度（RMS）统一到同一目标电平。不同说话人（尤其是克隆音色 vs 内置音色）
    原始响度差好几个 dB，同一说话人不同句子之间也会忽大忽小（短促反应词常被念得特别响）——
    读缓存装配时统一拉到 target_rms，比单独修某一句更能一次性解决全库的音量不一致。"""
    rms = float(np.sqrt(np.mean(a.astype(np.float64) ** 2))) if len(a) else 0.0
    if rms < 1e-6: return a
    gain = min(target_rms / rms, max_gain)
    return np.clip(a * gain, -1, 1).astype(np.float32)

def max_seconds(text):
    """合理上限（变速前）：每词 0.55 秒 + 0.9 秒；超过视为多念了字或跑飞。"""
    return 0.9 + 0.55 * max(1, len(text.split()))

def synth_en(text, vdef, level, out_wav):
    best = None
    for attempt in range(4):
        # 第 3 次起去掉等级风格指令（「慢慢说」容易让模型自己加字）
        a = trim(_synth_en_once(text, vdef, level, use_style=attempt < 2))
        if best is None or len(a) < len(best): best = a
        if len(a) / SR <= max_seconds(text): break
        print(f"  重试 {attempt+1}：「{text[:40]}」{len(a)/SR:.1f}s 超上限 {max_seconds(text):.1f}s")
    else:
        a = best
        print(f"  WARN 四次仍超长，取最短的一次 {len(a)/SR:.1f}s：「{text[:40]}」")
    tempo = VOICES["tempo_by_level"].get(level, 1.0)
    if abs(tempo - 1.0) > 1e-3:
        tmp = out_wav + ".raw.wav"; wav_write(tmp, a)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-filter:a", f"atempo={tempo}", "-ar", str(SR), out_wav], check=True)
        os.remove(tmp)
    else:
        wav_write(out_wav, a)

def _synth_en_once(text, vdef, level, use_style=True):
    style = VOICES["style_by_level"].get(level, "") if use_style else ""
    instruct = " ".join(x for x in (vdef.get("instruct", ""), style) if x).strip()
    if "speaker" in vdef:
        a = collect(model("custom").generate_custom_voice(text=text, speaker=vdef["speaker"], language="English", instruct=instruct))
    else:
        design = json.load(open(os.path.join(ROOT, ENG["ref_dir"], "_design.json"), encoding="utf-8"))
        ref = os.path.join(ROOT, ENG["ref_dir"], vdef["ref"] + ".wav")
        if not os.path.exists(ref): raise SystemExit(f"FAIL 参考音不存在：{ref}")
        # 克隆音色之前没传 instruct/temperature：短促反应词（"Work." "Okay."）经常被念得
        # 忽而平淡忽而夸张，同一说话人前后两句像换了个人。降温度、给统一的语气指令让它更稳。
        a = collect(model("base").generate(text=text, ref_audio=ref, ref_text=design["seed_text"], instruct=instruct or None, temperature=0.6))
    return a

def max_seconds_zh(text):
    """合理上限：短句偶尔被念得拖沓（跟英文短促反应词的坑一样），超了重试取最短的一次。"""
    return 0.3 + 0.3 * max(1, len(text))

def synth_zh(text, vz, out_wav):
    # temperature 0.15（150英语 2026-09-11 试音选定 CB 方案，比 0.4 句间基频跳幅从 54Hz 降到 36Hz）。
    # tempo 0.95（150英语同批选定，ffmpeg atempo 放慢，与 temperature 配合让语气更稳）。
    cap = max_seconds_zh(text)
    best = None
    for attempt in range(4):
        a = trim(collect(model("custom").generate_custom_voice(text=text, speaker=vz["speaker"], language="Chinese", instruct=vz.get("instruct") or None, temperature=0.15)))
        if best is None or len(a) < len(best): best = a
        if len(a) / SR <= cap: break
        print(f"  重试 {attempt+1}：「{text[:30]}」{len(a)/SR:.1f}s 超上限 {cap:.1f}s")
    if len(best) / SR > cap:
        print(f"  WARN 四次仍偏慢，取最短的一次 {len(best)/SR:.1f}s：「{text[:30]}」")
    tmp = out_wav + ".raw.wav"; wav_write(tmp, best)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-filter:a", "atempo=0.95", "-ar", str(SR), out_wav], check=True)
    os.remove(tmp)

def voice_for(speaker):
    if speaker == "narrator": return VOICES["narrator"]
    if speaker in VOICES["characters"]: return VOICES["characters"][speaker]
    if speaker in VOICES["extras"]: return VOICES["extras"][speaker]
    raise SystemExit(f"FAIL 说话人「{speaker}」未在 specs/voices.json 登记")

def zh_voice_for(speaker):
    """英文角色/路人对应的中文音色。路人（extras）英文是克隆音，中文没法用同一份参考音，
    改配性别年龄相近的 Qwen3 内置音色，配单见 voices.json 各条目的 zh 子字段。"""
    zh = voice_for(speaker).get("zh") or VOICES["narrator"]["zh"]
    return {"speaker": zh["speaker"], "instruct": zh.get("instruct") or VOICES.get("zh_extras_instruct", "")}

def split_zh_parts(text, segments):
    """把整句译文按 segments 的说话人顺序拆成 [(speaker, text), ...]，用于叙述+引语混一句的情况
    （比如"Mike 发短信：「办预付费的。」"——不拆的话这句话里 Mike 的话也会被念成旁白声音）。
    只处理最常见的两段式：[旁白, 角色]（旁白后接「开引号）和 [角色, 旁白]（先闭引号再接旁白）；
    拆不出来就返回 None，调用方退回整句用旁白声音。"""
    speakers = [g["speaker"] for g in segments]
    if len(segments) != 2 or speakers[0] == speakers[1]:
        return None
    sp0, sp1 = speakers
    if sp0 == "narrator" and sp1 != "narrator":
        i = text.find("「")
        if i <= 0: return None
        return [(sp0, text[:i]), (sp1, text[i:])]
    if sp0 != "narrator" and sp1 == "narrator":
        i = text.find("」")
        if i < 0 or i + 1 >= len(text): return None
        return [(sp0, text[:i + 1]), (sp1, text[i + 1:])]
    return None

def to_m4a(wav, m4a):
    subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", str(ENG["bitrate"]), wav, m4a], check=True)

def main(build_dir):
    lp = os.path.join(build_dir, "lesson.json"); lesson = json.load(open(lp, encoding="utf-8"))
    level = lesson["level"]
    adir = os.path.join(build_dir, "audio"); cache = os.path.join(ROOT, "build", ".cache"); os.makedirs(adir, exist_ok=True); os.makedirs(cache, exist_ok=True)
    # 间隔从 specs/audio.json 读（唯一真源，App 侧也读它，见该文件的 _note）
    AU = json.load(open(os.path.join(ROOT, "specs", "audio.json"), encoding="utf-8"))
    gap_seg, gap_sent, gap_para = [np.zeros(int(SR * AU[k]), dtype=np.float32)
                                   for k in ("gap_segment_s", "gap_sentence_s", "gap_paragraph_s")]
    full = []
    made = reused = 0
    for pi, p in enumerate(lesson["paragraphs"]):
        for si, s in enumerate(p["sentences"]):
            parts = []
            for g in s["segments"]:
                v = voice_for(g["speaker"])
                vkey = v.get("speaker", "ref:" + v.get("ref", "")) + "|" + v.get("instruct", "") + "|" + VOICES["style_by_level"].get(level, "")
                key = hashlib.sha1(f"qwen3|{g['text']}|{vkey}|{VOICES['tempo_by_level'].get(level, 1.0)}".encode()).hexdigest()
                cw = os.path.join(cache, key + ".wav")
                if not os.path.exists(cw):
                    synth_en(g["text"], v, level, cw); made += 1
                else: reused += 1
                a, sr = wav_read(cw); assert sr == SR, sr
                if parts: parts.append(gap_seg)
                parts.append(normalize(a))
            sent = np.concatenate(parts)
            sw = os.path.join(adir, f"{s['id']}.{os.getpid()}.wav"); wav_write(sw, sent)  # 临时 wav 带 pid，避免两个进程同时配同一课时互相删文件
            s["audio"] = f"audio/{s['id']}.m4a"; to_m4a(sw, os.path.join(build_dir, s["audio"])); os.remove(sw)
            s["duration_ms"] = int(len(sent) / SR * 1000)
            if full:
                full.append(gap_para if si == 0 else gap_sent)
                beat_ms = s.get("beat_ms", 0)
                if beat_ms: full.append(np.zeros(int(SR * beat_ms / 1000), dtype=np.float32))
            full.append(sent)
            if s.get("zh"):
                seg_speakers = [g["speaker"] for g in s["segments"]]
                if len(set(seg_speakers)) == 1:
                    zh_parts = [(seg_speakers[0], s["zh"])]
                else:
                    zh_parts = split_zh_parts(s["zh"], s["segments"]) or [("narrator", s["zh"])]
                zh_pieces = []
                for role, text in zh_parts:
                    if not text.strip(): continue
                    zv = zh_voice_for(role)
                    key = hashlib.sha1(f"qwen3-zh-t0.15-s0.95-cap|{text}|{zv['speaker']}|{zv.get('instruct', '')}".encode()).hexdigest()
                    cw = os.path.join(cache, key + ".wav")
                    if not os.path.exists(cw): synth_zh(text, zv, cw); made += 1
                    else: reused += 1
                    a, sr = wav_read(cw)
                    if zh_pieces: zh_pieces.append(gap_seg)
                    zh_pieces.append(a)
                zh_audio = np.concatenate(zh_pieces)
                s["audio_zh"] = f"audio/{s['id']}.zh.m4a"; zw = os.path.join(adir, f"{s['id']}.zh.{os.getpid()}.wav"); wav_write(zw, zh_audio)
                to_m4a(zw, os.path.join(build_dir, s["audio_zh"])); os.remove(zw)
                s["duration_zh_ms"] = int(len(zh_audio) / SR * 1000)
    fw = os.path.join(adir, f"full.{os.getpid()}.wav"); wav_write(fw, np.concatenate(full))
    # 内容变了要换文件名：immutable 缓存靠文件名区分版本，同名覆盖客户端永远拿不到新内容。
    # 用整课 wav 的 sha1 前 8 位做版本后缀，内容不变时文件名和 lesson.json 都不变。
    full_bytes = open(fw, 'rb').read()
    full_hash = hashlib.sha1(full_bytes).hexdigest()[:8]
    full_m4a_name = f"audio/full-{full_hash}.m4a"
    # 删掉同一课旧版本的 full-*.m4a（版本号不同说明是之前一次的产物）
    for old in __import__('glob').glob(os.path.join(build_dir, "audio/full-*.m4a")):
        if os.path.basename(old) != os.path.basename(full_m4a_name):
            os.remove(old)
    to_m4a(fw, os.path.join(build_dir, full_m4a_name)); os.remove(fw)
    lesson["audio_full"] = full_m4a_name
    lesson["audio_total_ms"] = int(sum(len(x) for x in full) / SR * 1000)
    json.dump(lesson, open(lp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"OK {lesson['id']}: 新合成 {made} 段，复用 {reused} 段，整篇 {lesson['audio_total_ms']/1000:.1f} 秒，等级 {level}，说话人 {lesson.get('speakers')}")

if __name__ == "__main__":
    for d in sys.argv[1:]: main(d)
