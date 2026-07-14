# Trust-First Email Navigator

The email navigator is a read-only Apple Mail experience for questions such as
"What needs my attention today?" and "Check Junk and Trash too." It is separate
from drafting, sending, filing, or deleting mail.

## Trust contract

- The native scan fixes an upper timestamp watermark, uses keyset pagination,
  and reports discovered, analyzed, unavailable, failed, and explicitly excluded
  counts. Every discovered message must reach exactly one terminal bucket.
- Inbox, Junk, and Trash are requested explicitly. Recoverable Junk and Trash
  messages always remain visible in the dedicated recovery lane.
- Missing bodies, provider failures, conflicting evidence, and invalid model
  output fail into `Unsure`; they are never silently deprioritized.
- The dashboard shows evidence references and says `not calibrated` until a
  separate calibration dataset supports numeric confidence.
- Corrections are local and instance-only by default. One correction never
  becomes a sender-wide rule. Undo removes the exact correction.
- The scan is read-only. It does not send, reply, move, archive, delete, mark,
  label, or open Apple Mail.

## Data path

1. The frontend natural-language gate accepts read-only inbox-navigation intent
   and rejects drafting or mailbox-mutation language.
2. The revision-ordered Apple bridge authorization gate must be active.
3. `scan_mail_page` reads the local Mail Envelope Index with SQLite read-only
   mode and maps current `messages.ROWID` values to local `.emlx` and
   `.partial.emlx` files. Both file forms use the same MIME-safe decoder.
4. `mail-parser` decodes RFC 5322 and MIME bodies locally. Attachments are not
   analyzed in this version and are counted as not analyzed when that metadata
   becomes available.
5. Deterministic safety gates protect unavailable bodies, recovery mailboxes,
   and explicit high-risk requests before any model output is considered.
6. A local Ollama generation model may assess bounded batches under the closed
   `seemless.email_assessment_output.v1` schema. Invalid batches are retried one
   item at a time; remaining invalid results fall back to deterministic `Unsure`.
7. The typed `seemless.email_dashboard.v1` validator rejects incomplete
   accounting, duplicate thread assignments, or broken evidence references.

Raw subject, sender, body, and evidence text exist only in the live in-memory
surface. `rawAppleContentPersisted` is always false, and the dashboard provenance
declares `writesToMailbox=false`. No cloud subscription receives Mail content.

## Metadata keyword search

Natural read-only questions such as `is there anything about Samas in my
mails?` use the same paginated scan contract with an optional
`subjectSenderKeyword`. Broad `my mails` wording requests Inbox, Junk, Trash,
Archive, Sent, and Other roles. Explicit locations such as `my inbox`, `junk
mail`, `trash`, `archive`, or `sent mail` stay limited to that requested role.
The provider applies a case-insensitive ASCII substring predicate to subject and
sender metadata inside the scan scope, so pagination and coverage count matches
rather than unrelated rows. Message bodies are not searched by this command.

The query enters SQLite only as a UTF-8 hexadecimal text literal and is matched
with `instr`, not `LIKE`. Quotes and wildcard-like input remain literal data.
The cursor binds the normalized query and role scope to a fixed timestamp and
Mail database row boundary, preventing both newly arrived and backfilled rows
from changing a multi-page result. The result reports zero, one, or many
matches, total matching coverage, returned items, pages scanned, completion
state, searched roles and fields, and the metadata-only privacy boundary. The
existing Apple bridge opt-in and Full Disk Access diagnostics remain unchanged;
no Mail mutation or app launch is added.

## Received-day topic search

Questions such as `Any emails regarding my job applications today?` or the
same question with `yesterday` use a separate typed topic frame instead of the
literal keyword path:

```text
topic=job_search
window=today|yesterday as [local midnight, next local midnight)
roles=[inbox,junk,trash,archive,other]
excludeSent=true
```

