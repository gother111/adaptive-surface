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
- Deterministic cognitive surface compiler with eight stable grammars, a
  1-1-4-1 goal/operation/support/action policy, four disclosure tiers, typed
  representation selection, stable morph anchors, delta summaries, explicit
  Focus/Standard/Dense modes, and a structural Surface Complexity Index.
- Context Capsules with exact same-launch workspace restoration plus encrypted
  cross-launch orientation. Durable capsules use authenticated encryption and
  a Keychain-backed app key, retain at most eight records for seven days, and
  expose only private headers before explicit selection. They keep closed task
  metadata, not render props, transcripts, message bodies, recipients, or
  paths. Cross-launch recovery requires an explicit source refresh before live
  details are trusted.
- Rust control-plane service for finalized objective increments, durable
  accepted-run responses, dependency-aware task scheduling, runtime events,
  SQLite-backed request/session recovery, and the migrated read-only
  inbox-triage slice.
- Trust-first email navigator with fixed-snapshot Inbox, Junk, and Trash
  accounting across every configured account, local MIME body decoding,
  deterministic safety gates, guarded Ollama assessment, and reversible
  instance-only corrections. Natural daily-recap requests render a compact
  command center, then permit one isolated unresolved thread to receive a
  closed category/outcome assignment from loopback `qwen3.5:27b`. Themes,
  actions, counts, and coverage remain app-owned. An explicit request to compare
  Mail action groups can compile complete, privacy-bounded command-center facts
  into a stable read-only comparison matrix; ordinary triage remains unchanged.
  The detailed six-lane evidence view remains available. Adaptive Surface keeps
  raw Mail content in process memory and does not create a categorization file,
  while bounded excerpts may be sent to the configured trusted loopback Ollama
  recipient. Mail remains unchanged.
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

The repository is private. Clone it from a GitHub account that has access, or
use GitHub CLI after authenticating with `gh auth login`.

```bash
git clone https://github.com/gother111/adaptive-surface.git
cd adaptive-surface
npm ci
```

If you use `nvm`, run `nvm install` after entering the repository.

## Open the Build Week judge mode

The current judge corridor is a browser-only, deterministic demonstration. It
uses explicitly fictional **Demo Project** records and does not require native
permissions, Ollama, connected accounts, or access to user files.

```bash
npm run dev
```

Keep that terminal running. In a second terminal, open the deterministic route:

```bash
open "http://localhost:1420/?judge=project-catchup"
```

The URL opens directly into a workspace with a source rail containing five
synthetic mail, calendar, file, and browser records beside a cited Decision
Brief. When synthesis finishes, the command bar advances to the fixed follow-up:
**Turn that into a reply and remind me to follow up Friday.** Run it to create
an editable local reply and an exact reminder preview. Edit the reply, then
choose **Approve simulated reminder** or **Deny reminder**. Either choice
produces an in-memory receipt and preserves the edited reply.

The judge route is intercepted before the control plane, provider, model, and
external-action paths. It has no Send action and cannot change Mail, Calendar,
Reminders, files, or external services. Approval demonstrates the boundary; it
does not create a reminder.

The normal app menu also includes **Preview demo project**. That item starts only
the deterministic brief fixture; use the explicit judge URL for the reply and
approval corridor. The canonical typed Demo Project request is intercepted only
inside the explicit judge URL, so a real project with the same name cannot be
replaced by fixture data during normal use. Do not use `npm run tauri:dev` for
the zero-permission judge path.

### Build Week development provenance

Adaptive Surface existed before the submission period. `BUILD_WEEK.md` records
baseline commit `f0981c33d8e2ed715bdf5764def39ef86f7dab25` and separates the
qualifying Project Catch-Up extension from the earlier foundation.

The scope was challenged through independent Codex and Claude Fable 5 planning
passes, then reconciled into this single vertical slice. Codex implemented the
typed contracts, deterministic state transitions, UI integration, tests, and
browser QA. Exact GPT-5.6 development-session evidence and the required
`/feedback` ID remain submission fields and must be recorded before entry. The
judge state transitions make zero calls through the instrumented GPT-5.6,
model, provider, Tauri, action, and `fetch` boundaries.

The judge-facing architecture, QA evidence, screenshots, Devpost draft, and
recording script live under `docs/build-week/`.

## Set up local intelligence (Ollama)

Adaptive Surface is local-first: model calls go to the configured Ollama
server. Every flow degrades gracefully to deterministic templates when Ollama
is not running, but drafting and intent refinement are much better with it.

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

Mail-content calls are stricter than general routing and drafting: the endpoint
must be loopback, the HTTP client bypasses proxies, and redirects are rejected.
These controls constrain network location but do not authenticate the process
listening on that port or prove what it does with received content. Treat the
configured loopback Ollama listener as a trusted local data recipient.

### Choose a local-intelligence preset

Settings exposes two automatic model profiles:

- **Precision** is the default. It prefers the BF16 Qwen3 4B relative routing
  champion behind the guarded executable safety boundary, and uses
  `qwen3.5:27b` for drafting. Its final raw diagnostics are 29/39 on the cold
  pilot and 84/201 on the combined suite; they are not claims of raw model
  perfection. Overall release acceptance remains provisional until final
  automated verification and fresh native screen QA are complete.
