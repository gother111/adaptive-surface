# Cognitive Surface Compiler

## Product doctrine

Adaptive Surface should display as much external information as the task requires
while asking the user to actively coordinate only a few meaningful units at one
time. The implementation must reduce reconstruction and mental joins, not merely
reduce the number of visible cards.

The default cognitive contract is **1-1-4-1**:

- one visible current goal;
- one dominant cognitive operation;
- two to four semantic support groups;
- one primary next action, with at most two immediate secondary actions.

This is an engineering default, not a claim that people can process only four
visual objects. A support group can contain a dense table, evidence matrix, or
other externally organized detail when that representation makes relationships
easier to inspect.

## Layer ownership

The compiler is a semantic policy layer. It does not replace the existing
workspace, renderer, or control plane.

| Layer | Owns | Must not own |
|---|---|---|
| Objective and control plane | authoritative goal, domain state, typed capabilities, approvals, execution, receipts | visual layout improvisation |
| Cognitive surface compiler | dominant operation, grouping, disclosure, representation recommendation, density, stable anchors, deltas, transition explanation | executable authority or arbitrary UI code |
| Workspace and surface recipe | stable zones, placement, presentation reconciliation, focus, selection, pins, scroll, manual sizing | domain truth |
| Blueprint and component registry | allowlisted rendered content and incremental content patches | model-generated React, HTML, CSS, or capabilities |

Compiler output is versioned and JSON-safe. It can recommend an action, but an
action becomes executable only after it binds to an existing typed capability,
passes the control-plane policy and approval checks, and, when approval is
required, the exact bound consequence preview has mounted in the accepted
immediate Action Dock. That presentation acknowledgement is ephemeral execution
state, not compiler output or resumable domain state.

## Current implementation boundary

The repository implements the deterministic compiler, its live
`WorkspaceSession` adapter, the stable workspace shell, same-launch and
encrypted cross-launch Context Capsules, conservative voice referents, and an
exhaustive typed registry for live compiler renderer selection. It is a broad
foundation with explicit producer and empirical limits:

- twelve of 16 representation kinds have dedicated, fail-closed registry bindings:
  `resume_summary`, `decision_brief`, `aligned_table`, `common_scale_chart`,
  `comparison_matrix`, `time_series`, `sequence_flow`, `claim_source_matrix`,
  `dependency_map`, `consequence_preview`, `exception_dashboard`, and
  `document_editor`. The dependency map accepts only a complete, bounded,
  acyclic projection of the exact active control-plane graph revision and is
  entered only through explicit inspection; current ordinary inbox routes do
  not yet emit that authoritative multi-unit graph. Resume accepts only the exact
  retained current-session capsule and matching focal surface; capability
  monitoring requires one complete nine-capability
  `load_capability_diagnostics` envelope; editing requires the closed,
  non-approval ordinary voice-draft producer and protects manual edits from
  stale generation. An exact single pending draft approval keeps that draft
  focal while adding a compiler-bound consequence preview to the Action Dock.
  Unsupported, stale, malformed, non-focal, and
  authority-mismatched data falls back to the existing surface-kind renderer;
- producer audits keep `structured_form`, `small_multiples`,
  `relationship_matrix`, and `spatial_canvas` explicitly null. Their current producers do not yet supply
  the required stable semantic identity, bounded data, validation/edit
  authority, comparable-series semantics, pairwise relation completeness, or
  geometry ownership. `small_multiples` is policy-reachable only through the
  explicit `compare_multiple_series` need; ordinary temporal change remains a
  single `time_series`, and entity count cannot create comparability;
- the strict `surfaceCompilerMetadata` comparison envelope now has one narrow
  production producer for explicit Mail action-group comparison, plus test
  producers. Inside that validated focal comparison, voice can select first
  through sixth or last, match one exact visible label, and replace the current
  semantic selection without creating capability authority. Ambiguous selection
  creates one versioned question bound to the current objective, surface, and
  ordered candidate IDs; a bare answer is accepted only against that exact
  envelope. The semantic echo exposes one unambiguous selected referent while
  keeping the primary action referent separate. Other domains do not yet
  produce compiler-owned comparison data;
