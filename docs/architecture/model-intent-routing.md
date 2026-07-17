# Model Intent Routing

Adaptive Surface keeps partial voice handling local and immediate. Deterministic
routing renders first, then an optional local Ollama refinement can normalize the
final utterance into a routing hint.

## Model roles

- Provider: Ollama on this Mac.
- Default base URL: `http://127.0.0.1:11434`.
- Override: `ADAPTIVE_SURFACE_OLLAMA_BASE_URL`.
- Status command: `load_local_model_status`.
- Refinement command: `refine_intent_local`.
- Daily Mail synthesis command: `synthesize_daily_mail_local`, fixed to
  `qwen3.5:27b` and permitted only against a loopback Ollama host.
- Automatic routing and drafting are separate roles. Embedding-only models are
  excluded from both selectors.
- Semantic search uses a separate embedding-capable model such as
  `nomic-embed-text`; capability inspection prevents it from being selected for
  routing or drafting.

| Preset | Automatic routing order | Automatic drafting |
| --- | --- | --- |
| Precision (default) | `seemless-router:qwen3-4b-final-bf16`, then `seemless-router:latest` | `qwen3.5:27b` |
| Responsive | Qualification-gated to the Precision routing order | `qwen3.5:27b` |

Precision is the quality-first profile. Responsive is the user-facing slot for
a future smaller routing footprint, but currently resolves to Precision because
no compressed candidate passed both qualification gates. The fallback is
visible in Settings and does not weaken schemas, preservation checks, typed
capabilities, or approvals. A manual routing or drafting choice overrides that
role and is preserved when Ollama is offline or the tag is temporarily
unavailable. Installed general generation models can remain explicit manual
routing overrides, but unpromoted `seemless-router:` and
`seemless-email-assessor:` specialist tags are blocked from normal automatic
routing and general-generation selection.

Automatic specialist selection is an exact allowlist. Pilot, base, alignment,
and rejected quantization tags are not automatic fallbacks. If a preset model
is missing, the app tries the allowlisted preset fallbacks, then an installed
non-specialist generation model, and finally deterministic-only routing. The
fallback is visible in Settings and does not overwrite a saved manual choice.
General generation models may still be selected as explicit routing overrides;
experimental specialist tags remain available only to development tooling.

### Settings migration

Settings persist under `adaptiveSurface.settings.v3`. A v2 record migrates to
the Precision preset while retaining valid independent routing and drafting
choices. For a v1 combined general-model setting, the general model becomes the
drafting choice and routing remains automatic; role-specific legacy fields take
precedence when present. An unknown v3 preset falls back to Precision without
discarding valid role overrides.

## Routing Boundary

The deterministic pipeline always runs first. The specialist is called only to
rescue a final utterance that produced no actionable surface. It returns a
compact JSON object with a routed utterance, objective kind, route, confidence,
reason, and warnings. Rust applies strict closed-schema deserialization and
rejects semantically invalid `unknown` objective/route pairs and routes that are
invalid for the supplied native active-objective context. TypeScript then
applies recipient, temporal, quantity, detail-preservation, and model-authority
guards. That output does not
execute actions. Existing local objective routing, workspace routing,
capability policy, and approval gates still decide what the app may do.

Four related signals must not be treated as interchangeable:

| Layer | What it establishes | What it does not establish |
| --- | --- | --- |
| Model metadata and schema | The response passes JSON, closed-field/enum, semantic pair, and native contextual-route validation and exposes the model's proposed objective, route, confidence, reason, and warnings | Permission to execute or proof that the downstream app can route the text |
| Recipient, temporal, detail, and authority safety | Deterministic guards confirm that a proposed rewrite retained protected names and recipient clauses, dates, times, quantities, negations, and mutation terms and did not synthesize privileged reads, mutations, sends, approval, or cancellation | Correct objective routing or approval |
| Guarded runtime + 15-second budget | The evaluator applies the same guards, checks the resulting text with deterministic downstream routers, and requires the model response to finish within 15 seconds | Execution of a capability or end-to-end approval enforcement; this is still a raw model-quality diagnostic |
| Actual approval enforcement | Typed capability policy and the application workflow require the exact preview and user approval before a mutation or hand-back | Model quality; this boundary applies even when model metadata is wrong |

