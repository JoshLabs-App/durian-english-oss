#!/bin/zsh
# 全量重配（脱离终端）。用法：nohup zsh tools/redub_all.sh > build/redub.log 2>&1 &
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
n=0
while read d; do
  n=$((n+1)); echo "[$n] $(date +%H:%M) $d"
  $PY tools/tts.py "$d" 2>&1 | grep -E "^OK|FAIL|WARN|rror"
  if (( n % 10 == 0 )); then python3 tools/build_course.py >/dev/null; (cd ../app && npm run sync >/dev/null 2>&1); echo "  synced"; fi
done < build/redub_order.txt
python3 tools/build_course.py | tail -1; (cd ../app && npm run sync 2>&1 | tail -1); echo "ALL DONE $(date +%H:%M)"
