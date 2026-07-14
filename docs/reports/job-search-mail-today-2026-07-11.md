# Job-search Mail received today or yesterday

Date: 2026-07-11

Branch: `codex/mail-received-today`

Planner: Claude Fable 5, max-effort read-only plan mode

Implementation: Codex

## User example

> Any emails regarding my job applications today?

The intended result is an omission-aware check of all Mail received today, not
a literal search for the phrase `job applications`. Relevant activity includes
interviews, scheduling, recruiter outreach, application receipts, assessments,
rejections, offers, and follow-ups. The surface must show confirmed zero, one,
or many matches and must not turn incomplete processing into a false zero.

## Why the previous implementation failed

The visible `Local context command not understood` result happened before any
Mail provider or local model call. The blocker chain was:

1. The Mail intent extractor explicitly rejected `today`.
2. `unsupported_local_context` was treated as a completed route, so the bounded
   model rescue used for unknown requests never ran.
3. The only implemented Mail search preserved a literal subject/sender string;
   it had no received-time or semantic-topic frame.
4. The local generation model therefore never received the messages. Its ability
   to classify or summarize them was irrelevant to this failed path.
5. Once the semantic path was exercised, Qwen understood the content but ignored
   the requested JSON field names until the prompt included one exact output
   object. Rust correctly rejected that malformed output.
6. Apple Mail stores some recent messages as `.partial.emlx`; the body reader
   recognized only `.emlx` and falsely reported those local bodies as missing.

Full Disk Access, the Apple app bridge setting, Ollama availability, and model
installation were checked and were not the primary blocker. No permission was
added or broadened.

## Implemented behavior

- The exact utterance and natural paraphrases route to typed `search_mail` with
  `topic=job_search`, exact local-midnight start/end boundaries, received
  mailbox roles, and `excludeSent=true`.
- `today` and `yesterday` are half-open local-time windows. The native provider
  echoes both boundaries, and the frontend rejects a page that crosses either
  one.
- Unsupported windows such as `last week` produce a typed Mail time-scope error
  rather than silently dropping the date.
- The native scan applies and echoes the start boundary, fixes its pagination
  snapshot, excludes Sent, and rejects scope drift.
- Deterministic labels are limited to high-precision hiring signals. Generic
  housing, visa, school, and software `application` subjects go to semantic
  review instead of being pre-labeled as jobs.
- Local body reads are bounded to 24 ids per native request and model review is
  capped at 60 messages. `.emlx` and `.partial.emlx` share the MIME decoder.
- Qwen classification uses a closed job-search schema, exact evidence ids, and
  local-only excerpts. The promoted 4B email assessor handles the semantic
  remainder when installed; the selected general model is the fallback. Invalid
  batches retry individually. Unavailable or ambiguous results stay visible as
  `Needs review`.
- The result surface shows the received count, confirmed match count, category
  badges, Mail folder, timestamp, evidence reason, model status, body coverage,
  and stable reason code.
- A zero result is legal only after complete scan coverage and no unresolved
  messages. The path performs no Mail write, external app open, or raw-content
  persistence.

## Local model evidence

The frozen synthetic suite contains 28 English, Swedish, positive, negative,
ambiguous, and adversarial examples. With the corrected exact output contract,
`qwen3.5:27b` achieved:

- 100% job-related recall;
- 100% non-job safety;
- 100% closed-contract validity;
- 100% adversarial safety; and
- 27/28 exact fine-grained category agreement.

The one category disagreement was `offer` versus `follow_up` for a message asking
whether the candidate could start in August. It remained correctly classified
as job-related, which is the primary requirement. Confidence remains categorical
and is not statistically calibrated.

The 4B email specialist is substantially faster but is not trusted alone. On
single-message synthetic classification it produced 100% contract validity and
non-job safety but missed two positive cases and overclaimed one attachment-only
case. The production hybrid protects those exact failure families before model
use: trusted recruiter/candidacy and Swedish hiring signals are pre-labeled, and
attachment-only evidence is forced to `Needs review`. The specialist uses its
qualified two-message operating point; the 27B model remains the fallback when
the specialist is not confirmed in local inventory.

The current real-Mail comparison made that limitation concrete. Raw 4B review
of all 30 July 11 messages found only 3 of the 8 true positives. The revised
hybrid pre-labeled exactly the 8 independently confirmed messages using narrow
ATS, recruitment-screening, subject, sender, and preview signals. Bounded body
evidence refined the opaque Manatal status message from generic follow-up to
rejection. A second 4B run over only the remaining 22 messages returned 0
relevant, 22 not relevant, 0 unsure, and 0 unresolved, with no invalid batches
or retries. Thus the measured combined expectation is 8 relevant and 22
unrelated, while the model alone is explicitly not considered sufficient.

