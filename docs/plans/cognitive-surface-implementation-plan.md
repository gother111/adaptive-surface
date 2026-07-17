# Cognitive Surface Implementation Plan

Status: end-to-end implementation delivered to `main` as of 2026-07-17. The
deterministic compiler, stable shell, transition runtime, current-session
Context Capsules, conservative voice behavior, accessibility contracts, and
an exhaustive live representation registry are implemented. The registry binds
the dedicated comparison matrix, typed common-scale and time-series charts, a
Calendar sequence, a grounded claim-source matrix, an exact local-write
consequence preview, an exact current-session post-resume summary, a
contract-bound capability exception dashboard, and a controlled ordinary
voice-draft editor. Changing voice partials now enter the same stable shell as a
presentation-only draft projection without mutating the authoritative session.
It also binds the deterministic Project Catch-up producer
to a grounded conclusion-first Decision Brief and an authoritative
control-plane `TaskGraph` to a privacy-minimized dependency map, but only after
the user explicitly opens dependency inspection.
The explicit Mail action-group comparison remains the first production
comparison producer. Twelve of 16 compiler representation kinds now have genuine,
fail-closed registry bindings; dependency inspection remains producer-gated
because current ordinary inbox routes do not emit its required authoritative
multi-unit graph.
Encrypted cross-launch Context Capsules are also implemented through a strict
Rust mirror, SQLite schema v3, macOS Keychain-backed authenticated encryption,
seven-day/eight-capsule retention, permission-epoch invalidation, generic
header-only discovery, and explicit privacy-safe recovery. Isolated two-launch
QA now accepts the privacy-safe cross-launch orientation, the complete frontend
and native suites pass, and a production app bundle and DMG have been built,
sealed with a local ad-hoc identity, installed with rollback, and launch-verified
against schema v3. Live native capability acceptance is blocked by the locked
desktop. Notarization, additional representation bindings and domain producers, manual
assistive-technology and internationalization acceptance, and controlled
studies remain follow-up work.

## 1. Outcome

Adaptive Surface should keep the current goal, reasoning state, evidence
relationships, and next action externally available. The system may show dense
information when density removes mental joins, but it should ask the user to
coordinate only a few semantic groups at once.

The default runtime contract is 1-1-4-1: one visible goal, one dominant
cognitive operation, two to four support groups as a policy default, and one
primary next action with no more than two immediate secondary actions. This is
an engineering heuristic, not a claim about a person's measured memory limit.

## 2. Existing implementation audit

| Existing asset | Location | Integration decision |
| --- | --- | --- |
| Typed `WorkspaceSession` and incremental workspace patches | `src/workspace/` | Keep as the live renderable state and adapt it into compiler input. |
| Stable main, context, inspector, and action zones | `src/components/workspace/WorkspaceGrid.tsx` | Promote to the stable spatial shell and add continuity, density, deltas, and action priority. |
| Objective frames with planned actions and approval flags | `src/objectives/` | Use as the authoritative goal and workflow input when available. |
| Typed capability and control-plane policy | `src/capabilities/`, `src/control-plane/` | Keep all execution authority here. Compiler actions remain presentation-only. |
| Allowlisted blueprint and component renderer | `src/surface-engine/` | Keep as the content renderer. Never compile arbitrary JSX, HTML, CSS, or geometry. |
| Presentation reconciliation and protected-interaction checks | `src/surface-system/reconciliation.ts` | Reuse to defer structural movement during typing, dictation, dragging, selection, and manual layout. |
| Workspace history and semantic recent context | `WorkspaceSession.transcriptHistory`, `recentContext` | Keep detailed history one disclosure away and surface only bounded continuity labels. |
| Reduced-motion primitives | `src/components/motion/`, `WorkspaceGrid.tsx` | Feed the preference into transition planning and use static delta emphasis when motion is reduced. |
| Typed Attio-informed visualization toolbox | `src/visualizations/`, `docs/architecture/visualization-toolbox.md` | Keep as an allowlisted representation layer. Current compiler reuse is deliberately limited to the typed common-scale grouped-bar and ordered time-series line-and-area assets. Static blueprints have no dead datum controls; bound charts use one roving Tab stop; retained temporal and network data has complete HTML equivalents; and mobile summaries replace tiny labels. The resume, capability, editor, change-inspection, announcement, and dependency-map bindings use cognitive-shell primitives, not Attio chrome or synthesized geometry. |

The repo already had most rendering and safety foundations. The missing layer
was deterministic cognitive policy plus a live bridge from objectives and
workspace state into that policy. Context was also discarded on workspace
clear or task switch rather than captured as a resumable semantic checkpoint.

The Atlas remains an external build input rather than a vendored runtime asset.
The canonical source at `/absolute/path/to/master_computer_workflow_atlas.md`
is pinned by SHA-256 and compiles into a compact catalog. The build check proves
64,800 ordered workflow IDs, 90 domains, 900 subdomains, 14 object types, and
all 94 named surfaces, with each surface assigned exactly once to one of the
eight grammars. Raw trigger, flow, and output prose is excluded from the
generated artifact and runtime hot path.

### Current implementation boundary