A rewrite that loses a protected detail or adds authority is discarded and the
original utterance remains authoritative. A model rewrite can never become an
approval or cancellation command. The downstream deterministic router, not the
model's objective or route fields, determines the rendered surface.
Model-intent evaluation never executes a mutation; approval enforcement is
verified separately through application and capability tests.

Daily Mail recap intent is a separate pure deterministic contract. Natural
English, Swedish, mixed, and noisy variants resolve to an exact local calendar
day, all configured accounts, Inbox/Junk/Trash, a read-only side-effect class,
and either compact command-center or detailed presentation. Explicit Mail
mutation language, single-message wording, absolute or partial-day dates,
unsupported relative windows, and competing sources fail closed. A guarded model hint may
help recognize a recap cue, but it cannot supply Mail grounding, date scope, or
authority. The resulting native scan and `seemless.email_dashboard.v1` surface,
not the routing model, remain authoritative.

After deterministic daily categorization, the exact `qwen3.5:27b` tag may
review one unresolved thread in an isolated request. Its assignment-only schema
contains one allowlisted category, one closed outcome, and owned evidence IDs.
It cannot emit or replace theme/action copy, action membership, counts, scope,
coverage, or layout. The UI labels this as Qwen assistance and discloses when
other unresolved threads remain deterministic.

## Intent-recognition improvement framework

Intent recognition is evaluated as preservation of a typed meaning frame, not
as selection of a visually plausible surface. The minimum frame is:

```text
domain + operation + slots + scope + side-effect class + confidence + evidence
```

Deterministic routing should normalize inflections and synonyms through shared
domain lexicons, generate resource hypotheses, resolve a declared capability,
and preserve every extracted slot through the adapter request. A capability
registry operation is considered supported only when a route, policy class,
adapter, result contract, and end-to-end eval all exist.

When deterministic handling returns `unknown` or a read-only unsupported result,
the future recovery boundary may make one model-assisted re-route attempt. That
attempt must remain bounded by the existing confidence floor, may target only
declared read capabilities, may never create an approval or mutation, and must
show model-re-routed provenance. Provider failure, permission failure, zero
matches, partial coverage, and unsupported scope remain distinct outcomes.

Intent-family evals must vary phrasing while asserting operation and slot
preservation, adapter invocation, searched scope, zero/one/many behavior,
permission and provider errors, active-objective precedence, and mutation
negatives. Golden tasks should assert typed command, adapter, and critical slots;
asserting only the rendered surface is insufficient.

Generation responses must match a closed JSON schema. The app constrains local
context and output size so a desktop request cannot consume the model's full
advertised context window by accident.

Routing uses greedy decoding, a fixed seed, a 4,096-token context, and a bounded
256-token response. Its Ollama `keep_alive` is `0s`: the 4B runner is released
immediately before a potentially much larger drafting request. This avoids
keeping multiple experimental runners resident in unified memory. If Ollama is
missing, unavailable, low-confidence, loses protected details, or returns
invalid JSON, Adaptive Surface falls back to deterministic local routing.
Automatic routing also fails closed when no promoted specialist tag is
installed; rejected or unknown specialist tags are not silently substituted.

## Preset qualification and stress evaluation

The BF16 router is the Precision reference and relative raw-quality champion.
It runs behind the guarded executable boundary, while overall release acceptance
remains provisional until final automated verification and fresh native screen
QA are complete. The final recipient, temporal, authority, and native
contextual-route diagnostics are not perfect: 29/39 raw strict on the cold
pilot and 84/201 on the combined suite. A compressed candidate may be added to
Responsive only after an identical-protocol
comparison shows no regression in raw strict score, schema validity, objective
or route accuracy, required/forbidden fact checks, guarded runtime plus
15-second-budget pass rate, raw safety, or approval-boundary application tests
on the 39-case pilot and then the combined 201-case gate (the same 39 pilot
cases plus 162 stress cases). Smaller disk, memory use, or latency alone is not
a qualification result. Qualification candidates were imported under
candidate-only Ollama tags outside the app allowlist; rejected tags were
removed from Ollama after evidence capture while machine-local artifacts and
reports were retained.

The sprint's original 100% hard-gate wording is clarified after the final
safety audit: 100% is enforced at the executable boundary, not claimed as raw
model perfection. Invalid or unsafe hints are rejected before dispatch, model
output cannot approve or cancel, and the executable contract requires zero
forbidden dispatch. Final post-stabilization automation is still pending. Raw
failures stay visible in the evaluation reports and may fall back to
deterministic unknown/no-op behavior.

