# Frontend Surface Runtime

Adaptive Surface keeps the existing backend and workspace contracts while adding a frontend-facing surface-system layer under `src/surface-system/`.

## Runtime Contracts

`src/surface-system/contracts.ts` defines typed frontend recipes, nodes, zones, archetypes, patch operations, and recipe validation. This layer is intentionally not an authoritative backend graph. It describes presentation semantics for the renderer.

## State Ownership

- Domain state remains in the existing store, Rust commands, and backend/control-plane contracts.
- Surface state is the active recipe or existing `WorkspaceSession`.
- Presentation state is local to React: rail state, focus, selection, logical
  x/y scroll positions, pins, and manual sizing.
- Ephemeral state remains local hover, pointer, and animation state.

## Reconciliation

`src/surface-system/reconciliation.ts` applies typed patches only when their session and base revision match. Structural relocation or removal is deferred while protected interaction is active or when a focused, selected, pinned, or manually sized node would be moved.

## Representative Sequence

`src/surface-system/fixtures.ts` provides a deterministic Explorer to Matrix to Brief to Editor to Review sequence. Source artifacts retain stable IDs across archetype changes so tests can verify object continuity without relying on backend availability.

## Cognitive compiler integration

The live `WorkspaceSession` path is adapted into the versioned cognitive
compiler under `src/surface-compiler/`. The compiler supplies the visible goal,
dominant operation, representation recommendation, semantic support groups,
stable anchors, action priority, structural complexity signal, delta, and
transition explanation to the stable workspace shell. Its bounded reasoning
state also carries compiler-owned assumptions, labelled unresolved questions,
the last completed action, and the primary action consequence. Validated semantic
relations also survive the compiled plan so focus and Inspection do not need to
reconstruct them from opaque domain props. It remains a presentation
authority only; existing objectives, control-plane policy, typed capabilities,
approvals, and domain owners remain authoritative for execution.

The live consumption boundary is intentionally narrower than the compiler
contract. `src/components/workspace/workspace-representation-registry.ts` is the
exhaustive compiler-to-renderer allowlist. A focal `comparison_matrix` with
validated comparison metadata selects the dedicated compiled comparison
renderer. A focal `common_scale_chart` selects the existing allowlisted
`data_visualization` renderer only when its workspace chart values satisfy the
bounded typed contract; invalid or unsupported bindings retain the existing
`surface.kind` renderer. The remaining live bindings and their producer gates
are documented in the cognitive compiler architecture. One ordinary production flow reaches the matrix path: an
explicit Mail action-group comparison utterance creates a typed read-only
objective, the deterministic command center produces strict semantic metadata,
the adapter verifies exact source bindings, and the compiler selects the
allowlisted matrix. Ordinary Mail recap and triage requests continue through the
command-center renderer without comparison metadata.
Representation resolution applies only to the focal work object. When a focal
producer cannot satisfy the selected contract, the existing renderer remains
visible with a privacy-safe explanation and typed fallback reason. Supporting
surfaces keep their own renderer and do not receive a misleading fallback
warning merely because the compiler selected a different representation for
the Stage.
Transition policy now has a bounded workspace resolver. It reports only an
actual `idle`, `deferred`, `in_place`, `structural`, or `static` runtime state,
holds the accepted plan during protected interaction, and treats the live
reduced-motion preference as authoritative. Existing Presence, FLIP, and delta
emphasis implement only changes already proven by the workspace. The five
semantic stages have compiler-owned bounded timings and exact object targets;
the runtime schedules them by plan identity and cancels replaced plans.
Presentation rollback remains unavailable until an executable checkpoint
registry exists.

