#!/usr/bin/env python3
"""导出课文为 App 用 JSON。用法：python3 tools/export_lesson.py lessons/US-A2-001.md
输出 build/<ID>/lesson.json（若已有音频 manifest 则保留 duration）。格式见 specs/lesson_schema.md。"""
import sys, os, re, json
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from validate import parse_front, section, sentences, words  # 复用同一套分句逻辑

def norm(t):
    t = t.replace("“", '"').replace("”", '"').replace("’", "'").lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9' ]+", " ", t)).strip()

SPEAKER_WORDS = {"officer": "officer", "clerk": "clerk", "woman": "woman", "man": "man", "cashier": "cashier",
                 "doctor": "doctor", "manager": "manager", "banker": "banker", "teller": "banker", "waiter": "waiter",
                 "nurse": "nurse", "driver": "driver", "neighbor": "neighbor", "landlord": "Mr. Brown",
                 "worker": "worker", "professor": "professor", "student": "student", "coworker": "coworker",
                 "agent": "agent", "attendant": "attendant",
                 "wei": "Wei", "mike": "Mike", "emily": "Emily", "jess": "Jess", "lian": "Lian", "mr. brown": "Mr. Brown"}
SPEECH_VERB = r"\b(says?|said|asks?|asked|replies|replied|texts?|calls?\s+out|answers?|shouts?|whispers?)\b"

LAST_MENTIONED = {"name": None}
def note_mentions(narr):
    t = narr.lower(); hits = [(m.start(), name) for key, name in SPEAKER_WORDS.items() for m in re.finditer(r"\b" + re.escape(key) + r"\b", t)]
    if hits: LAST_MENTIONED["name"] = max(hits)[1]

def attributed_speaker(narr):
    """叙述片段里有说话动词时，取动词前最近的角色名；只有代词（he/she said）则取最近提到的角色。"""
    t = narr.lower()
    if not re.search(SPEECH_VERB, t): return None
    if not any(re.search(r"\b" + re.escape(k) + r"\b", t) for k in SPEAKER_WORDS) and re.search(r"\b(he|she)\b.{0,8}" + SPEECH_VERB, t):
        return LAST_MENTIONED["name"]
    found = [(m.start(), name) for key, name in SPEAKER_WORDS.items() for m in re.finditer(r"\b" + re.escape(key) + r"\b", t)]
    if not found: return None
    vpos = re.search(SPEECH_VERB, t).start()
    before = [(pos, n) for pos, n in found if pos < vpos]
    return max(before)[1] if before else None

def segment(text, ctx):
    """按引号把一句拆成 narrator / 说话人 片段。ctx 跨句记录：是否在引号内、当前说话人、本段落的对话双方。"""
    chunks = re.split(r'(")', text)
    narr_all = " ".join(c for c in chunks if c != '"')
    attributed = attributed_speaker(narr_all)
    note_mentions(narr_all)
    segs = []
    for c in chunks:
        if c == '"':
            ctx["in_quote"] = not ctx["in_quote"]
            if ctx["in_quote"]: ctx["quote_speaker"] = None  # 新开一段引语
            continue
        if not c.strip(): continue
        if ctx["in_quote"]:
            who = ctx["quote_speaker"] or attributed
            if not who:
                if ctx["para"] == ctx["last_para"] and ctx["last"]:
                    who = ctx["last"]                      # 同段落里接着说 → 同一人
                elif len(ctx["turn"]) == 2 and ctx["last"] in ctx["turn"]:
                    who = ctx["turn"][1] if ctx["last"] == ctx["turn"][0] else ctx["turn"][0]  # 换段落 → 换人
                else:
                    who = "unknown"
            ctx["quote_speaker"] = who
            segs.append({"speaker": who, "text": c.strip()})
            if who != "unknown":
                if who not in ctx["turn"]: ctx["turn"] = [who] + ctx["turn"][:1]
                ctx["last"], ctx["last_para"] = who, ctx["para"]
        else:
            segs.append({"speaker": "narrator", "text": c.strip()})
    return segs

PAUSE_RE = re.compile(r"\[\[pause(?::(\d+))?\]\]")
DEFAULT_BEAT_MS = 700

def split_pauses(text):
    """按 [[pause]] / [[pause:900]] 切段，返回 [(纯文本片段, 该片段第一句前的停顿毫秒或 None)]。
    第一个片段前没有标记，停顿恒为 None。"""
    pieces, pos, pending = [], 0, None
    for m in PAUSE_RE.finditer(text):
        pieces.append((text[pos:m.start()], pending))
        pending = int(m.group(1)) if m.group(1) else DEFAULT_BEAT_MS
        pos = m.end()
    pieces.append((text[pos:], pending))
    return pieces

