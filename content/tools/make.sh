#!/bin/zsh
# 一条命令：第一关校验 → 导出 JSON（说话人分段、中文对照）→ 分角色配音 + 中文轨 → 接课首/课末提示音
# 用法：tools/make.sh US-A2-003 [US-A2-004 ...]
set -e
cd "$(dirname "$0")/.."
PY_TTS="/Users/you/Desktop/APP/01Unlearn-English/a-decade-apart/scripts/.venv-tts/bin/python"
for id in "$@"; do
  echo "=== $id"
  python3 tools/validate.py "lessons/$id.md" | tail -1 | grep -q PASS || { python3 tools/validate.py "lessons/$id.md"; exit 1; }
  python3 tools/export_lesson.py "lessons/$id.md"
  "$PY_TTS" tools/tts.py "build/$id" 2>&1 | grep "^OK\|^FAIL\|API 不可用"
  "$PY_TTS" tools/append_chime.py "build/$id" 2>&1 | grep "^OK\|^跳过"
done