- a live bounded resolver consumes plan identity and deltas. Transition stages
  carry exact operation-specific object targets and preserved-object movement
  is emitted only after a proven semantic-zone change. Compiler-owned stage
  offsets and durations now form a validated, capped, non-overlapping timeline;
  the workspace exposes the current semantic stage and waits for the highlight
  stage before applying delta emphasis. Rollback is rejected until a registered executable
  checkpoint exists; provenance relocation, staged workflow, and exact-goal
  completed summaries, explicit semantic clustering, and branch clarification
  with structural preservation are live. Validated relations now survive the
  compiler boundary, produce semantic deltas, and drive one-relationship focus
  only when one selected pair or one selected/focal object identifies exactly
  one relation. Ambiguous sets stay unresolved and visible instead of receiving
  an arbitrary first relation;
- the external Atlas source compiles into a checked compact catalog covering
  64,800 workflows, 90 domains, 900 subdomains, 14 object types, and all 94
  named surfaces across the eight grammars; raw prose is not vendored or loaded
  on the runtime hot path;
- encrypted cross-launch capsule orientation is wired through a strict
  TypeScript/Rust contract, authenticated encryption, a Keychain-backed app key,
  SQLite schema v3, expiry and bounded retention, header-only startup listing,
  explicit one-record decryption, permission invalidation, and delete/clear
  controls. It deliberately does not restore exact source content or claim
  source freshness: closed compiler-owned task metadata produces an orientation
  brief and the user must explicitly refresh permitted sources. True browser
  zoom, actual RTL-language acceptance, broader assistive-technology and
  forced-colors testing, native capability acceptance, and controlled product
  studies remain follow-up work.

## Eight cognitive grammars

The target architecture compiles named Atlas surfaces into a small set of
learnable operations. The eight grammar routes exist in code, and the compact
build-time catalog verifies that every one of the 94 named Atlas surfaces maps
exactly once:

| Grammar | Dominant operation | Typical representations |
|---|---|---|
| Orient | Understand current state | catch-up brief, state summary, decision brief |
| Investigate | Find and assess evidence | research workspace, source map, citation notebook |
| Compare | Evaluate alternatives or claims | aligned table, comparison matrix, evidence matrix |
| Compose | Create or revise an artifact | editor, message composer, structured form |
| Sequence | Organize work over time | plan builder, task board, milestone timeline |
| Spatialize | Understand relationships | canvas, dependency map, responsibility matrix |
| Monitor | Detect status and exceptions | cockpit, dashboard, risk register, queue |
| Commit | Verify consequences and act | approval, confirmation, publishing, transaction preview |

The grammar describes the thinking operation. The representation remains a
separate choice. For example, both a Risk Register and a Project Cockpit use the
Monitor grammar without becoming the same surface.

## Disclosure tiers

Every support group and rendered node has one named tier:

1. **Essential**: visible without interaction because it is required for the
   current operation.
2. **Supporting**: adjacent and easy to expand because it directly informs the
   operation.
3. **Inspection**: one action away for provenance, audit, explanation, or deep
   verification.
4. **Ambient**: quiet status that becomes prominent only when it changes or
   blocks the task.

Disclosure is an attention policy, not a deletion policy. Collapsed information
retains semantic identity and can remain available to assistive technology through
an explicit disclosure control.

The workspace consumes this policy at the shell boundary. Blocked and error
sources become essential and are summarized in the Continuity Bar; stale
sources become supporting; provenance stays in Inspector one action away;
ambient sources expose only a quiet count and label summary unless provenance
relocation is explicitly selected; and `stage_workflow` keeps the
highest-priority supporting group in Context while routing the rest to
Inspection. `preserve_completed_summary` accepts only typed completed actions
whose objective ID exactly matches the compiled goal. Repeated explicit
semantic families are clustered without relying on visual proximity. A high
ambiguity signal exposes a clarification status; when the pending change is
structural, the accepted plan and workspace structure remain in place until a
later higher-confidence plan arrives. One-relationship focus does not alter
presentation yet.

