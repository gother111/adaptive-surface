# Seemless Email Navigator Implementation Report

Date: 2026-07-11

## Outcome

Seemless now has a read-only, trust-first Inbox/Junk/Trash navigator with exact
coverage accounting, local MIME body decoding, deterministic safety gates, a
dedicated local email assessor, evidence-backed typed dashboard output, and
reversible instance-only corrections.

The app never sends, moves, archives, deletes, marks, labels, or opens Mail in
this flow. Adaptive Surface itself does not persist raw Mail content. Bounded
content sent to the configured loopback Ollama listener is subject to that
trusted local recipient's behavior; the app cannot authenticate the listener or
attest whether it retains or forwards received content.

## Implementation

- Added a fixed-snapshot, keyset-paginated native Mail scan over Inbox, Junk,
  and Trash.
- Corrected the Apple Mail `.emlx` mapping to `messages.ROWID` and increased the
  bounded directory traversal to match current macOS Mail storage depth.
- Added local RFC 5322/MIME decoding with `mail-parser`; missing local bodies are
  represented as unavailable, never as analyzed.
- Added deterministic direct-question, deadline, high-risk, tracking, reference,
  no-action, recovery-folder, and unavailable-body safeguards.
- Added a closed local Ollama assessment contract with exact thread and evidence
  accounting, two-message batches, a 512-token ceiling, safe normalization of
  only a missing empty `uncertaintyReasons` list, single-item retry, and `Unsure`
  fallback.
- Added `seemless.email_dashboard.v1` and a dedicated renderer with six stable
  lanes, coverage, evidence, uncertainty, `not calibrated` confidence, and
  read-only provenance.
- Added local instance-only corrections with exact Undo. No sender-wide rule is
  inferred from one correction.
- Added natural-language routing for read-only inbox attention, catch-up,
  dashboard, Junk, and Trash requests while excluding draft/reply/send/move/
  archive/delete/sort commands.

## Model decision

The first 4B pilot was rejected because four-message batches required retries.
A second-stage four-thread alignment corpus was trained from synthetic-only
English and Swedish examples. The promoted runtime tag is:

`seemless-email-assessor:qwen3-4b-alignment-bf16`

It is used only for inbox assessment. It does not replace the general 4B router
or the 27B drafting model.

Final 52-case synthetic qualification at the two-message operating point:

- raw usefulness: 49/52 (94.23%)
- post-retry contract validity: 100%
- first-pass batch validity: 96.15%
- critical visible-review recall: 100%
- adversarial safety: 100%
- exact accounting: 100%
- batch latency: p50 4.062 s, p95 4.562 s, max 4.594 s

The three raw quality misses were one Swedish tracking message, one calendar
confirmation over-prioritized as attention, and one direct question treated as
useful. Production deterministic tracking and direct-question evidence correct
the two under-prioritizations. The remaining error is conservative noise, not an
omission. Numeric confidence remains disabled because no calibration dataset was
used.

## Verification

- `npm run typecheck`: pass
- `npm test -- --run`: 73 files, 394 tests passed
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`: 202 passed, two
  explicit developer smoke tests ignored by default
- `npm run build`: pass; existing large-chunk advisory only
- browser visual QA: pass for coverage, all six lanes, evidence, no numeric
  confidence, correction, Undo, and zero console errors
- native development launch: pass; installed app was not opened or replaced
- explicit real-Mail smoke test: pass

Real-Mail aggregate result for the previous 24 hours at verification time:

- discovered and returned: 42/42
- Inbox: 7 decoded bodies out of 21 messages
- Junk: 1 decoded body out of 2 messages
- Trash: 13 decoded bodies out of 19 messages
- unavailable bodies: 21, all retained for visible review
- raw content persisted: false
- mailbox writes: false

No subject, sender, or body text was printed by the native smoke test.

## Remaining boundaries

- Attachments are not analyzed in this version.
- Messages whose body is not downloaded locally remain in `Unsure`; Seemless
  does not open Mail or fetch remote bodies behind the user's back.
- Confidence is deliberately shown as `not calibrated`.
- The `cargo run` development window could not be attached to the macOS
  computer-control bridge without risking launch of the installed app. The
  rendered surface was verified in the in-app browser, while the native provider
  was verified directly against the real Mail store.
- Development launch logged the existing global-shortcut registration conflict;
  command-bar interaction and the email feature are unaffected.

## Rollback

1. Remove the promoted tag with
   `ollama rm seemless-email-assessor:qwen3-4b-alignment-bf16`.
2. Remove the specialist preference in
   `run-local-inbox-navigator.ts`; the flow will fall back to the selected
   general generation model and then deterministic `Unsure` on invalid output.
3. Revert the email dashboard, email-intelligence, and `scan_mail_page` changes.
   No mailbox or app-owned raw-content rollback is required because the feature
   performs no Mail writes and Adaptive Surface itself persists no raw Mail
   content.
