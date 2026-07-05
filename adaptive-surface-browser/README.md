# Adaptive Surface Browser Companion

Chrome MV3 companion extension for Adaptive Surface Context Fabric Sprint 4.

## What it does

- Captures the current active tab only when the user clicks the extension action
  or presses the configured command shortcut.
- Reads the page title, URL, selected text, meta description, and a bounded
  visible-text snapshot.
- Normalizes the capture into a ContextObject-shaped `web_page` payload with
  `adapter: "chrome"` and stores it in `chrome.storage.local` until the native
  bridge returns a receipt.
- Keeps a local ring buffer of the latest 50 captures and drains it through the
  paired native messaging host when available.

## Permission stance

The manifest requests only:

```json
["activeTab", "scripting", "storage", "nativeMessaging"]
```

There are no `host_permissions`, no `tabs`, no `history`, no `bookmarks`, and no
registered `content_scripts`. `activeTab` grants temporary access only after the
explicit action/shortcut invocation. The extension injects the capture function
with `chrome.scripting.executeScript` at that moment, then queues the normalized
payload locally. `nativeMessaging` is used only to hand queued captures to the
paired `com.adaptivesurface.bridge` host after the user pastes the app-generated
token.

## Load unpacked

1. Build the extension:

   ```bash
   npm run browser:build
   ```

2. Open `chrome://extensions`.
3. Enable Developer mode.
4. Click Load unpacked.
5. Select the `adaptive-surface-browser/` directory.

## Pair the native bridge

1. Build the native host binary from the app workspace.
2. Run `scripts/install-browser-bridge.sh <extension-id>` from the app
   workspace.
3. In Adaptive Surface Settings, reveal or rotate the browser bridge token.
4. Open this extension's Options page, paste the token, save it, and test the
   connection.

WP4.3 may add optional history/bookmarks connectors as separate opt-in
permissions. Those are not part of this activeTab-first bridge.
