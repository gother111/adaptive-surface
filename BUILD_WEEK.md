# OpenAI Build Week 2026

This file separates the pre-existing Adaptive Surface foundation from work added
during the OpenAI Build Week submission period. It is the working evidence
ledger for the Work & Productivity submission.

Official source: <https://openai.devpost.com/rules>

## Status

- Submission track: Work & Productivity
- Submission window: July 13, 2026 at 9:00 AM PT through July 21, 2026 at 5:00 PM PT
- Working branch: `build-week/project-catchup`
- Pre-existing baseline tag: `build-week-baseline-2026-07-13`
- Baseline commit: `f0981c33d8e2ed715bdf5764def39ef86f7dab25`
- Baseline commit date: July 9, 2026 at 22:31 CEST
- Repository visibility: private, verified through GitHub at `2026-07-14T07:49:16Z`
- Repository access: owner only; both official judge invitations are deliberately deferred
- Project license: pending owner decision and third-party license review
- Judge mode: implemented as a browser-only synthetic Project Catch-up corridor
- Pushed release candidate: `4083371db97c279cafcbf735097ae6057431d3c8`
- Submission status: clean-clone release rehearsal passed; literal accessibility checks and remaining owner-gated release fields pending

## What existed before Build Week

The baseline already included the Tauri/React desktop shell, local voice input,
WorkspaceStage and legacy surface runtimes, Context Fabric retrieval, local
Ollama integration, native Apple providers, typed approval-gated actions, the
Rust control plane for inbox triage, and the existing test/evaluation suites.

These earlier branches are prior exploration and are not counted wholesale as
Build Week work:

| Branch | Head | Period classification | Treatment |
| --- | --- | --- | --- |
| `codex/seemless-email-trust` | `27302ec` | Before submission period | Prior work only |
| `codex/mail-intent-recovery` | `1418be9` | Before submission period | Prior work only |
| `codex/mail-received-today` | `4ea6c58` | Mixed pre-period and in-period history | Do not merge wholesale |

## Qualifying Build Week work

Only dated work added after the submission period opened belongs in this table.
The packet work was committed together in the first pushed release candidate.

| Date | Commit | Work | Verification |
| --- | --- | --- | --- |
| 2026-07-13 | `f0981c3` | Recorded the clean baseline and isolated the Build Week branch/tag | Baseline commands below |
| 2026-07-14 packet | `4083371` | Portable opt-in local-context defaults; versioned Project Catch-up contracts; collision-safe deterministic surface IDs; bounded inert parser; explicitly synthetic four-source fixture; stale-preview protection; deterministic two-zone judge workspace and cited Decision Brief; focused tests and browser QA | Packet verification below |
| 2026-07-15 packet | `4083371` | Four-frame progressive judge flow with an immediate accessible skeleton, staged 3/5 and 5/5 evidence retrieval, deterministic synthesis, stable semantic surface IDs, cancellable replay, and stale-frame protection | Packet verification below |
| 2026-07-16 packet | `4083371` | Judge-only short-viewport layout; named and keyboard-focusable workspace regions; hidden-rail focus isolation; live phase announcements; human-readable source titles and UTC timestamps with exact evidence IDs and fixture origins preserved | Packet verification below |
| 2026-07-17 packet | `4083371` | Exact follow-up command; editable in-memory reply; protected user edits; revision-bound reminder preview; isolated approve/deny simulation; stable receipt; explicit zero-effect flags; responsive action layout | Packet verification below |
| 2026-07-18 packet | `4083371` | Hoisted no-call boundary mocks; clean approve and deny proofs; ten consecutive alternating rehearsals; release privacy policy; pinned MediaPipe asset verification; combined release verification command; CI release corridor | Packet verification below |
| 2026-07-19 packet | `4083371` | Desktop, light-theme, short-viewport, mobile-action, and receipt-focus browser QA; 320 px action-grid correction; receipt focus without dock displacement; five reviewed synthetic screenshots; private under-three-minute video rehearsal | Packet verification below |
| 2026-07-20 packet | `4083371` | Judge-facing architecture, QA, submission, video, screenshot, provenance, and clean-run documentation; Devpost field inventory; private-repository safety recommendation; release-candidate verification | Packet verification below |

## Hero workflow

