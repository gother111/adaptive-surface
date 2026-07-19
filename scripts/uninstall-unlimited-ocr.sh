#!/bin/zsh
set -euo pipefail

RUNTIME_DIR="$HOME/Library/Application Support/Adaptive Surface/unlimited-ocr"
LAUNCH_AGENT="$HOME/Library/LaunchAgents/com.adaptivesurface.unlimited-ocr.plist"
LABEL="com.adaptivesurface.unlimited-ocr"
USER_DOMAIN="gui/$UID"
STAMP="$(date +%Y%m%d-%H%M%S)"
TRASH_DIR="$HOME/.Trash/Adaptive-Surface-Unlimited-OCR-$STAMP"

launchctl bootout "$USER_DOMAIN" "$LAUNCH_AGENT" >/dev/null 2>&1 || \
  launchctl disable "$USER_DOMAIN/$LABEL" >/dev/null 2>&1 || true

mkdir -p "$TRASH_DIR"
if [[ -e "$LAUNCH_AGENT" ]]; then
  mv "$LAUNCH_AGENT" "$TRASH_DIR/"
fi
if [[ -d "$RUNTIME_DIR" ]]; then
  mv "$RUNTIME_DIR" "$TRASH_DIR/"
fi
print "Unlimited OCR runtime moved to $TRASH_DIR"
