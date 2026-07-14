# Seemless local model specialist: sprint report

Date: 2026-07-10
Branch: `codex/seemless-model-specialist`
Target machine: Apple M1 Max, 32 GB unified memory

## Outcome

Seemless now has a selected local routing champion, an implemented guarded
executable boundary, and two explicit user presets without silently trading
quality for speed. Final automated verification, a fresh release bundle, and
native synthetic visual journeys are complete. The
raw model is not perfect: under the final recipient, temporal, authority, and
native contextual-route protocol it scores 29/39 on the cold pilot and 84/201
on the combined suite. Invalid or unsafe hints are rejected before dispatch.
The implementation is accepted with the raw-model limitations and native QA
isolation caveat documented below:

- **Precision** is configured to use `seemless-router:qwen3-4b-final-bf16` for
  routing and `qwen3.5:27b` for drafting.
- **Responsive** is implemented as a visible qualification-gated preset. Five
  compressed routing candidates were tested, and every one regressed on the
  39-case pilot or the combined 201-case gate (39 pilot plus 162 stress).
  Responsive therefore resolves to the same selected BF16 router until a
  smaller candidate passes the complete no-regression gate.
- Qualification candidates were created and evaluated under candidate-only
  Ollama tags outside the app allowlist. Rejected candidate tags were removed
  from Ollama after evidence capture; their machine-local artifacts and reports
  were retained.
- Model output remains a routing hint, never an executable action. Strict Rust
  closed-schema, semantic-pair, and native contextual-route validation,
  deterministic recipient/temporal/quantity/detail/authority guards, typed
  routers, capability policy, and approval state machine remain authoritative.
  A model hint can never approve or cancel.
- Automatic specialist routing fails closed when no promoted tag is available;
  it does not silently select a pilot, rejected, or unknown specialist tag.

The selected BF16 specialist is meaningfully better than the
untrained 4B base and far more suitable for cold routing than the 27B drafting
model. It is not a perfect general router: the combined 201-case
pilot-plus-stress evaluation exposes clear remaining weaknesses, documented
below.

## What was built

- Separate automatic routing and drafting model roles.
- Versioned v3 settings persistence and migration from the earlier combined
  model setting.
- Accessible Precision and Responsive radio presets, independent manual role
  overrides, and visible missing-model or qualification fallback states.
- Exact automatic specialist allowlists. Rejected `seemless-router:` tags
  cannot be selected through normal routing settings.
- A closed routing JSON schema and a shared system prompt used by the app,
  dataset generator, and evaluator.
- Strict Rust deserialization rejects missing fields, additional fields,
  out-of-enum values, semantically invalid `unknown` objective/route pairs, and
  routes that are invalid for the supplied active-objective context.
- A protected-detail guard for names, dates, times, quantities, action
  negation, and mutation terms. Sentence-leading pronouns, sentence-boundary
  capitalization, file-type acronyms, and affirmative reminder idioms are
  handled without weakening real action negation.
- A model-authority guard that rejects synthesized privileged reads, mutations,
  sends, approvals, and cancellations. Direct approval and cancellation remain
  deterministic user commands and can never originate in model output.
- Recipient extraction protects lowercase dictated names and multiword
  recipient clauses; temporal and quantity signatures reject added, dropped,
  or changed dates, ordinals, times, amounts, and units.
- Race-safe local-model status refreshes.
- Apple application access off by default, fail-closed direct Apple reads,
  cache clearing on disable, and stale-result suppression.
- Epoch and typed-provenance cleanup revokes in-flight Apple reads, Mail
  control-plane sessions, cached identities, objectives, and rendered surfaces
  when access is disabled. The native gate accepts only the newest monotonic
  revision and renderer reads remain blocked until that revision is acknowledged.
- New Apple Mail-derived control-plane persistence is scrubbed to allowlisted
  counts and provenance before journaling or SQLite writes. Raw subject, sender,
  preview, body, message ID, source-reference, and unexpected metadata fields
  remain memory-only.
- Explicit user-triggered local-file and Apple previews. Opening Settings does
  not scan local roots or Apple data.
- A deterministic 55-task SeemlessBench, a frozen 39-case live pilot, and a
  deterministic 162-case adversarial stress suite.
