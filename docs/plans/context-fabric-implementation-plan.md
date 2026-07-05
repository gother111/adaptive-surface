# Context Fabric Implementation Plan

Status: approved strategy, execution starting 2026-07-05
Owner: Pavlo (product) · Claude Code (planning/review) · Codex (implementation)
Source: Context Fabric strategy memo (2026-07)

## 1. Goal

Build a local-first **Context Fabric**: a layered system that knows what context
exists, where it lives, how fresh it is, what the user allowed, and how to fetch
only the necessary slice at the moment of intent. Explicitly NOT a
"vacuum everything into one vector index" design.

Target user experience for the MVP:

> "Show me my October conference pictures and documents" resolves across files,
> calendar, and browser context into a grouped, evidence-backed surface — with a
> visible "why do you know this?" answer for every result.

## 2. What already exists (build on, do not duplicate)

| Existing asset | Location | Becomes |
| --- | --- | --- |
| Trusted-roots file search/read | `src-tauri/src/local_files.rs` | Absorbed into `contextd::file_indexer` (persistent index replaces per-query scans) |
| Rust control plane (SQLite, scheduler, authorization, policy, journal) | `src-tauri/src/control_plane/` | Host for contextd services; authorization patterns reused for Permission Ledger |
| EventKit calendar/reminders/notes bridges | `src-tauri/src/providers/`, `src-tauri/src/native_helpers/eventkit_bridge.m` | Calendar source adapter (Sprint 5) |
| Foundation intent router + work-command router | `src/local-context/` | Front half of the Context Compiler; retrieval intents become a new command family |
| Ollama integration | `src-tauri/src/ollama.rs`, Settings surface | Embedding provider (Phase C) and NL query refinement |
| Surface system (Brief, Canvas, Decision, Approval, Settings) | `src/surfaces/`, `src/surface-system/` | Adds SearchWorkspace, AssetBrowser, EvidenceDrawer, OnboardingContextMap |
| Tauri capabilities | `src-tauri/capabilities/` | Enforcement layer mirroring the Permission Ledger |

## 3. Target architecture

```txt
Voice / text intent (existing voice pipeline + intent router)
      ↓
Context Compiler            src-tauri/src/contextd/context_compiler.rs
      ↓
Source Registry ── Permission Ledger ── Context Index ── Entity Graph
      ↓                                  (SQLite + FTS5, sqlite-vec later)
Source Adapters: files (Sprint 2) · calendar (Sprint 5) · browser (Sprint 4) · photos (optional)
      ↓
Surfaces: SearchWorkspace · AssetBrowser · EventCollection · EvidenceDrawer
```

New Rust module tree (inside the existing crate, alongside `control_plane`):

```txt
src-tauri/src/contextd/
  mod.rs
  source_registry.rs      # detected sources, connector recipes, health
  permission_ledger.rs    # grants, levels 0–5, revocation, audit trail
  context_index.rs        # SQLite schema, FTS5, CRUD for ContextObjects
  file_indexer.rs         # metadata-first indexing of granted roots
  metadata_spotlight.rs   # mdfind/mdls bridge (NSMetadataQuery upgrade later)
  fs_events.rs            # notify-crate watcher → incremental updates
  extractors/
    mod.rs                # extraction queue, versioning, budget control
    pdf.rs  docx.rs  pptx.rs  xlsx.rs  image.rs
  embeddings.rs           # Ollama embedding client (Phase C)
  entity_graph.rs         # people/projects/events/places edges (Sprint 5)
  context_compiler.rs     # intent → retrieval plan → ranked results
  retrieval_ranker.rs     # hybrid scorer (lexical/metadata/graph/recency)
  audit_log.rs            # every read the fabric performs, queryable
```

New frontend modules:

