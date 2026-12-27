#!/usr/bin/env python3
"""给每课的整课音频 audio/full.m4a 接上课首 / 课末提示音。

  课首单声 → 静音 → 人声 …… → 静音 → 课末双音 → 2 秒静音（连读时的课间）

课首音把人声整体往后推，所以要把偏移写进 lesson.json 的 audio_lead_ms，
App 端 fullTimeline() 靠它算句子位置，否则高亮和跳句会整课错位。

从 build/.cache 的原始分段重拼整条再编码一次，而不是解码 full.m4a 再编码，
免得 64kbps AAC 二次编码劣化。拼接规则（含 beat_ms 停顿、normalize 统一响度）与 tools/tts.py 的 main() 手动保持一致——
这里是独立的第二份实现，tts.py 改了拼接规则这边也要跟着改，2026-09-06 就因为漏了 beat_ms 出过一次静默丢停顿的 bug。
lesson.json 里记 chime 版本，重复跑不会拼两次。用法：
  <venv>/bin/python tools/append_chime.py build/US-A1-001 ...   # 不给参数就是全部
"""
import os, sys, json, hashlib
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tts

ROOT = tts.ROOT
CHIME_VERSION = "a2"
CHIME = os.path.join(ROOT, "assets", "chime.wav")
CHIME_START = os.path.join(ROOT, "assets", "chime-start.wav")
LEAD_GAP_S = 0.6    # 课首音之后、人声之前
TAIL_GAP_S = 0.9    # 最后一句之后、课末音之前
OUTRO_GAP_S = 2.0   # 课末音之后，连读时两课之间的空当（Josh 2026-09-06 定）


def segments_of(lesson, cache):
    """按 tts.py 的规则从缓存里取回每一段音频；缺一段就整课跳过"""
    gap_seg, gap_sent, gap_para = [np.zeros(int(tts.SR * g), dtype=np.float32) for g in (0.12, 0.4, 0.6)]  # 句间 0.4 秒，与 tools/tts.py 保持一致
    level = lesson["level"]
    full = []
    for p in lesson["paragraphs"]:
        for si, s in enumerate(p["sentences"]):
            parts = []
            for g in s["segments"]:
                v = tts.voice_for(g["speaker"])
                vkey = v.get("speaker", "ref:" + v.get("ref", "")) + "|" + v.get("instruct", "") + "|" + tts.VOICES["style_by_level"].get(level, "")
                key = hashlib.sha1(f"qwen3|{g['text']}|{vkey}|{tts.VOICES['tempo_by_level'].get(level, 1.0)}".encode()).hexdigest()
                cw = os.path.join(cache, key + ".wav")
                if not os.path.exists(cw):
                    return None
                a, sr = tts.wav_read(cw)
                assert sr == tts.SR, sr
                if parts: parts.append(gap_seg)
                parts.append(tts.normalize(a))
            if full:
                full.append(gap_para if si == 0 else gap_sent)
                beat_ms = s.get("beat_ms", 0)
                if beat_ms: full.append(np.zeros(int(tts.SR * beat_ms / 1000), dtype=np.float32))
            full.append(np.concatenate(parts))
    return full


def main(dirs):
    chime, sr = tts.wav_read(CHIME)
    assert sr == tts.SR, sr
    start, sr2 = tts.wav_read(CHIME_START)
    assert sr2 == tts.SR, sr2
    head = np.concatenate([start, np.zeros(int(tts.SR * LEAD_GAP_S), dtype=np.float32)])
    tail_gap = np.zeros(int(tts.SR * TAIL_GAP_S), dtype=np.float32)
    outro = np.zeros(int(tts.SR * OUTRO_GAP_S), dtype=np.float32)
    lead_ms = int(len(head) / tts.SR * 1000)
    cache = os.path.join(ROOT, "build", ".cache")
    done = skipped = missing = 0
    for build_dir in dirs:
        lp = os.path.join(build_dir, "lesson.json")
        if not os.path.exists(lp): continue
        lesson = json.load(open(lp, encoding="utf-8"))
        if lesson.get("chime") == CHIME_VERSION:
            skipped += 1; continue
        full = segments_of(lesson, cache)
        if full is None:
            print(f"跳过 {lesson['id']}：缓存不全，要重跑 tts.py"); missing += 1; continue
        speech_ms = int(sum(len(x) for x in full) / tts.SR * 1000)
        sig = np.concatenate([head] + full + [tail_gap, chime, outro])
        out = os.path.join(build_dir, lesson.get("audio_full", "audio/full.m4a"))
        fw = os.path.join(build_dir, "audio", "full.wav")
        tts.wav_write(fw, sig)
        tts.to_m4a(fw, out)
        os.remove(fw)
        lesson["audio_total_ms"] = speech_ms          # 只算人声，界面时长不含提示音
        lesson["audio_lead_ms"] = lead_ms             # 人声在整条音频里的起点
        lesson["chime"] = CHIME_VERSION
        json.dump(lesson, open(lp, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        done += 1
        print(f"OK {lesson['id']}  课首 {lead_ms/1000:.1f} 秒 + 人声 {speech_ms/1000:.1f} 秒 + 课末 {(len(tail_gap)+len(chime)+len(outro))/tts.SR:.1f} 秒")
    print(f"\n完成 {done} 课，已有提示音跳过 {skipped} 课，缓存不全 {missing} 课")


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        b = os.path.join(ROOT, "build")
        args = [os.path.join(b, d) for d in sorted(os.listdir(b)) if os.path.isdir(os.path.join(b, d)) and not d.startswith(".")]
    main(args)