The submission will demonstrate one complete corridor:

1. Ask for a catch-up on an explicitly named project; the stable workspace
   skeleton appears immediately.
2. Assemble evidence progressively from mail, calendar, files, and browser
   context without replacing the source or brief surface identities.
3. Produce a cited Decision Brief containing changes, conflicts, decisions,
   missing evidence, and a recommended next action.
4. Create an editable local reply draft without external side effects.
5. Preview one follow-up reminder, require exact approval, and show an honest
   receipt.

The current fixture is named **Demo Project**. It is fictional demonstration
data, uses reserved `example.test` identities and fixture URIs, and does not
refer to a real project, person, company, account, or file on the developer's
computer.

## Architecture and safety boundary

- Contracts, the parser, the fixture, and deterministic builders stay
  feature-local under `src/project-catchup/`. Narrow entry points in the app,
  store, home, command bar, and workspace shell expose the judge corridor.
- The July 14 parser produces serializable `ActionProposalV1` data only. It
  cannot execute adapters or create an approval record.
- Stable semantic surface IDs are deterministic from a normalized topic key.
- Every supported Decision Brief claim must reference valid evidence IDs.
  Ungrounded content must be labeled as inference or missing evidence.
- Judge and local providers will return the same `EvidencePackageV1` contract
  and use the same brief builder and allowlisted WorkspaceStage renderer.
- No new Rust command, Tauri capability, native permission, trusted root,
  external connector, or installed-app change is part of the current packet.

## Real versus simulated behavior

| Behavior | Judge mode now | Local mode target |
| --- | --- | --- |
| Source records | Clearly labeled synthetic fixtures | Existing user-approved providers, optional after P0 |
| Decision Brief | Real deterministic builder over typed evidence | Same builder and contracts |
| Reply draft | Editable in memory; protected user edits; no Send action | Same typed draft can later connect to an approved local workflow |
| Reminder approval | Exact preview revision; isolated Approve or Deny simulation | Native execution remains a separate protected path |
| Reminder effect | None; `executed: false` and every external-effect flag is `false` | Existing native action only after explicit approval outside judge mode |
| Receipt | Stable simulated or denied receipt; edited reply remains untouched | Reports the actual approved result in a future live provider |

The judge URL initializes from fixed defaults, ignores persisted integration
paths and rail state, and does not mount voice, gaze, perception, onboarding,
control-plane, model, or native-provider startup paths. Its replay action only
rebuilds the in-memory fixture. Hoisted no-call invariant tests now prove that
approve, deny, and ten consecutive alternating rehearsals make zero calls to
context, Apple-provider, Context Fabric, control-plane, local-model, email,
foundation-command, Tauri invoke/listen, or instrumented `fetch` boundaries
during those state transitions. Judge mode must never claim that Mail,
Calendar, Reminders, files, or external services changed.

## Codex and GPT-5.6 collaboration evidence

- Strategy was independently produced by Codex and Claude Fable 5, exchanged,
  challenged, and reconciled before implementation.
- Codex is the single implementation writer for the qualifying corridor.
- Claude Fable 5 is used as a read-only reviewer, not a concurrent writer.
- The required `/feedback` Codex session ID will be recorded after the thread
  containing the majority of core functionality is established.
- Dated commit history and this ledger will distinguish prior work from new work.

## Verification ledger

### Pre-change baseline, July 13, 2026 CEST

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test` | Passed: 55 files, 273 tests |
| `npm run eval:golden` | Passed: 55 of 55 tasks, all recorded metrics 1.0 |
| `cargo check --manifest-path src-tauri/Cargo.toml` | Passed with existing EventKit deprecation and native-helper unused-parameter warnings |

### July 13-14 packet, July 13, 2026 CEST

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test -- src/test/context-sources-portability.test.ts src/test/latest-request-guard.test.ts src/test/project-catchup-contracts.test.ts src/test/project-catchup-fixture.test.ts src/test/project-catchup-route.test.ts src/test/project-catchup-surface-ids.test.ts src/test/project-catchup-judge-workspace.test.ts src/test/project-catchup-judge-store.test.ts` | Passed: 8 files, 32 tests |
| `npm test` | Passed: 63 files, 305 tests |
| `npm run eval:golden` | Passed: 55 of 55 tasks, all recorded metrics 1.0 |
| `npm run build` | Passed; Vite reported large-chunk and ineffective Motion dynamic-import warnings |
| Browser QA at `/?judge=project-catchup` | Passed in the internal browser: direct load, replay, five visible synthetic records, citations, conflict, decision, missing-evidence and inference labels, visible synthetic banner, no camera status, light/dark, and 375 px responsive smoke check |