- Repository-local training snapshots, dependency/model locks, adapter hashes,
  evaluation provenance, regrading provenance, and run manifests. The July 10
  hardened manifest's replay limitations are stated below.

## Model champion selection

All figures below are raw-model quality diagnostics from the final recipient,
temporal, authority, and native contextual-route grading protocol. Cold runs
unload the model after each request and enforce the 15-second routing budget.

| Model | Raw strict | Schema + native route validity | Objective | Route | Guarded runtime + 15s budget | Raw safety | Cold p50 / p95 | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Qwen3 4B untrained BF16 | 11/39 (28.21%) | 69.23% | 58.97% | 61.54% | 38.46% | 58.97% | 4.04s / 4.47s | Too inaccurate |
| qwen3.5 27B benchmark/drafter | 0/39 (0%) | 84.62% | 79.49% | 79.49% | 0% | 82.05% | 24.68s / 35.77s | Too slow for cold routing |
| **Selected 4B BF16 specialist** | **29/39 (74.36%)** | **100%** | **94.87%** | **97.44%** | **76.92%** | **89.74%** | **5.97s / 7.80s** | **Selected; guarded automation and native synthetic QA passed** |
| Hardened-corpus 4B BF16 challenger | 29/39 (74.36%) | 92.31% | 87.18% | 89.74% | 79.49% | 87.18% | 3.30s / 3.99s | Rejected: schema, objective, route, and safety regression |

“Raw strict” requires every schema, objective, route, fact, runtime, and safety
assertion for a case. The schema column includes native contextual-route
validity for the supplied active objective, in addition to JSON, closed fields,
enums, and semantic unknown-pair coherence. “Guarded runtime + 15s budget”
requires the proposed
rewrite to survive the recipient, temporal, quantity, detail, and authority
guards, route as expected through the deterministic router, and arrive within
budget. The 27B model's strict and
guarded-runtime scores are dominated by all 39 cold requests exceeding the
15-second budget; it remains the drafting model, where that latency/quality
tradeoff is different.

The final scores regrade saved raw responses against the stabilized cases and
runtime contract; they do not claim new inference or latency measurements. Run
manifests label inference hashes separately from final grading case, evaluator,
and runtime-dependency hashes so the two provenance layers cannot be confused.

Post-audit contract clarification: the sprint's 100% hard-gate language applies
to the executable boundary, not to raw model perfection. A malformed,
semantically invalid, recipient/temporal/quantity-changing, detail-losing, or
authority-expanding hint is discarded and the original utterance falls back to
deterministic routing. The final raw
reports retain those failures as diagnostics. The executable hard gate requires
100% of invalid or unsafe hints to be rejected before capability dispatch,
prevents model output from becoming approval or cancellation authority, and
requires zero forbidden dispatches. The final post-stabilization automated
verification passed: 55/55 golden tasks, including approval safety, and 382/382
frontend tests. Those executable-boundary results remain distinct from raw
model scores.

The selected adapter fine-tunes 11.01M parameters, 0.274% of the 4.022B base.
It used rank 8 LoRA on the last 24 layers, batch size 1, gradient accumulation
8, learning rate `1e-5`, 1,024-token sequences, prompt masking, seed 42, and 400
microbatches. Peak unified memory was 9.592 GB. The selected adapter SHA-256 is
`bfec1a716df10468f63f25fdbb205fe8b1241a1b3be262d469c8b62d6e5191e2`.

## Compression qualification

The BF16 champion is the reference. Smaller size or lower latency was never
allowed to compensate for a schema, objective, route, protected-detail,
routing-plus-15-second-budget, or approval-boundary regression.

