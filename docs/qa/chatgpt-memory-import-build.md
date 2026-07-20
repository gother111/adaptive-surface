# Canonical memory-import build

The ChatGPT memory importer ships inside the single canonical Adaptive Surface
macOS app. It does not use a second product name, bundle identifier,
Application Support directory, or Keychain service.

## Build

Install the repository's locked dependencies, then run:

```bash
npm run verify:main-build
npm run tauri:app
```

The expected artifact is:

```text
src-tauri/target/release/bundle/macos/Adaptive Surface.app
```

The canonical build contract is:

- product name `Adaptive Surface`;
- bundle identifier `com.adaptivesurface.desktop`;
- Cargo default feature `chatgpt-context-import`;
- application-support directory `Adaptive Surface`;
- Keychain service `com.adaptivesurface.desktop.context-capsules`.

The frontend import surface is enabled by default. An explicit false or invalid
`VITE_CHATGPT_CONTEXT_IMPORT` value hides it, while the native picker remains
bound to its typed command and local file-selection boundary.

This workflow creates an `.app` only. It does not create a DMG, install or
launch the bundle, replace `/Applications/Adaptive Surface.app`, or modify
macOS permissions.

## Verify the built artifact

Inspect the exact bundle rather than relying on its filename:

```bash
APP="src-tauri/target/release/bundle/macos/Adaptive Surface.app"
/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist"
codesign --verify --deep --strict --verbose=2 "$APP"
codesign -dvvv "$APP" 2>&1
```

On a Mac without a configured Developer ID, Tauri may emit only a linker-level
signature. If strict verification reports unsealed resources, apply an explicit
local ad hoc signature to the generated local artifact, then verify again:

```bash
codesign --force --deep --sign - --timestamp=none "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
```

An ad hoc signature makes the local bundle internally verifiable. It does not
notarize it or make it suitable for public distribution.
