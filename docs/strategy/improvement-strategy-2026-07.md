# Adaptive Surface — Improvement Strategy (July 2026)

Author: Claude (Cowork session with Pavlo), 2026-07-02
Companion file: `docs/strategy/worklog-2026-07.md` (chronological log of every action taken and why)

> **Status after session 1 (2026-07-02):** Phase 1 (P1.1–P1.6) is implemented, plus P2.3-lite
> (Escape ladder), plus fixes from an independent review pass (worklog [18]). G1–G5 and G9 are
> closed in code; G3 went deeper than planned (in-process EventKit *write* bridge, real Notes
> creation, Mail hand-back, spoken-date resolution). Remaining verification must run on the
> Mac — see worklog §V for the exact commands and residual risks. Phase 2 continues from P2.1.

---

## 1. Executive summary

Adaptive Surface has an unusually mature *architecture* for a prototype — typed surface contracts, a deterministic routing ladder, a fail-closed Rust control plane with SQLite journaling, honest native-permission diagnostics, and a golden-task eval harness. These are exactly the properties the 2026 agent-UX consensus demands, and most competing prototypes lack them.

But the product promise — *speak, and a work surface materializes and does real work* — is broken at three load-bearing points:

1. **Voice input does not work in the shipped native app.** The only implemented provider is the Web Speech API, which does not exist inside Tauri's WKWebView. On macOS the mic button shows an error. (`src/voice/useRealtimeDictation.ts:17-30`)
2. **There is no working intelligence.** Email "drafting" is regex/template string manipulation tuned to demo phrases (`src/workspace/voice-router.ts:291-475`). The earlier cloud-model integration merely rewrote the transcript before routing, required an API key, and — worse — the final-utterance path *waited synchronously* on it (up to 18 s) before rendering anything, violating the project's own "surface first, intelligence second" non-negotiable (`src/stores/useSurfaceStore.ts:265-287`).
3. **No action ever executes.** The Rust commands `create_reminder`, `create_note`, `create_calendar_event` exist and work, but the frontend capability runner is an explicit mock (`src/capabilities/local-capability-runner.ts`), and "send email" only flips status text.

The strategy below makes the core loop real on exactly the user's chosen terms (fully local intelligence via Ollama; core loop first), then closes the highest-leverage gaps against the 2026 evaluation bar.

---

## 2. What this project is (repo-evidenced)

**Product:** a macOS-first, voice-first, full-screen adaptive work surface (Tauri 2 + React 19 + TS + Tailwind v4 + Zustand + tldraw) that morphs into the surface a spoken intent needs (email draft, calendar/mail/notes/reminders/files panels, tables, charts, briefing documents), grounded in *local* context read from Apple apps, with approval gates before any mutation.

**Layer map (live paths):**

- **Voice**: `useRealtimeDictation` → Zustand `useSurfaceStore.receiveVoicePartial/Final`. Partials update caption + keyword intent chip only; finals route.
- **Routing ladder (deterministic, on-device):** `clear workspace` guard → optional local Ollama refinement → control-plane migration check (only "inbox triage" is migrated) → foundation command router (`local-context/work-command-router.ts` → `work-command-runner.ts`, which calls real Tauri read commands) → workspace voice router (`workspace/voice-router.ts`, the email-draft demo) → objective router (bookkeeping above surfaces).
- **Surfaces:** `components/workspace/WorkspaceStage/Grid` render `workspaceSession.surfaces` (typed props per kind). A second, blueprint-based engine (`surface-engine/*`) exists and renders the older `surfaces/*` demo set; both are live in different zones of the app; patches do not flow between them.
- **Native (Rust):** 34 Tauri commands. Apple reads: Calendar + Reminders via an EventKit Obj-C bridge (in-process permission requests — correct), Contacts via Contacts.framework bridge, Mail via `~/Library/Mail` Envelope Index over sqlite3 (needs Full Disk Access) with AppleScript fallback, Notes via AppleScript. Writes exist for calendar/note/reminder but are unreached from UI. Control plane: objectives → runs → dependency-scheduled tasks → executors (3, all read-only) → journal + runtime events, SQLite-backed, fail-closed.
- **Safety:** capability registry + approval policy (TS), control-plane policy engine (Rust), security-pack (TS policy/validation/secret-scan modules; partially catalog-ware).
- **Perception (opt-in):** WebGazer gaze + MediaPipe hand tracking — orthogonal to the core loop, camera-based, off by default.
- **Evals/tests:** 20 vitest files + SeemlessBench golden tasks protecting routing, persistence-of-surface, approval invariants, no-app-launch invariants.

