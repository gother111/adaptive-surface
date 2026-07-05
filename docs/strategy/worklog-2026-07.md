# Worklog — Improvement session 2026-07-02

Chronological record of everything done in this session, with reasoning, so it can be studied later.
Strategy document: `docs/strategy/improvement-strategy-2026-07.md`.

Format: `[seq] WHAT — WHY — OUTCOME`.

---

## Part A — Setup & analysis

**[01] Environment recon.** Listed the selected folder and toolchain. — Needed to know whether to clone or work in place. — Found the repo already checked out at the folder root (remote `gother111/adaptive-surface`, branch `main`); sandbox has node 22/npm 10, no Rust toolchain (matters later: Rust can only be verified on the Mac).

**[02] Clarifying decisions from Pavlo (AskUserQuestion).** — Two decisions shape everything: model provider and priority. — **Answers: "Local Ollama only" and "Core loop first."** Recorded as D1/D2 in the strategy doc.

**[03] Filesystem obstacle: iCloud placeholder files.** Bulk reads from the sandbox mount failed with `EDEADLK (Resource deadlock avoided)`; `git log` bus-errored; only 56/360 files copied. — Documents folder is iCloud-synced; files are dataless placeholders the sandbox FUSE layer can't materialize. — Workaround discovered and used: host-side reads (Read/Grep tools) force macOS to download each file; ran no-match content scans (`ZZQXNOMATCH9137`) across `src/`, `src-tauri/`, `docs/`, `scripts/`, `public/`, `third_party/` to materialize everything, then rsynced 356/360 files into the sandbox at `~/work/adaptive-surface`. The 4 stragglers are generated Tauri schema JSONs (`src-tauri/gen/schemas/*`) — build artifacts, safely ignored. GitHub clone was not an option (sandbox proxy 403s github.com).

**[04] Baseline install.** `npm install` in the sandbox copy. — Needed for typecheck/vitest ground truth. — First run hung; relaunched with http logging, which revealed the sandbox npm proxy intermittently 403s some tarballs (e.g. `@vitest/mocker`). Retrying; if the registry stays blocked, TS verification happens on the Mac instead (risk logged in strategy §8).

**[05] Deep read of the hot path (personally, full files).** `App.tsx`, `main.tsx`→ shell; `voice/useRealtimeDictation.ts` + `VoiceController` + `FloatingMicButton` + `useGlobalShortcut`; `workspace/voice-router.ts` (754 lines); `stores/useSurfaceStore.ts` (1217 lines); `intent/ollama-client.ts`; `lib/model-intent-api.ts`; `src-tauri/src/lib.rs` (command registry); the former cloud-provider module (full provider pattern); `build.rs`; `native_helpers/eventkit_bridge.m` (253 lines — the FFI conventions); `providers/eventkit_bridge.rs`; `apple/mod.rs`; `Info.plist`; `capabilities/local-capability-runner.ts`; structure-scan of `work-command-runner.ts`. — These are the files Phase 1 must modify; secondhand summaries aren't good enough for editing. — Key findings feed strategy §2 and the gap register: voice dead in WKWebView (`window.SpeechRecognition` absent); `receiveVoiceFinal` **awaited** cloud refinement before routing (blocks up to 18 s); email drafting is regex templates keyed to demo phrases; `ollama-client.ts` is a stub that always returns `null`; write commands (`create_reminder`/`create_note`/`create_calendar_event`) registered but never invoked from UI; capability runner returns mock results by design; Info.plist already carries mic + speech-recognition usage strings (the repo *planned* the native speech bridge; README names it as the next step).