def paragraphs_of(story, overrides=None, errors=None):
    paras = [p.strip() for p in re.split(r"\n\s*\n", story.strip()) if p.strip()]
    out, n = [], 0
    ctx = {"turn": [], "last": None, "in_quote": False, "quote_speaker": None, "para": 0, "last_para": 0}
    for i, p in enumerate(paras, 1):
        ss = []; ctx["para"] = i
        for chunk, beat in split_pauses(p):
            chunk_sentences = sentences(chunk)
            if not chunk_sentences and beat is not None and errors is not None:
                errors.append(f"第 {i} 段：[[pause]] 标记后没有句子，标记位置不对")
            for k, s in enumerate(chunk_sentences):
                n += 1
                sid = f"s{n:02d}"
                segs = segment(s.strip(), ctx)
                if overrides and sid in overrides:
                    for j, who in enumerate(overrides[sid]):
                        if j < len(segs): segs[j]["speaker"] = who
                sent = {"id": sid, "text": s.strip(), "audio": f"audio/{sid}.m4a", "duration_ms": 0, "segments": segs}
                if k == 0 and beat is not None:
                    sent["beat_ms"] = beat
                ss.append(sent)
        out.append({"i": i, "sentences": ss})
    return out

def pacing_candidates(paras):
    """连续同一说话人（非 narrator）跨句、且下一句没写过停顿标记（无 beat_ms 字段）的边界，供人工审视。"""
    out = []
    for p in paras:
        prev = None
        for s in p["sentences"]:
            segs = s["segments"]
            speaker = segs[-1]["speaker"] if segs else None
            first_speaker = segs[0]["speaker"] if segs else None
            if prev and prev != "narrator" and first_speaker == prev and "beat_ms" not in s:
                out.append((p["i"], s["id"], prev))
            prev = speaker
    return out

def find_sentence(paras, quote):
    """引文匹配：1) 完整包含引文的句子；2) 引文从第 i 句的某个词开始、顺着后续句子延续（跨句引文，可从句中引号处起）。"""
    q = norm(quote).strip('"')
    if not q: return None
    allsent = [s for p in paras for s in p["sentences"]]
    for s in allsent:
        if q in norm(s["text"]): return s["id"]
    def covers(acc):  # acc 是否已覆盖 q，或仍是 q 的前缀
        return "done" if (acc == q or acc.startswith(q)) else ("more" if q.startswith(acc + " ") else "no")
    for i, s in enumerate(allsent):
        w = norm(s["text"]).strip('"').split()
        for k in range(len(w)):           # 从第 i 句的第 k 个词起
            acc = " ".join(w[k:]); st = covers(acc)
            if st == "no": continue
            if st == "done": return s["id"]
            for t in allsent[i+1:]:
                acc = acc + " " + norm(t["text"]).strip('"'); st = covers(acc)
                if st == "done": return s["id"]
                if st == "no": break
            break
    return None

def ids_in_range(paras, a_id, b_id):
    allids = [s["id"] for p in paras for s in p["sentences"]]
    i, j = allids.index(a_id), allids.index(b_id)
    return allids[i:j+1]

def para_ids(paras, nums):
    return [s["id"] for p in paras if p["i"] in nums for s in p["sentences"]]

def parse_span(paras, text, errors):
    """支持：第 4 到第 8 段 / 第 4 段和第 5 段 / 从 "X" 到 "Y" / from "X" to "Y" """
    m = re.search(r"第\s*(\d+)\s*到第\s*(\d+)\s*段", text)
    if m: return para_ids(paras, range(int(m.group(1)), int(m.group(2))+1))
    nums = re.findall(r"第\s*(\d+)\s*段", text)
    if nums: return para_ids(paras, [int(n) for n in nums])
    m = re.search(r'(?:从|from)\s*"([^"]+)"\s*(?:到|to)\s*"([^"]+)"', text)
    if m:
        a, b = find_sentence(paras, m.group(1)), find_sentence(paras, m.group(2))
        if a and b: return ids_in_range(paras, a, b)
        errors.append(f"范围引文匹配失败：{m.group(1)[:30]} → {a} / {m.group(2)[:30]} → {b}")
        return []
    errors.append(f"无法解析范围：{text[:40]}"); return []

