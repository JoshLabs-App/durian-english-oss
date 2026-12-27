#!/usr/bin/env python3
"""第一关：程序校验。用法：python3 tools/validate.py lessons/US-A2-001.md
读课文文件头（--- 之间的简易 YAML）与正文（## 正文 之后到下一个 ## 之前），
按 specs/levels.json 检查硬门槛。任何一条不过即打回，并给原因码。"""
import sys, re, json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def parse_front(text):
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m: return {}, text
    meta = {}
    for line in m.group(1).split("\n"):
        if not line.strip() or line.startswith("#") or line.startswith(" "): continue
        if ":" not in line: continue
        k, v = line.split(":", 1); v = v.strip()
        if v.startswith("[") and v.endswith("]"):
            v = [x.strip().strip('"') for x in v[1:-1].split(",") if x.strip()]
        else:
            v = v.strip('"')
        meta[k.strip()] = v
    return meta, text[m.end():]

def section(body, name):
    m = re.search(r"^## " + re.escape(name) + r"\s*\n(.*?)(?=^## |\Z)", body, re.S | re.M)
    return m.group(1).strip() if m else ""

def words(text):
    return re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", text)

ABBR = re.compile(r"\b(Mr|Mrs|Ms|Dr|St)\.\s")
PAUSE_STRIP_RE = re.compile(r"\s*\[\[pause(?::\d+)?\]\]\s*")  # 停顿标记不算内容，各项校验前先去掉（见 export_lesson.py）
def sentences(text):
    text = ABBR.sub(lambda m: m.group(1) + "\u2024 ", text)  # 缩写的点先换成 U+2024，分句后还原
    parts = re.split(r'(?:(?<=[.!?\u2014])|(?<=[.!?\u2014]["\u201d\']))\s+(?=["\u201c\']?[A-Z])', text.replace("\n", " "))  # 句末标点含破折号；句尾引号留在句内
    return [p.replace("\u2024", ".") for p in parts if words(p)]

def stem(w):
    """粗词干：去常见后缀再去尾 e；正文与目标词两边用同一函数，只求一致不求语言学正确。"""
    w = w.lower().replace("'s", "")
    for suf in ("ies", "ing", "ed", "s"):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            w = w[: -len(suf)] + ("y" if suf == "ies" else ""); break
    return w[:-1] if w.endswith("e") and len(w) > 3 else w