## Deterministic compiler policy

The compiler accepts:

- the current goal and focal object;
- workflow object and lifecycle operation;
- entities, relations, criteria, dates, claims, and source bindings;
- precision requirements;
- consequence, reversibility, and approval metadata;
- user familiarity and explicit density preference;
- interruption or resumption state;
- the previous compiled plan, when one exists.

It produces a declarative plan containing:

- one cognitive grammar and visible operation label;
- two to four semantic support groups;
- a representation recommendation with an inspectable rationale;
- named disclosure assignments;
- one primary and at most two secondary actions;
- stable anchors and source bindings;
- an added, removed, and changed delta;
- an in-place or staged transition description with a reduced-motion equivalent;
- an approval requirement and explicit rollback availability metadata;
- a structural Surface Complexity Index.

The compiler is deterministic and testable. A model may propose intent or
content, but validation and policy normalization remain code-owned.

Risk and consequence copy are derived from the typed capability registry plus
an exhaustive app-owned presentation policy. Unknown capabilities are omitted
from compiled actions and force conservative unknown-risk handling without
inventing affected domains. Required approval must reference the current
primary action; secondary or fabricated bindings fail validation.

## First production comparison producer: Mail action groups

The production path is intentionally narrow: an explicit user request to
compare Mail action groups creates a typed, read-only
`compare_mail_action_groups` objective with no planned actions. A model-derived
semantic hint cannot create this mode. The existing deterministic Mail command
center remains the domain owner and may attach compiler metadata only when it
can prove all of the following:

- complete exact-day coverage for every configured account and the exact
  Inbox, Junk, and Trash roles, with no unavailable, failed, excluded, or
  degraded coverage, plus unique nonblank ownership of every discovered message
  ID across the dashboard threads;
- two to six action groups, each resolving to one unique thread with complete
  stable identity, app-owned safe copy, and available evidence owned by that
  thread;
- read-only Apple Mail provenance through the declared `mail.search`
  capability, with no mailbox write or raw Apple content persistence.

The producer emits opaque, rank-independent alternative IDs, dashboard-scoped
spoken aliases, and sorts columns by semantic identity. Repeated app-owned
category labels therefore remain distinguishable without exposing Mail copy or
announcing a long machine token.
Attention rank is the only weighted criterion; priority, latest receipt time,
message count, unread count, and mailbox are informational. This keeps learned
columns and selection stable while rank, cell, and recommendation deltas update
in place. When more than six actionable candidates exist, the matrix remains
bounded to the six primary groups and the adjacent context explicitly counts
the candidates that remain available in the full evidence view.

The corresponding objective declares policy, scan, and per-alternative context
requirements. The workspace adapter requires an exact bijection with metadata
source bindings before compiling the matrix. Invalid domain props, semantic
metadata, or source mappings fail closed and cannot select the comparison
renderer. The metadata carries no subject, sender, excerpt, account ID, thread
ID, or evidence ID. V1 provenance badges bind source requirements to criterion
or alternative headers; they do not claim cell-level provenance. Alternative
headers use native radio semantics for one keyboard-operable selection. A compiler-declared,
presentation-only `Inspect review candidates` action is bound to a visible
control that carries the selected candidate, or the recommendation when no
selection exists, into the full read-only Mail evidence view. All dashboard
threads remain present there, including actionable candidates outside the
top-six matrix. The action carries no capability reference and cannot mutate
Mail. Its inspection variant also disables dashboard correction controls and
does not load or persist local correction records; the ordinary detailed Mail
dashboard retains its existing instance-only correction behavior. If the user
changes the matrix selection while inspection is open, a stable alternative
key switches the spoken alias and evidence thread together before normal
freeform thread inspection resumes.