**Key structural insight:** the codebase has *five* intent/routing abstractions (intent-classifier chip, foundation commands, workspace voice router, objectives, control plane) and *two* rendering engines. That's tolerable for now — the strategy leans on the two that carry real data (foundation commands, workspace router) and treats the rest as scaffolding to converge later, not rip out.

---

## 3. The 2026 landscape this must be measured against

(Full sourced research in worklog §R. Distilled here.)

**Consensus (who → what):**
- **Nielsen**: intent-based outcome specification is the third UI paradigm.
- **Karpathy** (Software 3.0, 2025; Dwarkesh 2025): *partial-autonomy apps* win — custom GUIs for fast verification, autonomy sliders, human generation-verification loop as the bottleneck; it's the *decade* of agents, design for supervision.
- **Anthropic** (agent frameworks 2025-26): trust = visibility + easy intervention; approval before high-stakes actions is non-negotiable; audit trails.
- **OpenAI** (Operator → ChatGPT agent → Atlas → Pulse): approval-before-consequence, watch mode, hand credentials/payments back to the human, proactivity as a *digest*, not interruptions.
- **Apple** (WWDC25-26): on-device foundation models with *schema-constrained* ("guided") generation; SpeechAnalyzer on-device ASR ~2× faster than Whisper-large; App Intents (+MCP in macOS 26.1) as the OS agent substrate; Liquid Glass morphing design language.
- **Microsoft** (Ignite 2025): agents as OS citizens — taskbar presence, sandboxed agent workspaces/accounts.
- **Google** (Gemini 3, Nov 2025): generative UI ("dynamic view") shipped at consumer scale — but schema/tool-driven, not freeform (Vercel paused AI-SDK RSC; freeform per-response UI generation stalled).
- **Litt / Ink & Switch**: HUDs over copilots (ambient augmentation beats dialogue); malleable software on local-first substrates.
- **Voice 2026**: on-device ASR is a commodity (SpeechAnalyzer, Moonshine ~107 ms, Parakeet, whisper.cpp). Desktop norm is push-to-talk/toggle, *never* open mic; first agent response < 1 s target.
- **Memory**: persistent, user-visible, editable memory is table stakes (Claude memory 2026); retrieval into bounded context beats context-stuffing.
- **MCP** won as the integration bus (Linux Foundation, 17k+ servers).

**Cautionary:**
- Humane/Rabbit: never ship the demo; the bar is "better than the tools people already use."
- Prompt injection is unsolved — any surface feeding external content (mail!) to an acting model inherits it; keep deterministic routing and typed capabilities between model output and actions.
- Microsoft Recall: ambient capture without opt-in is radioactive.
- Conversational-only interfaces are often *slower* than GUI — hybrid NLUI+GUI, voice as accelerator.

**The shipped UX bar (July 2026):** Claude Cowork (goal → agent works across local files/apps → deliverable, permissioned connectors), Claude Code (diff-first verification), ChatGPT agent/Pulse, Gemini dynamic view, Windows taskbar agents, Wispr Flow / superwhisper (system-wide local hold-to-talk dictation), Raycast AI (keyboard-first OS command layer).

**Where this repo already aligns unusually well:** deterministic-before-model routing; typed schema-constrained surfaces (exactly where generative UI landed after freeform stalled); approval-gated capabilities; fail-closed executors; local-first data; honest failure states; eval harness. **The bones are right.** What's missing is the *muscle*: working local ASR, a working local model, actions that actually execute, persistence, and latency discipline on the model path.

---

## 4. Scorecard vs. the 2026 checklist (25 criteria)