```txt
src/context-fabric/
  types.ts                # ContextObject, PermissionScope, RetrievalPlan
  fabric-api.ts           # typed invoke() wrappers for contextd commands
src/surfaces/onboarding/  # OnboardingContextMap, PermissionCard, context packs
src/surfaces/search/      # SearchWorkspace, AssetBrowser, EvidenceDrawer
src/components/context/   # SourceHealthPanel, IndexingProgress
```

## 4. Core data model

### 4.1 ContextObject (canonical, both languages)

Rust structs in `contextd/context_index.rs`, mirrored TS types in
`src/context-fabric/types.ts`. Fields per the strategy memo: `id`, `kind`,
`source{adapter, externalId, uri, permissionScope}`, `title`, `textPreview`,
`summary`, `time{...}`, `entities{...}`, `media{...}`,
`retrieval{lexicalTokens, embeddingIds, rankHints, confidence}`,
`privacy{sensitivity, localOnly, redactionPolicy}`,
`provenance{indexedAt, extractorVersion, evidence[]}`,
`freshness{sourceUpdatedAt, indexedAt, extractionVersion, embeddingVersion,
staleAfter, lastVerifiedAt}`.

**Provenance and freshness are non-optional.** Every retrieval result must be
able to answer "why this result?" from stored evidence, and stale embeddings
must never outrank fresh metadata (modified-date change invalidates derived
fields).

### 4.2 SQLite schema (new tables in the existing control-plane DB or a
dedicated `context.db`)

```sql
context_objects(id, kind, adapter, external_id, uri, title, text_preview,
                summary, json_payload, created_at, modified_at, event_start,
                event_end, sensitivity, local_only, indexed_at,
                extractor_version, stale_after)
context_fts     -- FTS5 virtual table over title/text_preview/summary/path tokens
sources(id, adapter, label, kind, root_uri, detected_at, health, config_json)
permission_grants(id, source_id, level, scope_json, granted_at, revoked_at,
                  granted_via)   -- levels 0–5, append-only with revocation rows
entity_nodes(id, kind, label, normalized_key)
entity_edges(src_id, dst_id, relation, evidence_json, confidence)
extraction_queue(object_id, task_kind, priority, enqueued_at, attempts, state)
audit_events(id, ts, actor, action, object_id, source_id, details_json)
```

### 4.3 Permission levels

| Level | Name | Meaning |
| ----: | --- | --- |
| 0 | Detected | Source exists; no private data read |
| 1 | Metadata | Filenames, paths, dates, types, sizes, bundle IDs |
| 2 | Preview | Thumbnails, page titles, EXIF, headings |
| 3 | Content | Full text, summaries, embeddings, OCR |
| 4 | Live Context | Active app/tab/selection while running |
| 5 | Action | Create/move/send/edit/delete with explicit confirmation |

Every contextd command checks the ledger before touching a source. Tauri
capabilities stay minimal: the webview never gets raw `fs` power; all file
access goes through contextd commands that enforce the ledger.

## 5. Technology decisions (locked for MVP)

| Decision | Choice | Rationale |
| --- | --- | --- |
| Lexical index | **SQLite FTS5** (rusqlite is already bundled) | Zero new heavy deps; Tantivy only if FTS5 proves insufficient |
| Vector store | **sqlite-vec** (Phase C, not Sprint 2) | Same DB file, no extra daemon; LanceDB fallback if scale demands |
| Embeddings | **Ollama embeddings API** (e.g. `nomic-embed-text`) | Ollama is already integrated; graceful degradation when absent |
| Spotlight bridge | **`mdfind`/`mdls` subprocess first**, NSMetadataQuery ObjC bridge later | Ships in hours not days; the .m-bridge pattern already exists when we upgrade |
| FS watching | **`notify` crate** (FSEvents backend on macOS) | Battle-tested, event-driven, no polling |
| Extraction | `pdf-extract`/`lopdf`, `zip`+XML for docx/pptx/xlssx, `kamadak-exif` for images | Pure-Rust, no system deps |
| Browser extension | Chrome MV3, `activeTab`-first, native messaging bridge | Progressive consent maps 1:1 to Chrome permission model |