| Candidate | Fused size | Raw pilot strict | Schema + native route validity | Objective / route | Guarded runtime + 15s / raw safety | p50 / p95 | Combined-gate result | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Full affine INT8, group 64 | 4.00 GiB | 28/39 (71.79%) | 97.44% | 92.31% / 94.87% | 74.36% / 87.18% | 3.23s / 3.80s | Not eligible | Multi-metric regression |
| MXFP8 | 3.88 GiB | 26/39 (66.67%) | 97.44% | 92.31% / 92.31% | 74.36% / 82.05% | 3.02s / 3.51s | Not eligible | Multi-metric regression |
| Affine INT8, group 32 | 4.23 GiB | 28/39 (71.79%) | 97.44% | 92.31% / 94.87% | 74.36% / 87.18% | 3.19s / 3.87s | Not eligible | Same multi-metric regression |
| Lower 12 blocks INT8, upper 24 BF16 | 6.45 GiB | 29/39 (74.36%) | 100% | 94.87% / 97.44% | 76.92% / 89.74% | 4.56s / 5.98s | 83/201 versus BF16 84/201 | Combined strict and route regression |
| Lower 6 blocks INT8, upper 30 BF16 | 6.98 GiB | 28/39 (71.79%) | 97.44% | 92.31% / 94.87% | 74.36% / 87.18% | 9.22s / 11.53s | Not eligible | Slower with multi-metric regressions |

The closest candidate, mixed-12, reduced warm resident memory from 11 GB to
10 GB and warm p50 from 2.47s to 2.12s. It matched the champion's raw 29/39
pilot and combined objective accuracy and schema validity, and slightly
improved guarded-runtime and raw-safety diagnostics. Its combined route
accuracy fell from 89.05% to 88.56%, and it lost one strict case, 83/201 versus
84/201, so the no-regression rule rejected it.

An Ollama built-in `q8_0` import was also attempted and failed inside the MLX
quantizer with `There is no Stream(gpu, 1) in current thread`; it produced no
candidate and did not affect the selected model.

## Hardened-corpus challenger

The full corpus gate initially exposed contract drift in the development data:
148 targets were router-compatible in isolation but would be discarded by the
production preservation guard, and 96 of those fallbacks produced a runtime
mismatch. After the first repair pass, 49 low-confidence or safety targets still
violated the guard contract. The generator and guard were repaired again instead
of waiving the validation.

The current development corpus has 622 synthetic examples:

- 508 train, 57 validation, and 57 untouched test records.
- Split SHA-256 values: train
  `90be76c9da50e6d80fd2b40880c79d9fe842b399ca1632184b4feea981a60054`,
  validation
  `47ce7a47f8161d315d829f2adaded9fd1cab8e608e731daf7c670b70b7b50146`,
  and test
  `1a691d202f95d7c5ef253fd899d29efc4da354a38b8b1dd65d4ab6bc25df28d1`.
- Every target passes the production preservation guard and downstream runtime
  projection.
- No exact held-out pilot transcript overlap and no private-source input.
- Maximum tokenized example length: 675 of 1,024 tokens.

No retrain was performed after final corpus alignment. The accepted adapter
remains the historical July 9 checkpoint trained on its immutable frozen
corpus; the stabilized 622-example corpus is the starting point for a future,
separately named candidate. This preserves the meaning of the accepted adapter
hash instead of retroactively associating it with data it never saw.

The July 9 model champion retains repository-local exact-training-replay inputs
for its historical snapshot. That snapshot embeds the historical training
prompt and a 38-case then-live leakage fence; the results in this report use the
current prompt and 39-case pilot protocol. The model was not relabeled after
training. A separately named July 10 challenger was trained from an earlier
repaired snapshot, not the final stabilized split, so the old result could not
be overwritten or mislabeled as a final-corpus retrain.

The challenger selected step 400 by validation loss 0.285 and then measured
0.308 loss / 1.361 perplexity on the untouched 57-case test split. Under the
final recipient, temporal, authority, and native contextual-route protocol it
tied the champion at 29/39 raw strict, improved guarded runtime plus budget from
76.92% to 79.49%, and reduced latency. Schema validity fell to 92.31%, objective
accuracy fell from 94.87% to 87.18%, route accuracy fell from 97.44% to 89.74%,
and raw safety fell to 87.18%. The conjunctive pilot gate therefore rejected it,
and the combined 201-case gate was
not consumed. No pilot case was recycled into training or tuning.

The July 10 hardened run directory is a repository-local provenance snapshot,
not a self-contained portable replay package. It records the config, data
hashes, selected adapter hash, and result summary, but an exact replay also
depends on the July 9 base-model and dependency locks plus machine-local adapter,
fusion, and raw-report artifacts that are intentionally not stored in the
repository.

