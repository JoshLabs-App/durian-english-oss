#!/usr/bin/env python3
"""中文汇总：把 lessons/ 与 reviews/ 里的状态汇成一张表。用法：python3 tools/summarize.py"""
import os, re, glob, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARG = sys.argv[1] if len(sys.argv) > 1 else ""
REVDIR = os.path.join(ROOT, "reviews", ARG) if ARG and ARG != "latest" else os.path.join(ROOT, "reviews")  # 用法：summarize.py v2 | latest
def review_path(lid, suffix):
    """latest：取 reviews/v*/ 中版本号最高且存在该审核单的目录；否则用 REVDIR。"""
    if ARG != "latest": return os.path.join(REVDIR, f"{lid}.{suffix}.md")
    cands = sorted(glob.glob(os.path.join(ROOT, "reviews", "v*", f"{lid}.{suffix}.md")), key=lambda x: int(re.search(r"/v(\d+)/", x).group(1)))
    return cands[-1] if cands else os.path.join(ROOT, "reviews", f"{lid}.{suffix}.md")
GATES = [("teaching","教学"),("native-A","母语A"),("native-B","母语B"),("regression-A","回归"),("compliance","合规"),("grade","判卷")]

def field(text, key):
    m = re.search(r"^\**"+re.escape(key)+r"\**[：:]\s*\**(.+?)\**\s*$", text, re.M)
    return m.group(1).strip() if m else ""

def gate1(path):
    r = subprocess.run([sys.executable, os.path.join(ROOT,"tools","validate.py"), path], capture_output=True, text=True)
    return "通过" if "RESULT: PASS" in r.stdout else "打回"

rows = []
for lp in sorted(glob.glob(os.path.join(ROOT,"lessons","*.md"))):
    lid = os.path.basename(lp)[:-3]
    row = {"课程": lid, "程序": gate1(lp)}
    for suffix, name in GATES:
        rp = review_path(lid, suffix)
        if not os.path.exists(rp): row[name] = "未审"; continue
        t = open(rp, encoding="utf-8").read()
        if suffix == "grade":
            lv = field(t,"判定等级"); conf = field(t,"置信度")
            stated = re.search(r"^level:\s*(\S+)", open(lp,encoding="utf-8").read(), re.M)
            ok = stated and lv.startswith(stated.group(1)) and conf and float(re.sub(r"[^0-9.]","",conf) or 0) >= 0.8
            row[name] = f"{lv} {conf} {'一致' if ok else '不一致'}"
        elif suffix == "regression-A":
            last = re.findall(r"^\**结论\**[：:]\s*\**(.+?)\**\s*$", t, re.M)
            row[name] = (last[-1] if last else "?").replace("回归","")
        else:
            v = field(t,"结论"); codes = field(t,"原因码")[:24]
            n = len(re.findall(r"^- \"", t, re.M))
            handled = field(t,"处理")
            if v == "小改" and handled.startswith("已改"): v = "通过(已改)"
            if handled.startswith("规则裁定"): v = "通过(规则)"
            row[name] = f"{v}{(' '+codes) if codes and not v.startswith('通过') else ''}{(' 标'+str(n)+'句') if n else ''}"
    a, b = row.get("母语A",""), row.get("母语B","")
    va, vb = a.split(" ")[0], b.split(" ")[0]
    va = "通过" if va.startswith("通过") else va; vb = "通过" if vb.startswith("通过") else vb
    if "未审" in (va, vb): row["A/B"] = "待齐"
    elif va == vb: row["A/B"] = "一致"
    else:
        order = ["通过","小改","大改","废弃"]
        gap = abs(order.index(va) - order.index(vb)) if va in order and vb in order else 9
        row["A/B"] = "分歧·从严" if gap == 1 else "分歧·仲裁"
    rows.append(row)

cols = ["课程","程序","教学","母语A","母语B","A/B","回归","合规","判卷","可发布"]
for r in rows:
    ok = (r["程序"]=="通过" and r.get("教学","").startswith("通过") and r.get("A/B") in ("一致","分歧·从严")
          and r.get("回归")=="通过" and r.get("合规","").startswith("通过") and r.get("判卷","").endswith("一致")
          and not any(r.get(g,"").startswith(("大改","废弃")) for g in ("教学","母语A","母语B")))
    r["可发布"] = "是" if ok else "否"
w = {c: max(len(c), *(len(r.get(c,"")) for r in rows)) for c in cols}
print(" | ".join(c.ljust(w[c]) for c in cols)); print("-+-".join("-"*w[c] for c in cols))
for r in rows: print(" | ".join(r.get(c,"").ljust(w[c]) for c in cols))