The workspace consumes transition policy through a bounded runtime resolver. It
keeps initial and semantically unchanged plans idle, defers structural adoption
during protected interaction, distinguishes in-place from structural change,
and gives the live reduced-motion preference final authority. A cancellable
semantic scheduler restarts by plan identity, exposes the active stage, and
delays delta emphasis until `highlight_delta`; existing Presence and FLIP paths
still perform only changes they can prove.
The five semantic operations are emitted only when warranted and carry exact
targets: the focal object, removed support/source IDs, structural delta IDs,
stable anchors whose semantic zone actually changed, and the complete changed
object set. Stages use canonical contiguous offsets with a 660 ms normal cap;
reduced motion uses static structural stages plus emphasis within 200 ms and no
layout projection. A renderer must not claim
that a rollback or an unimplemented adaptation occurred merely because metadata
exists; validation rejects every advertised rollback until a typed executable
checkpoint registry exists.

## Representation defaults

Representation selection removes a mental transformation the user would
otherwise perform:

| User need | Default |
|---|---|
| Retrieve or edit exact values | aligned table or structured form |
| Compare magnitudes | dots or bars on a shared baseline |
| Compare options across criteria | options-as-columns comparison matrix |
| See change over time | line chart or aligned small multiples |
| Understand a process | labelled sequence or flow |
| Understand dependencies | selected-path dependency map |
| Understand dense pairwise relationships | matrix |
| Read a conclusion | conclusion-first brief |
| Inspect evidence | claim-source matrix with inline provenance |
| Approve an action | consequence preview plus explicit confirmation |
| Monitor a system | exceptions first, normal states compressed |
| Resume work | goal-state-next-step brief |

These are defaults, not hard bans. Exact values, task context, accessibility,
screen size, and explicit user preference can justify another allowlisted
representation.

The compiler recommendation does not authorize model-generated chart geometry
or synthetic data. When a recommendation needs a chart, map, network, heatmap,
or timeline, the runtime should bind validated domain data into the existing
typed renderers under `src/visualizations/`. The Attio-informed visualization
toolbox is therefore a compatible representation layer, not a replacement for
the stable cognitive shell. Exact-value tables, structured forms, briefs, and
approval previews continue to use their dedicated allowlisted renderers.

At present, twelve of 16 kinds have dedicated bindings in the exhaustive live
representation registry. Mail action groups are the comparison matrix's first
production producer. Bounded categorical magnitudes use the typed grouped-bar renderer;
strictly increasing ISO date, weekday, month, or quarter sequences use the
line-and-area renderer with stable point IDs. Ordered Calendar-day events use a
read-only sequence renderer without sorting or exposing notes. Grounded Project
Catch-up claims use a semantic claim-source matrix, but generic Mail, files, and
search surfaces remain unbound until they emit the same validated contract.
The same Project Catch-up producer also emits a strict conclusion-first
`decision_brief` contract. Its final live route is classified as Orient and
renders the grounded conclusion before supporting change, conflict, decision,
and missing-evidence sections; an explicit Investigate plan can still select
the claim-source matrix over the same evidence identity.
Current local Reminder, Calendar, and Notes write previews use a closed-schema
consequence renderer with no execution controls. A current-session resume uses
the exact retained capsule to place a compiler-native three-part brief above the
restored focal surface. A strictly validated capability snapshot renders
exceptions first and compresses available states without provider actions. An ordinary
voice-created draft uses a controlled editor with stable To, Subject, and Body
field IDs; manual edits advance a content revision so older local-generation
chunks cannot overwrite them. Approval-bound drafts and the synthetic Project
Catch-up reply remain outside that editor binding. Ambiguous, malformed,
oversized, stale, non-focal, or unsupported data falls back without changing the
shell.