| Area | Proven now | Still missing or advisory |
| --- | --- | --- |
| Compiler policy | Versioned input and output, eight grammar routes, meaningful 1-1-4-1 grouping without empty-group fabrication, representation recommendation, capability-derived consequence/risk, stable anchors, retained validated relations, exact target deltas, approval metadata, SCI calculation, canonical capped stage timing, and a live transition scheduler. A bounded reasoning-state contract externalizes assumptions, labelled unresolved questions, the last completed action, and the primary action consequence. Normalized routing confidence contributes to ambiguity; low-confidence structural changes preserve the accepted shell and expose a clarification state. Required approval must bind the current primary action; fabricated rollback authority is rejected. A unique selected relation is focused presentation-only, while ambiguous relation sets remain unresolved and visible. | A registered rollback checkpoint/dispatcher and broader production semantic producers remain incomplete. |
| Live representations | An exhaustive allowlist resolves every compiler recommendation. `small_multiples` is policy-reachable only through the explicit `compare_multiple_series` need; ordinary temporal change remains `time_series`. Twelve of 16 have dedicated, fail-closed registry bindings: `resume_summary`, `decision_brief`, `aligned_table`, `common_scale_chart`, `comparison_matrix`, `time_series`, `sequence_flow`, `claim_source_matrix`, `dependency_map`, `consequence_preview`, `exception_dashboard`, and `document_editor`. The voice sample-table producer now supplies a closed V1 exact-value payload with producer-owned row and column IDs and explicit row-header semantics. Calendar sequence and local-write consequence preview consume real runtime producers; the deterministic Project Catch-up producer supplies both a grounded Decision Brief for orientation and a claim-source matrix for explicit evidence inspection. The dependency map accepts only the exact active, complete, bounded control-plane graph revision, removes raw work-unit inputs and execution metadata at the projection boundary, and appears only after explicit inspection. Current ordinary browser and native inbox routes do not yet emit that multi-unit graph, so the binding is implemented and tested but not production-reachable. Resume requires the exact retained capsule and focal surface, capability monitoring requires one complete nine-capability `load_capability_diagnostics`-shaped snapshot, and editing requires the versioned ordinary voice-draft producer without approval. The same draft becomes an exact consequence preview only after a single compiler-bound approval is immediately visible in the Action Dock. | Invalid, ambiguous, unordered, oversized, unsupported, stale, or authority-mismatched focal data keeps the existing renderer and exposes a typed privacy-safe fallback explanation. Non-focal surfaces remain intentional supporting renderers and show no fallback warning. The audited null kinds are `structured_form`, `small_multiples`, `relationship_matrix`, and `spatial_canvas`; their current producers lack the required edit authority, comparable-series contract, pairwise completeness semantics, or geometry ownership. |
| Semantic comparison and relation data | A strict `surfaceCompilerMetadata` envelope can carry criteria, alternatives, values, relations, and bounded mappings from declared context requirements to criteria or alternatives. Validated relations now survive the compiled plan, receive relation-level deltas, and support a deterministic focus only for an unambiguous semantic selection; the full declared set remains available in Inspection. An explicit Mail action-group request now produces the comparison envelope only after complete, trustworthy command-center validation. A separate control-plane projection supplies complete directed dependencies for one exact active graph revision without reusing domain props or model output. | Mail is the only production `surfaceCompilerMetadata` comparison producer, and current production comparison metadata still emits an empty relation set. Pairwise absent-versus-unknown state still requires a producer contract before `relationship_matrix` can go live. |
| Stable shell | Continuity Bar, Focus Stage, Context rail, Inspector rail, Action Dock, compiler-owned Auto density plus Focus/Standard/Dense overrides, a compact mobile density selector, density-aware immediate-action disclosure, reduced-motion flags, exact action-control binding, accepted structural snapshots, protected renderer eligibility, named landmarks, logical-direction styling, forced-colors state cues, and narrow-width control wrapping are live. Progress uses evidence-backed states or completed/planned action counts instead of structural support-group counts. Typed disclosure promotes blocked/error and stale sources, keeps source identity and status adjacent in Context, keeps provenance detail one action away in Inspection, suppresses descendant live/status semantics under ambient content, and stages lower-priority support when SCI warrants it. Surface-engine nodes enforce the same four tiers, with native one-action inspection disclosure and safety controls forced visible. A compiler action without a bound control receives an explicit review-only primary control that focuses the Stage with no external effect. Below 1100px, opening one rail closes the other. Field editing, surface focus, primary-stage scroll, independent top-level Context/Inspector scroll, five allowlisted semantic nested-scroll regions, and focal renderer selection share the accepted-plan boundary. Nested positions use accepted-session, surface, and semantic-region identity plus clamped logical x/y coordinates, including RTL-safe horizontal restoration without focus movement or animation. Registered nested regions provide direct Arrow/Page/Home/End keyboard scrolling; the Stage and open rails provide the matching vertical subset without taking keys from descendant controls or modified shortcuts. Focused comparison selection may reconcile one validated alternative while preserving the accepted structural plan and all non-alternative anchors. The Inspector exposes a bounded privacy-minimized `What changed` inventory, while the Continuity Bar is the sole compiler/Foundation polite live region and emits at most one allowlisted transition message. An exact safety approval overlay can appear or disappear immediately without moving the focal object. Approval previews never enter overflow in Focus mode. | Future nested scrollers must register stable semantic identities before claiming continuity. Selection and pin identity are protected where supplied, but resize, pin, and manual-sizing controls are not yet complete live workspace features. |
| Context Capsules | Privacy-minimized semantic capsules plus exact in-memory snapshots and current-session resume. Capture covers clear, completion, and task switching; preserves the workspace being left before a resume switch; uses the active objective as the capture-time goal authority; restores compiler-native Mail selection; and supports history, delete-one, and clear-all. The empty-workspace chooser is typed but not compiler-native because no focal surface exists; after same-launch resume, `resume_summary` wraps the exact restored focal surface. Durable projection persists only closed-vocabulary `taskIdentity` metadata and bounded semantic state, never the exact runtime snapshot. A strict Rust mirror revalidates the 32 KiB payload before AES-256-GCM encryption; SQLite schema v3 stores ciphertext while a non-synchronizing Keychain item supplies the master key. Startup lists generic headers only. Explicit recovery validates expiry, authenticated metadata, the current native permission fingerprint and consent epoch before returning one capsule, then renders an orientation brief that requires source refresh. Retention is seven days and eight capsules. Delete-one, confirmed clear-all, key deletion on empty, serialized Apple permission updates, durable consent epochs, and repository-generation rechecks close same-process stale-save/load races. | Cross-launch recovery deliberately does not restore arbitrary render props or claim source freshness. Four representation kinds remain producer-gated. Multi-process UI use is unsupported; another already-running process may retain its in-memory Apple read gate until restart, while durable capsule save/load still fails closed against the shared consent authority. Logical deletion and key destruction are not a forensic-erasure guarantee for APFS snapshots or backups. |
| Validation | Deterministic contract and focused renderer/store tests exist. Automated contracts cover logical-direction selectors, named regions, direct top-level and nested keyboard scrolling, the single transition-gated workspace announcer, ambient descendant announcement suppression, privacy-safe bounded change inspection, authoritative-session delta and focus-safe selection boundaries, five semantic nested-scroll identities and restoration, dependency projection/validation/rendering, forced-colors state selectors, reduced motion, focusable dense tables, narrow-width overflow, review-only focus transfer, strict transition targets and timing, confidence-aware structural preservation, false rollback rejection, primary-action approval binding, shell and node disclosure, semantic clustering, SCI derivation, aligned-table identity and fail-closed behavior, temporal-chart producer IDs, focal-only fallback disclosure, static and roving-focus visualization accessibility, strict resume/capability/editor/Decision-Brief selection, durable-projection and dormant-recovery validation, stale-generation rejection, exact approval authority, presentation acknowledgement, and V1/V2 bounded study-protocol lifecycles. | Localized RTL-language content, screen-reader traversal and real announcement-order acceptance, forced-colors runtime acceptance, true browser 200%/400% zoom, the four audited null bindings, and controlled user studies remain pending. Native capability behavior is unproven because its tests mock `loadCapabilityDiagnostics`. |