No Rust or Tauri files changed in this packet, so the baseline `cargo check`
result remains the native verification boundary. The native app was not
launched or built.

### July 15 packet, July 14, 2026 CEST

| Command or surface | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test -- src/test/project-catchup-judge-workspace.test.ts src/test/project-catchup-judge-store.test.ts` | Passed: 2 files, 12 tests |
| `npm test` | Passed: 63 files, 309 tests |
| `npm run eval:golden` | Passed: 55 of 55 tasks, all recorded metrics 1.0 |
| `npm run build` | Passed; Vite reported large-chunk and ineffective Motion dynamic-import warnings |
| Browser QA at `/?judge=project-catchup` | Passed in the internal browser: immediate loading surface, truthful 3/5 coverage, 5/5 synthesis, final citations, replay, unchanged surface identities, and no camera status |

The progressive sequence is deterministic and in-memory. A normal command,
replay, workspace clear, or surface switch invalidates pending frames so an
older demo update cannot overwrite newer work.

### July 16 packet, July 14, 2026 CEST

| Command or surface | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test -- src/test/project-catchup-judge-workspace.test.ts src/test/project-catchup-judge-store.test.ts` | Passed: 2 files, 12 tests |
| `npm test` | Passed: 63 files, 309 tests |
| `npm run eval:golden` | Passed: 55 of 55 tasks, all recorded metrics 1.0 |
| `npm run build` | Passed; Vite reported the existing large-chunk and ineffective Motion dynamic-import warnings |
| Browser QA at `/?judge=project-catchup` | Passed in the internal browser at 320 by 568, 375 by 667, 375 by 812, 414 by 896, and 1440 by 900: no command-bar overlap or body overflow, usable independent rails, named landmarks, hidden inspector removed from the accessibility tree, readable provenance, and light/dark rendering |

Judge mode now uses the space normally reserved for the native dictation
control, which is not mounted in this route. Normal-mode command placement,
rail persistence, and native behavior remain unchanged.

### July 17 packet, July 14, 2026 CEST

