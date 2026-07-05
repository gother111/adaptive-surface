#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_NAME="com.adaptivesurface.bridge"
MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
MANIFEST_PATH="$MANIFEST_DIR/$HOST_NAME.json"
DEFAULT_HOST_PATH="$ROOT_DIR/src-tauri/target/release/adaptive-surface-nm-host"

usage() {
  cat >&2 <<USAGE
Usage: $0 <chrome-extension-id> [host-binary-path]

Build first:
  cargo build --release --manifest-path src-tauri/Cargo.toml --bin adaptive-surface-nm-host

Then install for the unpacked extension ID shown in chrome://extensions.
USAGE
}

EXTENSION_ID="${1:-}"
HOST_PATH="${2:-$DEFAULT_HOST_PATH}"

if [[ -z "$EXTENSION_ID" ]]; then
  usage
  exit 1
fi

if [[ ! "$EXTENSION_ID" =~ ^[a-p]{32}$ ]]; then
  echo "Chrome extension ID must be 32 lowercase characters in the a-p range." >&2
  exit 1
fi

if [[ ! -x "$HOST_PATH" ]]; then
  echo "Missing executable native host binary: $HOST_PATH" >&2
  echo "Pass an explicit host path or build the default release binary first." >&2
  exit 1
fi

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

mkdir -p "$MANIFEST_DIR"

HOST_PATH_JSON="$(json_escape "$HOST_PATH")"
ORIGIN_JSON="chrome-extension://$EXTENSION_ID/"

cat > "$MANIFEST_PATH" <<JSON
{
  "name": "$HOST_NAME",
  "description": "Adaptive Surface browser bridge native messaging host",
  "path": "$HOST_PATH_JSON",
  "type": "stdio",
  "allowed_origins": [
    "$ORIGIN_JSON"
  ]
}
JSON

echo "Installed Chrome native messaging host manifest:"
echo "$MANIFEST_PATH"
