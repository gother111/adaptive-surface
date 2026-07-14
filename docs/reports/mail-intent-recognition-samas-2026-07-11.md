# Mail intent recognition: Samas example

Date: 2026-07-11

Branch: `codex/mail-intent-recovery`

Planner: Claude Fable 5, read-only plan mode

Implementation: Codex

## User example

> is there anything about Samas in my mails?

This is a read-only search request with three important pieces of meaning:

- resource: Apple Mail;
- operation: search;
- query slot: `Samas`.

The app must preserve all three. Opening a generic inbox surface while dropping
`Samas` is not a successful interpretation.

## Observed behavior before the fix

The already-running desktop app accepted the text but produced no Mail result.
Its readiness screen showed Apple Mail as detected while Communication Context
was not connected, and an unrelated Web Work Context readiness toast appeared.
That visible run is evidence of the installed app's behavior only; it is not
proof that the installed binary matched the latest repository branch.

The deterministic source harness on the latest Mail branch isolated the routing
failure without relying on UI state:

| Utterance | Final route before | Failure mode |
| --- | --- | --- |
| `is there anything about Samas in my mails?` | `null` | plural `mails` was absent from the final lexicon |
| `Do I have any emails about Samas?` | `unsupported_local_context` | Mail was recognized, but search was not |
| `Find Samas in my mail` | `unsupported_email_action` | the unsupported-action guard intercepted a safe read |
| `Anything from Samas in my inbox?` | `show_recent_emails` | the query slot was discarded |
| `Show recent emails about Samas` | `show_recent_emails` | the query slot was discarded |

The regression test was intentionally run red first: 13 focused frontend tests
failed and the Rust search fixture failed to compile because the typed scan did
not yet carry a query.

## Root causes

1. **Lexical gap.** The partial classifier substring-matched `mail`, but the
   final deterministic lexicon did not include plural `mails`.
2. **Operation collision.** `email.search` existed only as an unsupported label,
   so safe search wording was treated like an unrealized action.
3. **Slot loss.** The recent-email route carried only a limit. It could render an
   email surface while silently dropping `Samas`.
4. **Capability drift.** Apple Mail advertised `search`, but no typed executable
   route realized that operation.
5. **Narrow rescue gate.** Model refinement runs only for `unknown`; unsupported
   results are treated as handled and do not receive a bounded read-only rescue.
6. **Eval gap.** Existing golden coverage asserted a surface for `Show recent
   emails`, not the preservation of a natural-language query slot.

## Implemented behavior

The new `search_mail` foundation command carries `query: "Samas"` into the
existing `scan_mail_page` contract. It searches subject and sender metadata
across Inbox, Junk, Trash, Archive, Sent, and Other roles for broad wording.
Explicit Inbox, Junk/Spam, Trash, Archive, or Sent wording remains limited to
that requested scope. It does not read message bodies.

The native provider applies the query inside the SQLite scope, so pagination and
`coverage.discoveredInScope` describe the matching set rather than a post-filtered
page. User text is converted to a UTF-8 hexadecimal SQLite text literal and
matched with `instr`; quotes, `%`, `_`, semicolons, and injection-like strings
remain literal data. The scan ID includes the query.

Multi-page results now freeze both the received-time boundary and the Mail
database row boundary. A message inserted after page one is excluded even if it
has an older date, and a cursor cannot be reused with a different query or role
scope.

The surface reports:

- explicit zero, one, or many match copy;
- query, searched fields, mailbox roles, pages scanned, returned count, and
  total matching coverage;
- whether the bounded scan completed;
- `bodiesSearched=false`, `rawMailContentPersisted=false`, and
  `writesToMailbox=false`; and
- stable reason codes such as `mail_search_zero_matches`,
  `mail_search_complete`, and `search_processing_limit_reached`.

The Apple app bridge opt-in remains mandatory. The implementation adds no
permission, AppleScript path, Mail launch, network request, persistence, or Mail
mutation.

Focused behavior after the change:

| Test wording | Result |
| --- | --- |
| `is there anything about Samas in my mails?` | `search_mail`, query `Samas`, all Mail roles |
| `Anything from Samas in my inbox?` | `search_mail`, query `Samas`, Inbox only |
| `Search junk mail for Samas` | `search_mail`, query `Samas`, Junk only |
| `Check my emails for Samas` during active work | executes the typed search as a supporting surface without replacing the active primary surface |
| `Search my emails for Slack` | `Slack` stays the Mail query; it is not mistaken for the source |
| `Search my emails for Inbox Zero` | `Inbox Zero` stays the query; the scan is not incorrectly narrowed to Inbox |
| `Find emails about Samas and mark them as read` | not treated as a read search |
| `Make the message about Samas` | remains in the draft/edit flow |
| `Which messages are related to Samas?` | Apple Mail is not guessed from an ambiguous source |
| `Search my mails for Samas last week` | unsupported time scope is not silently discarded |

