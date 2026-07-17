# Cognitive study boundary

This module provides a deliberately small study harness around the aggregate
cognitive-metrics recorder. It is a development and controlled-test boundary,
not product telemetry.

## Activation and trial lifecycle

`createCognitiveStudyController()` returns a disabled controller. Enabling the
controller does not begin measurement. A caller must explicitly start a trial
with the closed, content-free descriptor before any marker can affect state.

```ts
const study = createCognitiveStudyController(clock);

study.enable();
study.startTrial({
  condition: "adaptive_surface",
  atlasObjectType: "decision",
  workflowObjectType: "decision",
  cognitiveGrammar: "compare",
  familiarity: "novel",
  interruption: "new",
  viewportClass: "standard",
  direction: "ltr",
  reducedMotion: false,
  assistiveTechnology: {
    screenReader: false,
    keyboardOnly: false,
    magnification: false,
    forcedColors: false,
  },
  pressure: "low",
  order: 1,
});

study.mark({ type: "surface_shown" });
study.mark({ type: "orientation_complete" });
study.mark({ type: "first_action", correctness: "incorrect" });
study.mark({ type: "correct_action" });
study.mark({ type: "task_complete" });
study.mark({ type: "incident_observation_complete" });
study.mark({ type: "source_inspection_observation_complete" });
study.mark({ type: "context_resumption_observation_complete" });
study.mark({ type: "app_window_switches", count: 0 });
study.mark({ type: "moved_controls_observation_complete" });
study.mark({
  type: "delayed_rationale_recall",
  outcome: "accurate",
  elapsedDelayMs: 60_000,
});
study.mark({
  type: "confidence_correctness",
  confidence: 0.8,
  correctness: "correct",
});
study.mark({ type: "mental_effort_report", rating: 4 });

const completeness = study.terminateTrial("completed");
const trial = study.summarize();
study.disable();
```

Starting another explicitly described trial is the only reset operation. It
replaces the prior in-memory aggregate. `disable()` immediately discards the
trial and returns the controller to the off state.

Termination is explicit and closed: `completed`, `aborted`, `timed_out`, or
`invalidated`. A completed trial is `valid_completed` only when every named
study observable has an explicit marker, including zero incident, source,
resumption, switch, and moved-control observations, plus first-action
correctness, delayed recall, confidence/correctness, and effort. Open duration
intervals remain invalid. Otherwise the controller reports `missing_markers`
or `open_intervals` with bounded enum lists. Non-completion reasons remain
distinct and are never promoted to a valid result.

When the descriptor declares `interruption: "resumption"`, valid completion
also requires at least one completed resumption interval with a positive
measured duration. New and continuing trials cannot open a resumption interval;
they may only explicitly close the observation with a zero count. A first
action scored correct is also the first correct action, so both timings are
identical and a later `correct_action` marker is rejected.

## Workspace seam

`WorkspaceStage` has one optional `cognitiveStudyController` injection seam.
When an already-started trial is deliberately injected, each compiled plan
revision may idempotently mark the surface as shown. A compiler revision or
morph never resets the active trial. The normal `AppShell` does not construct
or inject a controller, so the production runtime remains off. All other
behavioral markers must come from an explicit study or test action; the
workspace does not infer them.

## Versioned contract

The current metrics, marker, descriptor, and trial contracts are version 3.
They are exported as `CognitiveSurfaceMetricsSummaryV3`,
`CognitiveStudyMarkerV3`, `CognitiveStudyTrialDescriptorV3`, and
`CognitiveStudyTrialSummaryV3`.

Version 3 is a source migration from the unreleased version-two contract. It
adds first-correct-action timing, distinguishes an explicitly observed zero
app/window-switch count from an unrecorded count, carries the separate Atlas
research stratum, requires explicit completion of zero-valued observation
families, and replaces implicit session reset with a descriptor-bearing start
plus explicit termination. There is no stored version-two payload to migrate
because this module is in-memory only.

## Content-free trial descriptor

The descriptor records only the controlled study dimensions:

- condition;
- Atlas object type, kept separate from compiler normalization;
- compiler `WorkflowObjectType` and `CognitiveGrammar`;
- familiarity and interruption state;
- compact, standard, or wide viewport class;
- left-to-right or right-to-left direction;
- reduced-motion state;
- fixed boolean screen-reader, keyboard-only, magnification, and forced-colors
  configuration;
- low- or high-pressure condition;
- one-based trial order.

Descriptor objects and their nested assistive-technology configuration reject
extra fields at runtime. They cannot carry task text, participant identity,
source identity, paths, timestamps, or arbitrary metadata.

## Closed marker vocabulary

The version-three marker union supports:

- surface shown and orientation complete;
- first action, optional first-action correctness, and the first correct action;
- task completion;
- error, reversal, and backtrack counts;
- source-inspection and context-resumption start/end boundaries;
- explicit observation-complete markers for incidents, source inspection,
  resumption applicability, and moved controls; incidents, source inspection,
  and moved controls may be observed zeros, while a resumption trial requires
  one positive-duration interval and a non-resumption trial rejects that
  interval;
- one explicitly supplied app/window-switch count, including zero;
- an explicitly supplied moved-control distance;
- one rubric-scored delayed decision-rationale recall outcome and its relative
  delay;
- one decision-confidence and binary-correctness pair;
- one self-reported mental-effort rating on the fixed ordinal 1-9 scale.

Markers reject extra fields at runtime. They cannot carry user text, raw
content, identifiers, paths, timestamps, participant labels, source objects, or
arbitrary metadata.

The switch, delayed-recall, confidence, and effort markers are one-per-trial and
idempotent. A delayed-recall marker carries only a closed outcome and a positive
elapsed duration, never the recalled rationale. A confidence/correctness marker
produces an absolute error and single-observation Brier score; one observation
is not, by itself, evidence that a person is calibrated. The effort rating is
explicitly self-reported and must not be relabeled as measured cognitive load.