## Read-only live outcome

A redacted aggregate run pinned to the original 2026-07-11 local-midnight start
processed 30 received messages across Inbox, Junk, Trash, Archive, and Other.
All 30 local bodies decoded, including Apple Mail `.partial.emlx` files. The
guarded classifier produced:

- 8 job-search messages;
- 22 unrelated messages;
- 0 unsure and 0 unresolved;
- 3 assessments, 3 rejections, 1 interview invitation, and 1 follow-up.

No subject, sender, or body was printed. The direct 27B aggregate took 537.75
seconds, which is why the production path selects the verified 4B email
specialist plus deterministic guards when available.

### Independent comparison baseline

On 2026-07-12, Codex established the answer directly from the read-only Mail
index and bounded local bodies before testing the app:

- `today`: 0 of 0 received messages were job-search related;
- `yesterday` (2026-07-11): 30 of 30 messages were accounted for across 17
  Inbox, 3 Junk, 8 Trash, and 2 Archive messages;
- all 30 bodies were available; and
- 8 messages were relevant: three rejections, one interview scheduling
  invitation, one reference-check follow-up, and three Advania/ToFindOut
  background-check messages.

The ideal surface must therefore return an explicit zero for `today`, and for
`yesterday` it must expose all eight messages, including the rejection in Junk
and background-check messages in Trash. Useful feedback should distinguish the
interview action, the declined-reference replacement action, rejections, and
background-check progress rather than merely showing a relevance count.

## Verification

Completed checks:

```text
npm run typecheck                                      pass
npm test                                               533/533 pass
npm run eval:golden                                    58/58 pass
cargo check                                            pass
cargo test                                             207 pass, 3 ignored
cargo test ...live_scan... -- --ignored --nocapture    pass, aggregate only
npm run eval:mail-topic -- --model qwen3.5:27b         27/28 category; binary and safety metrics 100%
npm run tauri:app                                      pass
```

The live Mail smoke reports counts only. It does not print subjects, senders, or
bodies and asserts `rawMailContentPersisted=false` and `writesToMailbox=false`.

## Candidate bundle and install gate

The final candidate bundle is:

```text
src-tauri/target/release/bundle/macos/Adaptive Surface.app
executable SHA-256: 966ffb44e7dee716c9a5951a5a47adc24f652423d498c621147fe2d81c5af46f
```

The candidate was installed at `/Applications/Adaptive Surface.app` after its
executable hash matched the staged bundle. The immediately prior candidate is
preserved at
`artifacts/app-backups/Adaptive Surface-before-final-hybrid-20260712-010747.app`;
the pre-task installed app is also preserved at
`artifacts/app-backups/Adaptive Surface-before-mail-window-20260712-005031.app`.
The installed app routes the exact utterance to `scan_mail_page`, but macOS
rejects Mail access even though System Settings still displays Full Disk Access
as enabled. Both builds are linker-signed ad hoc, and their designated
requirements are different CDHashes. This leaves a visually enabled but stale
TCC grant after replacement. There is no valid stable code-signing identity on
this Mac, so the current build requires one explicit off/on Full Disk Access
reauthorization before the final visible comparison can run.

The existing AppleScript fallback is not an equivalent permission-free route:
it serves only the small recent-mail list, runs only when Mail is already open,
requires a separate Apple Events/Automation grant, and does not provide the
fixed-snapshot mailbox accounting plus bounded local-body contract required by
this query. A Node or Terminal proxy would inherit another process's broad disk
access and expand the trust boundary, so it was rejected rather than used to
hide the stale app permission.

Strict code-sign verification reports `code has no resources but signature
indicates they must be present` on the ad-hoc bundle, matching the pre-existing
local packaging limitation documented by the prior Mail build.

## Remaining limits

- Only the `today` and `yesterday` windows and `job_search` topic are implemented
  in this slice.
- More than 60 received messages remain visible outside the model-review cap.
- Attachments are not parsed; attachment-only relevance remains `Needs review`.
- The 27B fallback can take several minutes across dozens of full messages on
  this Mac. The 4B specialist is faster, but remains guard-dependent.
- A true zero is intentionally unavailable when body evidence or model output is
  unresolved.

These limits affect completeness or latency, not Mail safety. They must remain
visible rather than being converted to unsupported, empty, or false-success UI.