def main(path):
    text = open(path, encoding="utf-8").read()
    meta, body = parse_front(text)
    story = PAUSE_STRIP_RE.sub(" ", section(body, "正文")).strip()
    fails, warns = [], []
    level = meta.get("level")
    specs = json.load(open(os.path.join(ROOT, "specs", "levels.json")))
    if level not in specs:
        print("FAIL G-META level 缺失或不在规格表内"); return 1
    sp = specs[level]

    # 阶（可选）：与等级须一致
    st = meta.get("stage")
    if st:
        allowed_levels = specs.get("stages", {}).get(str(st), {}).get("levels", [])
        if allowed_levels and level not in allowed_levels:
            fails.append(f"G-META 第 {st} 阶不含等级 {level}（允许 {allowed_levels}）")

    # 元数据必填
    for k in ("id", "level", "country", "scene", "register", "target_words", "grammar_points", "characters", "status"):
        if not meta.get(k): fails.append(f"G-META 缺少字段 {k}")

    # 长度
    ws = words(story); n = len(ws)
    if not (sp["words"][0] <= n <= sp["words"][1]): fails.append(f"G-LEN 词数 {n}，规格 {sp['words']}")
    ss = sentences(story); lens = [len(words(s)) for s in ss]
    full = [l for l in lens if l >= 3]  # 平均句长排除 <3 词的插话（"Next!" "Work. Okay."），最长句仍看全部
    avg = sum(full) / len(full) if full else 0
    if not (sp["avg_sentence"][0] <= avg <= sp["avg_sentence"][1]): fails.append(f"G-LEN 平均句长 {avg:.1f}，规格 {sp['avg_sentence']}")
    if lens and max(lens) > sp["max_sentence"]:
        longest = ss[lens.index(max(lens))]
        fails.append(f"G-LEN 最长句 {max(lens)} 词 > {sp['max_sentence']}：「{longest[:60]}…」")

    # 禁用词
    banned = [l.strip().lower() for l in open(os.path.join(ROOT, "specs", "banned_words.txt"), encoding="utf-8") if l.strip() and not l.startswith("#")]
    low = story.lower()
    for b in banned:
        if re.search(r"\b" + re.escape(b) + r"\b", low): fails.append(f"G-BAN 命中禁用词「{b}」")

    # 目标生词
    tw = meta.get("target_words", [])
    if isinstance(tw, list):
        if not (sp["target_words"][0] <= len(tw) <= sp["target_words"][1]): fails.append(f"G-VOCAB 目标生词 {len(tw)} 个，规格 {sp['target_words']}")
        stems = [stem(w) for w in ws]
        low_story = story.lower()
        for t in tw:
            if "-" in t:  # 连字符词（walk-up、sixty-five-inch）分词会被拆开，直接在正文里数
                c = len(re.findall(re.escape(t.lower()) + r"s?\b", low_story))
            else:
                c = stems.count(stem(t))
            # 出现次数下限按等级取（specs/levels.json 的 target_word_min_occurrences，缺省 2）。
            # 2026-09-09 Josh 定：B1/B2 降为 1——长课文里「每词至少两次」会逼着往正文塞重复，
            # 母语审核多次判这类复现为注水，一天内八次挡住编辑删掉审核点名的重复句。
            need = sp.get("target_word_min_occurrences", 2)
            if c < need: fails.append(f"G-VOCAB 目标生词「{t}」只出现 {c} 次，需 ≥ {need}")

    # 词表覆盖
    wl_path = os.path.join(ROOT, "specs", "wordlists", sp["wordlist"])
    if os.path.exists(wl_path):
        wl = set(l.strip().lower() for l in open(wl_path, encoding="utf-8") if l.strip())
        names = set(stem(c) for c in meta.get("characters", []))
        tset = set(stem(t) for t in tw)
        checked = [w for w in ws if not w[0].isupper() or stem(w) in wl]  # 专有名词不计
        out = [w for w in checked if stem(w) not in wl and stem(w) not in tset and stem(w) not in names]
        ratio = 1 - len(out) / max(len(checked), 1)
        if ratio < sp["in_list_ratio"]: fails.append(f"G-VOCAB 表内词占比 {ratio:.1%} < {sp['in_list_ratio']:.0%}")
        if out: warns.append("表外且非目标生词：" + ", ".join(sorted(set(w.lower() for w in out))))
    else:
        warns.append(f"词表 {sp['wordlist']} 不存在，跳过覆盖检查（见 specs/wordlists/README.md）")

    # 角色名
    allowed = set(l.split("（")[0].strip("# ").strip() for l in open(os.path.join(ROOT, "specs", "characters.md"), encoding="utf-8") if l.startswith("## "))
    for c in meta.get("characters", []):
        if c not in allowed: fails.append(f"G-META 角色「{c}」不在角色档案内")

    # 训练动作与文化点段落存在
    for sec in ("训练动作",):
        if not section(body, sec): fails.append(f"G-META 缺少「{sec}」段")
    cr = section(body, "文化点")
    ncr = len(re.findall(r"^- ", cr, re.M)) if cr else 0
    if not (sp["culture_refs"][0] <= ncr <= sp["culture_refs"][1]): fails.append(f"T-CULT 文化点 {ncr} 个，规格 {sp['culture_refs']}")

    # 文化点「首次出现」时，回收排期必须指向更靠后的课（三批审核反复报的方向性错误）。
    # 「本课回收 / 本课呼应」是向后看的故事线呼应，不算排期。
    m_id = re.match(r".*?(\d+)$", str(meta.get("id", "")))
    cur_no = int(m_id.group(1)) if m_id else None
    if cur_no:
        for bullet in re.findall(r"^- .*$", cr or "", re.M):
            if "首次出现" not in bullet or "首次出现于" in bullet or "一阶" in bullet:
                continue
            tail = bullet.split("首次出现", 1)[1]
            plan = [c for c in re.split(r"[。；]", tail)
                    if re.search(r"(后续回收|回收排期|暂无回收|回收)", c)
                    and not re.match(r"\s*本课(回收|呼应)", c)]
            if not plan:
                fails.append("T-CULT 文化点标「首次出现」但没写回收排期（无排期就写「后续回收：暂无」）")
                continue
            if any("暂无" in c or "尚未" in c for c in plan):
                continue
            nums = [int(x) for c in plan for x in re.findall(r"第\s*(\d+)\s*课", c)]
            if nums and all(n < cur_no for n in nums):
                fails.append(f"T-CULT 回收排期指向更早的课（第 {min(nums)} 课等）；排期只写之后的课，向后呼应写「本课回收」")

    # 中文对照不能是空节（092 曾以空节通过校验，见 NIGHT_LOG）
    zh = section(body, "中文对照")
    zh_nums = [int(x) for x in re.findall(r"^s(\d+)[:：]", zh or "", re.M)]
    if not zh_nums:
        fails.append("G-META 中文对照缺失或为空节")
    else:
        # 编号必须 s01 起连续无重复。028/044/101 出过「s27 跳到 s38 + 整段重复」的拼接事故，会直接进 App。
        dup = sorted({n for n in zh_nums if zh_nums.count(n) > 1})
        if dup: fails.append(f"G-META 中文对照编号重复：{dup}")
        if zh_nums != list(range(1, len(zh_nums) + 1)):
            fails.append(f"G-META 中文对照编号不连续（首 s{zh_nums[0]:02d} 末 s{zh_nums[-1]:02d}，共 {len(zh_nums)} 行）")
        # 行数必须与正文句数 1:1。US-B1-013 出过「英文一句用分号、中文拆成两句」导致 s16 起整段错位、
        # 且错位已经进了 build/lesson.json——App 里会给学习者看错的对照。这是硬不变量，不是风格问题。
        # 注意口径：必须按 export_lesson.py 的分法数（先按空行切段、再逐段分句），不能用上面整篇一次性
        # 分句的 ss——段落边界会天然断句，两者本就不等。第一版拿 ss 比，误报了 12 课（含 8 课已上线的）。
        n_export = 0
        for _p in re.split(r"\n\s*\n", section(body, "正文").strip()):
            if _p.strip(): n_export += len(sentences(PAUSE_STRIP_RE.sub(" ", _p)))
        if len(zh_nums) != n_export:
            fails.append(f"G-META 中文对照 {len(zh_nums)} 行 ≠ 正文 {n_export} 句，中英会整段错位")

    # 给审核者的话不能留在学习者看得见的段落（101/129/130 把「请母语审核确认」留进了文化点与口语提示）
    for sec in ("正文", "文化点", "训练动作", "课后注释", "中文对照"):
        t = section(body, sec)
        for w in ("请母语审核", "请内容负责人", "请审核", "待确认", "请真人", "TODO"):
            if w in t: fails.append(f"G-META「{w}」是写给审核者的话，不能留在「{sec}」段")

    # grammar_points 声明的语法点是否在正文出现——**只报 WARN，不当硬门槛**。
    # 这条检查今天两个方向都翻过车：①第一版正则不许助动词与分词之间插副词，把 021/025/028 这类本来
    # 就有语法点的课误判成零处，编辑代理为了过检把好句子改坏（he had never needed → he hadn't needed）；
    # ②放宽后又太松，`\w+(ne|nt|de)` 把 That's genuine / That's fine 误当分词，US-B1-022 明明一处
    # present perfect 都没有却判通过（假阳性，回归审核才抓到）。正则判语法本就不可靠，所以降级为 WARN：
    # 提醒人去看，但既不逼着改，也不给「已通过」的假保证。
    ADV = r"(?:(?:\w+ly|never|already|just|always|still|ever|not|also|only|barely|nearly|almost|once|twice|finally|recently|since|then|now|even)\s+)*"
    # 分词：常见不规则表 + 规则 -ed。不用泛匹配的 \w+en（会命中 children/kitchen），宁可漏报不误报。
    PART = (r"(?:been|done|gone|made|spent|sent|meant|kept|left|lost|felt|found|held|told|said|read|put|set|"
            r"come|become|run|begun|written|driven|given|taken|known|grown|thrown|shown|blown|flown|drawn|"
            r"worn|torn|broken|spoken|chosen|frozen|stolen|forgotten|gotten|got|heard|paid|laid|met|sat|"
            r"stood|understood|won|hung|brought|bought|caught|taught|fought|thought|sought|eaten|beaten|"
            r"risen|fallen|seen|been|kept|slept|felt|built|sold|\w+ed)")
    GRAMMAR_PAT = {
        "past perfect": r"\b(had|hadn't)\s+" + ADV + PART + r"\b",
        "past continuous": r"\b(was|were|wasn't|weren't)\s+" + ADV + r"\w+ing\b",
        "present perfect": r"\b(have|has|haven't|hasn't|'ve)\s+" + ADV + PART + r"\b",
        "conditionals": r"\bif\b", "conditional": r"\bif\b",
        "passive": r"\b(is|are|was|were|been|be)\s+" + ADV + PART + r"\b",
        "relative clauses": r"\b(who|which|whose)\b", "relative clause": r"\b(who|which|whose)\b",
    }
    for gp in meta.get("grammar_points", []) or []:
        pat = GRAMMAR_PAT.get(str(gp).strip().lower())
        if pat and not re.search(pat, story, re.I):
            warns.append(f"语法点「{gp}」正则没在正文里找到——正则不可靠，请人工确认是真缺失还是没匹配上")

    # 训练动作引文必须逐字出自正文（跟读句、挖卡句）
    ta = section(body, "训练动作")
    norm = lambda t: re.sub(r"[^a-z0-9' ]+", " ", t.lower().replace("\u2019", "'")).strip()  # 忽略标点与大小写
    story_n = re.sub(r"\s+", " ", norm(story))
    quotes = re.findall(r'^\s*\d+\.\s*(.+?)\s*$', ta, re.M) + re.findall(r'^\s*-\s*"([^"\n]+)"\s*$', ta, re.M)
    quotes += re.findall(r'从\s*"([^"\n]+)"\s*到\s*"([^"\n]+)"', ta) and [x for pair in re.findall(r'从\s*"([^"\n]+)"\s*到\s*"([^"\n]+)"', ta) for x in pair]  # 听写/背诵起止引文
    for q in quotes:
        qn = re.sub(r"\s+", " ", norm(q))
        if len(qn.split()) >= 3 and qn not in story_n:
            fails.append(f"G-META 训练动作引文与正文不符：「{qn[:50]}」")

    # 「语法一句话」里的英文例句必须真出自正文。母语审核在 14/18 课报过这条：学习者点开注释找不到句子。
    # 允许为演示句型改写（"Newer cars are nicer, but…" → "Newer cars are nicer than this one."），
    # 所以不比对逐字，而看词汇重合率——改写的词仍来自正文，编造的不会。阈值在 166 课已批准内容上零误报。
    CONTRACT = [(r"n't\b", " not"), (r"'re\b", " are"), (r"'ve\b", " have"), (r"'ll\b", " will"),
                (r"'m\b", " am"), (r"'d\b", " would"), (r"'s\b", " is")]
    def norm2(t):
        t = t.lower().replace("’", "'")
        for p, r in CONTRACT: t = re.sub(p, r, t)
        return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", t)).strip()
    story_n2 = norm2(story); story_set = set(story_n2.split())
    gl = "\n".join(l for l in section(body, "课后注释").split("\n") if l.strip().startswith("- 语法一句话"))
    for run in re.findall(r"[A-Za-z][A-Za-z'’\-, ]*[A-Za-z]", gl):
        if "…" in run or "..." in run: continue
        toks = norm2(run).split()
        if len(toks) < 6 or any(len(t) == 1 and t not in ("a", "i") for t in toks): continue  # 太短或含 X/Y 占位符的是句型说明
        if " ".join(toks) in story_n2: continue
        ov = sum(1 for t in toks if t in story_set) / len(toks)
        if ov < 0.85:
            fails.append(f"T-FORCED 语法注释例句正文里没有（词汇重合 {ov:.0%}）：「{' '.join(toks)[:50]}」")

    # 美式拼写粗查
    for br in ("colour", "favourite", "centre", "organise", "realise", "travelling", "programme", "grey", "cheque"):
        if re.search(r"\b" + br + r"\b", low): fails.append(f"G-META 英式拼写「{br}」")

    print(f"{meta.get('id','?')}  level={level}  words={n}  sentences={len(ss)}  avg={avg:.1f}  max={max(lens) if lens else 0}")
    for w in warns: print("WARN", w)
    for f in fails: print("FAIL", f)
    print("RESULT:", "PASS" if not fails else f"REJECT ({len(fails)})")
    return 0 if not fails else 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