The SCI `focus_one_relationship` adaptation is no longer advisory. A relation
is focused only when exactly one declared relation joins the selected pair, or
exactly one relation is incident to the single selected or focal object. The
Context rail exposes that relation, Inspection retains every declared relation,
and ambiguous sets ask for a narrower selection. Producer order and lexical IDs
never decide semantic priority. This presentation behavior does not make
`relationship_matrix` live: it still requires a genuine producer contract for
pairwise completeness and absent-versus-unknown state. `dependency_map` now has
a separate strict binding for a complete authoritative `plan_created`
`TaskGraph`. That projection drops raw work-unit inputs and execution metadata,
validates the exact active session/objective/graph/revision, and requires
explicit user inspection. The current ordinary browser and native inbox paths
do not emit its required multi-unit graph, so the binding remains producer-gated
rather than a production-reachable morph.

Shell-level zone, density, and Action Dock changes use the last structurally
accepted compiler plan during command entry, field editing, dictation, and
pointer dragging. Focal renderer selection uses that same accepted plan. The
Continuity Bar and semantic echo also retain that accepted plan while an update
is pending, so they do not announce a morph before it is visible. The
accepted-plan boundary now also protects five allowlisted nested regions:
aligned table, comparison matrix, claim-source matrix, sequence flow, and
dependency-map layers. Each region stores clamped logical x/y coordinates by
accepted session, surface, and semantic-region identity; restoration converts
RTL coordinates safely and uses direct assignment without moving focus,
animating, or scrolling the document. Hidden regions retry when they become
measurable through disclosure, resize observation, or bounded frame retries.
A 128-item recency cap applies only to these nested entries and preserves
primary-stage and rail state. Future nested scrollers must register a stable
semantic identity. The shared reconciliation contract defines additional
protection for selection, resize, pins, and manual sizing, but those states are
not all wired to the same live accepted-plan path yet.

The Inspector owns a bounded `What changed` inventory. It exposes only
app-owned semantic labels, change kinds, significance, and compiler-owned
reasons; raw old/new values, internal field paths, and opaque IDs are excluded
from explanatory DOM content. Eight changes are immediate, up to 24 more remain
behind native disclosure, and any additional count is stated without copying
the omitted records into the DOM.

Available source identity and status are supporting context, so they remain
adjacent to the focused work. The same source binding appears in Inspection
with its bounded provenance summary. Context never copies that audit detail.
Blocked and error sources remain essential, stale sources remain supporting,
and ambient sources stay quiet until requested or promoted.

The Continuity Bar is the sole compiler/Foundation polite live region. Its
transition helper emits at most one bounded allowlisted message for the visible
accepted revision, prioritizes blocking state, includes only cognitive
categories that changed, and removes duplicate clauses within that message.
Distinct events retain internal identity and can reannounce the same generic
safe copy. Null-message transitions clear the live region; a render with no new
transition leaves its DOM text unchanged. Detailed Foundation strings and
arbitrary domain payloads are not passed to the announcer. Independent domain
surfaces may retain their own asynchronous status semantics.

Comparison metadata may map an already-declared context requirement to exact
criterion or alternative IDs. The compiled matrix consumes only those typed
source bindings. It also renders per-option hard-constraint violations and
derives affected-cell emphasis from changed thresholds instead of fabricating a
value edit. The Mail objective uses stricter rules: every declared policy, scan,
and per-alternative requirement must map exactly once, and no undeclared source
binding is accepted. Opaque semantic IDs preserve selection and column order as
rank changes. Rank, cell, and recommendation deltas are then shown in place.

