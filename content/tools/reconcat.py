#!/usr/bin/env python3
"""只重拼整课音频 full.m4a，不加载 TTS 模型、不重新合成语音。

用途：调整 specs/audio.json 里的句间/段首停顿后，把全库的 full.m4a 重拼一遍。
和 tts.py 的区别是它跳过合成——单句音频 audio/sNN.m4a 已经在，直接解码拼接，
所以全库 274 课只要一两分钟，而不是每课都花 6 秒去加载模型。

用法：
  python3 tools/reconcat.py                # 全库
  python3 tools/reconcat.py build/US-B1-005 [build/...]   # 指定课
  python3 tools/reconcat.py --dry-run      # 只报会改动什么

前提：每课的 audio/sNN.m4a 都在（跑过 tts.py）。缺文件的课会跳过并列出来。
拼接规则必须与 tts.py 完全一致：首句不停、段首用 gap_paragraph、同段其余句用 gap_sentence，
beat_ms 在此基础上追加。改这里的规则就要同步改 tts.py 与 app/src/content/lessonInfo.ts。
"""
import sys, os, json, glob, subprocess, tempfile, hashlib, wave
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AU = json.load(open(os.path.join(ROOT, "specs", "audio.json"), encoding="utf-8"))
VOICES = json.load(open(os.path.join(ROOT, "specs", "voices.json"), encoding="utf-8"))
SR = 24000
BITRATE = VOICES["engine"]["bitrate"]


CACHE = os.path.join(ROOT, "build", ".cache")

def cache_key(text, voice, level):
    """必须与 tts.py 的键算法完全一致，否则取不到缓存。"""
    vkey = voice.get("speaker", "ref:" + voice.get("ref", "")) + "|" + voice.get("instruct", "") + "|" + \
        VOICES["style_by_level"].get(level, "")
    raw = f"qwen3|{text}|{vkey}|{VOICES['tempo_by_level'].get(level, 1.0)}"
    return hashlib.sha1(raw.encode()).hexdigest()

def voice_for(speaker):
    if speaker == "narrator": return VOICES["narrator"]
    if speaker in VOICES["characters"]: return VOICES["characters"][speaker]
    if speaker in VOICES["extras"]: return VOICES["extras"][speaker]
    raise KeyError(f"说话人「{speaker}」未在 specs/voices.json 登记")

def read_wav(path):
    """读 wav 成 float32 单声道。缓存里是 32 位浮点 wav（format tag 3），标准库 wave 模块不认，
    而 tts.py 用的 scipy 只装在 TTS 专用 venv 里——这里自己解析 RIFF 头，系统 python 就能跑。"""
    with open(path, "rb") as f:
        raw = f.read()
    assert raw[:4] == b"RIFF" and raw[8:12] == b"WAVE", f"不是 wav: {path}"
    fmt_tag = bits = channels = None
    pos = 12
    while pos + 8 <= len(raw):
        cid = raw[pos:pos + 4]
        size = int.from_bytes(raw[pos + 4:pos + 8], "little")
        body = raw[pos + 8:pos + 8 + size]
        if cid == b"fmt ":
            fmt_tag = int.from_bytes(body[0:2], "little")
            channels = int.from_bytes(body[2:4], "little")
            bits = int.from_bytes(body[14:16], "little")
        elif cid == b"data":
            # tag 1=整数 PCM，3=浮点，65534=EXTENSIBLE（afconvert 解 m4a 时会产出这种，真实格式看 bits）
            if fmt_tag == 3 and bits == 32: a = np.frombuffer(body, dtype="<f4").astype(np.float32)
            elif fmt_tag in (1, 65534) and bits == 16: a = np.frombuffer(body, dtype="<i2").astype(np.float32) / 32768.0
            elif fmt_tag in (1, 65534) and bits == 32: a = np.frombuffer(body, dtype="<i4").astype(np.float32) / 2147483648.0
            elif fmt_tag == 65534 and bits == 24:
                b = np.frombuffer(body, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
                v = (b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16))
                a = np.where(v & 0x800000, v - 0x1000000, v).astype(np.float32) / 8388608.0
            else: raise ValueError(f"不支持的 wav 格式 tag={fmt_tag} bits={bits}: {path}")
            if channels and channels > 1: a = a.reshape(-1, channels).mean(axis=1)
            return a
        pos += 8 + size + (size & 1)
    raise ValueError(f"wav 里没有 data 块: {path}")