| # | Criterion (abbrev.) | Status | Evidence |
|---|---|---|---|
| 1 | Approval before consequence | 🟡 Architected, nothing to approve (no real actions) | capability mocks; control-plane approvals live for 0 mutating executors |
| 2 | Receipts/audit trail | 🟡 Rust journal exists; not surfaced in UI | `control_plane/journal.rs` |
| 3 | Agent state legible + interruptible | 🟡 phases exist in store; cancel exists; weak UI | `cancel_operation` |
| 4 | Autonomy slider / progressive trust | 🔴 none | — |
| 5 | Verification faster than generation (diffs/artifacts) | 🟡 artifacts exist (triage doc); no diffs | `ArtifactCreate` executor |
| 6 | External content treated as untrusted | 🟡 good instincts (no model→action path); no explicit injection defense on mail summaries | Local model prompts keep approvals visible |
| 7 | Scoped, inspectable permissions | 🟢 trusted roots, per-capability declarations, honest diagnostics | `capabilities/default.json`, `load_native_permission_debug` |
| 8 | Push-to-talk, visible mic state, no open mic | 🟡 toggle + visible state; no PTT; continuous restart loop | `FloatingMicButton` |
| 9 | Local-first ASR, <300 ms to first words | 🔴 **broken in native app** (Web Speech only) | `useRealtimeDictation.ts` |
| 10 | Voice/keyboard parity | 🟡 command palette exists; foundation commands keyboard-runnable | `CommandPalette` |
| 11 | Schema-constrained generated UI | 🟢 typed surface props, allowlisted renderer — the right architecture | `workspace/types.ts`, AGENTS.md rules |
| 12 | Local-first data, works offline | 🟢 by construction | — |
| 13 | Persistent, editable memory | 🔴 everything resets on restart | store has no persistence |
| 14 | Proactivity budgeted (digest) | 🔴 none (acceptable for MVP; daily-brief command is the seed) | `show_daily_briefing` |
| 15 | Background continuation + resume | 🟡 control plane has recovery; UI doesn't resume sessions | `repository.rs` |
| 16 | Designed failure path | 🟢 honest error surfaces everywhere | provider diagnostics |
| 17 | Overlay/augment, one-keystroke escape | 🟡 global shortcut summons window; no always-on-top/quick-hide | `useGlobalShortcut` |
| 18 | HUD affordances | 🔴 none (gaze HUD is separate; camera-based) | — |
| 19 | <300-500 ms first paint, streamed after | 🔴 **model path blocks routing up to 18 s**; templates instant when model off | `routeFinalVoiceWithModel` |
| 20 | Pin/persist generated surfaces (malleability) | 🔴 none | — |
| 21 | Capture opt-in + indicators | 🟢 camera opt-in, privacy indicator component | `GazePrivacyIndicator` |
| 22 | Speaks MCP | 🔴 none (backlog; right long-term bus) | — |
| 23 | Tiered approval friction | 🟡 read/write tiers exist in policy; single-tier UX | `approval-policy.ts` |
| 24 | No camera-gaze as primary input | 🟢 opt-in, off by default — matches research verdict | — |
| 25 | Honest onboarding (demo = day-one reality) | 🔴 README demo phrases don't work in the native app (voice dead) | — |

Score: 6 green, 10 yellow, 9 red — with all three of the product-defining criteria (9, 19, 25) red. **Conclusion: fix the muscle, keep the bones.**

---

## 5. Gap register

| ID | Gap | Severity | Fix phase |
|----|-----|----------|-----------|
| G1 | Voice input dead in WKWebView (no native ASR provider) | FATAL | P1 |
| G2 | No local intelligence; content generation is regex templates | FATAL | P1 |
| G3 | No action ever executes (mock capability runner; write commands unreached) | FATAL | P1 |
| G4 | Model routing blocks first paint (up to 18 s synchronous wait) | FATAL (violates non-negotiable) | P1 |
| G5 | Nothing persists across restart (settings, objectives, workspace, memory) | HIGH | P1 (settings) / P2 (workspace) |
| G6 | Daily brief / catch-up is raw lists, no synthesis | HIGH | P2 |
| G7 | Journal/receipts not surfaced; no undo affordance | HIGH | P2 |
| G8 | No overlay ergonomics (always-on-top, Escape-to-hide, instant summon) | MED | P2 |
| G9 | Settings/provider UI must stay local-provider-only with a local model picker | MED | P1 |
| G10 | No push-to-talk; continuous mic restart loop only | MED | P2 |
| G11 | Two rendering engines / five routing layers (convergence debt) | MED | P3 |
| G12 | No MCP client/server story | LOW (strategic later) | Backlog |
| G13 | Gaze/hand perception is a non-viable primary input (research consensus) — keep opt-in, deprioritize | LOW | Documented decision |
| G14 | Prompt-injection hardening for mail-derived text entering model prompts | MED | P2 (guardrails note in P1 prompts) |

---

## 6. The strategy

### Principles (unchanged from repo, now enforced)
1. Surface first, intelligence second — deterministic route renders *immediately*; model refinement arrives as a patch.
2. Local-first: Ollama for all model calls (user decision 2026-07-02); no cloud key required for any core flow.
3. Model output never touches an actuator — it flows into typed props or routed utterances that pass the same deterministic capability/approval gates.
4. Every mutation: preview → explicit approval → real execution → receipt.
5. Ship no demo-ware: every advertised phrase must work on a clean machine.