## 6. Sprints and work packages

Each work package (WP) is a single Codex dispatch: scoped brief, file list,
acceptance checks. Claude reviews every diff before the next WP starts.

### Sprint 1 — Context shell: registry, ledger, onboarding (no deep AI)

- **WP1.1** `contextd` skeleton: module tree, `context.db` schema + migrations,
  `sources`/`permission_grants`/`audit_events` tables, Tauri commands
  `context_list_sources`, `context_get_readiness_map`.
  *Accept:* `cargo check` + `cargo test` green; commands invocable from devtools.
- **WP1.2** Installed-source detector: scan `/Applications` bundles, detect
  browsers/mail/calendar/cloud-drive sync folders (Level 0 only — existence,
  never content), map to connector recipes.
  *Accept:* readiness map JSON lists real detected sources on this Mac.
- **WP1.3** Permission Ledger service + grant/revoke commands with audit rows;
  security-scoped bookmark storage for user-picked folders (via existing
  dialog plugin).
  *Accept:* grant → persisted across restart; revoke → adapter refuses reads.
- **WP1.4** Onboarding UI: `OnboardingContextMap` surface with trust-model
  explainer, detected-source list, and the five **context packs**
  (Essential Local / Current Work / Event Memory / Web Work / Communication),
  each showing what is indexed, where stored, and how to revoke.
  *Accept:* `npm run typecheck` + `npm test` green; onboarding reachable from
  Settings; packs write real ledger grants.

### Sprint 2 — Local file index (metadata fast, deep later)

- **WP2.1** Metadata indexer: walk granted roots → `context_objects` rows with
  path/name/extension/UTI/dates/size tokens; absorb `local_files.rs` behaviors
  (its trusted-roots checks become ledger checks). FTS5 population.
- **WP2.2** Spotlight bridge: `mdfind`/`mdls` enrichment for granted roots
  (kMDItem dates, content types, last-opened).
- **WP2.3** FSEvents watcher: `notify`-based, event → queue → classify →
  re-index pipeline; no periodic rescans.
- **WP2.4** Extraction queue + first extractors (PDF text/title, DOCX headings,
  PPTX slide titles + notes, XLSX sheet names/headers, image EXIF).
  Budgeted background work; never blocks queries.
- **WP2.5** Hybrid search command `context_search(query, filters)` combining
  FTS + metadata filters + recency, returning ContextObjects with evidence.
  *Sprint accept:* "october" + type filters returns correct local files with
  provenance; index survives restart; changed file re-indexes within seconds.

### Sprint 3 — Context Compiler v1 (NL retrieval over files)

- **WP3.1** Intent schema: extend the foundation router with a
  `retrieve_context` command family (target kinds, qualifiers, time
  constraints, surface hints). Deterministic parse first, Ollama refinement
  behind it (same pattern as existing voice-intent refinement).
- **WP3.2** Retrieval planner: intent → ordered plan (active context → time
  window → lexical → metadata → rank); plan is a data structure, logged and
  inspectable.
- **WP3.3** `retrieval_ranker.rs`: weighted scorer per strategy memo
  (lexical + semantic + metadata + graph + active-context + usage −
  sensitivity − staleness). Semantic/graph terms are stubs until Phases C/S5.
  *STATUS 2026-07-05: absorbed by WP2.5 — `retrieval.rs` ships the full
  scorer for all channels that exist today. Semantic weight lands with
  Phase C; graph weight with Sprint 5. No separate module until then.*
