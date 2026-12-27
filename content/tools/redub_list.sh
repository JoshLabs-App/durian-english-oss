#!/bin/zsh
# 按清单重配。用法：nohup zsh tools/redub_list.sh /tmp/relist.txt > build/redub_list.log 2>&1 &
cd "$(dirname "$0")/.."
PY=/Users/you/Desktop/APP/01Unlearn-English/a-decade-apart/scripts/.venv-tts/bin/python
while read d; do echo "$(date +%H:%M) $d"; $PY tools/tts.py "$d" 2>&1 | grep -E "^OK|FAIL|WARN|重试|rror"; done < "$1"
python3 tools/build_course.py | tail -1; (cd ../app && npm run sync 2>&1 | tail -1); echo "LIST DONE $(date +%H:%M)"
