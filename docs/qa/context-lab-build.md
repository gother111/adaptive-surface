# Context Lab build

The ChatGPT memory-import experiment ships as an explicit, default-off macOS
build flavor. The normal `Adaptive Surface` build keeps its existing product
name, bundle identifier, frontend environment, and default Cargo features.

## Build

Install the repository's locked dependencies, then run:

```bash
npm run verify:context-lab-build
npm run tauri:context-lab
```

The build wrapper always applies all three parts of the flavor contract:

- `src-tauri/tauri.context-lab.conf.json`, which changes the product name to
  `Adaptive Surface Context Lab` and the bundle identifier to
  `com.adaptivesurface.desktop.context-lab`
- `VITE_CHATGPT_CONTEXT_IMPORT=1`, which includes the feature-gated frontend
- Cargo feature `chatgpt-context-import`, which includes the corresponding
  native implementation

The overlay's frontend command also fails closed unless it was started by the
Context Lab wrapper. Do not use `npm run tauri:app` for this experiment: that
command intentionally continues to produce the normal app without either
feature gate.

The expected artifact is:

```text
src-tauri/target/release/bundle/macos/Adaptive Surface Context Lab.app
```

The product name and bundle identifier isolate the macOS bundle identity. The
same Cargo feature also moves the Contextd and control-plane databases under
`Adaptive Surface Context Lab` in Application Support and uses the separate
Keychain service
`com.adaptivesurface.desktop.context-lab.context-capsules`. The configuration
verifier checks all three boundaries before a build. Imported Context Passport
cards remain session-only and are never written to those stores.

This workflow creates an `.app` only. It does not create a DMG, install or
launch the bundle, replace `/Applications/Adaptive Surface.app`, or modify the
normal app's build identity.

## Verify the built artifact

After a successful build, inspect the exact bundle instead of relying on its
filename:

```bash
APP="src-tauri/target/release/bundle/macos/Adaptive Surface Context Lab.app"
/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist"
codesign --verify --deep --strict --verbose=2 "$APP"
codesign -dvvv "$APP" 2>&1
```

On a Mac without a configured Developer ID, Tauri may emit only a
linker-level signature. If strict bundle verification reports that resources
are not sealed, apply an explicit local ad hoc signature to the generated test
artifact, then verify again:

```bash
codesign --force --deep --sign - --timestamp=none "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
```

This makes the local bundle internally verifiable. It does not notarize it or
make it suitable for public distribution.

For a transferable digest, archive the complete bundle first so nested files
and resources are covered, then hash that archive:

```bash
ditto -c -k --sequesterRsrc --keepParent "$APP" "/tmp/Adaptive-Surface-Context-Lab.zip"
shasum -a 256 "/tmp/Adaptive-Surface-Context-Lab.zip"
```

Record whether signing is ad hoc or Developer ID from `codesign -dvvv`; do not
describe an ad hoc local build as notarized.