- **WP3.4** SearchWorkspace + EvidenceDrawer surfaces: results grouped by kind,
  every row expandable to "Why this result?" (evidence from provenance).
  *Sprint accept:* golden-task eval file with ≥10 NL queries ("the deck from
  last week", "PDF about pricing", "screenshots from yesterday") passing
  against a fixture corpus; add to `npm run eval:golden`.

### Sprint 4 — Browser companion (separate package `adaptive-surface-browser/`)

- **WP4.1** MV3 extension scaffold: `activeTab` + `scripting` only; command
  captures title/URL/selection/DOM snapshot **on explicit invocation**.
- **WP4.2** Native messaging bridge with strict pairing (app-generated token,
  user approval in-app); extension → contextd as normalized ContextObjects.
- **WP4.3** Optional history/bookmarks connector (separate opt-in permission,
  Level 1/2 only), feeding readiness recommendations and retrieval.
  *Sprint accept:* "summarize this page" flow gets active-tab context; ledger
  shows browser grants; revoke severs the bridge.

### Sprint 5 — Event graph (calendar + optional Photos)

- **WP5.1** Calendar adapter over the existing EventKit bridge → calendar
  events as ContextObjects (Level 1/2).
- **WP5.2** `entity_graph.rs`: nodes/edges for events↔files↔people↔places;
  time-window + token co-occurrence linking with stored evidence.
- **WP5.3** Event-anchored retrieval: "October conference" → calendar event →
  graph traversal → files/photos/pages near the event; clarification only on
  genuinely split confidence (two candidate events → show both grouped).
- **WP5.4** Optional PhotoKit adapter (permission-gated, Level 1/2:
  timestamps, albums, locations; no face data without explicit consent).
  *Sprint accept:* the flagship query resolves end-to-end against seeded
  fixtures: event found, materials grouped, evidence shown.

### Sprint 6 — Surface intelligence

- **WP6.1** Surface router: resolved intent + result shape → surface choice
  (AssetBrowser for mixed media, Comparison for "compare", Brief for
  "help me decide", Catch-up for "what changed").
- **WP6.2** SourceHealthPanel + source control panel in Settings (the
  "Files: Desktop, Documents… / Photos: Disabled" view) + IndexingProgress.
- **WP6.3** Freshness enforcement pass: stale-embedding invalidation on
  modify events, lazy hydration, `last_verified_at` updates on access.

### Phase C (parallel, after Sprint 2): semantic layer

- sqlite-vec + Ollama embeddings for `context_objects` with Level 3 grants;
  embedding version tracked; absent-Ollama degradation to lexical-only.

## 7. Explicitly deferred (per strategy)

- Enterprise SaaS connectors (Slack/Notion/Jira/Linear APIs) — the
  `ContextSourceAdapter` trait must support them, but none are built now.
- Mail content indexing (Communication pack ships as "Not connected").
- Video transcription, face clustering, OCR beyond basic image metadata.
- Windows/Linux.

## 8. Guardrails (binding for all Codex dispatches)

1. Respect `AGENTS.md` protected zones: any change to Tauri capabilities,
   Info.plist, native bridges, or permission surface requires plan-first
   review by Claude before merge.
2. The webview never gains direct filesystem/network power; everything flows
   through ledger-checked contextd commands.
3. No new Level ≥3 data path without a corresponding ledger check + audit row.
4. Every WP lands with: `npm run typecheck`, `npm test`,
   `cargo check --manifest-path src-tauri/Cargo.toml` green, plus WP-specific
   tests. Rust unit tests for ledger and ranker logic are mandatory.
5. Codex runs with `sandbox_mode=workspace-write` scoped to this repo —
   never `danger-full-access` for this project.
6. One WP = one commit on the feature branch = one review cycle.

## 9. Execution model

- **Claude Code (brain):** owns this plan, writes each WP brief, reviews every
  diff, runs acceptance checks, resolves design questions, updates this doc.
- **Codex (muscles):** executes WP briefs via `codex exec` on branch
  `feature/context-fabric`, one WP at a time, workspace-write sandbox.
- **Pavlo:** approves permission-surface changes, merges to main, steers
  priorities between sprints.