## Framework for future intent improvements

Every intent should be represented as a typed frame before a resource is used:

```text
domain + operation + slots + scope + side-effect class + confidence + evidence
```

For this example:

```text
mail + search + { query: "Samas", fields: [subject, sender] }
+ { roles: all } + read_only + high + matched wording
```

The runtime should then follow a bounded best-effort ladder:

1. **Normalize without erasing.** Handle inflection, punctuation, filler, and
   synonyms while retaining original slot text and capitalization.
2. **Generate resource hypotheses.** Map explicit words such as `mail`, `mails`,
   `email`, and `inbox` to the Mail capability instead of one exact phrase.
   Source-ambiguous words such as `messages` should generate several hypotheses,
   not silently choose Apple Mail. Source words found inside the extracted query
   slot must not override the explicit resource outside that slot.
3. **Resolve a typed capability.** Confirm that the advertised operation has a
   real route, adapter, policy classification, and test command.
4. **Preserve slots end to end.** Assert the query at classifier, command,
   adapter-request, provider, surface, and golden-eval boundaries. Derive
   mailbox scope from wording outside the query slot so terms such as `Inbox
   Zero` remain searchable content.
5. **Use every safe in-scope source.** Search all requested Mail roles and report
   the exact fields and coverage. Broader body search requires a separate,
   explicit privacy-aware capability.
6. **Recover once, safely.** If deterministic routing returns unknown or a
   read-only unsupported result, allow one model re-route with a confidence
   floor. It may choose only declared read capabilities, never synthesize a
   mutation or approval, and must expose model-re-routed provenance.
7. **Return evidence, not optimism.** Distinguish no matches, partial coverage,
   permission failure, provider failure, and unsupported scope. Never turn one
   into another.
8. **Ask only after exhaustion.** Clarify ambiguity when materially different
   safe interpretations remain after the bounded ladder, not at the first sign
   of imperfect wording.

The current slice deliberately fails closed on unsupported time filters rather
than dropping `today`, `last week`, or similar wording. Temporal Mail search and
body-content search should each become separate typed capabilities with their
own privacy, coverage, and eval contracts.

### Evaluation dimensions

Each intent family should test:

- canonical wording, short wording, questions, indirect requests, inflections,
  spelling noise, and multilingual variants;
- exact slot preservation and negative slot-loss cases;
- zero, one, many, pagination, processing-cap, provider, and permission results;
- active-objective collisions and routing precedence;
- mutation and prompt-injection negatives;
- capability-advertisement versus realized-route parity; and
- deterministic outcome, optional rescue outcome, reason code, adapter invoked,
  scope searched, latency, and side effects.

Release metrics should include intent-family route accuracy, slot-preservation
accuracy, safe-rescue rate, unsupported-with-available-capability rate, false
mutation rate, honest-coverage rate, and p50/p95 latency. False mutation must
remain zero.

## Verification

The implementation was verified without launching or rebuilding the app:

```text
npm run typecheck                                      pass
npm test -- --run                                      505/505 pass
npm run eval:golden                                    56/56 pass
cargo check --manifest-path src-tauri/Cargo.toml       pass
cargo test --manifest-path src-tauri/Cargo.toml        203 library + 1 integration pass, 2 ignored
npm run tauri:app                                      pass
git diff --check                                       pass
```

The ignored Rust cases are pre-existing explicit developer-only live smokes.
`cargo fmt -- --check` could not run because this machine's selected Rust
toolchain does not have the `rustfmt` component installed; no toolchain change
was made just to satisfy the check.

## Local app update

- Fresh bundle: `src-tauri/target/release/bundle/macos/Adaptive Surface.app`.
- Installed app: `/Applications/Adaptive Surface.app`.
- Rollback copy: `/Applications/Adaptive Surface.app.backup-20260711-214742`.
- Built and installed executable SHA-256:
  `1b6fe241ef3a85921d515854c421c326bc202a380719780050ee006534e84e34`.
- Hash equality: passed.
- Launch smoke: passed from the installed path; process `adaptive-surface`
  started and quit cleanly through the app's bundle identifier.
- No permissions, signing identity, bundle identifier, or Mail data were
  changed during installation. The smoke test did not run a live Mail query.

Strict `codesign --verify --deep --strict` reports `code has no resources but
signature indicates they must be present` on both the newly built bundle and
the preserved previous app. The executable is ad-hoc linker-signed and launches
successfully; this packaging issue predates the Mail-intent change and remains a
separate notarization/signing follow-up.