**[06] Delegated breadth analysis (3 Explore agents in parallel).** Scopes: (a) rendering stack, (b) Rust/native backend, (c) intelligence+safety layers. — 37.5k lines total; reading everything personally would burn the session; agents return file-grounded maps. — Their reports confirmed and extended the hot-path findings: three live rendering systems; 34 Tauri commands (inventoried); control-plane scheduler live but only for one hard-coded "inbox triage" utterance; only 3 executors, all read-only; approval architecture visual-but-mocked on the TS side; SQLite at `~/Library/Application Support/Adaptive Surface/control-plane.sqlite3`; CSP is `null` (flagged); gaze/hand stack orthogonal to the core loop.

**[07] Delegated landscape research (1 general-purpose agent, 35 web searches).** — The user asked for comparison against what top minds/entrepreneurs/incumbents say about the future of HCI/human-agent interaction, current to July 2026 — beyond my training data. — Returned 18 sourced consensus themes, 8 cautionary findings, the shipped-product UX bar, and a 25-point evaluation checklist. Highlights used throughout the strategy: Karpathy's partial-autonomy apps; approval-before-consequence as the universal shipped pattern (Operator/Atlas/Cowork); on-device ASR as commodity (SpeechAnalyzer/Moonshine/whisper.cpp); push-to-talk as desktop norm; generative UI's retreat to schema-constrained components (validating this repo's architecture); MCP as the won standard; memory as table stakes; camera-gaze on laptops judged non-viable as primary input; Humane/Rabbit "never ship the demo" lessons. Full text with source URLs preserved in §R below.

**[08] Scorecard + gap register + phased strategy written.** `docs/strategy/improvement-strategy-2026-07.md`. — This is the study artifact and the implementation contract: 25-criterion scorecard (6 green / 10 yellow / 9 red), 14 gaps (G1-G14), 3 phases, 10 logged decisions (D1-D10), risk table. — The three FATAL, product-defining reds: native voice (G1), no real intelligence (G2), no executed actions (G3), plus the blocking-model-call violation (G4).

---

## Part B — Implementation (Phase 1)

**[09] Plan of record for P1.** Files to add: `src-tauri/src/native_helpers/speech_bridge.m`, `src-tauri/src/speech.rs`, `src-tauri/src/ollama.rs`, `src/voice/useNativeDictation.ts`, `src/voice/dictation-finalizer.ts`, `src/agents/email-draft-generator.ts` (+ tests). Files to modify: `build.rs` (compile bridge, link Speech/AVFoundation), `lib.rs` (register commands), `useRealtimeDictation.ts` (provider selection), `useSurfaceStore.ts` (async refinement; drafting hooks; settings persistence), `model-intent-api.ts` (Ollama-first), `work-command-runner.ts` (real action execution on approval), Settings surface (provider status + model picker), README (Ollama + speech setup). Constraint honored: **zero new npm/cargo dependencies** (reqwest, plugins, React all already present).

*(Entries below appended as work proceeded.)*

**[10] Native speech bridge written** (`speech_bridge.m`). — G1 is unfixable from JS; the webview will never expose Web Speech. — SFSpeechRecognizer + AVAudioEngine; in-process permission requests for microphone (AVCaptureDevice) and speech recognition (SFSpeechRecognizer), mirroring `ASEnsureAccess` semantics from the EventKit bridge; on-device recognition preferred when supported; dictation task hint; punctuation when the OS supports it; event queue (partial/error/ended) drained via `adaptive_speech_poll_events_json`; segment reset (`adaptive_speech_reset_segment`) finalizes the audio request and starts a fresh one so continuous dictation survives; same `char* JSON + char** errorOut + free` FFI contract as the existing bridges. Poll-transport decision documented as D4.

**[11] Rust speech module written** (`speech.rs`), `build.rs` + `lib.rs` updated. — Commands: `speech_status`, `speech_start_dictation`, `speech_stop_dictation`, `speech_reset_segment`, `speech_poll_events`; typed serde outputs; non-macOS builds get honest `unsupported` stubs (pattern from `desktop_control`). `build.rs` compiles the bridge with ARC and links `Speech` + `AVFoundation` (frameworks previously linked: Foundation, EventKit, Contacts).

**[12] Ollama provider written** (`ollama.rs`), registered in `lib.rs`. — G2/G9; user decision D1. — `load_local_model_status` (GET /api/tags, 1.2 s timeout, model inventory, preferred-model pick from ranked list), `refine_intent_local` (chat with `format:"json"`, allowlisted routing normalization, 6 s timeout), `generate_surface_text` (streaming chat; NDJSON lines parsed incrementally; chunks emitted as Tauri events `ollama-gen://<requestId>`; hard caps on size/time; explicit `done`/`error` terminal events). Prompts inject user content as fenced data and instruct no fabrication of recipients/facts (G14 note).

**[13] Frontend voice provider selection** (`useNativeDictation.ts` + rewritten `useRealtimeDictation.ts` + `dictation-finalizer.ts`). — Native provider polls `speech_poll_events` (~90 ms) while listening; partials flow into the same store actions; a pure, vitest-covered finalizer commits a final when a partial is stable for 1.4 s (or on stop) and triggers `speech_reset_segment`. Web Speech remains the browser-dev provider; provider surfaced as `native-macos` | `web-speech` | `unavailable`.

**[14] Non-blocking refinement** (`useSurfaceStore.ts` rework of `receiveVoiceFinal`). — G4, non-negotiable #1. — Final utterances now route deterministically immediately; Ollama refinement runs in the background and re-routes only if the deterministic pass produced no actionable surface (`unknown` route) and the refinement supplies a concrete routed utterance; otherwise it's recorded for the debug HUD. The 18 s stall is gone by construction.

**[15] Streaming email drafting** (`email-draft-generator.ts` + store wiring). — G2's user-visible half. — On email create/continue/transform: template renders instantly (skeleton, unchanged behavior), then when Ollama is reachable a streamed body generation kicks off; debounced `UPDATE_SURFACE` patches replace the body as text arrives; newer utterances cancel in-flight generations; failures fall back silently to the template text already on screen (with a status note in the surface).

**[16] Real actions after approval — deeper than planned.** — G3. — Investigation revealed two surprises. (a) The TS approval flow *already* called the real Tauri commands (`work-command-runner.ts` `approvePendingAction`); the mock was one layer down. (b) The Rust write providers for Calendar/Reminders ran through ad-hoc `/usr/bin/swift` helper processes — the exact out-of-process pattern `docs/debug/native-provider-root-cause.md` proved fails macOS TCC attribution (and Notes `create` was an explicit `Unsupported` stub). Fixes: three in-process write functions added to `eventkit_bridge.m` (`adaptive_calendar_create_event_json`, `adaptive_reminder_create_json`, `adaptive_reminder_update_json`) with flexible ISO-8601 / `yyyy-MM-dd HH:mm` date parsing; `calendar_provider.rs` / `reminders_provider.rs` rewired to them; the entire swift-helper runner deleted from `providers/mod.rs` (nothing uses it now); Notes `create` implemented via the same only-if-running AppleScript fallback the Notes read path uses (never opens Notes). Receipts now include reversibility notes and execution timestamps.

**[16b] Spoken-date resolution** (`src/lib/spoken-datetime.ts` + tests). — The command router shipped natural-language dates ("tomorrow at 10:00 AM") to a parser that required `yyyy-MM-dd HH:mm` — so voice-created events/reminders could never resolve dates. — Added a deterministic resolver (today/tomorrow/weekday names/dayparts/"in N hours", meridiem handling, bare-small-hour daytime bias, passed-time rollover) used by `work-command-router.ts`; dates that reach an actuator stay reproducible and model-free.

**[16c] Email "send" hand-back** (`store pendingSendApprovalMemory` → `open_mail_compose`). — D7. — "Send the email" arms a `PendingApproval` of new kind `open_mail_compose` carrying the draft's to/subject/body; "approve" routes through the existing foundation approval path and opens a pre-filled, visible draft in Apple Mail via AppleScript (`apple/mail.rs`); the app never sends. Mocks in three test files extended with the new export.

**[17] Settings: local provider status + persistence** (`SettingsSurface.tsx`, `model-intent-api.ts`, store). — G9, G5-partial. — The "Model routing" panel became "Local intelligence": Ollama reachability badge, installed-model picker (persisted as `settings.localModelId`), and last-refinement latency. The Voice panel shows the active dictation provider (`native-macos` / `web-speech` / none) and surfaces voice errors. `IntegrationSettings` persists to `localStorage` under `adaptiveSurface.settings.v1` (non-sensitive prefs only — D8) and rehydrates on launch. `VoiceController` probes Ollama once at startup so drafting knows availability before the first utterance.

**[18] Verification — independent review agent (compiler substitute).** — Neither `tsc`, `vitest`, nor `cargo` could run in this environment (the sandbox npm registry proxy blocks tarball downloads — even `typescript` itself — and Rust/Obj-C need the macOS SDK). So a fresh-eyes reviewer agent read every changed file completely, checked all cross-layer IPC contracts, and mentally executed the new test suites line by line. — It confirmed the IPC contracts, serde shapes, command registrations, Obj-C API signatures, and existing-test compatibility as clean, and found **5 real defects**, all fixed:
1. `spoken-datetime` used leftmost-number matching, so "in 3 days at 5pm" resolved to 10:00 → now scans all time candidates (`matchAll`).
2. A model re-route into the foundation path double-committed the transcript → `executeFoundationCommand` gained a `skipTranscriptCommit` option threaded from the re-route.
3. A dead-end branch (`isLocalContextUtterance` true but no resolvable foundation command) rendered nothing AND blocked model rescue → branch now requires a resolvable command, otherwise falls through to the workspace router ("unknown" → refinement can re-route).
4. Stale bridge events (old "ended"/partials) leaked into the next dictation session → the queue is cleared inside the bridge on every start.
5. `searchLocalFiles(command.payload)` failed TS strict assignability → explicit `FileSearchQuery` cast (matches the file's existing payload-cast convention).
Also applied from the review's hardening list: Apple write commands moved onto `spawn_blocking` (EventKit permission prompts can block 60 s), `emailGeneration` state resets on workspace clear, superseded generation flush timers are cleared, and the persistence comment now honestly mentions trusted-root paths.

**[19] Phase 2 start — Escape ladder (P2.3-lite).** — Checklist #17: "one-keystroke escape to the underlying app." — In `useGlobalShortcut`: Escape first stops dictation; a second Escape hides the window (Tauri only, skipped when a dialog/input owns the event); ⌘⇧Space summons it back. Full overlay treatment (always-on-top toggle, translucency) stays in P2.3.

---

## §V — Verification record

**Environment constraints (why compilers did not run here):** the work sandbox is Linux with a proxied npm registry that returns 403 for package tarballs (verified even for `typescript`), and Rust/Obj-C compilation requires the macOS SDK. The user's own `node_modules` could not be reused (iCloud-dataless files unreadable through the sandbox mount).

**What was verified, and how:**
- Independent reviewer agent (entry [18]): full read of all 30+ changed files; IPC contract table (every `invoke()` ↔ `#[tauri::command]` name/arg/serde-shape); Obj-C API signature check; mental execution of `dictation-finalizer.test.ts` (all pass) and `spoken-datetime.test.ts` (1 failure found → fixed → re-verified by hand); regression scan of all 20 existing test files (none assert behavior this session changed; the three `@/lib/context-api` mocks were extended with `openMailCompose`).
- Author pass: borrow/move analysis on `ollama.rs` streaming branches; deadlock analysis on `@synchronized` + recognition-callback paths; Tauri v2 camelCase arg-mapping rules for all new commands.

**MUST RUN ON THE MAC (in order):**
```bash
npm install                                     # or npm ci
npm run typecheck                               # expect clean
npm test                                        # expect all suites green
cargo check --manifest-path src-tauri/Cargo.toml # compiles the new bridges
npm run tauri:dev                               # first run prompts: Microphone,
                                                # Speech Recognition; later:
                                                # Calendars/Reminders/Automation
```
If `cargo check` or the Obj-C bridges error, paste the exact compiler output back into a session — the bridge code is small and conventional, so fixes should be one-liners.

**Residual risks:** SFSpeech bridge is unproven on real hardware (segment-reset cadence, on-device availability per locale); Ollama JSON-mode quality depends on the installed model (deterministic fallbacks cover failure); `reqwest 0.13` feature name `rustls` was pre-existing and untouched but is newly exercised by `ollama.rs`.

---

## §R — Landscape research (full agent deliverable, preserved verbatim)

> The complete sourced research brief follows; it backs strategy §3-§4.

### A) Consensus themes

**A1. "Intent-based outcome specification" is the third UI paradigm in computing history.** Users state outcomes; the system decides steps — reversing 60 years of command-based interaction. — Jakob Nielsen, NN/g, 2023. https://www.nngroup.com/articles/ai-paradigm/

**A2. The winning form is "partial autonomy apps": custom GUIs for fast verification plus an autonomy slider.** Karpathy's "Software 3.0" talk (YC, June 2025): the bottleneck is the human generation-verification loop; the best tools show diffs, let users approve/reject fast, and let users choose autonomy level per task. https://www.latent.space/p/s3

**A3. It is the *decade* of agents, not the year.** Karpathy (Dwarkesh Patel podcast, Oct 2025): agents lack continual learning, robust computer use, and multimodality; they will need supervision for years. https://www.dwarkesh.com/p/andrej-karpathy

**A4. MCP won as the universal agent-integration standard.** Adopted by OpenAI (Mar 2025), Google DeepMind (Apr 2025), Microsoft; donated to the Linux Foundation's Agentic AI Foundation (Dec 9, 2025); ~17k+ servers, 97M monthly SDK downloads by Q1 2026. https://thenewstack.io/why-the-model-context-protocol-won/ ; https://www.pento.ai/blog/a-year-of-mcp-2025-review ; https://openai.com/index/introducing-apps-in-chatgpt/

**A5. Approval gates before consequential actions are the universal shipped pattern.** OpenAI Operator/ChatGPT agent: confirmation before orders/emails, "watch mode" on sensitive sites, hands the browser back for logins/payments. Atlas agent mode pauses on financial sites and cannot touch the filesystem. https://openai.com/index/introducing-operator/ ; https://openai.com/index/introducing-chatgpt-agent/ ; https://openai.com/index/introducing-chatgpt-atlas/

**A6. Trust UX is shifting from per-action approval to visibility + intervention.** Anthropic (2025-26): experienced users move from approving each action to monitoring with easy redirection; invest in "trustworthy visibility" and "simple intervention mechanisms." Human control before high-stakes actions remains non-negotiable. https://www.anthropic.com/news/our-framework-for-developing-safe-and-trustworthy-agents ; https://www.anthropic.com/research/trustworthy-agents

**A7. Chat alone is not the interface; consensus is NLUI+GUI hybrids with AI as a cross-tool meta-layer.** Julian Lehr (Mar 2025): "We will not replace Figma, Notion, or Excel with a chat interface." https://julian.digital/2025/03/27/the-case-against-conversational-interfaces/ ; https://ericmjl.github.io/blog/2025/6/14/rethinking-llm-interfaces-from-chatbots-to-contextual-applications/

**A8. HUDs over copilots: ambient augmentation beats dialogue.** Geoffrey Litt (Jul 27, 2025), reviving Weiser's 1992 critique. https://www.geoffreylitt.com/2025/07/27/enough-ai-copilots-we-need-ai-huds

**A9. Generative / just-in-time UI shipped at consumer scale in late 2025.** Google Gemini 3 (Nov 18, 2025) "dynamic view" and "visual layout"; Vercel AI SDK pioneered streaming React components; Gartner projects 30% of new apps with AI-driven adaptive interfaces by 2026. https://research.google/blog/generative-ui-a-rich-custom-visual-interactive-user-experience-for-any-prompt/ ; https://blog.google/products/gemini/gemini-3-gemini-app/ ; https://vercel.com/blog/ai-sdk-3-generative-ui ; https://www.copilotkit.ai/blog/the-developer-s-guide-to-generative-ui-in-2026

**A10. Malleable software: users should reshape tools with minimal friction; AI coding is necessary but insufficient.** Litt, Horowitz, van Hardenberg, Matthews (Ink & Switch, Jun 2025). https://www.inkandswitch.com/essay/malleable-software/

**A11. The OS itself is becoming agentic, with per-app "intents" as the agent substrate.** Microsoft: taskbar agents, Agent Launchers registry, sandboxed Agent Workspace (Ignite, Nov 2025). Apple: App Intents as the sole Siri integration path, MCP support in App Intents from macOS Tahoe 26.1 betas (Sept 2025), WWDC26 Siri with cross-app task execution. https://techcommunity.microsoft.com/blog/windows-itpro-blog/evolving-windows-new-copilot-and-ai-experiences-at-ignite-2025/4469466 ; https://9to5mac.com/2025/09/22/macos-tahoe-26-1-beta-1-mcp-integration/ ; https://www.apple.com/newsroom/2026/06/apple-unveils-next-generation-of-apple-intelligence-siri-ai-and-more/

**A12. On-device, real-time ASR is a solved commodity; local-first voice is table stakes.** Apple SpeechAnalyzer/SpeechTranscriber (WWDC25) on-device ~2x faster than Whisper Large V3 Turbo; Moonshine ~107ms at 245M params; NVIDIA Parakeet leads streaming throughput; whisper.cpp the portable baseline. https://developer.apple.com/videos/play/wwdc2025/277/ ; https://www.macstories.net/stories/hands-on-how-apples-new-speech-apis-outpace-whisper-for-lightning-fast-transcription/ ; https://github.com/moonshine-ai/moonshine ; https://www.onresonant.com/resources/local-stt-models-2026

**A13. Desktop voice UX norm: push-to-talk/hold-to-talk, system-wide; open mic and wake words lost on desktop.** Wispr Flow, superwhisper (fully local on Apple Silicon), DictaFlow use key-hold or toggle. Voice-agent latency targets: first response <800ms; ~300-500ms feels human. https://wisprflow.ai/best-dictation-apps ; https://techcrunch.com/2026/05/02/the-best-ai-powered-dictation-apps-of-2025/ ; https://sierra.ai/blog/voice-latency

**A14. Proactive AI arrived as a *digest*, not interruptions.** ChatGPT Pulse (Sept 25, 2025): overnight research delivered as scannable morning cards. ~3-5 unsolicited agent notifications/day ceiling; Gloria Mark's ~23 min interruption recovery anchors the cost. https://openai.com/index/introducing-chatgpt-pulse/ ; https://tianpan.co/blog/2026-05-13-background-agents-notification-budget-attention-economy

**A15. Memory became a production discipline: persistent, user-visible, auditable; "RAG retrieves, long context refines."** Claude persistent memory on all plans (Mar 2026), Memory for Managed Agents with per-write audit trails (Apr 2026). https://www.graphlit.com/blog/survey-of-ai-agent-memory-frameworks ; https://usewire.io/blog/anthropic-managed-agents-memory-context-engineering/ ; https://open-techstack.com/blog/rag-vs-long-context-2026/

**A16. "Context engineering" displaced prompt engineering as the core builder skill.** https://www.langchain.com/blog/context-engineering-for-agents

**A17. The desired aesthetic is calm/ambient computing — technology that recedes.** Altman & Ive's io device (target 2026): screenless, "more peaceful and calm than the iPhone." Altman's "The Gentle Singularity" (Jun 2025). https://openai.com/sam-and-jony/ ; https://techcrunch.com/2025/11/24/altman-describes-openais-forthcoming-ai-device-as-more-peaceful-and-calm-than-the-iphone/ ; https://blog.google/innovation-and-ai/models-and-research/google-deepmind/gemini-universal-ai-assistant/ ; https://blog.samaltman.com/the-gentle-singularity

**A18. Local-first infrastructure matured and pairs naturally with AI surfaces.** FOSDEM 2026 local-first track; Automerge 3.0; PowerSync/ElectricSQL production-grade. https://fosdem.org/2026/schedule/track/local-first/ ; https://rxdb.info/articles/local-first-future.html

### B) Contrarian / cautionary

**B1. Humane Ai Pin:** the bar is "better than a smartphone," not "better than nothing." Every Pin bricked Feb 28, 2025. https://www.digitalapplied.com/blog/ai-product-failures-2026-sora-humane-rabbit-lessons
**B2. Rabbit r1: never ship the demo.** https://blog.vaexperience.com/the-ux-fails-of-ai-tech-rabbit-r1-humane-ai-pin/
**B3. Prompt injection is systemic and unsolved** (Brave on Perplexity Comet; OpenAI's continuous Atlas hardening; Atlas constrained: no code exec, no filesystem). https://brave.com/blog/comet-prompt-injection/ ; https://brave.com/blog/unseeable-prompt-injections/ ; https://openai.com/index/hardening-atlas-against-prompt-injection/
**B4. Microsoft Recall: ambient capture without opt-in consent is radioactive.** https://therecord.media/microsoft-reverses-course-recall-opt-in ; https://www.geekwire.com/2026/one-year-after-its-rocky-launch-microsofts-windows-recall-still-raises-security-red-flags/
**B5. Conversational interfaces are often *slower* than GUI.** https://julian.digital/2025/03/27/the-case-against-conversational-interfaces/
**B6. Computer-use benchmarks overstate readiness** (OSWorld-Verified ~78-85% on short single-app tasks; multi-app deliverables fail routinely). https://arxiv.org/html/2606.29537v1 ; https://benchlm.ai/benchmarks/osWorldVerified
**B7. Karpathy: agents remain "cognitively deficient"; industry over-prediction is the norm.** https://www.dwarkesh.com/p/andrej-karpathy
**B8. Freeform generative-UI-via-server-components stalled** (Vercel paused AI SDK RSC; production moved to schema/tool-driven client rendering). https://ai-sdk.dev/docs/introduction

### C) The 2026 UX bar (shipped products)
Claude Cowork (goal → cross-app work → deliverable; connector permissions; Jan 2026, Windows Feb 2026) · Claude Code (plan mode, permission modes, inline diffs) · ChatGPT agent + Atlas (approval-before-consequence, watch mode, sandbox limits) · ChatGPT Pulse (proactive digest) · ChatGPT Apps SDK (MCP-based inline apps) · Gemini 3 dynamic view (per-prompt bespoke UI) · Windows 11 taskbar agents + Agent Workspace · Apple on-device Foundation Models w/ guided generation + SpeechAnalyzer + App Intents/MCP + Liquid Glass · Wispr Flow / superwhisper (system-wide local hold-to-talk) · Raycast AI · Cursor (autonomy-slider + diff archetype).

### D) 25-criterion evaluation checklist
(Reproduced as the scorecard in strategy §4; criteria 1-25 with source mapping.)

User-expectation synthesis: streamed visible progress; approval before consequences; diffs/artifacts to verify; scoped permissions; persistent editable memory; instant local voice; agents that survive app-switching and report back; recoverable mistakes.
