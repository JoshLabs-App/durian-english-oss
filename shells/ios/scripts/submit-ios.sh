#!/usr/bin/env bash
# IPA 直传 App Store Connect（altool + ASC API Key，不经 EAS）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ASC_API_KEY_ID="${ASC_API_KEY_ID:-9HDA27WY8C}"
ASC_API_KEY_ISSUER_ID="${ASC_API_KEY_ISSUER_ID:-a56f0624-e4a4-438d-be5d-92403dd9969b}"
ASC_API_KEY_PATH="${ASC_API_KEY_PATH:-$HOME/.appstoreconnect/private_keys/AuthKey_9HDA27WY8C.p8}"

IPA="${1:-$(ls -t "$ROOT"/ios/build/export/*.ipa 2>/dev/null | head -1)}"
if [[ -z "${IPA:-}" || ! -f "$IPA" ]]; then
  echo "找不到 IPA，请先运行 scripts/build-ios-ipa.sh" >&2
  exit 1
fi

KEY_DIR="$HOME/.appstoreconnect/private_keys"
mkdir -p "$KEY_DIR"
if [[ "$ASC_API_KEY_PATH" != "$KEY_DIR/AuthKey_${ASC_API_KEY_ID}.p8" ]]; then
  cp -f "$ASC_API_KEY_PATH" "$KEY_DIR/AuthKey_${ASC_API_KEY_ID}.p8"
fi
chmod 600 "$KEY_DIR/AuthKey_${ASC_API_KEY_ID}.p8"

echo "→ 上传 $IPA"
xcrun altool --upload-app --type ios --file "$IPA" \
  --apiKey "$ASC_API_KEY_ID" --apiIssuer "$ASC_API_KEY_ISSUER_ID"

echo "上传完成。去 App Store Connect 等处理完成后提交审核。"
