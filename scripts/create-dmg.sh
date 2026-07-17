#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_PATH="$ROOT_DIR/src-tauri/target/release/bundle/macos/Adaptive Surface.app"
DMG_DIR="$ROOT_DIR/src-tauri/target/release/bundle/dmg"
DMG_PATH="$DMG_DIR/Adaptive Surface_0.1.0_aarch64.dmg"

if [[ ! -d "$APP_PATH" ]]; then
  echo "Missing app bundle at: $APP_PATH" >&2
  echo "Run: npm run tauri:app" >&2
  exit 1
fi

mkdir -p "$DMG_DIR"

CODESIGN_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
if [[ "$CODESIGN_IDENTITY" == "-" ]]; then
  CODESIGN_ARGS=(--timestamp=none)
  echo "No Apple signing identity configured; creating a locally verifiable ad-hoc bundle."
else
  CODESIGN_ARGS=(--options runtime --timestamp)
  echo "Signing the bundle with the configured Apple identity."
fi

codesign --force --sign "$CODESIGN_IDENTITY" "${CODESIGN_ARGS[@]}" \
  "$APP_PATH/Contents/MacOS/adaptive-surface-nm-host"
codesign --force --sign "$CODESIGN_IDENTITY" "${CODESIGN_ARGS[@]}" \
  "$APP_PATH/Contents/MacOS/adaptive-surface"
codesign --force --sign "$CODESIGN_IDENTITY" "${CODESIGN_ARGS[@]}" \
  "$APP_PATH"
codesign --verify --deep --strict --verbose=2 "$APP_PATH"

hdiutil create \
  -volname "Adaptive Surface" \
  -srcfolder "$APP_PATH" \
  -ov \
  -format UDZO \
  "$DMG_PATH"

echo "Created DMG: $DMG_PATH"