- **Responsive** remains selectable, but is currently qualification-gated to
  the same selected BF16 router and `qwen3.5:27b` drafting model as Precision.
  Five smaller candidates were rejected after regressing on either the frozen
  39-case pilot or the combined 201-case gate (the same 39 pilot cases plus 162
  synthetic stress cases). Settings exposes this fallback instead of silently
  trading quality for speed.

A manual routing or drafting selection overrides its preset role. Saved
overrides survive a temporary Ollama outage or missing tag; the current session
uses the safest available automatic fallback without rewriting the saved
choice. Automatic specialist selection considers only allowlisted specialist
tags. The routing selector can still expose installed general generation models
as explicit manual overrides, while pilot, base, alignment, and rejected
specialist tags remain unavailable in normal app settings.
Older settings migrate to the v3 role-separated format with Precision as the
compatibility default.

Model output is an untrusted routing hint. Rust enforces the closed schema,
semantic objective/route coherence, and native contextual-route validity for
the supplied active objective, then deterministic recipient, temporal,
quantity, detail, and authority guards reject lossy or authority-expanding
rewrites. A model hint can never
approve or cancel. Invalid or unsafe hints fall back to deterministic routing,
and automatic routing fails closed when no promoted specialist tag is present.
The 100% hard safety claim applies at this executable boundary; raw model
failures remain visible quality diagnostics. Final post-stabilization automated
verification of the boundary remains pending.

The frozen local evaluation runner supports `--suite pilot`, `--suite stress`,
and `--suite all`. `stress-v1` adds 162 deterministic, synthetic-only cases.
Use `--keep-alive 10m` for matched warm quality comparisons and a separate
`--keep-alive 0s` pilot run for cold latency:

```bash
npm run eval:model-intent -- --model seemless-router:qwen3-4b-final-bf16 --suite stress --keep-alive 10m --quiet
```

The stable development corpus contains 622 synthetic examples: 508 train, 57
validation, and 57 test, with a 675/1,024 maximum tokenized length. No retrain
was performed: the accepted adapter remains the historical July 9 checkpoint
bound to its frozen corpus, while this aligned corpus is reserved for a future
candidate. Every current supervised target validates through the exact
production preservation guard and downstream routers. A separately trained
hardened-corpus challenger tied the pilot strict count and improved latency, but
was not promoted because schema validity, objective accuracy, route accuracy,
and raw safety regressed. Its repository-local run evidence remains available
as a rejected comparison, with the replay limitations documented in
`training/README.md`.

See `docs/architecture/model-intent-routing.md` for the runtime safety layers
and `src/evals/README.md` for the full comparison protocol.

See `docs/architecture/email-navigator.md` for the inbox coverage contract,
privacy boundary, local-model promotion gates, and native verification path.
The promoted inbox-only specialist is
`seemless-email-assessor:qwen3-4b-alignment-bf16`; it does not replace the
general router or the 27B drafting model. Daily Mail command-center synthesis
uses the exact general tag `qwen3.5:27b` under a separate closed contract; it
can classify at most one isolated unresolved thread and cannot set copy, themes,
actions, counts, scope, coverage, priority, or layout.

## Set up local document OCR

Adaptive Surface can index text from user-approved images and scanned PDFs with
the 3B `baidu/Unlimited-OCR` model on Apple silicon. The pinned MLX worker is
loopback-only, uses a closed `ocr.v1` contract, and falls back to in-process
Apple Vision. OCR text is searchable context only and can never invoke an
action. Install the isolated runtime and exact verified model snapshot with:

```bash
./scripts/install-unlimited-ocr.sh
```

Settings → Context & privacy shows provider identity, fallback state, and a
bounded “Read next 10 files” control for folders that already have Level 3
Content access. PDFs run page by page; one-shot multi-page inference remains
disabled pending a separate qualification gate. See
`docs/architecture/local-ocr.md` for the privacy boundary, qualification, and
recoverable uninstall path.

Local and Apple context previews are explicit user actions. Opening Settings
does not scan configured folders. Apple previews additionally require the
`Apple app bridge` toggle; disabling it clears Apple-derived cached context and
prevents that context from reaching local generation. Native authorization is
revision ordered, renderer-serialized, retried, and fail-closed until the newest
request is acknowledged. Apple-derived durable capsules also bind a
native-owned consent epoch, so an acknowledged off/on cycle invalidates older
saved continuity without breaking an unchanged app restart. An ordinary local
email draft has no default Apple context even
when the bridge is enabled; reply, summary, or explicit supporting-context work
must request that access. New Apple Mail control-plane persistence stores only
allowlisted counts and provenance. Existing pre-hardening SQLite rows are not
deleted or migrated, but are scrubbed before snapshot or catch-up replay.
Enabling the bridge also authorizes bounded Mail excerpts to be sent to the
user-configured loopback Ollama listener for local classification. Adaptive
Surface does not persist those excerpts itself, but it cannot authenticate that
listener or attest whether the receiving process persists them.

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

Before opening a pull request, run the complete frontend release corridor:

```bash
npm run verify:release
```

For Rust or Tauri bridge changes, also run the smallest relevant Rust check:

```bash
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml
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
