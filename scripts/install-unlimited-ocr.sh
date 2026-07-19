#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="${0:A:h}"
PROJECT_ROOT="${SCRIPT_DIR:h}"
SOURCE_DIR="$PROJECT_ROOT/tools/unlimited-ocr-worker"
RUNTIME_DIR="$HOME/Library/Application Support/Adaptive Surface/unlimited-ocr"
LAUNCH_AGENT="$HOME/Library/LaunchAgents/com.adaptivesurface.unlimited-ocr.plist"
LABEL="com.adaptivesurface.unlimited-ocr"
USER_DOMAIN="gui/$UID"
UV_BIN="${commands[uv]:-$HOME/.local/bin/uv}"

if [[ ! -x "$UV_BIN" ]]; then
  print -u2 "uv is required to install the isolated Unlimited OCR runtime."
  exit 1
fi

mkdir -p "$RUNTIME_DIR" "$HOME/Library/LaunchAgents"
"$UV_BIN" venv --python 3.12 "$RUNTIME_DIR/.venv"
"$UV_BIN" pip install --python "$RUNTIME_DIR/.venv/bin/python" \
  "mlx-vlm==0.6.5" \
  "PyMuPDF==1.27.2.2" \
  "Pillow==12.1.1"

install -m 0755 "$SOURCE_DIR/worker.py" "$RUNTIME_DIR/worker.py"
install -m 0755 "$SOURCE_DIR/download_model.py" "$RUNTIME_DIR/download_model.py"
install -m 0644 "$SOURCE_DIR/com.adaptivesurface.unlimited-ocr.plist" "$LAUNCH_AGENT"

HF_HOME="$RUNTIME_DIR/hf" "$RUNTIME_DIR/.venv/bin/python" "$RUNTIME_DIR/download_model.py"

launchctl bootout "$USER_DOMAIN" "$LAUNCH_AGENT" >/dev/null 2>&1 || true
launchctl bootstrap "$USER_DOMAIN" "$LAUNCH_AGENT"
launchctl enable "$USER_DOMAIN/$LABEL"
launchctl kickstart -k "$USER_DOMAIN/$LABEL"

for attempt in {1..20}; do
  if status_json="$(/usr/bin/curl --noproxy '*' --fail --silent --show-error \
    "http://127.0.0.1:11436/v1/status" 2>/dev/null)" \
    && "$RUNTIME_DIR/.venv/bin/python" -c 'import json, sys
status = json.loads(sys.argv[1])
required = {
    "protocolVersion": "ocr.v1",
    "provider": "unlimited-ocr",
    "modelId": "baidu/Unlimited-OCR",
    "modelRevision": "ee63731b6461c8afcdcc7b15352e7d2ffecc2ead",
    "runtimeVersion": "0.6.5",
    "inferenceMode": "per-page",
}
raise SystemExit(0 if status.get("ready") is True and not status.get("oneShotMultiPageEnabled") and all(status.get(key) == value for key, value in required.items()) else 1)' \
    "$status_json"; then
    print "Unlimited OCR worker is ready at http://127.0.0.1:11436"
    exit 0
  fi
  sleep 1
done

print -u2 "Unlimited OCR worker did not become ready. Inspect $RUNTIME_DIR/worker.log"
exit 1