def normalize(a, target_rms=0.1, max_gain=3.0):
    """必须与 tts.py 的 normalize 逐字一致——按响度（RMS）统一，不是按峰值。
    抄成峰值归一会让重拼后的音量与原来对不上（同一批音频听感忽大忽小）。"""
    rms = float(np.sqrt(np.mean(a.astype(np.float64) ** 2))) if len(a) else 0.0
    if rms < 1e-6: return a
    gain = min(target_rms / rms, max_gain)
    return np.clip(a * gain, -1, 1).astype(np.float32)

def sentence_signal(s, level, adir):
    """优先用 .cache 里的原始 wav 拼（快、无损）；缺任何一段就退回解码 audio/sNN.m4a。"""
    segs = s.get("segments") or []
    if segs:
        parts, gap_seg = [], np.zeros(int(SR * AU["gap_segment_s"]), dtype=np.float32)
        for g in segs:
            try:
                cw = os.path.join(CACHE, cache_key(g["text"], voice_for(g["speaker"]), level) + ".wav")
            except KeyError:
                parts = None; break
            if not os.path.exists(cw): parts = None; break
            if parts: parts.append(gap_seg)
            parts.append(normalize(read_wav(cw)))
        if parts: return np.concatenate(parts)
    return decode_m4a(os.path.join(adir, f"{s['id']}.m4a"))

def decode_m4a(m4a):
    """兜底路径：m4a → float32 单声道 24k（起 afconvert 子进程，慢）。"""
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav = tf.name
    try:
        subprocess.run(["afconvert", "-f", "WAVE", "-d", f"LEI16@{SR}", "-c", "1", m4a, wav],
                       check=True, capture_output=True)
        return read_wav(wav)
    finally:
        os.path.exists(wav) and os.remove(wav)


def encode(sig, out):
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav = tf.name
    try:
        with wave.open(wav, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes((np.clip(sig, -1, 1) * 32767).astype(np.int16).tobytes())
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", str(BITRATE), wav, out],
                       check=True, capture_output=True)
    finally:
        os.path.exists(wav) and os.remove(wav)


def rebuild(build_dir, dry=False):
    lp = os.path.join(build_dir, "lesson.json")
    lesson = json.load(open(lp, encoding="utf-8"))
    adir = os.path.join(build_dir, "audio")
    missing = [s["id"] for p in lesson["paragraphs"] for s in p["sentences"]
               if not os.path.exists(os.path.join(adir, f"{s['id']}.m4a"))]
    if missing:
        return None, f"缺单句音频 {len(missing)} 句（先跑 tts.py）"
    if dry:
        return None, "会重拼"

    gap = {k: np.zeros(int(SR * AU[k]), dtype=np.float32)
           for k in ("gap_paragraph_s", "gap_sentence_s")}
    full = []
    for p in lesson["paragraphs"]:
        for si, s in enumerate(p["sentences"]):
            sig = sentence_signal(s, lesson["level"], adir)
            if full:
                full.append(gap["gap_paragraph_s"] if si == 0 else gap["gap_sentence_s"])
                if s.get("beat_ms"):
                    full.append(np.zeros(int(SR * s["beat_ms"] / 1000), dtype=np.float32))
            full.append(sig)
    sig = np.concatenate(full)
    encode(sig, os.path.join(adir, "full.m4a"))
    old = lesson.get("audio_total_ms", 0)
    lesson["audio_total_ms"] = int(len(sig) / SR * 1000)
    json.dump(lesson, open(lp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    return lesson["audio_total_ms"], f"{old/1000:.1f}s → {lesson['audio_total_ms']/1000:.1f}s"


def main(argv):
    dry = "--dry-run" in argv
    dirs = [a for a in argv if not a.startswith("--")] or sorted(
        os.path.dirname(p) for p in glob.glob(os.path.join(ROOT, "build", "US-*", "lesson.json")))
    print(f"间隔：段首 {AU['gap_paragraph_s']}s / 句间 {AU['gap_sentence_s']}s"
          f"{'（dry-run）' if dry else ''}，共 {len(dirs)} 课")
    ok = 0; skipped = []
    for d in dirs:
        lid = os.path.basename(d)
        try:
            total, msg = rebuild(d, dry)
        except Exception as e:
            skipped.append((lid, str(e)[:60])); continue
        if total is None and "缺" in msg:
            skipped.append((lid, msg)); continue
        ok += 1
        if ok % 25 == 0: print(f"  …{ok}/{len(dirs)}")
    print(f"完成 {ok} 课" + (f"，跳过 {len(skipped)}" if skipped else ""))
    for lid, why in skipped[:10]:
        print(f"  跳过 {lid}: {why}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
