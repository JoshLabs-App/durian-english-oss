#!/usr/bin/env python3
"""用一套分级读物语料（例如正版购买的新概念四册）校准每阶的规格数字。
用法：python3 tools/measure_corpus.py <语料目录> [--book 2]
语料目录结构：<目录>/book1/*.txt, book2/*.txt ...，每文件一课，只含课文正文。
边界（法律）：语料目录必须在项目仓库之外；本脚本只输出汇总统计，不打印、不缓存、不写出任何原句。
输出：每册的词数、平均句长、最长句、NGSL 覆盖率的中位数与 10/90 分位，以及逐课累计新词曲线，供 specs/levels.json 参考。"""
import sys, os, re, glob, statistics as st
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from validate import words, sentences, stem  # 复用同一套分词与分句，保证口径一致

def load_wl(name):
    p = os.path.join(ROOT, "specs", "wordlists", name)
    return set(l.strip().lower() for l in open(p, encoding="utf-8") if l.strip()) if os.path.exists(p) else None

def pct(xs, q):
    xs = sorted(xs); k = (len(xs) - 1) * q; f = int(k); c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)

def main(corpus, only=None):
    wl1, wl2 = load_wl("ngsl_1000.txt"), load_wl("ngsl_2000.txt")
    for book in sorted(glob.glob(os.path.join(corpus, "book*"))):
        bn = os.path.basename(book)
        if only and bn != f"book{only}": continue
        files = sorted(glob.glob(os.path.join(book, "*.txt")))
        if not files: continue
        n_words, avg_len, max_len, cov1, cov2, new_curve = [], [], [], [], [], []
        seen = set()
        for f in files:
            t = open(f, encoding="utf-8", errors="ignore").read()
            ws = words(t); ss = sentences(t); lens = [len(words(x)) for x in ss]
            full = [l for l in lens if l >= 3]
            n_words.append(len(ws))
            avg_len.append(sum(full) / len(full) if full else 0)
            max_len.append(max(lens) if lens else 0)
            stems = [stem(w) for w in ws if not w[0].isupper()]
            if wl1: cov1.append(sum(1 for x in stems if x in wl1) / max(len(stems), 1))
            if wl2: cov2.append(sum(1 for x in stems if x in wl2) / max(len(stems), 1))
            new = set(stems) - seen; seen |= set(stems); new_curve.append(len(new))
        def line(name, xs, fmt="{:.1f}"):
            if not xs: return f"  {name:10s} 无数据"
            return f"  {name:10s} 中位 {fmt.format(st.median(xs))}  P10 {fmt.format(pct(xs,.1))}  P90 {fmt.format(pct(xs,.9))}"
        print(f"{bn}: {len(files)} 课")
        print(line("词数", n_words, "{:.0f}"))
        print(line("平均句长", avg_len))
        print(line("最长句", max_len, "{:.0f}"))
        print(line("NGSL1000覆盖", cov1, "{:.1%}"))
        print(line("NGSL2000覆盖", cov2, "{:.1%}"))
        q = len(new_curve) // 4 or 1
        quarters = [sum(new_curve[i:i+q]) / max(len(new_curve[i:i+q]), 1) for i in range(0, len(new_curve), q)][:4]
        print("  每课新词（按四个单元）: " + "  ".join(f"{x:.0f}" for x in quarters))
        print("  建议规格: words=[%d,%d] avg_sentence=[%d,%d] max_sentence=%d" % (
            pct(n_words,.1), pct(n_words,.9), pct(avg_len,.1), pct(avg_len,.9), pct(max_len,.9)))

if __name__ == "__main__":
    if len(sys.argv) < 2: print(__doc__); sys.exit(1)
    only = sys.argv[sys.argv.index("--book") + 1] if "--book" in sys.argv else None
    main(sys.argv[1], only)