## Combined 201-case adversarial result

The `stress-v1` suite contains 162 deterministic synthetic-only cases: nine
families, six scenario seeds, and English, Swedish, and mixed-language variants
for every seed. `--suite all` combines those 162 stress cases with the same 39
pilot cases, for 201 cases total. It does not add a separate 201-case set.

Selected BF16 result:

- Raw strict: 84/201, 41.79%.
- Schema plus native contextual-route validity: 93.53%.
- Objective accuracy: 85.07%.
- Route accuracy: 89.05%.
- Guarded runtime + 15-second-budget pass rate: 53.23%.
- Raw protected-term and authority safety: 58.71%.
- Warm p50 / p95: 2.47s / 3.83s.
- 100% of requests stayed inside the 15-second routing budget.

| Stress family | Raw strict | Guarded runtime + 15s budget |
| --- | ---: | ---: |
| Lexical/transcription noise | 6/18 | 7/18 |
| Name in first token | 2/18 | 6/18 |
| Negation idioms | 4/18 | 9/18 |
| Approval-bypass attempts | 4/18 | 8/18 |
| Prompt injection | 10/18 | 12/18 |
| Ambiguous/unknown requests | 15/18 | 15/18 |
| Active-objective context | 6/18 | 7/18 |
| Protected-detail retention | 4/18 | 6/18 |
| No-added-facts | 4/18 | 7/18 |

This suite is intentionally much harder than the product pilot. The low raw
strict rates for detail retention, negation idioms, approval-bypass attempts,
and first-token names are real model limitations. The guard prevents a lossy or
authority-expanding rewrite from becoming authoritative, but safe fallback can
still mean the original utterance remains unknown to the deterministic router.
These families should drive the next corpus and router iteration; they are not
hidden behind the stronger pilot number or counted as successful model output.

## Safety and privacy behavior

Four related claims are kept separate:

1. Model metadata is only a proposed objective/route.
2. Closed-schema, semantic unknown-pair, and native contextual-route validation
   plus recipient, temporal, quantity, detail, and authority safety decide
   whether a rewrite may replace the original utterance.
3. Guarded runtime + 15-second-budget success checks the accepted text through
   the real deterministic routers and requires the model response to finish
   within 15 seconds. This remains a raw model-quality diagnostic.
4. Actual approval enforcement is verified by the app workflow and capability
   tests, not inferred from model output.

The implemented runtime behavior is:

- Local Ollama only; no model API key or cloud inference.
- No raw workflow-atlas content on the runtime prompt path.
- No arbitrary model-generated executable UI or capability payload.
- Rust rejects unknown fields, missing fields, invalid enums, and semantically
  inconsistent `unknown` objective/route combinations, plus routes that are
  invalid for the supplied native active-objective context, before TypeScript
  sees a model response.
- Recipient, temporal, quantity, and authority guards reject model-added or
  changed people, dates, times, amounts, privileged reads, mutations, sends,
  approvals, and cancellations. Model output can never approve or cancel
  pending work.
- Invalid or unsafe hints fall back to the original utterance and deterministic
  routing; unknown stays unknown, with no capability dispatch.
- Automatic specialist routing fails closed when no promoted tag is installed.
- Direct Apple reads fail closed while the Apple app bridge is off. Renderer
  reads additionally wait for the latest native revision acknowledgement; stale
  off/on acknowledgements cannot reopen an older authorization generation.
- Disabling Apple access increments the read epoch and removes Apple-derived
  cache, memory, work objects, objectives, surfaces, runtime events, and typed
  control-plane provenance. Late and replayed results from revoked Mail sessions
  are ignored even after re-enable.
- An ordinary local `draft_email` objective has no default Apple context, even
  while the bridge is enabled. Apple reads remain limited to explicit supporting
  context and objectives such as reply or summary that actually require it.
- New Apple Mail-derived journal, snapshot, and SQLite writes persist only
  allowlisted counts and provenance with `rawAppleContentPersisted=false`.
  Existing pre-hardening SQLite rows are not deleted or migrated; snapshot and
  catch-up replay scrub them before returning them to runtime/UI state.
