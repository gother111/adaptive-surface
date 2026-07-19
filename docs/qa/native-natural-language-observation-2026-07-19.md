# Native natural-language observation round, 2026-07-19

## Scope and privacy boundary

- Target: `/Applications/Adaptive Surface.app`
- Installed version: `0.1.0`, Apple Silicon
- The installed app exactly matched the newest existing release bundle in this checkout. No rebuild or replacement was performed.
- Ten read-only natural-language requests were exercised against the live native app.
- This record deliberately excludes email content, event names, reminder titles, contact details, and filenames. Counts and behavioral outcomes are retained.
- No app code, installed app, permissions, provider configuration, dependencies, or external data were changed during this round.

## Executive result

The local LLM is operational. It is not the cause of the severe launch slowdown.

The main launch problem is an automatic full file reindex on every process start. The app forgets completed index-run state across launches, then walks granted Finder roots and rewrites existing SQLite and FTS records. With a roughly 343 MB Context Fabric database containing 67,359 file objects, this held a background Rust thread near one CPU core for more than six minutes. The machine was subsequently locked for roughly two hours; when observation resumed, the work had settled. That lock interval is not a precise completion time.

The natural-language layer also has separate correctness defects: temporal qualifiers are discarded for Calendar and Reminders, a common reminder phrasing misses deterministic routing and produces no useful clarification, Mail is blocked by Full Disk Access, capability diagnostics disagree with live provider behavior, and direct file search can return a false zero after exhausting an 8,000-entry traversal cap.

## Request ledger

| # | Natural-language request | Measured time | Observed result | Assessment and cause |
|---|---|---:|---|---|
| 1 | `Show capability status` | 0.78 s | Reported 8 of 9 sources needing attention and described Calendar and Reminders as permission-blocked. | **Incorrect diagnostic.** Both Calendar and Reminders succeeded immediately in later live reads, so the permission summary is not using the same effective truth path as the commands. |
| 2 | `Catch me up on all email from today, including junk and trash.` | 0.85 s | Returned a generic Mail failure with `navigator_failed`; no coverage was claimed. | **Failed safely, but hid the useful cause.** The Mail command-center path collapses the native permission error into a generic navigator failure. |
| 3 | `Show recent emails.` | 1.02 s | Returned a precise `permission_error` stating that macOS Full Disk Access blocks local Mail metadata. | **Correct diagnosis.** Mail cannot be tested for content correctness until the user intentionally grants Full Disk Access. No permission was changed in this round. |
| 4 | `Show my meetings tomorrow.` | 2.45 s | Returned a surface titled `Today's calendar` using the current-day window. | **Wrong time window.** The command runner hard-codes `daysAhead: 1` and the title `Today's calendar`; the routed `tomorrow` qualifier is discarded. |
| 5 | `Which important meetings do I have tomorrow?` | 0.89 s | Returned the same current-day calendar result, with no importance ranking or filter. | **Wrong time window and missing qualifier support.** Neither `tomorrow` nor `important` reaches an effective Calendar query/filter. |
| 6 | `What's due today?` | 2.83 s | Returned 33 open reminders, including future, undated, and otherwise non-today items. | **Unfiltered result.** The runner requests up to 50 incomplete reminders and does not apply a due-today predicate. |
| 7 | `Did I forget anything today?` | 15.71 s | Showed local interpretation activity, retained the prior reminder surface as the dominant result, and did not provide a reminder answer or an actionable clarification. A generic unsupported-context surface was present in the workspace. | **Routing and fallback failure.** Deterministic reminder grammar does not recognize this phrasing. The local-router fallback then incurs the cold-model path, while its unknown/low-confidence clarification can be rejected or left invisible by frontend gating. |
| 8 | `Search my Documents for PDF files.` | 0.84 s | Returned `empty`: no matching files found. | **False zero.** A read-only truth check found 700 PDFs under Documents. A traversal matching the app's skip rules reached the 8,000-entry cap with zero PDFs encountered, so the search stops before relevant branches. |
| 9 | `Show files from Documents` | 1.41 s | Returned 50 real local file records. | **Passed.** This proves the trusted-root access and basic adapter work; the PDF failure is traversal/search design, not missing Documents access. |
| 10 | `What changed since yesterday?` | 1.12 s | Returned 50 Context Fabric results from one planned retrieval step. | **Passed, with relevance limits.** Indexed retrieval worked and favored recently changed local file metadata. A first harness loop over-waited because this surface lacks the normal `Command:` completion marker; checkpoint-based measurement corrected the timing. |