### Phase 1 — Make the core loop real (this session)
**P1.1 Native speech (G1).** New Obj-C bridge `src-tauri/src/native_helpers/speech_bridge.m` (SFSpeechRecognizer + AVAudioEngine; on-device recognition preferred with `requiresOnDeviceRecognition` when supported; partial results; dictation task hint; punctuation on macOS 13+). Follows the *exact* conventions of `eventkit_bridge.m` (static session, JSON + `char** errorOut` FFI, explicit free). Rust `speech.rs` exposes `speech_status`, `speech_start_dictation`, `speech_stop_dictation`, `speech_reset_segment`, `speech_poll_events`. **Design decision: frontend polling (~90 ms) instead of FFI callbacks** — lowest-risk pattern I cannot compile-test here; +≤100 ms partial latency is inside budget. Finalization: TS commits a partial as final after a 1.4 s stability window (tunable), then resets the recognition segment — mirrors Web Speech behavior and is unit-testable in vitest. `useRealtimeDictation` becomes a provider selector: native (Tauri) → Web Speech (browser dev) → unavailable. Mic + speech permission prompts occur in-process (Info.plist strings already present).
**P1.2 Local model provider (G2, G9).** New `src-tauri/src/ollama.rs`: `load_local_model_status` (GET `/api/tags`, model inventory + reachability), `refine_intent_local` (allowlisted JSON contract, `format: json`), `generate_surface_text` (streaming POST `/api/chat`, chunks emitted as Tauri events `ollama-gen://<requestId>`). Frontend `model-intent-api.ts` uses Ollama with deterministic fallback; provider status shown in Settings with detected model list; default model auto-picked from installed tags (preference order incl. qwen3/llama3.x/gemma3 small models).
**P1.3 Async model refinement (G4).** `receiveVoiceFinal` routes deterministically *first*, immediately. Refinement runs in background; it re-routes only when the deterministic route was `unknown` (or foundation router had no match) and the refinement offers a concrete routed utterance; otherwise it is recorded for the debug HUD. Removes the blocking path entirely.
**P1.4 Real drafting (G2).** Email body generation streams from Ollama into the email surface (template renders instantly as skeleton; stream replaces it; debounced patches). Tone/shorten/formal transformations go through the model when available, deterministic fallback otherwise. Prompt hardening: transcript/context injected as data, instruction to never fabricate recipients/facts, output = body text only.
**P1.5 Real actions (G3).** Wire the existing approval flow to the existing Rust commands: `reminders.create`, `notes.create`, `calendar.create_event` execute for real after explicit approval and render a receipt (what/where/when + rollback hint). Email send stays *hand-back*: new approval-gated `open_mail_compose` (AppleScript `make new outgoing message`, `visible:true`, never `send`) so the human sends from Mail — the Operator/Atlas pattern.
**P1.6 Settings persistence (G5 partial).** Persist `IntegrationSettings` (non-sensitive prefs only — explicit persistence decision) to `localStorage`; provider/model/voice choices survive restart. Workspace/objective persistence deferred to P2 (needs a deliberate privacy call on transcript storage).

**P1 acceptance:** on a Mac with Ollama running: press ⌘⇧Space → speak "draft an email to Sam about moving the launch to Friday" → skeleton email surface < 500 ms after final; body streams in from local model; "add a reminder to follow up tomorrow" → approval card → approve → real Reminder exists in Reminders.app → receipt shown. With Ollama stopped: same flow, template fallbacks, everything still works. `npm run typecheck` and `npm test` green; `cargo check` green on macOS.

### Phase 2 — Close the experience gaps (next)
- **P2.1 Catch-up brief with synthesis (G6):** "catch me up" → calendar+mail+reminders read → Ollama synthesis into sectioned brief (streamed), sources chip per section.
- **P2.2 Workspace/objective persistence + resume (G5):** snapshot to App Support JSON via Rust command; "Continue where you left off" on launch; explicit user-visible memory file.
- **P2.3 Overlay ergonomics (G8):** always-on-top toggle, Escape hides, ⌘⇧Space summons over any app, optional translucency.
- **P2.4 Push-to-talk (G10):** hold-Space PTT alongside toggle; input level meter; per research this is the desktop norm.
- **P2.5 Receipts strip (G7):** journal-backed "what I did" rail with undo hooks where reversible.
- **P2.6 Injection guardrails (G14):** mail/notes-derived text wrapped in delimited data blocks with explicit non-instruction framing before any model prompt; strip/flag imperative patterns in summarized external content.