The ordinary table route is evidence-bound end to end. A display request creates
the typed sample table, and a later inspect/review/open reference reuses the
objective bound to that exact live surface only after its aligned-table metadata
validates. The store then records available surface context and removes the
inapplicable file-read action. Missing, removed, malformed, or differently bound
table evidence keeps file context unresolved and preserves the compiler's
ambiguity hold.

## 3. Work packages and status

### CS-1: Versioned compiler contracts and policies, implemented; runtime consumption partial

- Define the eight cognitive grammars, four disclosure tiers, representation
  needs, density modes, stable anchors, source bindings, deltas, transition
  stages, approvals, rollback metadata, and Surface Complexity Index.
- Keep every input and output JSON-safe and versioned.
- Enforce 1-1-4-1 as a default grouping policy rather than a visible-object cap.
- Make compiler actions presentation-only and validate every compiled plan.

Acceptance: deterministic grammar and representation routing, bounded immediate
actions, inspectable complexity factors, source identity, stable semantic IDs,
and no executable authority in compiler output.

Runtime note: the workspace now resolves real changes to `idle`, `deferred`,
`in_place`, `structural`, or `static`, preserves an accepted structural snapshot
and renderer eligibility during protected interaction, permits exact safety
approval overlays without moving the focal object, and gives live reduced
motion final authority. Initial
and unchanged plans emit no stages. Stages now carry operation-specific target
IDs; preserved-object movement is emitted only for a proven semantic-zone
change. Stage timing is not independently orchestrated. Rollback stays
unavailable until a registered checkpoint contract exists, and only the
explicitly implemented SCI adaptations may alter disclosure.

### CS-2: Live workspace adapter and first production comparison producer, implemented

- Adapt the active objective when present.
- Infer a conservative fallback workflow from the current surface kind and
  workspace mode when an objective has not formed yet.
- Read an optional, strictly versioned `surfaceCompilerMetadata` envelope.
  Validate each envelope atomically against bounded allowlists and fail that
  source closed when any field is invalid; never copy arbitrary surface props
  or source content. An invalid surface cannot discard unrelated valid metadata
  from another surface. The envelope can also carry an independently versioned,
  closed `alignedTable` payload with stable row and column IDs, exactly one
  row-header column, and bounded primitive cells.
- Bind declared context requirements to stable semantic objects.
- Permit a bounded metadata mapping from an existing context-requirement ID to
  exact criterion or alternative IDs; never invent provenance from copy.
- Derive objective familiarity only from distinct same-kind objectives already
  completed before the active objective began. Incomplete or later work cannot
  densify the current task. Novel moderate-complexity work defaults to Focus;
  three prior completions may select Dense only at low complexity. This remains
  a content-free presentation heuristic, not a claim about expertise or
  working-memory capacity. An explicit density preference always remains
  authoritative.

Acceptance: existing email, calendar, research, table, chart, file, approval,
and composition surfaces receive a coherent grammar without changing their
domain contracts. Comparison alternatives, criteria, and relations can opt in
through the metadata envelope. The compiler recommends an allowlisted
representation; it does not fabricate visualization data or geometry.

The adapter now derives SCI inputs from typed state rather than support-count
proxies: simultaneous comparisons are criteria multiplied by the additional
alternatives; hidden dependencies are explicit hidden relations; cross-panel
travel is the ratio of measurable cross-zone semantic joins; ambiguity is the
maximum of unknown-objective and unresolved-required-context ratios; and layout
change is the mean of focal change, entity-set Jaccard distance, and preserved
entity zone changes. The cross-panel factor is semantic, not a pixel-distance
or cognitive-load measurement.

Current boundary: a narrow explicit request to compare Mail action groups now
creates the typed, read-only `compare_mail_action_groups` objective with no
planned executable actions. The deterministic command-center producer emits
semantic metadata only when it can prove complete exact-day coverage across all
configured accounts and Inbox, Junk, and Trash; two to six complete one-thread
action groups; exact unique ownership of every discovered message ID; stable
identity; app-owned safe copy; and available evidence owned by each thread. The
adapter requires an exact bijection between objective context requirements and
metadata source bindings, otherwise it fails closed.

Attention rank is the sole weighted criterion. Priority, recency, counts, and
mailbox are informational. Opaque semantic IDs keep column order and selection
stable while dashboard-scoped spoken aliases keep repeated categories visibly
distinct and rank and recommendation deltas update in place. The comparison
context states how many primary groups are included and how many additional
actionable candidates remain in the full evidence view outside the top-six
matrix. Column headers are native single-choice controls. The visible primary
inspection control carries the selected candidate, or the recommended starting
point when none is selected, into the full read-only Mail evidence view without
adding a capability, approval, mailbox action, or local correction-storage
access. The inspection variant suppresses assessment-correction controls while
the ordinary detailed Mail dashboard keeps its existing local correction path.
Changing the matrix selection while inspection is open synchronizes the new
spoken alias and its domain thread as one keyed update; subsequent manual thread
inspection remains available.
The compiler metadata excludes
subjects, senders, excerpts, account IDs, thread IDs, and evidence IDs. Ordinary
Mail triage remains the compact command center and never receives comparison
metadata. This remains the only production `surfaceCompilerMetadata` comparison
producer. Capability diagnostics and ordinary voice drafts use separate strict
domain contracts rather than comparison metadata.

Generic decision requests that cite Mail as evidence are now kept out of the
Mail-triage route. The canonical launch-plan phrase forms a `compare_options`
objective, but it still has no production plan-value producer or cell-level
source contract. Until those owners exist, the runtime must not synthesize the
research example's costs, dates, risks, recommendation, or Sarah's position.

### CS-3: Stable cognitive shell, implemented with partial runtime coverage

- Keep the Continuity Bar, Focus Stage, leading Context rail, trailing
  Inspector rail, and Action Dock spatially stable.
- Show goal, dominant operation, workflow step, unresolved count, latest delta,
  morph explanation, and primary next action.
- Derive progress from objective and control-plane evidence such as waiting,
  blocked, approval required, agent work, or exact completed/planned counts.
  Do not use structural UI counts as progress.
