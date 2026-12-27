#!/bin/zsh
# 批量版全量重配：先用 tts_batch.py 按音色分组、批 16 把所有缺的英文片段算进缓存（比逐段快约 2.5 倍），
# 再逐课跑 tts.py 拼接（全部命中缓存，只剩中文轨与拼接）。顺序与 redub_all.sh 相同。
# 用法：nohup zsh tools/redub_fast.sh > build/redub.log 2>&1 &
cd "$(dirname "$0")/.."
PY=/Users/you/Desktop/APP/01Unlearn-English/a-decade-apart/scripts/.venv-tts/bin/python
python3 - <<'PYEOF' > build/redub_order.txt
import json,glob
rows=[]
for p in sorted(glob.glob('build/*/lesson.json')):
    d=json.load(open(p)); lid=d['id']
    pri = 0 if (lid.startswith('US-A2-0') and int(lid[-3:])<=10) else 1 if (lid.startswith('US-A1-0') and int(lid[-3:])<=10) else 2 if d.get('status')=='approved' else 3
    rows.append((pri, lid))
for _,lid in sorted(rows): print('build/'+lid)
PYEOF
echo "== 批量预填缓存 $(date +%H:%M)"
# 每 20 课一批提交，避免一次占太多内存；缓存已有的片段自动跳过
split -l 20 build/redub_order.txt build/redub_chunk_
for c in build/redub_chunk_*; do
  $PY tools/tts_batch.py $(cat "$c" | tr '\n' ' ') --batch 16 2>&1 | grep -E "^待合成|^OK|WARN|FAIL|rror"
done
rm -f build/redub_chunk_*
echo "== 逐课拼接 $(date +%H:%M)"
n=0
while read d; do
  n=$((n+1)); echo "[$n] $(date +%H:%M) $d"
  $PY tools/tts.py "$d" 2>&1 | grep -E "^OK|FAIL|WARN|rror"
  if (( n % 10 == 0 )); then python3 tools/build_course.py >/dev/null; (cd ../app && npm run sync >/dev/null 2>&1); echo "  synced"; fi
done < build/redub_order.txt
python3 tools/build_course.py | tail -1; (cd ../app && npm run sync 2>&1 | tail -1); echo "ALL DONE $(date +%H:%M)"