def main(path):
    text = open(path, encoding="utf-8").read()
    meta, body = parse_front(text)
    story = section(body, "正文")
    ovp = os.path.join(ROOT, "build", meta.get("id",""), "speakers.json")
    overrides = json.load(open(ovp, encoding="utf-8")) if os.path.exists(ovp) else None
    errors = []
    paras = paragraphs_of(story, overrides, errors)
    unknown = [(s["id"], g["text"][:30]) for p in paras for s in p["sentences"] for g in s["segments"] if g["speaker"] == "unknown"]
    ta = section(body, "训练动作"); notes = section(body, "课后注释")
    zh = dict(re.findall(r"^\s*(s\d\d)[：:]\s*(.+?)\s*$", section(body, "中文对照"), re.M))
    def block(name):
        m = re.search(r"^- " + name + r"[：:]\s*(.*?)(?=^- |\Z)", ta, re.S | re.M)
        return m.group(1).strip() if m else ""
    dict_ids = parse_span(paras, block("听写"), errors)
    recite_ids = parse_span(paras, block("背诵"), errors)
    shadow_ids = []
    for q in re.findall(r"^\s*\d+\.\s*(.+?)\s*$", block("跟读"), re.M):
        sid = find_sentence(paras, q)
        (shadow_ids.append(sid) if sid else errors.append(f"跟读句匹配失败：{q}"))
    keywords = [k.strip() for k in re.split(r"\s*/\s*", block("复述关键词")) if k.strip()]
    cards = []
    tws = [w.lower() for w in meta.get("target_words", [])]
    for q in re.findall(r'^\s*-\s*"([^"]+)"', block("挖卡句"), re.M):
        sid = find_sentence(paras, q)
        if not sid: errors.append(f"挖卡句匹配失败：{q}"); continue
        stems = [w.lower() for w in words(q)]
        tw = next((t for t in tws if any(s.startswith(t.rstrip('s')) for s in stems)), None)
        cards.append({"sentence_id": sid, "target_word": tw or ""})
        if not tw: errors.append(f"挖卡句未含目标生词：{q}")
    def note(label):
        m = re.search(r"^- " + label + r"[^：:]*[：:]\s*(.+)$", notes, re.M)
        return m.group(1).strip() if m else ""
    out_speakers = sorted({g["speaker"] for p in paras for s in p["sentences"] for g in s["segments"]})
    out = {
        "id": meta.get("id"), "level": meta.get("level"), "stage": meta.get("stage"), "country": meta.get("country"),
        "version": str(meta.get("version", "1")), "scene": meta.get("scene"), "status": meta.get("status"),
        "target_words": meta.get("target_words", []), "grammar_points": meta.get("grammar_points", []),
        "characters": meta.get("characters", []), "audio_wpm": int(meta.get("audio_wpm", 130) or 130),
        "speakers": out_speakers, "paragraphs": paras, "audio_full": "audio/full.m4a",
        "training": {"dictation": {"sentence_ids": dict_ids}, "shadowing": {"sentence_ids": shadow_ids},
                     "recitation": {"sentence_ids": recite_ids}, "retell": {"keywords": keywords}, "cards": cards},
        "notes": {"diff": note("差异注释"), "grammar": note("语法一句话"), "speech": note("口语提示")},
        "culture_refs": [],
    }
    for sid, t in unknown: errors.append(f"说话人无法判定 {sid}：「{t}」，请在 build/<ID>/speakers.json 指定")
    for p in paras:
        for sent in p["sentences"]:
            if sent["id"] in zh: sent["zh"] = zh[sent["id"]]; sent["audio_zh"] = f"audio/{sent['id']}.zh.m4a"
            else: errors.append(f"缺中文对照 {sent['id']}：「{sent['text'][:30]}」")
    if errors:
        for e in errors: print("FAIL", e)
        return 1
    outdir = os.path.join(ROOT, "build", out["id"]); os.makedirs(outdir, exist_ok=True)
    # 保留已有的音频时长
    prev = os.path.join(outdir, "lesson.json")
    if os.path.exists(prev):
        old = {s["id"]: s.get("duration_ms", 0) for p in json.load(open(prev, encoding="utf-8"))["paragraphs"] for s in p["sentences"]}
        for p in out["paragraphs"]:
            for s in p["sentences"]: s["duration_ms"] = old.get(s["id"], 0)
    json.dump(out, open(prev, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    n = sum(len(p["sentences"]) for p in paras)
    print(f"说话人：{', '.join(out_speakers)}")
    for pi, sid, who in pacing_candidates(paras):
        print(f"WARN 停顿候选 第 {pi} 段 {sid}：「{who}」连续说话，未标注停顿（[[pause]] 或 [[pause:0]]），见 specs/lesson_schema.md「停顿标记」")
    print(f"OK {out['id']}: {len(paras)} 段 {n} 句；听写 {len(dict_ids)} 句，跟读 {len(shadow_ids)}，背诵 {len(recite_ids)} 句，复述 {len(keywords)} 词，挖卡 {len(cards)} → {prev}")
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