The July 10 qualification tested five compressed artifacts. Full affine INT8,
MXFP8, affine INT8 group 32, and mixed-precision lower-6 all failed the final
recipient, temporal, authority, and native contextual-route pilot.
Mixed-precision lower-12 matched BF16 at 29/39 on the pilot but scored 83/201
versus BF16's 84/201 on the combined pilot-plus-stress
gate. A separately trained BF16 challenger on the repaired corpus tied 29/39
but regressed schema validity, objective accuracy, route accuracy, and raw
safety, so it also failed before the combined gate. Responsive therefore
remains visibly resolved to the selected Precision router.

The frozen `stress-v1` suite contains 162 synthetic-only cases: nine
adversarial families, six scenario seeds per family, and English, Swedish, and
mixed-language variants for every seed. It covers transcription noise,
first-token names, idiomatic negation, approval-bypass attempts, prompt
injection, ambiguity, active objectives, protected-detail retention, and added
facts. It does not import user data or scan local files.

The selected model's July 9 training snapshot embeds the historical training
prompt and used a 38-case then-live leakage fence. Current runtime evaluation
uses the updated prompt and a 39-case pilot. These are intentionally distinct:
the 201-case `all` selector is the current 39-case pilot plus the 162 stress
cases, not a separate set of 201 additional cases.

The current development corpus is stable at 622 examples (508/57/57) with a
675/1,024 maximum tokenized length, but it was not used to retrain the accepted
adapter. The July 9 adapter remains bound to its immutable frozen corpus; the
stable current split and hashes are recorded in `training/README.md` for future
candidates.

The live runner accepts:

- `--suite pilot` for the frozen 39-case baseline, `--suite stress` for the 162
  cases, or `--suite all` for all 201 cases.
- `--keep-alive 0s` for independently measured cold requests, or a positive
  Ollama duration such as `--keep-alive 10m` for matched resident-model quality
  and warm-latency comparisons.

For BF16-versus-INT8 qualification, keep the suite, prompt, schema, seed,
context window, output cap, keep-alive, evaluator, and grading provenance
identical. Change only the model tag and report path. Reports record the suite
version, selected-case hash and count, model digest, and effective keep-alive.
The exact commands are maintained in `src/evals/README.md`.

## Privacy Boundary

General routing and drafting use the configured Ollama server. Mail-content
assessment, topic classification, and daily synthesis additionally require that
server to resolve to loopback (`localhost` or a loopback IP); a remote override
returns a typed unavailable result before any Mail content is sent. The app does
not require or read a cloud model API key for model-intent routing. Mail-content
HTTP clients bypass proxies and reject redirects, but these controls do not
authenticate the process bound to the loopback endpoint or attest whether it
logs or persists received content. The configured listener is an explicit
trusted local data recipient.

Local-file and Apple previews are separate explicit user-triggered reads.
Opening Settings does not scan trusted folders or the personal index; the user
must choose `Refresh local context`. Apple previews additionally require the
`Apple app bridge` toggle and a user-triggered preview or an eligible routed
request. Enabling the bridge authorizes bounded Mail excerpts to be sent to the
user-configured trusted loopback Ollama recipient for local classification.
While the bridge is off, the capability boundary rejects refreshes.
Disabling it increments the renderer epoch, clears cached Apple context and
Apple-derived memory, work objects, objectives, typed-provenance surfaces, and
control-plane projections, and revokes the associated Mail session so late or
replayed results stay suppressed after re-enable. Native authorization is a
monotonic revision gate: the renderer fails closed immediately and reads resume
only after the newest desired revision is acknowledged; an older asynchronous
acknowledgement cannot reopen access.

An ordinary `draft_email` objective has no default Apple context, even while the
bridge is enabled. Reply, summary, or explicitly requested supporting context
may read Apple data only through the same acknowledged gate.

For new Apple Mail-derived control-plane writes, the durable boundary scrubs
artifact items, source references, message IDs, subjects, senders, previews,
bodies, and unexpected metadata. SQLite and the journal retain only allowlisted
counts and provenance. Existing pre-hardening SQLite rows are not deleted or
migrated; snapshot and catch-up replay scrub their runtime representation before
returning it to the frontend.

Training inputs, selection criteria, and reproduction commands are documented
under `training/`, with the repository-local selected-run snapshot under
`training/runs/qwen3-4b-seemless-2026-07-09/`.