`dependency_map` is a separate authoritative binding, not an inferred network.
It accepts only stable work-unit IDs, app-owned kind labels, operation state,
join policy, and complete directed prerequisites projected from a validated
`plan_created` `TaskGraph`. Raw inputs, utterances, titles, capabilities,
execution policies, idempotency values, and arbitrary metadata never enter the
presentation model. The graph must match the active session, objective, graph
ID, plan revision, and primary control-plane surface; duplicate, dangling,
self-referential, cyclic, oversized, stale, or incomplete graphs fail closed.
The current ordinary browser and native inbox routes do not yet emit that
multi-unit authoritative graph, so this remains producer-gated rather than a
production-reachable morph. Once a valid graph is present, inspection still
requires an explicit user action and renders deterministic layers plus a
complete ordered text list instead of borrowing an Attio network visual.

`aligned_table` is now bound only when a focal active table supplies the closed,
independently versioned `alignedTable` payload in `surfaceCompilerMetadata`.
The payload requires producer-owned column and row IDs, exactly one explicit
row-header column, and one bounded string, finite number, boolean, or null cell
for every declared row/column intersection. The adapter exposes those IDs as
stable semantic entities, and the allowlisted renderer uses native column and
row headers, sticky logical-direction headers, a named scroll region, stable
row/column/cell IDs, and an accessible selection cue. Missing, malformed,
oversized, duplicate, unknown-field, non-focal, or inactive data falls back to
the legacy renderer without gaining execution authority. The producer audit
still keeps `structured_form`, `small_multiples`, `relationship_matrix`, and
`spatial_canvas` null until their field/edit, comparable-series,
relation-completeness, or geometry-ownership
contracts can preserve semantic identity without inventing authority. The remaining
Attio-informed assets are future building blocks for maps, networks, heatmaps,
and timelines once a validated domain producer binds the required data. The Mail
slice deliberately uses the existing matrix because it best externalizes
aligned criteria. Those assets do not replace the shell or fill missing data
contracts. The new resume, capability, and editor bindings use cognitive-shell
primitives and no Attio chrome; the Decision Brief and disclosure runtime do the
same. Current Attio-informed runtime reuse remains limited to the typed
common-scale and time-series visual assets because the other work is semantic
shell behavior rather than visualization. In particular, dependency inspection
needs a complete auditable process order and text fallback; an unrestricted
network would add geometry without adding authority.

## Surface Complexity Index

The Surface Complexity Index is a structural routing signal, not a measurement
of a person's cognitive load. Its score is derived from observable properties:

- ungrouped entities and simultaneous comparisons;
- relation count and hidden dependencies;
- cross-zone travel;
- request ambiguity;
- layout-change magnitude;
- workflow novelty;
- consequence and irreversibility.

The score records its drivers and recommended adaptations. High scores can
recommend semantic clustering, an aligned matrix, one relationship at a time,
staged disclosure, or a branch choice. Workspace inputs are derived from typed
state: comparison count is criteria multiplied by additional alternatives;
hidden dependency count comes from explicit hidden relations; cross-panel
travel is the ratio of measurable cross-zone semantic joins; ambiguity is the
maximum of unknown-objective, unresolved-context, and valid routing-confidence
signals; and layout change is the mean of focal change, entity-set Jaccard
distance, and shared-entity zone change. Cross-panel travel is not a physical
eye-travel measurement.

The live shell consumes density, Action Dock disclosure, provenance relocation,
staged workflow, exact-goal completed summaries, explicit semantic clustering,
branch clarification, and one-relationship focus. The latter preserves the full
validated relation set in Inspection, exposes the uniquely focused relation in
Context, and asks for one object or one connected pair when selection is
ambiguous. It never infers importance from producer order or lexical IDs.
Ambiguity is the maximum of unknown intent,
unresolved typed context, and one minus a valid normalized routing confidence.
An explicit density preference is
always authoritative over inferred familiarity.
Automatic familiarity is derived only from distinct same-kind objectives that
were already completed before the active objective began. Incomplete work and
later completions cannot densify the current task. With no such history,
moderate structural complexity selects Focus; three prior completions can select
Dense only at low complexity. This is a content-free presentation heuristic,
not an expertise, attention, working-memory, or cognitive-load measurement.

## Morphing and deltas

The default update is in place. A staged morph is justified only when the
dominant operation changes or a new representation materially reduces work.

