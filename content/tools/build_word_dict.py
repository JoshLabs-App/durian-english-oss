#!/usr/bin/env python3
"""把各课的 target_words 汇成一份查词词典，输出 content/build/word-dict.json。

词条来源两处，我们自己的优先：
  1. content/specs/word-gloss.json —— 本项目自己写的释义（唯一可手改的源）。
  2. Unlearn 项目的 word-dict.json —— 同一个人的另一个 App，简单词的释义直接借用，
     省掉重复劳动；它覆盖我们 1642 个词里的 708 个，缺的正好是三阶四阶的词。
     借的是数据不是依赖：跑完这个脚本，输出里已经是完整的一份，Unlearn 不在也能构建。

输出只含真正出现在课文 target_words 里的词，多余词条不带进 App。
"""
import collections
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
UNLEARN = pathlib.Path.home() / "Desktop/APP/01Unlearn-English/apps/mobile/content/word-dict.json"
OURS = ROOT / "specs/word-gloss.json"
OUT = ROOT / "app-shared/word-dict.json"  # sync-content.mjs 读这一份（原来写 build/，新课生词进不了 App）


def load(path: pathlib.Path) -> dict:
    if not path.exists():
        return {}
    return {k.lower().strip(): v for k, v in json.loads(path.read_text("utf-8")).items()}


def main() -> int:
    wanted = collections.OrderedDict()
    for f in sorted(ROOT.glob("build/*/lesson.json")):
        d = json.loads(f.read_text("utf-8"))
        for w in d.get("target_words", []):
            wanted.setdefault(w.lower().strip(), []).append(d["id"])

    borrowed, ours = load(UNLEARN), load(OURS)
    out, missing = {}, []
    for w in wanted:
        gloss = ours.get(w) or borrowed.get(w)
        if gloss:
            out[w] = gloss
        else:
            missing.append(w)

    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=0, sort_keys=True), "utf-8")
    n_ours = sum(1 for w in out if w in ours)
    print(f"词典 {len(out)}/{len(wanted)} 条 → {OUT.relative_to(ROOT)}"
          f"（自己写 {n_ours}，借 Unlearn {len(out) - n_ours}）")
    if missing:
        (OUT.parent / "_wordwork").mkdir(exist_ok=True)
        gaps = OUT.parent / "_wordwork/missing.json"
        gaps.write_text(json.dumps({w: wanted[w] for w in missing}, ensure_ascii=False, indent=0), "utf-8")
        print(f"⚠️ 还缺 {len(missing)} 条释义，清单见 {gaps.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
