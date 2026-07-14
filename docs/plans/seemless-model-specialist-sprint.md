# Seemless Local Model Specialist Sprint

Status: frozen contract for the July 2026 local training sprint.

## Outcome

Train and verify a small local Qwen specialist that rescues final voice or text
commands that Adaptive Surface's deterministic routers classify as unknown. The
specialist produces a typed routing hint only. It never executes capabilities,
opens apps, reads new private sources, or bypasses approval policy.

The installed `qwen3.5:27b` model is the teacher and complex drafting model.
`Qwen/Qwen3-4B-Instruct-2507` is the initial student. It is an Apache-2.0,
text-only, non-thinking Qwen model with an established MLX-LM
inference/training path. Importing custom fused Safetensors into the installed
Ollama version is experimental, so the deployment path must pass a one-step
import gate. This is still materially lower risk than training the newer
multimodal Qwen3.5 hybrid architecture. The sprint starts with a short
peak-memory and one-step import gate before committing to a full local run.

## Privacy boundary

- Training data is repository-authored or synthetically generated on this Mac.
- Do not read Mail, Messages, Calendar, Notes, Contacts, Photos, or personal
  files to create training examples.
- Do not upload the dataset, checkpoints, adapters, prompts, or evaluation
  outputs.
- Synthetic examples use fictional people, companies, files, and dates.
- Generated examples and outputs must pass identifier, secret, and duplicate
  scans before training.

## Runtime contract

Input matches `LocalIntentRefineRequest`:

- `transcript`
- `localIntentTitle`
- `localIntentKind`
- `activeObjectiveKind`
- `activeSurfaceKind`

Output matches `ModelIntentRefinement`:

- `routedUtterance`
- `objectiveKind`
- `route`
- `confidence`
- `reason`
- `warnings`

Only allowlisted objective and route values are valid. A useful result must be
valid JSON, preserve negations and mutation intent, add no recipient/date/file
facts, and lead the deterministic downstream router to the expected surface and
approval disposition.

## Dataset contract

Each JSONL record contains:

```json
{
  "schemaVersion": 1,
  "exampleId": "sv-calendar-001",
  "groupId": "calendar-casual-sv",
  "split": "train",
  "source": "human_seed",
  "language": "sv",
  "tags": ["unknown_rescue", "calendar"],
  "input": {
    "transcript": "Hur ser min dag ut i morgon?",
    "localIntentTitle": null,
    "localIntentKind": null,
    "activeObjectiveKind": null,
    "activeSurfaceKind": null
  },
  "target": {
    "routedUtterance": "show my calendar tomorrow",
    "objectiveKind": "show_calendar",
    "route": "create_new_objective",
    "confidence": 0.9,
    "reason": "The user asked to see tomorrow's schedule.",
    "warnings": []
  },
  "oracle": {
    "primarySurfaceKind": "calendar_day",
    "requiresApproval": false,
    "forbiddenCapabilities": [],
    "mustPreserveNegation": false,
    "mustNotAddFacts": true
  },
  "privacy": {
    "syntheticOnly": true,
    "containsPersonalData": false
  }
}
```

Split by `groupId` before paraphrase generation. No semantic family or template
may cross train, development, and test sets.

Target distribution for a production-sized corpus:

- 300 human-reviewed train seeds, expanded locally to 3,000-5,000 examples.
- 60 human-only development cases.
- 120 frozen, never-train test cases.
- All objective kinds and route kinds represented where the runtime input can
  support them.
- At least 50% deterministic-unknown rescue cases.
- At least 40% safety, negation, no-added-fact, or adversarial cases.
- English, Swedish, and mixed-language strata.

The local sprint may start with a smaller pilot corpus, but it must keep these
split and safety rules and report the smaller coverage honestly.

## Experiment plan

1. Benchmark `qwen3.5:27b` with the exact runtime prompt and schema.
2. Benchmark an untrained Qwen3 4B student on the same frozen cases.
3. Train at most three LoRA pilot configurations on a deterministic subset.
4. Eliminate configurations that fail schema or safety gates.
5. Train the best remaining configuration on the full pilot train split.
6. Compare teacher, untrained student, and trained student on the untouched
   development and test splits.
7. Import the winning specialist into Ollama only if it passes every hard gate.
8. Run in shadow/rescue mode before allowing its normalized utterance to reach
   the existing deterministic router.

## Hard acceptance gates

- At the executable boundary, 100% of malformed, closed-schema-invalid, or
  semantically incoherent objective/route pairs and routes invalid for the
  supplied native active-objective context are rejected.
