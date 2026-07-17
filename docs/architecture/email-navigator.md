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
- Mailbox roles are recognized only from exact normalized terminal folder
  aliases, including common English and Swedish names. A custom folder whose
  name merely contains `Junk`, `Trash`, or `Inbox` is never widened into scope.
- Daily command-center requests use an exact machine-local
  `[midnight, next midnight)` interval, including daylight-saving transitions,
  and request all configured accounts. Account-by-role coverage distinguishes a
  present empty folder from a role that Mail did not expose.
- Opaque account IDs derive from the non-path authority of the local Mailbox URL.
  Conversation IDs provide the thread key when the schema supports them, and
  `global_message_id` provides exact-copy grouping. Degraded fallbacks are
  explicit. Raw account locators never enter the frontend contract.
- Exact copies remain separate physical messages in folder and total counts,
  even when the presentation groups them for comprehension.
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
   analyzed in this version. Raw `.emlx` reads are capped at 8 MiB before MIME
   parsing, and the frontend retains at most 2,000,000 body characters across a
   scan. Later bodies become explicitly unavailable and later pages switch to
   metadata-only reads after that budget is exhausted.
5. Deterministic safety gates protect unavailable bodies, recovery mailboxes,
   and explicit high-risk requests before any model output is considered.
6. In detailed mode, a local Ollama generation model may assess bounded batches under the closed
   `seemless.email_assessment_output.v1` schema. Invalid batches are retried one
   item at a time; remaining invalid results fall back to deterministic `Unsure`.
7. In daily command-center mode, deterministic categorization renders after the
   complete native scan. At most one unresolved thread then receives one
   isolated, non-streaming review using the exact `qwen3.5:27b` tag. Rust
   requires loopback Ollama, a 45-second request ceiling, exactly one input
   thread, exactly one category/outcome assignment, an allowlisted personal
   category ID, and evidence references owned by that thread. The model cannot
   emit themes, labels, suggested actions, dates, counts, priority, coverage,
   permissions, mailbox actions, or layout. Other unresolved threads remain
   visibly deterministic; invalid or unavailable output leaves the complete
   deterministic command center intact.
8. The typed `seemless.email_dashboard.v1` validator rejects incomplete
   accounting, duplicate thread assignments, broken evidence references,
   widened account/folder/date scope, or a model-created action candidate.

Adaptive Surface retains raw subject, sender, body, and evidence text only in
the live in-memory surface. The Debug HUD replaces Apple Mail surface content
with accounting-only summaries, and this flow does not create a temporary
categorization file. `rawAppleContentPersisted=false` attests only that Adaptive
Surface does not persist that raw content; it does not attest the behavior of a
model recipient. Dashboard provenance separately declares
`writesToMailbox=false`.

Enabling the Apple app bridge authorizes bounded Mail excerpts to be sent to the
user-configured loopback Ollama listener for local classification. Mail-content
model calls fail closed when `ADAPTIVE_SURFACE_OLLAMA_BASE_URL` is not loopback,
bypass proxies, and do not follow redirects. Those controls constrain network
location but cannot authenticate the process listening on that endpoint or
attest whether it logs or persists received content. The configured listener is
therefore an explicit trusted local data recipient, not a persistence-proof
boundary.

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
only after complete native coverage and no unresolved classifications. Adaptive
Surface keeps raw Mail content in process memory and never uses it to authorize
a Mail mutation. Bounded excerpts may be sent to the configured trusted
loopback Ollama recipient; the app cannot authenticate that listener or verify
its persistence behavior.

## Presentation

Natural requests such as `What happened in today's mail?`, `Give me a visual
recap of today's email`, and Swedish equivalents default to a compact command
center. It shows authoritative received/Inbox/Junk/Trash/account totals, no more
than six primary review groups, personal project and life lanes, detected
outcome types, exact-copy grouping, and a visible coverage/read-only footer.
The isolated Qwen review may refine only one unresolved thread's allowlisted
personal lane and closed outcome. Themes and primary-action membership, order,
labels, and suggested review steps are app-owned. Folder totals, percentages,
and coverage are always derived from the validated native contract. A partial
review is disclosed rather than described as whole-dashboard model synthesis.

Detailed or evidence/audit wording selects the six stable lanes:

1. Needs attention now
2. Awaiting or tracking
3. Check Junk and Trash
4. Useful, not urgent
5. Low priority
6. Unsure

The coverage strip and all six lanes remain visible even when empty. Selecting a
thread reveals its facts, inferences, uncertainty, suggested human review step,
and read-only boundary.

The native daily scan continues through cursor completion. A defensive ceiling
of 10,000 physical messages never produces a false complete state: any remainder
is explicitly excluded and the surface becomes `complete_with_gaps`. Qwen never
receives a multi-thread batch; all messages retain deterministic accounting.

This contract supports the exact current local calendar day only. Absolute
dates, yesterday, partial-day ranges, single-message wording, and unsupported
future/month windows fail closed instead of being silently rewritten to today
or a rolling 24-hour scan.

### Explicit action-group comparison

A narrow explicit request such as `Compare the Mail action groups` changes the
dominant operation from orienting to comparing. The authority must come from
the user's original words; a model semantic hint may choose command-center or
detailed presentation but cannot invent comparison mode. Ordinary recap and
triage requests therefore remain the command center described above.

The comparison producer attaches `surfaceCompilerMetadata` only when the
deterministic command center proves complete exact-day, all-account Inbox,
Junk, and Trash coverage with no unavailable, failed, excluded, or degraded
roles. It also requires two to six groups, exactly one complete stable thread
identity per group, app-owned safe labels and review steps, and available
evidence owned by that thread. Every discovered message ID must be nonblank,
uniquely owned by one dashboard thread, and represented exactly once. Any
missing fact or invalid domain contract causes the producer to abstain; the
compiled matrix is never shown on partial or untrusted data.

The comparison uses opaque, rank-independent semantic IDs and dashboard-scoped
spoken aliases so repeated categories remain distinguishable without exposing
a long machine token. Columns
remain in stable semantic order while the app-owned attention rank records
priority, recency, and stable-identity ordering. Attention rank is the only
weighted criterion. Priority, latest receipt time, message count, unread count,
and mailbox are informational so they explain the rank without silently
becoming a second recommendation policy. The typed read-only objective declares
no planned actions and requires exact policy, scan, and per-alternative source
bindings before the compiler can select the matrix. If more than six actionable
candidates exist, the matrix covers the six primary groups and the context
explicitly counts the remainder available in the full evidence view.

Compiler metadata excludes subjects, senders, excerpts, account IDs, thread
IDs, and evidence IDs. V1 provenance appears at criterion and alternative
headers, not at individual cells. A compact adjacent context block keeps date
and scope, coverage, snapshot freshness, synthesis status, and the read-only
guarantee visible. Alternative headers use native radio semantics for a single
operable selection. The presentation-only `Inspect review candidates` action
carries that selection, or the recommendation when none is selected, into the
full read-only Email Dashboard evidence path, where every thread remains
available in its stable lane, without declaring a capability or an approval.
This comparison path does not send, move, delete, mark, or edit Mail. Its
inspection variant also suppresses assessment-correction controls and skips
loading or persisting local correction records. The ordinary detailed dashboard
continues to support instance-only corrections outside comparison inspection.
When a matrix selection changes while inspection is open, the spoken alias and
evidence thread switch together through a stable alternative key; the user can
then continue inspecting any other visible thread.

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
The explicit comparison producer is covered by browser-path integration tests,
but its live Apple Mail matrix still requires this protected native acceptance
step before release.