- Keep source identity and availability in Context while reserving the bounded
  provenance summary for Inspection.
- Put the complete bounded delta inventory in Inspector under `What changed`.
  Expose only app-owned semantic labels, change kinds, significance, and
  compiler-owned reasons; never render raw old/new values, internal paths, or
  opaque identifiers as explanatory copy.
- Use the Continuity Bar as the sole compiler/Foundation polite live region.
  Emit at most one bounded allowlisted message for a visible accepted
  transition, deduplicate repeated clauses inside that message, and keep
  detailed domain activity out of this channel. Distinct events retain internal
  identity and may deliberately reannounce the same generic safe copy.
- Show a bounded semantic echo with `Understood`, `Using`, and `Assumption`
  fields instead of appending an assistant transcript. When exactly one stable
  semantic object is selected, show its label and referent ID separately from
  the primary action referent.
- Render compiler-owned assumptions, labelled unresolved questions, the last
  completed action, and the primary action consequence without reading
  arbitrary surface props.
- Preserve surface insertion order and semantic IDs across updates.
- Show at most one primary and two immediate secondary action surfaces; retain
  remaining interactions behind an explicit disclosure.
- When a compiler primary has no visible control, render one visually dominant
  review-only control that focuses the current Stage with `preventScroll` and
  states that no external action will run. Do not convert presentation metadata
  into executable authority.
- Provide Focus, Standard, and Dense controls, with explicit choice overriding
  automatic density policy, plus an Auto control that returns authority to the
  compiler.
- Use density to disclose one immediate action in Focus, one secondary action
  in Standard, and up to two secondary actions in Dense. Keep every remaining
  action reachable behind a stable disclosure.
- On narrow layouts, expose only one supporting rail at a time without changing
  the leading Context and trailing Inspector semantics.
- Keep reduced-motion behavior static and understandable.
- While typing, dictating, dragging, or interacting with a focused surface, keep the last accepted compiler plan,
  automatic density, zone assignment, action layout, and focal representation
  stable. The same protection applies while a workspace form field is focused
  for editing. Checkpoint primary-stage scroll by stable session and surface
  identity, top-level Context/Inspector scroll independently by accepted
  session and cognitive scope, and the five registered nested regions by
  accepted session, surface, and semantic region. Store nested positions as
  clamped logical x/y coordinates and restore them directly without focus
  movement, animation, or physical-direction assumptions. Retry after a hidden
  disclosure becomes measurable, and cap only nested entries at 128 in
  recency order without pruning primary-stage or rail state. Continue to accept
  content, delta, and semantic-echo updates, then
  adopt the latest plan once the protected interaction ends. An exact
  safety-critical approval companion may be added or removed immediately, but
  it must not replace or move the focal object.

Acceptance: controls do not silently reorder, hidden action surfaces remain
reachable, deltas are announced, and voice/text input has a stable Action Dock
referent. Compiler-selected priority changes visual emphasis without moving the
learned DOM order of controls.

Current boundary: `comparison_matrix` has a dedicated live focal renderer;
`common_scale_chart` and `time_series` reuse typed chart renderers;
`sequence_flow` consumes ordered, validated Calendar-day events;
`decision_brief` and `claim_source_matrix` consume two views of the same
grounded deterministic Project Catch-up contract, with the former selected for
orientation and the latter retained for explicit evidence inspection; and
`consequence_preview` consumes only current, closed-schema local
Reminder, Calendar, and Notes approval previews without adding an execution
control. `resume_summary` accepts only the exact retained current-session capsule
that matches the restored focal surface and compiler goal. `exception_dashboard`
accepts only a complete, current, nine-capability `load_capability_diagnostics`
envelope and adds no provider action. `document_editor` accepts only the
versioned, non-approval ordinary voice-draft surface, keeps stable field IDs, and
uses content revisions so stale local-generation chunks cannot overwrite manual
edits. An exact single pending draft approval switches the companion to
`consequence_preview`, keeps the draft focal, and remains immediately visible
even in Focus density. The exhaustive registry routes every unsupported recommendation to the
  existing surface-kind renderer. The validated sample-table producer now binds
  `aligned_table`. `dependency_map` binds only to the sanitized, complete,
  acyclic `TaskGraph` projection for the exact active session, objective, graph,
  and revision after the user chooses `Inspect workflow dependencies`; merely
  receiving a graph never morphs the ordinary workflow summary. Current ordinary
  browser and native inbox routes do not yet emit this required graph, so that
  inspection remains producer-gated. Producer audits
  keep `structured_form`, `small_multiples`, `relationship_matrix`, and
  `spatial_canvas` null until their semantic identity, bounded data,
  validation/edit authority, comparable-series semantics, pairwise
  absent-versus-unknown state, or geometry ownership contracts are sufficient.
  The compiler nevertheless has an explicit `compare_multiple_series` route to
  `small_multiples`; it is never inferred from entity count or generic temporal
  data, and the registry continues to fail closed without a comparable-series
  producer.
  Validated generic relations are retained in the compiled plan and the SCI
  focus adaptation is consumed, but that does not substitute for a genuine
  pairwise producer.
The shell freezes its
accepted plan during command entry, field editing, focused-surface interaction,
dictation, and pointer dragging, including focal renderer selection, and restores
primary-stage plus top-level Context/Inspector scroll. The aligned table,
comparison matrix, claim-source matrix, sequence flow, and dependency map also
restore their registered nested scroll regions through the same accepted-plan
boundary. Hidden regions retry restoration when they become measurable; nested
entries are recency-capped at 128 while top-level scroll remains intact. Future
nested regions must register stable semantic identities.
Complete live resize, pin, and manual-sizing controls remain outside the shared
workspace path.

### CS-4: Context Capsules, complete for current-session exact resume and cross-launch orientation

- Capture goal, compiler-derived operation, workflow identity, focal object,
  surface IDs, selected object IDs,
  scope, filters, assumptions, unresolved questions, source references, last
  completed action, next intended action, pending approvals, and reversible
  history references.
- Serialize only allowlisted semantic metadata. Exclude raw transcripts,
  arbitrary recent context, component props, bodies, recipients, paths, and
  excerpts.
- Keep an exact renderable snapshot in memory so resumption does not rebuild
  invalid empty component props.
- Project the separate semantic capsule through the durable V1 bounds before
  retention: keep the primary, focused, selected, and meaningful support state;
  cap collections at eight; truncate visible labels by Unicode scalar; compact
  to 32 KiB; and validate the final result. Do not reduce the exact same-launch
  runtime snapshot.