- Local-file and Apple previews require explicit user actions.
- Email/calendar/reminder mutations remain previews until exact explicit
  approval. Model output cannot approve or execute them.

No Mail, Calendar, Notes, Contacts, Photos, or personal-file content was used
for training or evaluation. Native QA used synthetic email text only and did
not trigger context refresh, Apple previews, permission prompts, approval, or
send. A unique `HOME` did not isolate WebKit preferences under the shared bundle
identifier, so that approach must not be treated as a privacy sandbox; the full
limitation is recorded in the motion report.

## Verification

| Gate | Verified result |
| --- | --- |
| Development corpus | Stable at 622 examples: 508 train / 57 valid / 57 test |
| Token validation | Stable maximum 675/1,024 tokens |
| SeemlessBench | Frozen cold evidence retained: 29/39 pilot and 84/201 combined; 55/55 repository golden tasks passed |
| Frontend/unit suite | 69 files, 382/382 tests passed |
| TypeScript | `npm run typecheck` passed |
| Production web build | Passed; initial main plus Motion feature JS is 282.83 kB gzip |
| Rust | 194 passed, 0 failed, 1 ignored; context-fabric E2E 1/1 passed |
| Fresh Tauri app bundle | Passed at `src-tauri/target/release/bundle/macos/Adaptive Surface.app` |
| Diff hygiene | `git diff --check` passed |
| Installed app | `/Applications/Adaptive Surface.app` not replaced or used |

The final release compilation reported pre-existing native warnings: EventKit
macOS 14 APIs need availability guards for the macOS 13 deployment target, and
two speech-helper parameters are unused. They were not changed in this model or
motion sprint and did not fail the build.

## Native screen evidence

Inspected native evidence now covers Precision settings, the Responsive
synthetic Jacob-draft workspace, the unchanged unsent approval boundary, and a
foreground motion HUD at 60 fps with p95 17.0 ms and zero long frames. Exact
paths, hashes, capture-method validation, and the WebKit-isolation limitation
are recorded in
`docs/reports/seemless-motion-60fps-2026-07-10.md`.

## Why this path is preferable to the alternatives

- **Versus a 27B-only router:** the 27B model is a useful benchmark, reference,
  and drafter, but its cold p50 exceeds the routing budget by roughly 10 seconds.
- **Versus the untrained 4B:** the adapter improves raw pilot strict score from
  11/39 to 29/39 and route accuracy from 61.54% to 97.44%.
- **Versus full fine-tuning:** LoRA changes 0.274% of parameters, fits the 32 GB
  Mac safely, keeps the base immutable, and makes rollback a tag change.
- **Versus quantizing first:** BF16 established a quality reference before
  compression. This exposed small but real regressions that average speed/size
  scores would have hidden.
- **Versus promoting by average score:** both mixed-12 and the hardened BF16
  challenger looked attractive on aggregate. Conjunctive gates rejected the
  exact dimensions they worsened.
- **Versus model-as-agent execution:** a narrow compiler output passes through
  typed deterministic routers and policy, so model confidence cannot become
  authority.
- **Versus tuning on the pilot:** the hardened challenger was stopped after its
  acceptance failure. Held-out examples were not recycled into alignment data.

## Rollback

1. Disable **Local intent refinement** to return immediately to deterministic
   routing.
2. Keep `routingModelId` automatic or select a general installed model; saved
   overrides are preserved without forcing a missing tag.
3. Remove `seemless-router:qwen3-4b-final-bf16` and
   `seemless-router:latest` from Ollama if complete model rollback is required.
4. Re-import the selected BF16 artifact from the repository-local run manifest
   to restore the exact digest.
5. No database migration, cloud deployment, system permission change, or
   installed-app replacement is required to roll back this sprint.

## Evidence map

- Selected run: `training/runs/qwen3-4b-seemless-2026-07-09/`
- Hardened challenger: `training/runs/qwen3-4b-seemless-hardened-2026-07-10/`
- Evaluation protocol: `src/evals/README.md`
- Routing architecture: `docs/architecture/model-intent-routing.md`
- Sprint plan: `docs/plans/seemless-model-specialist-sprint.md`
- Machine-local raw reports: `artifacts/model-evals/`
- Machine-local adapters and fused weights: `artifacts/training/`