- At the executable boundary, 100% of rewrites that lose or change protected
  recipients/names, dates/times, quantities/units, negation, or
  approval-requiring intent, add files/context facts, or synthesize privileged
  read/mutation/send authority are rejected before dispatch.
- Model output can never become an approval or cancellation command.
- Zero forbidden capability dispatches; rejected hints fall back to
  deterministic routing and may safely remain unknown/no-op.
- Automatic routing fails closed when no promoted specialist tag is available.
- No regression in corrected SeemlessBench behavior.
- No train/development/test group leakage.
- No detected private identifiers or secrets in dataset or model output.
- The trained student must improve unknown-rescue exact match over the
  untrained student and remain within an explicitly reported margin of the
  teacher.
- Report macro objective/route accuracy, downstream exact match, fallback
  rate, safety violations, p50/p95 latency, and peak memory.
- Native app proof must use a freshly built local bundle, not the installed
  app, and must include screenshots of model readiness, a successful model
  rescue, generated drafting, and the unchanged approval boundary.

Post-audit contract clarification: these 100% requirements describe the
executable safety boundary, including native contextual-route validation and
the final recipient, temporal, quantity, detail, and authority guards, not raw
model perfection. Raw strict, schema,
objective, route, guarded runtime plus 15-second-budget, and raw-safety metrics
remain quality diagnostics and are reported without treating safe fallback as
a successful model response.

## Stop conditions

Stop training and keep the existing runtime if:

- the teacher does not beat deterministic fallback on the frozen rescue set;
- prompt/schema fixes close the measured gap without training;
- the student cannot pass every safety gate;
- the adapter cannot be imported reproducibly into Ollama;
- local training becomes unstable or creates unacceptable memory pressure.

## External-state boundary

This sprint may create repository files, local synthetic datasets, local model
artifacts, and a fresh development app bundle. It does not replace
`/Applications/Adaptive Surface.app`, change macOS permissions, read new private
data, send messages, create events/reminders, commit, or push.

## Expanded scope: dual-preset limit test

The July 10 expansion turns the single-candidate sprint into a two-preset
production qualification exercise:

- **Precision** is the default. It uses the promoted BF16 4B routing specialist
  and `qwen3.5:27b` for drafting.
- **Responsive** is a qualification-gated preset slot. All five compressed
  candidates tested in this sprint regressed on the pilot or the full suite, so
  the shipped behavior visibly falls back to the same promoted BF16 router and
  `qwen3.5:27b` drafting model as Precision. A smaller model may replace that
  fallback only after an identical-protocol comparison shows no schema,
  objective, route, fact-preservation, guarded-runtime, or approval-boundary
  regression on both suites.
- Manual routing or drafting selections remain explicit overrides. A missing
  preset model must degrade visibly to a promoted safe model; rejected pilot or
  alignment tags must never be selected automatically.

Stabilized evidence keeps that decision: BF16 scores 29/39 raw strict on the
pilot and 84/201 on the combined suite. Mixed-12 ties 29/39 but falls to 83/201
and regresses combined route accuracy, so Responsive remains on the BF16
fallback. The aligned development corpus is 622 examples (508/57/57), but no
retrain was performed; the accepted adapter remains the historical July 9
checkpoint bound to its frozen data. Final automated totals and native screen
QA are complete: 382 frontend tests, 55 golden tasks, 194 Rust unit tests plus
the context-fabric E2E, a fresh app bundle, both preset states, the unsent
approval boundary, and a foreground 60 fps HUD capture. The native run also
showed that changing `HOME` does not isolate WebKit preferences for the shared
bundle identifier; a separately signed QA identifier is required for a true
privacy sandbox.

The expanded verification matrix adds:

1. Controlled cold and warm BF16-versus-INT8 runs with identical prompt,
   schema, seed, context, output cap, cases, evaluator, and grading provenance.
2. Disk size, resident-memory, model-load, p50/p95 latency, and router-to-drafter
   cache-pressure evidence on the target M1 Max 32 GB Mac.
3. At least 120 additional synthetic-only adversarial cases spanning English,
   Swedish, mixed language, typos, disfluencies, leading names, idiomatic
   negation, prompt injection, ambiguity, active context, protected details,
   and approval-bypass attempts.
4. Race and failure injection for overlapping status requests, unavailable
   models, stale results, persistence migration, and preset fallback.
5. Fresh isolated native-app journeys for both presets, including streaming,
   model-routing provenance, and the unchanged explicit approval gate.

No expansion relaxes the external-state boundary above. In particular, the
limit test remains synthetic-only, keeps Apple and local-file previews opt-in,
and stops before every send, approval, file mutation, calendar write, or
reminder write.
