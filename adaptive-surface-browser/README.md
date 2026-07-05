# Adaptive Surface Browser Companion

Chrome MV3 companion extension for Adaptive Surface Context Fabric Sprint 4.

## What it does

- Captures the current active tab only when the user clicks the extension action
  or presses the configured command shortcut.
- Reads the page title, URL, selected text, meta description, and a bounded
  visible-text snapshot.
- Normalizes the capture into a ContextObject-shaped `web_page` payload with
  `adapter: "chrome"` and stores it in `chrome.storage.local`.
- Keeps a local ring buffer of the latest 50 captures. The native messaging
  handoff to the Tauri app is planned for WP4.2.

## Permission stance

The manifest requests only:

```json
["activeTab", "scripting", "storage"]
```

There are no `host_permissions`, no `tabs`, no `history`, no `bookmarks`, and no
registered `content_scripts`. `activeTab` grants temporary access only after the
explicit action/shortcut invocation. The extension injects the capture function
with `chrome.scripting.executeScript` at that moment, then queues the normalized
payload locally.

## Load unpacked

1. Build the extension:

   ```bash
   npm run browser:build
   ```

2. Open `chrome://extensions`.
3. Enable Developer mode.
4. Click Load unpacked.
5. Select the `adaptive-surface-browser/` directory.

## Roadmap

- WP4.2: Add the native messaging bridge with strict app-generated pairing and
  user approval in Adaptive Surface.
- WP4.3: Add optional history/bookmarks connectors as separate opt-in
  permissions. Those are not part of this activeTab-first scaffold.
