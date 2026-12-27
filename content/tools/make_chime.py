#!/usr/bin/env python3
"""生成课首 / 课末提示音（Josh 2026-09-06 定）。
  assets/chime.wav       课末：波音式高→低双音，告诉你这一课听完了
  assets/chime-start.wav 课首：低八度单声、音量减半，只做「翻页」的触感，不承载语义
自己合成而不是用现成录音——机舱提示音的真实录音都是有主的，上架有风险。
改了参数重跑本脚本，再跑 tools/append_chime.py 把新音拼回各课（记得升 CHIME_VERSION）。"""
import os, wave
import numpy as np

SR = 24000
ASSETS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")


def tone(freq, dur, amp=1.0, decay=6.0, partials=((1, 1.0), (2, 0.12), (3, 0.05))):
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.exp(-decay * t)
    n = int(SR * 0.008)
    env[:n] *= np.linspace(0, 1, n)  # 起音淡入，去爆音
    w = sum(a * np.sin(2 * np.pi * freq * m * t) for m, a in partials)
    return (w * env * amp).astype(np.float32)


def save(name, sig, peak):
    sig = sig / (np.max(np.abs(sig)) or 1.0) * peak
    path = os.path.join(ASSETS, name)
    os.makedirs(ASSETS, exist_ok=True)
    w = wave.open(path, "wb")
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(sig, -1, 1) * 32767).astype("<i2").tobytes())
    w.close()
    print(f"OK {path}  {len(sig)/SR:.2f} 秒")


def main():
    # 课末：C6 → G5，比人声轻，不吓人
    save("chime.wav", np.concatenate([
        tone(1046.5, 0.55, 1.0, 5.5),
        np.zeros(int(SR * 0.02), dtype=np.float32),
        tone(783.99, 1.10, 0.95, 3.2),
        np.zeros(int(SR * 0.15), dtype=np.float32),
    ]), peak=0.5)
    # 课首：C5，比课末低一个八度、音量减半，一声就够
    save("chime-start.wav", np.concatenate([
        tone(523.25, 1.10, 1.0, 4.0),
        np.zeros(int(SR * 0.10), dtype=np.float32),
    ]), peak=0.25)


if __name__ == "__main__":
    main()
