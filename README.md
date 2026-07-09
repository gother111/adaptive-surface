# Adaptive Surface

Modern macOS-first desktop app scaffold built with Tauri 2, React 19, TypeScript,
Vite, Tailwind CSS v4, shadcn-style UI primitives, Zustand, cmdk, Sonner, and
tldraw.

## What is included

- Tauri 2 app shell with a macOS overlay titlebar, native traffic lights, window
  state persistence, and full-screen capable main window.
- Global shortcut support for `Cmd + Shift + Space`.
- Dynamic `SurfaceRenderer` that renders JSON-backed surface configs.
- Surface types: Brief, Canvas, Decision View, Approval Card, and Settings.
- tldraw-powered editable canvas.
- Local voice dictation in the native app through an in-process
  `SFSpeechRecognizer` + `AVAudioEngine` bridge (on-device recognition when
  supported), with Web Speech as the browser-dev fallback.
- Local intelligence through Ollama (`http://127.0.0.1:11434`): background
  voice-intent refinement and streamed email drafting, with deterministic
  template fallbacks when Ollama is not running.
- Real approval-gated local actions: create Reminders and Calendar events
  through the in-process EventKit bridge, create Notes via the
  only-if-running AppleScript fallback, and "send" hand-back that opens a
  pre-filled draft in Apple Mail (nothing is ever sent by the app).
- Zustand store wired to live runtime-event projection and catch-up.
- Rust control-plane service for finalized objective increments, durable
  accepted-run responses, dependency-aware task scheduling, runtime events,
  SQLite-backed request/session recovery, and the migrated read-only
  inbox-triage slice.
- Rust `run_applescript` command placeholder for future approval-gated macOS
  automation.
- Dark-first Tailwind v4 token system compatible with shadcn/ui conventions.

## Create the project from scratch

If you are recreating this scaffold manually, use this flow:

```bash
npm create tauri-app@latest adaptive-surface -- --template react-ts --manager npm
cd adaptive-surface

npm install react@latest react-dom@latest @tauri-apps/api@latest
npm install zustand tldraw lucide-react sonner cmdk clsx tailwind-merge class-variance-authority tw-animate-css
npm install @radix-ui/react-dialog @radix-ui/react-dropdown-menu @radix-ui/react-label @radix-ui/react-scroll-area @radix-ui/react-select @radix-ui/react-separator @radix-ui/react-slot @radix-ui/react-switch @radix-ui/react-tabs @radix-ui/react-tooltip
npm install -D typescript vite @vitejs/plugin-react tailwindcss @tailwindcss/vite @types/node @types/react @types/react-dom @tauri-apps/cli

cd src-tauri
cargo add tauri@2 serde serde_json tauri-plugin-window-state tauri-plugin-global-shortcut tauri-plugin-shell tauri-plugin-fs tauri-plugin-dialog
cd ..
```

This repository already contains the resulting code and configuration, so for
this local copy you can start at installation.

## Install

Use Node.js 20.20.0 or newer for local development.

```bash
git clone https://github.com/gother111/adaptive-surface.git
cd adaptive-surface
npm install
```

If you use `nvm`, run `nvm install` after entering the repository.

## Set up local intelligence (Ollama)

Adaptive Surface is local-first: all model calls go to an Ollama server on
this Mac. Every flow degrades gracefully to deterministic templates when
Ollama is not running, but drafting and intent refinement are much better
with it.

```bash
brew install ollama        # or download from https://ollama.com
ollama serve               # if not already running as a service
ollama pull qwen3.5:27b    # recommended for a 32 GB Apple-silicon Mac
ollama pull nomic-embed-text # separate embeddings model for semantic search
```

The Settings surface shows only generation-capable models in the routing and
drafting selector. Embeddings-only models remain available to semantic search
but are never used as chat models. Override the
server address with `ADAPTIVE_SURFACE_OLLAMA_BASE_URL` if it is not on
`http://127.0.0.1:11434`.

## Run in development

```bash
npm run tauri:dev
```

The app opens as a native macOS desktop window. Use `Cmd + Shift + Space` to
toggle live dictation. On first use, macOS will prompt for Microphone and
Speech Recognition permission (both attributed to Adaptive Surface itself).

If you only want the web frontend during UI work:

```bash
npm run dev
```

Then open `http://localhost:1420`.

## Test the real-time voice flow

No new npm dependencies are required for the current implementation.

1. Start the native app:

```bash
source "$HOME/.cargo/env"
npm run tauri:dev
```

2. Click the large floating `Speak surface` microphone button, or press
   `Cmd + Shift + Space`. Approve the Microphone and Speech Recognition
   prompts the first time.

3. Try short phrases first:

```text
Draft an email to Sam about moving the launch to Friday
Show my calendar for today
Show recent emails
Add a reminder to follow up with Jacob tomorrow at 10
Make it warmer
Send the email
Approve
```

4. Watch for these things:

- live transcript text appears while you are still speaking
- the center surface morphs before the final transcript arrives (a pause of
  ~1.4 s commits the phrase)
- with Ollama running, the email body streams in from the local model and
  replaces the instant template
- "Add a reminder … " previews an approval card; "Approve" actually creates
  the reminder in Reminders and shows a receipt with reversibility notes
- "Send the email" never sends: after "Approve", a pre-filled draft opens in
  Apple Mail and you press Send yourself

In the native app, dictation uses the in-process `SFSpeechRecognizer` bridge
(`src-tauri/src/native_helpers/speech_bridge.m`, commands in
`src-tauri/src/speech.rs`); on-device recognition is used when the OS
supports it. In a plain browser (`npm run dev`), Web Speech is used instead.
The deterministic intent router runs synchronously, so the first surface
skeleton appears immediately; local-model refinement runs in the background
and never blocks rendering.

## Build a macOS app and DMG

```bash
npm run tauri:build
```

This runs `tauri build --bundles app` and then creates the DMG with
`scripts/create-dmg.sh`.

The generated macOS artifacts will appear under:

```text
src-tauri/target/release/bundle/
```

The DMG is typically in:

```text
src-tauri/target/release/bundle/dmg/
```

## Contributing

Contributions are welcome. Good first areas are documentation, deterministic
tests, frontend-only UI refinements, and small improvements that preserve the
native permission and approval boundaries.

Before opening a pull request, please run the relevant checks:

```bash
npm run typecheck
npm test
```

For Rust or Tauri bridge changes, also run the smallest relevant Rust check:

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

Avoid broadening macOS permissions, local file access, Apple Events, microphone
access, or external app automation without documenting the privacy impact and
the approval flow.

## Next engineering steps

- Migrate one additional read-only workflow through the generic Rust scheduler
  while keeping each new capability typed and approval-gated.
- Move non-migrated finalized routes out of TypeScript compatibility fallback.
- Add planner shadow mode and richer executor receipts before enabling new
  external mutations.
- Add permission checks for Accessibility, Apple Events, microphone, and file
  access before enabling integrations.
- Add browser or WebDriver smoke tests for the web shell and Tauri command tests
  for the Rust bridge.