- Keep the persistence client diagnostic-free. Availability is header-only;
  exactly one chosen capsule is validated before privacy-safe reconstruction;
  stale requests are aborted; decrypted capsules and reconstruction results are
  not retained in coordinator state.
- Capture the current workspace before clearing, completing an objective, or
  switching to another retained context. Keep the destination snapshot retained
  so the user can move among current-session reasoning states without losing
  the state being left.
- Before resume, expose retained contexts through the typed empty-workspace
  chooser. It is intentionally outside the compiler because there is no active
  focal surface to compile.
- After resume, bind the exact capsule and restored focal surface to the
  compiler-native three-part `You were / Since then / Next` brief while keeping
  the restored work visible beneath it.
- When an active objective exists, capture its `userGoal` as the capsule and
  compiler goal authority instead of a generic workspace fallback.
- Preserve validated compiler-native selected alternative and criterion IDs,
  including the selected Mail comparison column.
- Replace retained referents and work objects on restore rather than merging
  them with the task being left. Remove consumed approvals from every retained
  snapshot. Never capture or restore the ephemeral presentation acknowledgement
  required for execution.
- Make retained contexts reachable from workspace history and provide explicit
  discard-one and discard-all controls. Auto density clears the explicit
  presentation preference without altering the capsule.
- Persist the bounded durable projection only in the native app. Revalidate it
  in Rust, encrypt with Keychain-backed authenticated encryption, expire after
  seven days, cap retention at eight, and bind access to the current native
  permission fingerprint and durable consent epoch.
- On access revocation, remove affected active surfaces, recent context, work
  objects, objective references and slots, patches, routed actions, and command
  memory before clearing the capsule cache. Preserve unrelated state. Serialize
  frontend Apple gate writes and advance the native consent epoch for every new
  disable intent so a late disable cannot be undone by an earlier enable.

Acceptance: clear, completion, task switch, and navigation capture a parser-valid
bounded semantic capsule while retaining the complete in-memory workspace.
Same-launch resume restores the exact in-memory surface and fails closed when
the snapshot, focal identity, goal authority, or source access cannot be
validated. Cross-launch recovery exposes a generic header until explicit load,
then restores only a fixed-vocabulary task orientation with an explicit source
refresh requirement. Durable delete-one and confirmed clear-all remain absent
after restart. The encrypted payload must contain no private test sentinel in
SQLite, and an old capsule must fail after an Apple-access disable epoch.

### CS-5: Automated, isolated native, installed-app, and CI validation complete

- Contract tests for all eight grammars and the representation matrix.
- Structural complexity, density override, stable identity, delta, transition,
  approval, and reduced-motion tests.
- Capsule JSON round-trip, privacy redaction, resume brief, store capture, exact
  session resume, and missing-snapshot tests.
- Shell tests for goal, operation, delta, unresolved count, density, history,
  primary action, and Action Dock semantics.
- Change-inspection and announcement tests for bounded disclosure, redaction,
  accepted-session authority, one-message coalescing, category-level updates,
  repeated-copy event identity, within-message clause deduplication, and
  null-message transition clearing.
- Top-level and nested-scroll tests for direct keyboard access, logical
  coordinate restoration, RTL conversion, semantic region identity, modifier
  and descendant-control guards, and closed/inert rail behavior.
- Dependency-map tests for deterministic topology, strict graph/revision
  binding, explicit inspection, and fail-closed rendering.
- Durable-capsule projection, diagnostic-free persistence-client, dormant
  recovery-coordinator, ambient-announcement, focus-safe selection, and
  cognitive-study protocol/lifecycle tests.
- Run the existing surface-system, layout, stability, and motion regressions.

Acceptance commands are `npm run typecheck`, the targeted Vitest set, the full
`npm test` suite, the deterministic golden evaluation, `git diff --check`, Rust
checks/tests, deterministic Atlas verification, rendered browser acceptance at
desktop and narrow mobile widths, isolated two-launch native recovery QA, and
production-bundle validation. Installed-app launch and migration evidence is
accepted separately from source-level checks; live native provider and
permission evidence remains a separate gate.

The current automated suite proves compiler contracts, the shell,
current-session capsules, durable frontend recovery boundaries, twelve
fail-closed representation bindings, the
comparison renderer, the strict capability and ordinary voice-draft contracts,
stale-generation rejection, privacy-safe change disclosure, ambient descendant
announcement suppression, the single workspace announcement path, direct
top-level and five semantic nested-scroll keyboard regions, focus-safe
comparison selection, bounded study lifecycle readiness, explicit authoritative
dependency inspection, logical-direction source contracts, forced-colors
selectors, and narrow-layout overflow behavior. Capability tests mock
`loadCapabilityDiagnostics` and do not prove native providers or permissions.
The suite does not prove the four audited null bindings, localized RTL content, screen-reader
traversal, forced-colors runtime behavior, or real 200%/400% zoom.

### CS-6: Cross-launch persistence, accepted in isolated two-launch QA

The protected implementation is recorded in
`docs/plans/context-capsule-cross-launch-persistence.md`. It uses a closed V1
TypeScript/Rust contract, bounded privacy-minimized headers, safe error kinds,
five versioned Tauri commands, a 32 KiB projection, generic startup discovery,
explicit single-capsule load, SQLite schema v3, AES-256-GCM authenticated
encryption, domain-separated HKDF keys, a non-synchronizing macOS Keychain
master key, eight-capsule/seven-day retention, and durable permission-epoch
invalidation. Rejected transports collapse to `unavailable` without exposing
native diagnostics.

The durable record is a continuity index, not a renderable copy or source
cache. It never reconstructs arbitrary props and never labels stored context as
fresh. Recovery produces a closed-vocabulary orientation and requires explicit
source refresh. Delete-one and clear-all are logically and cryptographically
enforced for the installation, but are not claims of forensic erasure from
filesystem snapshots or backups. The implementation assumes one normal GUI
process; deliberately launching multiple app instances is unsupported.

The isolated QA identity completed a save, quit, relaunch, generic header-only
discovery, and explicit-load sequence. SQLite schema v3 passed `quick_check`,
encrypted rows contained no tested synthetic plaintext sentinel, and the
Keychain item was verified without exposing its value. Explicit recovery showed
only the prior operation, unverified freshness, the next refresh step, and a
closed-live-details notice. The evidence and remaining boundaries are recorded
in `docs/qa/context-capsule-cross-launch-2026-07-17.md`.

### CS-7: Empirical optimization, protocol instrumentation complete; live-study follow-up