The live workspace reports `idle`, `deferred`, `in_place`, `structural`, or
`static` from the accepted-plan boundary. A pending plan cannot announce its
morph while typing, editing, dictating, or dragging; the Continuity Bar instead
states that the update is ready and the current layout is preserved. Initial or
unchanged plans expose no transition stages. Reduced motion applies geometry
without travel and retains static delta emphasis.

Every plan revision is intended to preserve semantic IDs for focal objects,
sources, criteria, selection, and controls. The current compiler reports goal,
workflow object, lifecycle, grammar, representation, focal object, density,
stable-anchor, entity label/value presence and value changes, per-object
selection, comparison value, hard bound, recommendation, action, approval,
complete source identity/status/provenance/disclosure/scope, support group, and
comparison addition or removal changes. It also carries a bounded reasoning
state with assumptions, labelled unresolved questions, the last completed
action, and the primary action consequence. Available source identity/status
is adjacent Context while its provenance summary remains in Inspection.
Per-alternative evaluations identify
exactly which hard constraints each option violates, so an unchanged value can
be highlighted when a changed threshold makes it infeasible. The target
explanation is:

> Recommendation changed: Plan B now exceeds the budget. Plan A is the leading
> feasible option.

Plan identity advances when any allowlisted semantic input changes, including an
objective-only approval or capability change. A workspace generation boundary
prevents a newly cleared, switched, or resumed task from inheriting rollback or
delta state from older work that reused the same session ID.

Inspector renders a bounded `What changed` inventory for the accepted revision.
It exposes only semantic change kind, a safe app-owned object label,
significance, and the compiler-owned reason: eight items are immediate, up to
24 more remain behind native disclosure, and any remainder is counted rather
than copied into the DOM. Raw old/new values, internal field paths, and opaque
IDs are not explanation content. Renamed objects use the current safe semantic
label; removed objects fall back to the last accepted safe label instead of
leaking a storage key.

The Continuity Bar is the sole compiler/Foundation polite live region. It
coalesces a visible accepted transition into at most three bounded allowlisted
clauses, gives blocking state priority, announces only cognitive categories
that changed, and deduplicates duplicate clauses within that one message.
Distinct events retain internal transition identity and may reannounce the same
generic safe copy. A transition that resolves to no message clears the live
region; the absence of a new transition leaves the existing DOM text unchanged.
Foundation content is reduced to semantic zone and controlled status labels;
arbitrary titles, bodies, details, errors, commands, and adapter copy are never
spoken through this channel. Domain surfaces retain responsibility for
independent asynchronous status.

The live workspace currently defers shell-level structural changes and focal
renderer switching during command entry, field editing, focused-surface
interaction, dictation, and pointer dragging. Primary-stage scroll is restored
by stable workspace and surface identity. Context and Inspector rail scroll are
restored independently by the accepted session and cognitive scope. The aligned
table, comparison matrix, claim-source matrix, sequence flow, and dependency map
also restore their registered nested scroll regions by accepted session,
surface, and semantic-region identity. Nested offsets are stored as clamped
logical x/y coordinates, translated safely for RTL, and assigned directly with
no focus movement, animation, or document scroll. Hidden regions retry when a
native disclosure, resize observation, or bounded frame retry makes them
measurable. Nested-only entries use a 128-item recency cap without pruning
primary-stage or rail state. The runtime
retains an accepted structural snapshot rather than recomputing frozen zones
from new inputs. An exact safety
approval overlay may still appear or disappear immediately without replacing or
moving the focal object; approval previews remain outside overflow even in Focus
density. The shared reconciliation model also
protects selection, pins, and manual sizing where supplied. Future nested
scrollers must register a stable semantic region before they can claim
continuity; complete live resize, pin, and manual-sizing controls are not yet
connected to the workspace compiler path. Reduced-motion mode expresses
continuity through outlines, labels, and delta summaries rather than travel.

## Context Capsules

The first implementation uses an in-memory, privacy-minimized `ContextCapsuleV1`.
It captures semantic IDs and bounded state needed to resume:

- goal and operation;
- selected and focused objects;
- filters and scope labels;
- unresolved questions and assumptions;
- last completed and next intended actions;
- source reference IDs;
- pending approval IDs;
- reversible history references.

The store captures a capsule before clear, objective completion, and a switch
to another retained context. It preserves the workspace being left, retains the
destination snapshot for later reuse, and restores validated compiler-native
selection IDs such as a chosen Mail comparison alternative. Preserved contexts
are reachable from workspace history and can be discarded individually or all
at once. When an active objective exists, its `userGoal` is the capture-time goal
authority, preventing a generic workspace fallback from disagreeing with the
restored compiler plan. Restore replaces referents and work objects rather than
merging them with the task being left, and consumed approvals are removed from
every retained snapshot. These controls affect only current-session memory.

It intentionally excludes raw transcripts, message bodies, recipients, file
paths, source excerpts, arbitrary component props, and approval-presentation
acknowledgements. Resume UI uses the stable
three-part brief: **You were**, **Since then**, and **Next**. Before resume, the
typed empty-workspace chooser is intentionally not compiler-native because no
active focal surface exists. After resume, `resume_summary` validates the exact
capsule, compiler goal, and restored focal surface, then keeps that surface
visible beneath the brief.

The exact renderable snapshot exists only in memory. Disabling Apple source
access clears the entire in-memory capsule cache because generic artifacts such
as drafts can contain Apple-derived context without retaining provider markers.
Any narrowed trusted-file or connector scope also clears the cache
conservatively, so resume cannot restore data from a revoked source.

Cross-launch storage is now a separate, deliberately smaller recovery contract.
The durable V1 projection replaces arbitrary labels and identifiers with
allowlisted task identity: workflow/objective kind, bounded item count, up to
four closed criterion categories, closed source families, and the fixed
`orientation_requires_refresh` mode. Inputs that differ only in names, paths,
emails, subjects, message IDs, codenames, or bodies produce the same task
identity. The reconstructed surface contains no render props, work objects, or
provider handles and cannot issue a source call by itself.

In Tauri, five versioned commands bind the strict TypeScript and Rust mirrors to
SQLite schema v3. Each payload is authenticated and encrypted with a fresh
nonce and an app key derived through a Keychain-held master. The store retains
at most eight records for seven days, lists private headers without decryption,
and decrypts at most one explicitly selected record. Current permission facts
and the native Apple consent epoch are checked before and after decryption.
Delete and clear reconcile the in-memory history; clearing the last record also
deletes the current app key on a best-effort, fail-secure path. This is logical
and cryptographic invalidation of the active installation, not a forensic claim
about filesystem snapshots, SSD remnants, or backups.

The startup affordance therefore means “saved orientation is available,” not
“the old workspace is live.” Recovery states that source freshness has not been
checked and directs the user to refresh permitted sources. Exact task content
remains available only in the same-launch snapshot. The implementation and its
residual single-instance/cross-process boundaries are recorded in
`docs/plans/context-capsule-cross-launch-persistence.md`.

## Validation and acceptance