## Confirmed performance causes

### 1. Launch-time reindex is the severe slowdown

The live launch sustained approximately 60 to 100 percent CPU after the window was ready. A process sample showed an unnamed Rust background thread dominated by database reads while the UI main thread was idle.

The source path explains the behavior:

1. `src/App.tsx:155-165` calls `reconcileUnindexedSources()` on native mount.
2. `src/context-fabric/index-reconcile.ts:13-47` interprets a missing run status as never indexed and starts every granted Finder source.
3. `src-tauri/src/contextd/mod.rs:110-127` recreates the index-run registry in memory on every process start, so prior completion is not restored from the persistent database.
4. `src-tauri/src/contextd/file_indexer.rs:19-37,94-149,167-250,653-707` walks up to 50,000 leaves per source on background threads and processes all candidates.
5. `src-tauri/src/contextd/context_index.rs:199-278,690-711` performs lookup, upsert, FTS delete, and FTS insert work even for already-known files.

This is finite work, not a frozen UI loop, but its scale makes the app appear hung and consumes a core on every launch.

### 2. Local-model cold loading explains the ambiguous-command pause

Ollama was healthy at `127.0.0.1:11434` and returned HTTP 200 with negligible transport latency. Bounded synthetic checks measured:

- 4B router: 7.98 s cold, of which 6.24 s was model loading.
- 27B drafting model: 13.76 s cold, of which 13.12 s was model loading.
- Actual bounded token evaluation was approximately 0.1 s.

Routing deliberately uses `keep_alive: "0s"`, so the 4B router unloads after use. Straight deterministic commands complete in roughly 0.8 to 2.8 seconds, while an unresolved phrase can pay the cold-model cost. This is a latency policy and fallback-presentation problem, not a broken Ollama service.

### 3. The 44 launch-time permission-denied audit rows are separate

The source-health panel asks for both extraction and embedding status for sources that lack Content permission. Each denied status check writes an audit row. Twenty-two below-content sources multiplied by two status calls explains the 44 rows. This adds noise and writes but does not explain the sustained database-read load.

## Correctness root causes by domain

### Mail

- Local Mail metadata is blocked by macOS Full Disk Access.
- The recent-email path preserves that precise cause.
- The daily command-center path converts it to generic `navigator_failed`, making remediation harder to understand.

### Calendar

- `src/local-context/work-command-runner.ts` uses a fixed current-day query and title.
- Natural-language time and importance qualifiers are accepted by the outer router but not represented in the executed Calendar payload.

### Reminders

- The list path loads all incomplete reminders rather than applying a due-date intent.
- `src/local-context/foundation-intent-router.ts:169-175` recognizes explicit reminder/todo/task language and a narrow due-today grammar, but not `Did I forget anything today?`.
- The unsupported intent enters model rescue. The model contract places unknown clarifications below the frontend's acceptance threshold, and some reminder-like rewrites can also be rejected by objective/capability guards. The result is a long wait without a useful clarification.
- There is no exact-prompt regression test for this wording.

### Local files

- Trusted roots are fixed to Desktop, Documents, and Downloads for this adapter.
- `src-tauri/src/local_files.rs` stops after 8,000 visited entries, including directories, using depth-first traversal.
- In a read-only traversal matching the app's skip rules, the limit was reached before any PDF was encountered, while a full count found 700 PDFs.
- Basic Documents listing works, so permissions are not the cause of the false zero.

### Capability status

- The diagnostic's Calendar and Reminders permission claims conflict with successful live reads in the same process.
- Permission status, source health, and actual provider execution need a shared truth contract or explicit labels explaining their different scopes.

## Recommended repair order

1. Persist or derive completed index state and skip unchanged file/FTS writes on launch.
2. Carry explicit date-range and importance qualifiers into Calendar execution.
3. Carry due-date intent into Reminders execution and add the exact natural phrasing to regression tests.
4. Make unsupported/model-fallback states visible and return an actionable clarification instead of silently preserving an old surface.
5. Replace capped depth-first file search with indexed search or a traversal strategy that cannot silently claim a complete zero.
6. Preserve precise native Mail permission errors through the command-center surface.
7. Reconcile capability diagnostics with live provider access.

## Observation boundary

This was intentionally an observation-first round. No repair was applied. In particular, the local LLM was not modified because health checks showed it was functioning correctly. Any code fix affecting startup indexing, native providers, macOS permissions, or the installed app should be planned and verified separately under the repository's protected-zone rules.