`src/cognitive-metrics/` now supplies a version-three, content-free,
constant-size, in-memory recorder with an injected monotonic clock. It can
represent surface orientation, first action and correctness, first correct
action, completion, errors and reversals, backtracking, source inspection
duration, resumption duration, an explicitly recorded app/window-switch count
including zero, moved-control distance, delayed rationale recall,
confidence-versus-correctness calibration, and self-reported effort on a fixed
1–9 scale. It is deliberately not wired to telemetry, persistence, or automatic
observation. A disabled-by-default controller requires a closed typed trial
descriptor, explicit start and termination, and a closed completeness result
for valid completion, missing markers, open intervals, abortion, timeout, and
invalidation. Valid completion requires explicit observation of zero-valued
incident, source-inspection, app-switch, and moved-control families, consistent
first-action/first-correct timing, first-action correctness, delayed recall,
confidence/correctness, and effort. Resumption trials additionally require a
positive-duration resumption interval; non-resumption trials cannot record one.
The only workspace seam is an optional injected controller used by
controlled development or tests; compiler revisions mark surface visibility
idempotently without resetting an active trial, and the normal `AppShell` does
not activate it.

The trial descriptor keeps the 14-value Atlas research stratum separate from
the compiler's 11 normalized routing types. A content-free protocol audit
requires every Atlas type, compiler type, and grammar in both the Adaptive
Surface and ordinary multi-application conditions. It also checks bounded,
unique, contiguous order plus planned familiarity, interruption, viewport,
direction, motion, distinct mutually exclusive assistive-technology modes,
pressure, and cohort coverage independently for each condition. The synthetic
dry run exercises valid completion, missing markers, open intervals, invalid
markers, abortion, timeout, and invalidation and returns aggregate readiness
only. It contains no task content or participant data and is not product
evidence.

The checked-in V1 scenario roster now binds one proven surface representative
to each of the 14 Atlas object types. The build-time classifier proves object
type from each complete 12-record lifecycle signature and exact surface
sequence, never from the surface name alone. The checksum-pinned roster then
validates the representative workflow ID, surface, source-derived object type,
compiler object type, and catalog-derived grammar. Its 14 entries cover all 11
compiler routing types and all eight grammars without retaining task text,
workflow titles, reviewer identity, participant data, or raw Atlas prose.

The protocol builder emits 28 matched, content-free cells, one scenario in
each condition. The audit rejects missing or duplicate scenarios, routing
drift, pairwise experimental/accessibility/cohort drift, hostile object shapes,
and source-checksum drift. It reports `counterbalancing: "not_assessable"`:
reversing the ordinary-condition order does not define a study arm or period
and therefore cannot prove counterbalancing. This closes reproducible scenario
and structural coverage only. It does not prove human review, consent,
governance, task readiness, participant outcomes, or product advantage.

The separate V2 protocol makes sequence design explicit. It produces 112
closed structural cells: 14 scenarios in two periods across four crossover
arms, with each scenario appearing once per period, once in each product
condition, and once with each opaque A/B material label. Condition-by-period
and material-by-period balance are mechanically complete. Novice/expert
participant experience remains separate from task familiarity, and the planned
assistive-technology vocabulary includes combined screen-reader-plus-keyboard
and magnification-plus-forced-colors strata. The audit deliberately reports
scenario serial-order balance and non-condition factor pairwise balance as
`not_assessable`; it does not prove A/B task equivalence, random assignment,
human review, governance, study execution, assistive-technology acceptance, or
participant outcomes.

Compare the surface against the ordinary multi-application workflow using
content-free measurements:
orientation time, time to first correct action, completion time, errors and
reversals, backtracking, app switches, resumption time, source verification
time, self-reported effort, and moved-control distance.

Include novice and expert users, display-size variation, RTL, low vision,
screen readers, reduced motion, older adults, attention-related accessibility
needs, and both high- and low-pressure tasks. These studies tune compiler
policies; they do not label the Surface Complexity Index as measured cognitive
load or infer a person's working-memory capacity. Study wiring, consent,
retention, export, automatic observation, and real participant collection remain
future work. See `src/cognitive-metrics/README.md` for the marker and privacy
contract.

### CS-8: Voice referents, conservative path implemented; richer binding follow-up

- Changing partial speech projects one stable draft surface through the normal
  cognitive shell. The projection updates in place, keeps existing work focal,
  and performs no recognition, persistence, source read, store mutation, or
  action dispatch of its own. The transcript remains an Inspection concern.
- `Approve it` resolves only through the existing single pending approval and
  retains the exact consequence-preview gate. Execution fails closed unless the
  command payload, semantic referent, visible preview, preview revision, and
  pending request all still match, and the exact bound preview has mounted in
  the accepted immediate Action Dock for the current session and generation.
- A bare `Continue` focuses the current primary surface instead of creating a
  new action surface. The user's utterance remains a normal history checkpoint;
  the app does not append a separate assistant transcript entry.
- A bare `Do that` creates one typed, non-mutating clarification surface when a
  safe referent cannot be established.
- In the validated focal Mail comparison only, `Select the second option`, an
  exact unique visible label, and closed corrections such as `Actually, the
  first one` replace one semantic selection without creating a planned action,
  approval, capability, or external effect. `Select that option` creates one
  bounded question. A bare ordinal answer is consumed only while the exact V1
  clarification envelope still matches the objective, surface, and ordered two
  to six candidate IDs. Execution language and unrelated workspace commands
  stay on their existing routes.
- An ordinary voice-created email draft uses a closed, versioned producer
  contract and a controlled `document_editor`. Manual To, Subject, and Body edits
  retain the same surface and field IDs, increment a content revision, and make
  older local-generation chunks ineligible to update the draft. `Send it`
  preserves that ordinary draft as the authoritative focal surface and adds one
  exact approval companion. A later draft edit invalidates the companion,
  approval state, and presentation acknowledgement. The synthetic Project
  Catch-up reply remains on its separate strict typed contract.

Arbitrary cross-domain deictic selection and all deictic execution remain
intentionally unavailable until compiler
referent IDs bind to a typed capability, current selection, and exact preview
revision. This is a safety boundary, not an unfinished direct-execution path.

## 4. Safety and authority invariants

- Compiler output cannot directly invoke OS, network, connector, filesystem,
  shell, AppleScript, or native actions.
- A consequential action must bind to an existing typed capability and pass the
  control-plane policy and exact-plan approval checks.
