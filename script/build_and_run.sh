#!/bin/zsh
set -euo pipefail

MODE="${1:-run}"
APP_PROCESS="adaptive-surface"
APP_BUNDLE="${PWD}/src-tauri/target/release/bundle/macos/Adaptive Surface.app"
APP_BINARY="$APP_BUNDLE/Contents/MacOS/$APP_PROCESS"

if [[ ! -d "${PWD}/src-tauri" ]]; then
  print -u2 "Run this script from the Adaptive Surface repository root."
  exit 2
fi

pkill -x "$APP_PROCESS" >/dev/null 2>&1 || true
npm run tauri:app

if [[ ! -x "$APP_BINARY" ]]; then
  print -u2 "Tauri build completed without the expected app bundle: $APP_BUNDLE"
  exit 1
fi

open_app() {
  /usr/bin/open -n "$APP_BUNDLE"
}

case "$MODE" in
  run)
    open_app
    ;;
  --debug|debug)
    lldb -- "$APP_BINARY"
    ;;
  --logs|logs)
    open_app
    /usr/bin/log stream --info --style compact --predicate "process == \"$APP_PROCESS\""
    ;;
  --telemetry|telemetry)
    open_app
    /usr/bin/log stream --info --style compact --predicate 'subsystem == "com.adaptivesurface.desktop"'
    ;;
  --verify|verify)
    open_app
    sleep 2
    pgrep -x "$APP_PROCESS" >/dev/null
    print "Verified running app process: $APP_PROCESS"
    ;;
  *)
    print -u2 "usage: $0 [run|--debug|--logs|--telemetry|--verify]"
    exit 2
    ;;
esac