Automated contract tests cover grammar routing, the 1-1-4-1 default, disclosure,
representation selection, complexity adaptations, JSON serialization, stable
identity, deltas, reduced motion, and capsule redaction. Rendered integration
tests cover the explicit Mail utterance through its typed objective,
deterministic producer, strict metadata reader, exact source binding, compiler,
and dedicated matrix. They also cover ordinary-triage preservation, invalid
dashboard fail-closed behavior, exact message accounting, duplicate-label
disambiguation, bounded comparison scope, user selection, the bound inspection
control, stable column identity, and recommendation/rank deltas. Broader Action
Dock coverage includes a review-only primary control for compiler actions that
have no bound control; it focuses the Stage without execution authority.
Representation integration tests additionally cover the real Calendar-day
sequence producer, deterministic grounded Project Catch-up evidence and its
conclusion-first Decision Brief, and the real local-command approval producer.
Transition mutants verify exact semantic targets, primary-action approval
binding, and false rollback rejection. Disclosure and SCI tests cover source
promotion, staged support, provenance relocation, exact-goal completed work,
and typed structural factors. Each suite verifies strict focal fallback for
malformed, stale, ambiguous, unsupported, or authority-mismatched data. A
non-focal supporting surface keeps its own renderer without a fallback warning.
The consequence representation contains no execution control. Additional contract
and integration coverage proves the exact current-session resume binding,
capture-time active-objective goal authority, the complete capability envelope
and exception-first renderer, the versioned ordinary voice-draft producer, its
controlled editor, stale-generation rejection, exact one-binding approval
authority, immediate Action Dock visibility, post-mount acknowledgement, and
acknowledgement invalidation. Capability tests mock
`loadCapabilityDiagnostics`; they do not prove native provider or permission
behavior.
Release acceptance must still cover keyboard focus across the complete runtime,
screen-reader announcements and traversal, forced colors, light and dark themes,
true 200%/400% browser zoom, localized RTL-language content, and the four
audited null representation bindings. Browser acceptance has verified RTL
leading/trailing geometry and reflow-equivalent 720×450 and 360×225 viewports.
On the ordinary voice-draft route, Body, To, and Subject each retained
`activeElement` and caret while content revisions advanced from 1 through 6. A
real voice draft also survived clear and current-session resume, rendering
`Context restored` and the editable restored focal surface after the
objective-goal authority fix. `Send it` exposed one exact primary consequence
preview in the immediate Action Dock. A later edit removed the approval
companion and stale approval state and restored the compiled editor. No heuristic
draft-source chips appeared and the final console error log was empty. The
current Project Catch-up route was also re-verified in the built-in browser at
desktop and 390×844 RTL: the final live surface is the grounded Decision Brief,
the narrow rails remain mutually closed/open, measured horizontal overflow is
zero, and the console error log is empty. The focal Mail comparison was then
verified at desktop and 390×844: one ambiguous selection produced one bounded
numbered clarification without a checked option; the closed answer selected one
stable alternative, removed the question, and exposed the same selected
referent ID and label in the semantic echo. Page overflow stayed zero while the
dense matrix remained in its own mobile scroll region. The normal voice table
route was also verified at 320×800: an evidence-bound table return reused the
prior objective, kept Dense mode, restored the exact 3.5px semantic horizontal
position after an email unmount/remount, exposed no fabricated file-read action,
and caused no document overflow. The full automated
checkpoint is 152 files and 1459 tests, with 58 of 58 golden tasks. The Atlas check also verifies
64,800 workflows and all 94 named surfaces against the pinned external source.
These rendered checks do not prove native capability behavior,
true zoom, screen-reader traversal, forced colors, or localized RTL content.

Product telemetry must remain privacy-safe and content-free. Candidate measures
include orientation time, time to first correct action, backtracking, reversals,
source-inspection time, resumption time, moved-control distance, delayed rationale
recall, confidence calibration, and self-reported effort. These metrics
validate the product doctrine; they do not claim to measure a user's brain or
working-memory capacity. `src/cognitive-metrics/` now provides a version-three,
constant-size, in-memory recorder for those observables. It retains relative
durations and aggregate counts only, with no content, identifiers, paths,
recipients, raw timestamps, persistence, or automatic app/window observation.
An explicitly enabled study controller requires a closed, content-free trial
descriptor, explicit start and termination, and a closed completeness result
that separates valid completion, missing markers, open intervals, abortion,
timeout, and invalidation. First-correct-action timing is separate from first
action, and an observed zero app/window-switch count is distinguishable from an
unrecorded count. `WorkspaceStage` exposes a single optional controller
injection for controlled development or tests; compiler plan revisions
idempotently mark surface visibility without resetting an active trial. The
production `AppShell` does not inject one, so ordinary runtime behavior remains
off.
Participant consent, study administration, export, retention, and automatic
observation remain separate follow-ups. The app must not silently turn this
foundation into behavioral telemetry.