- Approval execution also requires exactly one strict visible binding and an
  ephemeral post-mount acknowledgement for the exact immediate Action Dock
  preview. Hidden, stale, malformed, ambiguous, or restored acknowledgements
  fail closed.
- Domain state remains with existing owners. Presentation patches cannot
  overwrite focused, selected, edited, dragged, pinned, or manually sized state.
- Context Capsules never broaden permission or restore source access that has
  been revoked.
- Raw Workflow Atlas content remains an external build-time design corpus, not
  runtime prompt content. The generated compact catalog excludes raw trigger,
  flow, and output prose.

## 5. Rollback

The implementation is additive, but it now includes a protected native
persistence path and SQLite schema v3. Roll back in this order, using a backup
of the current application data before changing a real installation:

1. Remove the explicit Mail comparison intent/objective, semantic producer,
   context block, selection and inspection bindings, and Mail integration tests;
   ordinary command-center triage remains the fallback.
2. Remove the strict resume-summary, capability-exception, and ordinary
   voice-draft editor bindings, their producer envelopes, field-revision guard,
   and focused tests; their existing surface-kind renderers remain the fallback.
3. Remove the sanitized workflow-dependency projection, explicit inspection
   state, registry binding, layered renderer, and focused tests; the ordinary
   workflow summary remains the fallback and no control-plane execution path is
   changed.
4. Remove the `What changed` disclosure runtime and the transition-gated
   announcement runtime; fall back to the existing visible Continuity summary.
   Remove registered nested-scroll bindings to return to the prior primary-stage
   and top-level rail continuity behavior.
5. Remove `WorkspaceSemanticEcho`, `ContextCapsuleResumeCard`, and compiler
   layout/action props from `WorkspaceGrid` and `WorkspaceStage`.
6. Remove the Context Capsule capture, objective-goal capture authority,
   revocation sanitization, and resume fields
   from `useSurfaceStore` and delete `src/context-capsules/`.
7. Remove the workspace adapter, familiarity helper, metadata reader, compiler
   policy/contracts, and tests under `src/surface-compiler/`.
8. Remove the conservative voice-router referent branches and cognitive metrics
   module if those capabilities are also being reverted.
9. Remove the five durable-capsule Tauri commands, Rust contract, encrypted
   repository, Keychain lifecycle, startup discovery, and frontend persistence
   coordinator together. Do not downgrade a real schema v3 database in place;
   restore the pre-change backup or leave the newer database unused.
10. Restore the archived pre-change app from
    `artifacts/release-backups/20260717-130754/Adaptive Surface.previous-installed-20260717-131744.app`
    if the installed release must be rolled back. A second pre-change app copy
    and both SQLite backups are retained in the same backup directory. Discard
    the generated app and DMG only if packaging itself must also be rolled back.

Rollback must be applied surgically rather than resetting the shared dirty
worktree. The durable-capsule database and Keychain record form one security
boundary and must not be partially reverted. No new native permission was
required for the capsule implementation. The production package was installed
and launch-accepted against the real application data directory, but it is not
Developer-ID signed or notarized and production-identity cross-launch recovery
has not been claimed.

## 6. Verification checkpoint

The following results are the release-candidate checkpoint from the 2026-07-17
implementation run. They confirm the tested slices, encrypted persistence in an
isolated two-launch QA identity, successful production packaging, safe local
installation, exact installed-binary identity, launch, and schema-v3 migration.
They do not prove production-identity cross-launch recovery, the remaining
domain producers, full manual accessibility, protected live provider
acceptance, notarization, or study outcomes.

- `npm run typecheck`: passed.
- Focused Mail producer, context, selection, read-only inspection, compiler
  renderer, and dashboard-contract tests: 5 files and 30 tests passed.
- Focused disclosure, SCI, transition-authority, Decision Brief, resume,
  capability-risk, Action Dock, and launch-routing verification: 11 files and
  241 tests passed. A later live-route regression set passed 3 files and 16
  tests after the browser-found Decision Brief adapter fix.
- Focused integration Atlas, scenario-roster, protocol, metrics, and direct-scroll
  verification: 7 files and 85 tests passed.
- Final catalog/protocol hardening verification: 3 files and 24 tests passed.
- Final reasoning, provenance, representation, voice-partial, visualization,
  progress, and compiler integration verification: 10 files and 119 tests
  passed.
- Final `npm run verify:release`: passed, including privacy review of 502 files
  and 39 reviewed screenshots, required vendor and MediaPipe asset checks,
  typecheck, browser build, production web build, and the complete test suite.
- Final post-documentation `npm run privacy:verify-release`: passed for 504
  files and the same 39 reviewed screenshots.
- CI portability follow-up: the daily-Mail fixture was bound to its requested
  local-day window and its negative cases now assert their intended invariant.
  The focused suite passed 11/11 under UTC, Stockholm, Honolulu, and Kiritimati;
  the full `TZ=UTC npm run verify:release` corridor then passed 156 files and
  1,500 tests plus all other release checks.
- Full `npm test`: 156 files and 1,500 tests passed.
- `npm run eval:golden`: 58 of 58 tasks passed, including approval safety,
  surface persistence, supporting-surface selection, and context refresh.
- `npm run atlas:check -- --source /absolute/path/to/master_computer_workflow_atlas.md`:
  64,800 workflows and all 94 surfaces across eight grammars passed against the
  pinned compact catalog. The exported text validator rehashes direct inputs,
  the validated runtime graph and closed vocabularies are frozen, and invalid
  dynamic object-type lookup fails to `null`.
- `git diff --check`: passed.
- Native Rust verification: `cargo check --locked` passed; the library and
  integration suites passed 260 tests with 3 ignored and no failures. A
  formatting check was not available because the existing Rust toolchain does
  not include `cargo-fmt`.
- Isolated native cross-launch QA: passed the save, quit, relaunch, generic
  header-only discovery, explicit-load, schema-v3 `quick_check`, Keychain-item
  presence, and no-tested-plaintext-sentinel checks. Recovery rendered only a
  fixed-vocabulary orientation and required source refresh. See
  `docs/qa/context-capsule-cross-launch-2026-07-17.md`.
- Production packaging: `npm run tauri:build` produced the macOS app bundle and
  DMG. With no Apple signing identity present, `npm run dmg` sealed both
  executables and the bundle using a local ad-hoc identity. Strict deep code-sign
  verification, DMG checksum verification, mounted-DMG code-sign verification,
  and candidate/mounted executable-hash equality passed. This is not Developer
  ID distribution, Gatekeeper, or notarization acceptance.