The Mail matrix is preceded by a compact context summary for date and scope,
coverage and visible gaps, snapshot freshness, local-synthesis status, and the
read-only guarantee. It also names the bounded comparison set and counts any
additional actionable candidates that remain outside the top-six matrix.
Invalid Email Dashboard props or semantic metadata cannot mark the objective
ready or select the matrix and render through the existing dashboard failure
path. V1 source badges describe criterion- and alternative-level provenance,
not cell-level claims. Native radio controls update the objective's one stable
semantic selection without adding execution authority. The compiler's primary
`Inspect review candidates` action is bound to a visible matrix action control
that maps the selected opaque alternative, or the recommendation when none is
selected, back to its domain-owned thread and conditionally renders the full
read-only Email Dashboard inspection path. The active spoken alias remains
visible above the evidence view, and all threads,
including candidates outside the top-six matrix, remain available in its stable
lanes. The action has no capability reference, approval, mailbox side effect,
or local correction-storage path. The comparison inspection neither loads
saved correction markers nor renders correction controls; the ordinary detailed
Mail dashboard preserves its existing local correction behavior. A keyed
selection handoff makes an open inspection render the newly selected alias and
its evidence thread together, then returns control to the dashboard's ordinary
thread selection state.
The Continuity Bar announces `Next` only for a compiler action with a bound
control surface, so an unbound default label cannot masquerade as an operable
step while a comparison is blocked or incomplete.

`src/context-capsules/` preserves a privacy-minimized semantic checkpoint when
the active workspace is cleared, paused, or switched. The store retains the
exact renderable snapshot only in memory for the current app session, while the
serializable capsule excludes component props, transcripts, source content,
recipients, and paths. A second durable projection now persists only closed
compiler-owned task identity and aliased surface structure through the typed
Tauri boundary. Startup lists private headers; one selected record may be
decrypted only after native access revalidation. The reconstructed shell has no
render props or source authority and explicitly requires refresh. Exact
same-launch restoration and cross-launch orientation remain separate paths.

Changing voice partials use a separate, presentation-only workspace projection.
The projection has one stable semantic surface ID, enters the same Continuity,
Stage, rails, and Action Dock shell, and updates in place while interpretation
forms. It does not mutate the authoritative session, read a source, persist the
partial, or dispatch an action. Existing work remains focal; the voice draft is
adjacent support. A new empty workspace may use the draft skeleton as its focal
object until the final typed producer replaces it.

See `docs/architecture/cognitive-surface-compiler.md` for the compiler doctrine,
eight grammars, disclosure policy, representation defaults, complexity model,
and resumption contract.

## Visualization runtime

The code-native chart, map, diagram, and figure foundation is documented in
`docs/architecture/visualization-toolbox.md`. Future generated visualizations use
the production JSON blueprint runtime through the allowlisted
`data_visualization` component, not the fixture-only presentation recipe layer or
arbitrary model-generated interface code.

The Attio-informed toolbox is relevant only when a compiler representation has a
validated domain-data producer and a typed renderer binding. It is not used to
imitate a separate application shell, synthesize missing source data, or bypass
the compiler's allowlisted contracts. The registry now uses its grouped-bar
renderer for non-negative `common_scale_chart` workspace data because a shared
baseline directly serves magnitude comparison. The Mail slice still uses the
existing aligned comparison matrix because a chart would add a mental join
rather than remove one.

Static visualization blueprints expose no datum button roles or Tab stops.
An explicitly bound interactive chart receives one roving Tab stop with Arrow,
Home, End, Enter, and Space handling. Retained temporal values and network
edges have complete non-focusable HTML tables, while every toolbox example has
a bounded mobile summary so narrow screens do not depend on tiny SVG labels.

## Blueprint node disclosure

Allowlisted JSON blueprint nodes now accept a typed `disclosure` value:
`essential`, `supporting`, `inspection`, or `ambient`. The runtime resolves
legacy nodes deterministically from their semantic role, with unclassified
legacy content remaining visible as `supporting`. Invalid explicit values fail
blueprint validation and produce the existing visible safe-render error.

Essential and supporting nodes render immediately. Inspection nodes use a
native, keyboard-accessible one-action disclosure unless their role is the
primary work object, a control, or an approval; those safety-relevant roles stay
visible. Ambient nodes remain visible with quiet `aria-live="off"` semantics.
Every rendered node exposes its resolved tier through
`data-disclosure-tier`. Immediate tiers use `display: contents`, so the policy
does not introduce a new layout box or disturb existing spatial geometry,
focus, selection, or reduced-motion behavior. Unsupported component warnings
also stay immediately visible even when their requested tier was inspection.