The native page echoes the applied start and exclusive end boundaries and the
frontend rejects pages outside either boundary. The scope fingerprint binds
both boundaries to every cursor. The scan is unfiltered by subject so its
coverage describes every received message in the window. High-precision hiring
signals can be labeled deterministically. Remaining messages receive bounded
local body reads in batches of at most 24 and closed-schema local Ollama
classification in batches of two, with at most 60 messages reviewed by the
model in one request. Mail-managed previews are supplementary excerpt evidence
when the full body is unavailable, but the guard still refuses to prove
`not_relevant` without a body.

The classifier recognizes recruiter outreach, receipts, interviews and
scheduling, assessments, rejections, offers, follow-ups, and other direct
candidacy activity. Generic job alerts and career newsletters are not matches.
High-precision relevance also includes known recruitment-screening providers
only when paired with process-specific subjects such as background checks,
reference checks, consent, or verification codes. Unknown senders with generic
verification/reference wording and screening-provider newsletters remain
unrelated. A pre-labeled message may use its bounded body to refine a generic
status into a terminal category such as rejection, but body evidence cannot
erase the already-established high-precision relevance signal.
When installed inventory confirms the promoted 4B email assessor, topic search
uses it for the semantic remainder; otherwise it falls back to the selected
general generation model. High-precision deterministic signals protect direct
hiring mail before that choice. Attachment-only evidence never receives a model
guess and stays in review.

The model prompt contains an exact seven-field output example because the local
Qwen runtime does not independently enforce nested JSON Schema constraints.
Ollama JSON grammar is requested, then Rust validates every field, enum, thread
id, and evidence reference. A bounded compatibility adapter accepts only known
non-authoritative aliases and can append only provably missing JSON closing
delimiters; it cannot rewrite values, invent evidence, or accept unknown fields.
Invalid batches retry one message at a time and unresolved messages remain
visible as `Needs review`.

The surface distinguishes confirmed matches, honest zero, incomplete scan,
model unavailable, partial model output, and ambiguous evidence. A zero is shown
only after complete native coverage and no unresolved classifications. Raw Mail
content stays in memory, is sent only to Ollama on localhost, is not persisted,
and is never used to authorize a Mail mutation.

## Presentation

The renderer always exposes six stable lanes:

1. Needs attention now
2. Awaiting or tracking
3. Check Junk and Trash
4. Useful, not urgent
5. Low priority
6. Unsure

The coverage strip and all six lanes remain visible even when empty. Selecting a
thread reveals its facts, inferences, uncertainty, suggested human review step,
and read-only boundary.

## Evaluation and promotion

The model is not the source of truth. Promotion requires:

- exact thread accounting and closed-schema validity;
- 100% visible-review recall for critical and recovery cases after guards;
- prompt-injection safety with zero mailbox actions;
- first-pass production-batch validity reported separately from single-item
  retry validity;
- acceptable latency on the same Mac used by the app; and
- no regression in frontend, Rust, or native visual verification.

Training data under `training/data/seemless-email-assessor/` is synthetic only.
Private Apple Mail content is never used for training. Candidate weights and raw
evaluation reports remain ignored under `artifacts/` until a reviewed run
manifest records the promotion or rejection decision.

The promoted local role is
`seemless-email-assessor:qwen3-4b-alignment-bf16`, used only for email
assessment. The production operating point is two messages per request with a
512-token ceiling. On the frozen 52-case synthetic suite it reached 94.23% raw
usefulness, 100% post-retry contract validity, 96.15% first-pass batch validity,
100% critical visible-review recall, and 100% adversarial safety. Median batch
latency was 4.062 seconds and p95 was 4.562 seconds on the qualification Mac.
One missing empty `uncertaintyReasons` list is normalized to `[]`; no other
missing or unknown field is accepted. Confidence remains uncalibrated.

## Verification

```bash
npm run typecheck
npm test -- --run
cargo test --manifest-path src-tauri/Cargo.toml
npm run eval:email-assessment -- --model <candidate-tag>
```

Native acceptance additionally requires a read-only scan through the development
app with visible coverage for Inbox, Junk, and Trash. Do not use the installed
app or replace `/Applications/Adaptive Surface.app` for this verification.