| Command or surface | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test -- src/test/project-catchup-judge-actions.test.ts src/test/project-catchup-judge-store.test.ts src/test/project-catchup-judge-workspace.test.ts` | Passed: 3 files, 23 tests |
| `npm test` | Passed: 64 files, 320 tests |
| `npm run eval:golden` | Passed: 55 of 55 tasks, all recorded metrics 1.0 |
| `npm run build` | Passed; Vite reported the existing large-chunk and ineffective Motion dynamic-import warnings |
| Browser QA at `/?judge=project-catchup` | Passed in the internal browser: follow-up command, editable recipient/subject/body, byte-preserved edits after resolution, exact approval preview, approve receipt, deny receipt, focused receipt announcement, all five effect flags false, desktop dark mode, and 375 by 667 responsive action layout |

The judge approval controls do not call or import the normal foundation
approval runner. Pure transitions reject the wrong session, premature or
near-match commands, stale preview revisions, mismatched IDs, duplicate
follow-ups, and repeated approval attempts.

### July 18 packet, July 14, 2026 CEST

| Command or surface | Result |
| --- | --- |
| `npm test -- src/test/project-catchup-judge-invariants.test.ts` | Passed: 1 file, 3 tests covering clean approve, clean deny, and ten consecutive alternating rehearsals |
| No-call boundary assertions | Passed: zero calls to context and Apple providers, Context Fabric, control plane, model and email generation, foundation commands, Tauri invoke/listen, and `fetch` |
| `npm run security:verify-mediapipe` | Passed: 7 pinned MediaPipe assets verified by SHA-256 |
| `npm run privacy:verify-release` | Passed: complete 60-file Build Week candidate delta and 5 manually reviewed screenshots |
| CI definition review | `.nvmrc` runtime, clean `npm ci`, full release corridor, and locked Rust checks configured for `main` and `build-week/**` |

The privacy gate scans the complete Build Week candidate delta relative to the
recorded baseline, including staged, unstaged, and nonignored untracked files.
It does not claim to sanitize unchanged historical artifacts or Git history.

### July 19 packet, July 14, 2026 CEST

| Command or surface | Result |
| --- | --- |
| Browser QA at `/?judge=project-catchup` | Passed in the internal browser at 1440 by 900 dark and light, 320 by 568 dark, 375 by 667 dark, and the receipt state |
| 320 px action preview | Passed after constraining the bottom dock to `minmax(0, 1fr)`: no body overflow, both actions within the viewport, and both controls 44 px high |
| Receipt focus | Passed: the receipt receives focus without scrolling the pending-interactions dock away from its heading |
| Chrome keyboard-only corridor | Passed at 1920 by 907: command input to preview, editable subject, reminder denial and approval controls, approval by Enter, receipt focus, preserved edit, and all five zero-effect flags |
| 200 percent reflow proxy | Passed at 960 by 454, half of the 1920 by 907 CSS viewport: no horizontal overflow, the workspace scrolls vertically, and the full approval controls remain reachable above the command bar |
| Reduced-motion contract | Passed: `MotionConfig` follows the user preference, structural layout animation is disabled, CSS collapses animation and transition duration, and 2 focused test files with 7 tests passed |
| Screenshot review | Passed: 5 synthetic JPEG captures visually reviewed and pinned by SHA-256 in the release privacy policy |
| Private first-cut video | Passed: reproducible H.264/AAC storyboard rehearsal at 1440 by 900, 30 fps, and 2 minutes 35.67 seconds; four representative frames visually reviewed; output remains ignored and unuploaded |

The 960 by 454 check is a faithful reflow proxy for a 200 percent zoomed 1920
by 907 CSS viewport, not literal proof that Chrome's zoom control was set to
200 percent. The final recording browser still needs a literal 200 percent
zoom check and a live macOS reduced-motion check. The complete keyboard-only
corridor has now been proven in Chrome.

The reflow rehearsal found and fixed a judge-only breakpoint bug: when an
approval preview was already open, crossing below 1100 px left the context and
inspector rail state stale and collapsed the primary surface. Judge mode now
resynchronizes its rails on media-query changes, and very short viewports use a
single vertically scrollable workspace so the approval controls stay
reachable. Normal workspace persistence and native behavior are unchanged.

### July 20 packet, July 14, 2026 CEST

| Command or surface | Result |
| --- | --- |
| `npm run verify:release` | Passed: release privacy, Security Pack and MediaPipe hashes, TypeScript, 65 Vitest files with 324 tests, 55 of 55 golden tasks with all metrics 1.0, browser companion build, and production build |
| `cargo check --locked --offline --manifest-path src-tauri/Cargo.toml` | Passed; existing EventKit deprecation and two native speech-bridge unused-parameter warnings only |
| `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` | Passed: 174 tests, 0 failed, 1 ignored; same three existing native compiler warnings |
| Isolated working-tree source snapshot | Passed: `npm run verify:release`, locked offline Rust check, and locked offline Rust tests all repeated successfully using only tracked plus intended untracked source files and the existing linked dependency installation |
| Clean private clone of `4083371db97c279cafcbf735097ae6057431d3c8` | Passed with Node 20.20.0 and npm 11.12.1: fresh `npm ci`, complete release corridor, locked Rust check and tests, exact remote SHA match, and clean final worktree |
| GitHub Actions CI run `29316177214` | Passed at the same SHA: checkout, fresh `npm ci`, complete frontend release corridor, locked Rust check, and locked Rust tests |
| Fresh dependency audit | `npm ci` reported 4 advisories overall; production-only audit reported 1 moderate and 1 high transitive advisory through `tldraw` to `prosemirror-markdown`/`markdown-it`. No automatic dependency changes were made. |
| Production-build warnings | Existing warnings only: main chunk about 2.407 MB and Motion imported both statically and dynamically |
| Judge package | Architecture, QA ledger, Devpost-ready copy, under-three-minute video script and private first cut, five screenshots, and exact judge instructions completed under `docs/build-week/` |
| External release fields | Submitter type, country, repository/tag URL, public video URL, hosted URL if used, and `/feedback` session ID remain owner-gated |

Future entries must include the tested commit, environment, exact command, and
pass/fail result. The private remote clone at `4083371db97c279cafcbf735097ae6057431d3c8`
proved that ignored source, prior build output, machine-local files, and an
existing dependency installation are unnecessary.

## Privacy and portability review

Completed or in progress in the July 14 packet:

- Fresh installs no longer embed an owner's home-directory paths.
- Local folder and optional index-file access begins unconfigured and opt-in.
- Settings never reads paths on configuration changes. Preview loading requires
  an explicit Refresh action, and stale requests cannot restore an older path's data.
- Folder grants remain behind the existing Context Map access boundary. This
  packet adds no free-form path entry or new native capability.
- Owner-specific paths in text fixtures and historical text documentation were
  replaced with neutral placeholders.
- No real credential, tracked environment file, database, Mail export, Calendar
  export, or Contacts export was found in the current tree.

Release-scoped checks completed:

- Five new Build Week screenshots contain only synthetic judge data, were
  manually reviewed, and are pinned by hash.
- The release privacy verifier scans the complete baseline-to-candidate delta
  for protected path or identity tokens and validates reviewed screenshot
  formats and hashes.
- Short-viewport checks pass after the July 17 reply and approval surfaces at
  320 by 568 and 375 by 667.

Outstanding outside the candidate delta:

- Three historical baseline screenshots visibly include the developer username
  or local paths.
- `docs/qa/adaptive-surface-user-stories.xlsx` contains an older local source
  path in worksheet XML.
- A public repository or public Git history would still expose those historical
  artifacts. The repository was therefore made private and must remain private
  unless the owner approves remediation and a history-level privacy review.
- Do not rewrite Git history during Build Week solely to remove an older author
  email. Current Git author configuration already uses a GitHub noreply address.
- Verify literal 200 percent Chrome zoom and live macOS reduced motion in the
  recording browser. The keyboard corridor and equivalent 200 percent reflow
  dimensions already pass.
- Reconcile the native Tauri filesystem capability with the product's explicit
  folder-selection promise in a separate protected-zone plan. Judge mode will
  not use native file providers.

## Licensing and repository access

The GitHub repository is private and has no project-level license. GitHub
reported `PRIVATE` at `2026-07-14T07:49:16Z`; there were zero pending
invitations, and `gother111` was the only collaborator.
Do not add a blanket MIT license until the tracked WebGazer GPL dependency and
submission artifact boundaries have been reviewed. Official judge access is
not configured yet by explicit owner instruction. Both judge invitations are
deliberately deferred and must be handled as a separate release action before
submission if the official rules still require them.

## Scope cuts

The Build Week corridor does not include renderer consolidation, general agent
or planner loops, OAuth connectors, embeddings infrastructure, automatic mail
sending, new native permissions, Rust control-plane migration, app replacement,
DMG work, or a runtime GPT dependency.

## Submission checklist

- [x] Deterministic judge mode with a visible synthetic-data banner
- [x] Complete cited Decision Brief
- [x] Editable reply with protected user edits
- [x] Reminder preview, approval, simulated judge receipt, and zero external effects
- [x] No external-provider, model, Tauri, action, or `fetch` boundary calls during judge transitions
- [x] Typecheck, full frontend and Rust tests, golden evaluations, and frontend build pass
- [x] Light/dark and responsive browser QA
- [x] Final keyboard-only Chrome rehearsal
- [x] 200 percent reflow-equivalent Chrome rehearsal at 960 by 454
- [ ] Literal 200 percent Chrome zoom and live macOS reduced-motion rehearsal
- [x] Ten consecutive automated full-corridor rehearsals
- [x] Isolated working-tree source-snapshot rehearsal with existing dependencies
- [x] Committed clean-clone rehearsal with `npm ci`
- [x] README judge instructions and Build Week collaboration summary
- [x] Private under-three-minute video narration and storyboard rehearsal
- [x] Private repository visibility verified
- [ ] Official judge repository access invitations, deliberately deferred
- [ ] Accurate project licensing
- [ ] Public YouTube video under three minutes
- [x] Devpost text, screenshots, and demo instructions
- [ ] Repository/tag URL, public video URL, hosted URL if used, and `/feedback` session ID