### Phase 3 / Backlog
- Converge the two rendering engines (blueprint engine becomes the only renderer once workspace surface kinds are expressible as blueprints) and collapse routing layers 5→3.
- MCP client support (tool bus) + App Intents exposure (agent substrate on macOS 26+); this is the ecosystem bet, post-MVP.
- Autonomy slider (per-capability trust levels, progressive relaxation with success history — control-plane policy already models tiers).
- Whisper.cpp/Parakeet provider as SFSpeech alternative; SpeechAnalyzer API when min macOS allows.
- Malleability: pin/save a generated surface as a reusable named tool.
- Proactive digest (Pulse pattern) fed by control-plane scheduler.

### Explicit non-goals now
- Cloud LLM dependence for core flows.
- Camera gaze/hand as primary input (research: not viable on laptops in 2026; stays opt-in experiment).
- Freeform model-generated UI (industry retreated to schemas; repo already right).
- Auto-send of anything, ever, without a human approval per instance.

---

## 7. Decision log (this session)
| # | Decision | Why | Alternatives rejected |
|---|---|---|---|
| D1 | Ollama as sole model provider | User choice; aligns local-first north star | Claude API (best quality, cloud), cloud providers that need keys, pluggable-all (more surface area) |
| D2 | Core loop before breadth | User choice; three FATAL gaps sit on the loop | strategy-order, surfaces breadth, perception polish |
| D3 | SFSpeechRecognizer bridge over whisper.cpp | Zero new deps; matches repo's own plan + existing .m bridge conventions; Info.plist already prepared; on-device mode available | whisper.cpp (model download, GGML build complexity), cloud ASR (violates local-first) |
| D4 | Poll-based speech event transport | No FFI callback/threading risk in code I can't compile here; ≤100 ms added latency acceptable | C callbacks→Tauri events (faster, riskier), Rust-side polling thread (hidden lifecycle) |
| D5 | TS-side finalization (stability window) | Testable in vitest; keeps Obj-C minimal | bridge-side silence detection (untestable here) |
| D6 | Deterministic-route-first, async refinement | Repo non-negotiable ("never block UI on model calls"); kills 18 s stall | keep blocking (status quo), model-first routing (latency + injection surface) |
| D7 | Email send = open draft in Mail (hand-back) | Operator/Atlas pattern; reversible; avoids building SMTP/send infra prematurely | AppleScript direct send (irreversible, scary), no send path (leaves loop incomplete) |
| D8 | Persist settings only (P1) | Non-sensitive; workspace/transcripts need a deliberate privacy decision (project rule) | persist everything now (privacy shortcut) |
| D9 | Keep both rendering engines for now | Smallest coherent change; convergence is P3 | rip out blueprint engine (large rewrite, violates build rules) |
| D10 | Verification split: TS in sandbox, Rust/Obj-C on user's Mac | Sandbox is Linux (no macOS SDK); npm registry proxy partially blocked | skipping verification (unacceptable) |

## 8. Risks
| Risk | Mitigation |
|---|---|
| Obj-C/Rust speech bridge can't be compiled in this environment | Strictest adherence to existing bridge patterns; small surface; exact `cargo check` instructions in handoff; fallback path (Web Speech in `npm run dev` browser) keeps dev unblocked |
| Ollama absent/misconfigured on user Mac | Every model call has deterministic fallback; status surfaced in Settings; README gains a 3-line setup |
| Sandbox npm registry blocks packages → tests can't run here | Retry ladder; if blocked, hand off exact commands; no new npm deps introduced (policy: zero new frontend deps this session) |
| SFSpeech continuous dictation quirks (session limits) | Segment-reset design (finalize + restart request) mirrors Web Speech restart loop already in repo |
| Model latency on weak hardware | Streaming + skeleton-first render; small-model preference order; generation is always cancelable by new utterance |

## 9. Definition of done (mapped to repo's own)
Appears fast (deterministic-first routing, skeletons, streaming) · works without cloud (Ollama/local, template fallbacks) · typed data flow (all new IPC typed + versioned) · failure states (every new command returns honest errors; provider-down paths rendered) · incremental updates (streamed drafts, polled partials) · reinforces no-context-switching (real actions from the surface; hand-back only where safety demands).