- Installed application: the candidate was copied to a unique staging path,
  signature- and hash-verified, and atomically swapped into `/Applications`
  while retaining the prior bundle. The installed executable SHA-256 matched
  the candidate, the exact installed executable launched, the production
  control-plane store reported schema version 3, and both production SQLite
  stores returned `PRAGMA quick_check = ok`.
- In-app browser acceptance: passed on the deterministic cognitive-shell route
  at 1440 × 900 and 320 × 800 with no document or workspace horizontal
  overflow. Both rails remained reachable at desktop size; at narrow width,
  opening Inspector closed Context while the goal, semantic echo, and action
  input remained reachable. RTL geometry put Context at inline-start and
  Inspector at inline-end at both widths. Reflow-equivalent 720 × 450 and
  360 × 225 viewports retained one-dimensional scrolling and the Action Dock.
  The review-only primary control transferred focus without panning the surface.
  Rail controls remained 44 × 44, and the primary scroll region accepted focus.
  Reduced-motion preference resolved the unchanged plan to `idle` without
  structural travel. In the ordinary voice-draft route, Body, To, and Subject
  each retained `activeElement` and caret while content revisions advanced from
  1 through 6. Clearing and resuming that real voice draft rendered `Context
  restored` plus the editable restored focal surface, after aligning capsule
  capture with the active objective's authoritative goal. `Send it` then exposed
  one exact primary `consequence_preview` in the immediate Action Dock. A later
  `make it warmer` edit removed that approval companion, approval-required state,
  stale approval copy, and checklist, and restored the compiled editor. No
  heuristic `Draft sources` appeared, and the final browser console error log
  was empty.
- Current-route recheck: the built-in browser rendered the grounded,
  conclusion-first Decision Brief at the default desktop viewport and 390 ×
  844 RTL. The evidence matrix no longer displaced the orienting brief; it
  remains available only for an explicit investigate plan. Narrow Context and
  Inspector remained mutually closed/open, measured document horizontal
  overflow was zero, reduced motion was active, and the console error log was
  empty.
- Current focal-fallback and visualization recheck: the 1280 × 720 cognitive
  shell rendered Context, Stage, Inspector, and Action Dock with one main
  landmark, no supporting-surface fallback warning, no page overflow, and no
  console errors. At 390 × 844 RTL, Context and Inspector remained mutually
  exclusive and opening Inspector closed Context. The 375 × 812 toolbox
  rendered ten readable mobile summaries, three complete data tables with 24
  retained rows, zero static chart buttons or gallery Tab stops, one main
  landmark, no page overflow, and no console errors.
- Aligned-table route recheck: the built-in browser rendered the allowlisted
  semantic table through the normal voice route at 1280 × 720 and 320 × 800;
  earlier worktree acceptance also covered 375 × 812 and 414 × 896. Native
  headers, producer-owned row/column/cell IDs, a focusable scroll region,
  sticky headers, intentional inner table scrolling at 320px, a fully visible
  final row, a separate Action Dock, the compact mobile density selector, and
  zero page overflow were observed. At 320 × 800, Dense mode and the exact
  3.5px logical horizontal scroll position survived a table → email → explicit
  table-return unmount/remount using the same semantic scroll identity. The
  evidence-bound return was accepted without an ambiguity hold or a fabricated
  file-read action. The 390 × 844 RTL shell retained computed
  RTL direction and mutually exclusive rails. Reduced motion was active and
  the final console error log was empty. In the current run, focusing the
  nested aligned-table region and pressing ArrowRight moved its logical
  horizontal position from 0 to the fractional 3.5px maximum. The same run
  exposed that top-level Stage PageDown did not move; direct Stage/open-rail
  Arrow, Page, Home, and End handling was added afterward and passed 42 focused
  tests plus typecheck. A subsequent 390 × 844 RTL Project Catch-up retest
  focused the exact Stage scroll owner and moved PageDown from 0 to 40px; the
  open Context rail moved from 0 to 172px. The document retained zero
  horizontal and vertical overflow, reduced motion remained active, and the
  console had zero errors. The only warning was the expected reduced-motion
  development notice.
- Mail comparison voice-referent recheck: the built-in browser rendered the
  focal `comparison_matrix` at 1280 × 720 and 390 × 844. `Select that option`
  produced one bounded numbered clarification with no checked alternative;
  `the second one` selected one stable alternative, removed the clarification,
  and exposed the same referent ID plus its label-first semantic echo. Document
  overflow remained zero at both widths, while the 1395px matrix stayed inside
  its 337px mobile scroll region. In the current 1280px run, clicking the
  visible radio label kept the selected alternative both checked and focused
  immediately and after the workspace reconciliation. The final browser error
  log was empty.
- Ambient descendant announcement suppression is proven by the allowlisted
  surface-engine tests. It was not claimed as rendered acceptance because the
  local preview exposes no live ambient-fixture route.
- The Attio-informed toolbox was reused only where it removed a duplicate visual
  language: validated `common_scale_chart` plans bind to its typed grouped-bar
  renderer, and strict temporal series bind to its line-and-area renderer. The
  Mail producer continues to use the existing allowlisted matrix because aligned
  criteria are the more appropriate cognitive representation. The new relation
  focus uses semantic shell text and Inspection rather than the undirected
  network or numeric heatmap, because neither asset currently represents
  dependency paths or qualitative absent-versus-unknown state. The resume,
  capability, editor, Decision Brief, disclosure, and continuity bindings reuse
  no Attio chrome because those tasks need semantic shell primitives rather
  than visualization assets. Static assets now have no dead datum controls,
  while explicitly bound charts use one roving focus target and preserved data
  remains available through HTML equivalents.
- Live Apple Mail comparison was not run. Provider acceptance remains separate
  from compiler, capsule, and packaging evidence.
- Live native capability diagnostics were attempted after launching the exact
  installed executable, but macOS was locked and automatic unlock correctly
  failed. Their automated tests use a mocked `loadCapabilityDiagnostics`, so
  provider and permission behavior remain unproven. No permission was changed
  to bypass the locked desktop.
- The isolated QA native app completed the two-launch recovery scenario. The
  production frontend, app bundle, and DMG were built; the production app was
  safely installed, exact-hash and strict-signature checked, launched, and its
  schema-v3 migration was accepted. Production-identity recovery, status-only
  capability rendering, and notarization remain separate and are not claimed
  in this checkpoint. Implementation commit `3bff216` and portability correction
  `60a700e` were pushed to `origin/main`; GitHub Actions run `29577114642`
  completed successfully on `60a700e`.