## Atlas protocol readiness

`COGNITIVE_STUDY_SCENARIO_ROSTER_V1` is a checked-in, content-free mapping
pinned to the compact Atlas source checksum. It retains only an opaque
representative workflow ID, surface name, Atlas object type, and compiler
object type. It retains no workflow title or raw Trigger, Flow, or Output
content. `auditCognitiveStudyScenarioRosterV1()` validates each selected
surface, representative workflow ID, and source-derived Atlas object type
against the catalog, derives the cognitive grammar from the surface, and
requires exactly one scenario for every Atlas type plus coverage of all 11
compiler routing types and all eight grammars. A changed source checksum fails
closed until the mapping is explicitly reconsidered.

`createReviewedCognitiveStudyProtocolCellsV1()` produces 28 matched structural
cells: every checked-in scenario once in each product condition. The builder
cycles the defined experimental, accessibility, and recruitment strata and
reverses the condition order. `auditCognitiveStudyProtocolV1()` independently
requires the same scenario set in both conditions and requires each pair to
match on all descriptor dimensions except condition and order. It also checks
all 14 Atlas object types, all 11 compiler routing types, all eight grammars,
novel and familiar use, new and resumed work, compact and wide viewports, LTR
and RTL, reduced motion, four assistive-technology modes plus a baseline, low
and high pressure, and the planned general, older-adult, low-vision, and
attention-accessibility recruitment strata. Orders must be unique, contiguous,
and no greater than the number of trials within each condition. Each required
assistive-technology mode must appear as its own mutually exclusive feature
configuration; one combined all-features cell does not satisfy several modes.

The protocol audit reports `counterbalancing: "not_assessable"`. Reversing an
order does not define or prove a between-subject or crossover design because
the contract intentionally has no arm or period model.

### Version-two sequence-design contract

The separate version-two design contract adds explicit arms and periods without
changing the version-one roster or overstating the evidence it provides.
`createCognitiveStudyProtocolCellsV2(stratum)` produces 112 structural cells:
14 roster scenarios in each of two periods for each of four sequence arms.
Every arm contains each scenario once per period, once in each product
condition, and once with each opaque A/B material label. The exact sequences
are:

- `adaptive_a_first`: adaptive/A, then ordinary/B;
- `adaptive_b_first`: adaptive/B, then ordinary/A;
- `ordinary_a_first`: ordinary/A, then adaptive/B;
- `ordinary_b_first`: ordinary/B, then adaptive/A.

Within-period orders are exactly 1 through 14 and the existing descriptor order
is exactly 1 through 28 within each arm. Each cell is a closed, plain object
containing only schema version, arm, period, material variant, within-period
order, opaque scenario workflow ID, and the version-three trial descriptor.
Cells, nested descriptors, assistive-technology configurations, and input
arrays reject custom prototypes, accessors, symbols, sparse entries, and
arbitrary metadata.

`StudyAssignmentStratumV2` is a separate closed object for the planned cohort,
participant experience, task familiarity, viewport, direction, reduced-motion
state, assistive-technology mode, and pressure condition. Participant experience
is explicitly `novice` or `expert`; it is not inferred from task familiarity.
The V2 assistive-technology vocabulary retains the V1 baseline and single-mode
configurations and adds `screen_reader_keyboard` plus
`magnification_forced_colors`. Those combined labels map to two enabled
descriptor booleans instead of being collapsed into mutually exclusive modes.
One protocol build uses one declared stratum across both product conditions so
those non-condition dimensions stay matched. `auditStudyAssignmentStrataV2()`
can prove that a content-free planned stratum list contains both experience
labels and both representative combined assistive configurations. It does not
prove recruitment, assignment, participant status, or human assistive-
technology acceptance.

`auditCognitiveStudyProtocolV2()` proves the exact arm/period mapping, per-arm
scenario and order coverage, matched non-condition descriptors, condition by
period balance, and material-variant by period balance. Its successful report
uses `conditionPeriodBalance: "complete"` and
`materialVariantPeriodBalance: "complete"`. It always reports
`scenarioSerialOrderBalance: "not_assessable"` because there is no checked-in
Latin or Williams schedule, and
`nonConditionFactorPairwiseBalance: "not_assessable"` because marginal factor
labels do not establish an orthogonal or pairwise-balanced experimental design.

The A/B labels do not establish task-variant equivalence. The version-two audit
also does not prove random assignment, human scenario review, human assistive-
technology acceptance, research governance, study execution, or participant
outcomes. Those claims remain explicitly listed as unproven in the audit
result.

`runCognitiveStudyProtocolDryRunV1()` exercises one valid complete marker path
for every roster cell and separately verifies valid completion, missing-marker,
open-interval, invalid-marker, aborted, timed-out, and invalidated outcomes. It
returns aggregate structural readiness only. It does not contain task
scenarios, recruit or classify participants, collect observations, persist
results, export data, or produce product evidence. The checked-in mapping and
passing audit do not prove that a person reviewed the scenarios or that a study
has received research-governance approval.

## Privacy and interpretation

The controller holds at most one constant-size aggregate trial in memory and
exposes only a versioned JSON-safe summary. It retains no event list, raw clock
readings, rationale text, decision identifiers, participant identifiers, plan
IDs, or surface IDs. It has no network, telemetry, browser-storage, filesystem,
native bridge, persistence, export, or automatic app/window-observation
integration.

The summary reports observable interaction structure. It must not be described
as a direct measure of cognitive load or working-memory capacity. This boundary
also does not provide participant consent, recruitment, retention, export, or
research-governance workflows. Those require separate review before any live
participant study.
