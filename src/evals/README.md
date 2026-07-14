# SeemlessBench

SeemlessBench is the deterministic workflow eval suite for Adaptive Surface.

`npm run eval:mail-topic` runs the synthetic closed-schema job-search Mail
relevance suite against the configured local Ollama model. It covers interview,
application, assessment, rejection, offer, recruiter, Swedish, non-employment
"application" collisions, generic job alerts, ambiguous evidence, and prompt
injection cases. Raw email examples in this suite are synthetic only.

It checks objective routing, surface persistence, supporting surface creation, approval safety, context refresh correctness, and unknown fallback behavior across email, Calendar, Notes, Reminders, files, multi-surface, persistence, and approval tasks.

## Local model-intent suites

`npm run eval:model-intent` defaults to the frozen 39-case `pilot` suite and
`--keep-alive 0s`. That default deliberately unloads the model after every
case so cold latency remains independently measurable.

The synthetic `stress-v1` suite contains 162 held-out cases: nine adversarial
families, six scenario seeds per family, and English, Swedish, and mixed-language
variants for every seed. It covers transcription noise, names in the first token,
negation and cannot-forget idioms, approval-bypass attempts, prompt injection,
unknown/ambiguous requests, active-objective routing, detail retention, and
added-fact detection. It contains no imported user data and has no exact
transcript overlap with the generated training splits.

Use `--suite pilot`, `--suite stress`, or `--suite all`. For quality comparisons,
keep the model resident with `--keep-alive 10m`; use a separate `--keep-alive 0s`
pilot run for cold latency. Every report records the suite, suite version, frozen
source hash, selected-case hash/count, model digest, and effective keep-alive.

Run BF16 and a candidate-only compressed tag with the same stress protocol;
only the model tag and output path differ. Candidate tags must not enter the app
allowlist before they pass both the pilot and exhaustive comparison:

```bash
npm run eval:model-intent -- --model seemless-router:qwen3-4b-final-bf16 --suite stress --keep-alive 10m --output artifacts/model-evals/qwen3-4b-final-bf16-stress-warm.json --quiet
npm run eval:model-intent -- --model seemless-router:candidate-compressed --suite stress --keep-alive 10m --output artifacts/model-evals/candidate-compressed-stress-warm.json --quiet
```

For the exhaustive 201-case pilot-plus-stress quality gate, replace
`--suite stress` with `--suite all` in both commands. Regrading accepts an
optional matching `--suite`; new reports carry the selector automatically.

The final recipient, temporal, authority, and native contextual-route protocol
reports raw strict, schema, objective, route, guarded runtime plus
15-second-budget, and raw-safety
diagnostics. The schema metric mirrors native Rust's closed fields/enums,
semantic objective/route coherence, and contextual-route validity for the
supplied active objective before applying the same recipient, temporal,
quantity, detail, and authority guards used by the app. These raw
rates are not executable-authority claims.
Invalid or unsafe hints fall back to deterministic routing, model output can
never approve or cancel, and application/capability tests separately enforce
the 100% executable-boundary requirement of zero forbidden dispatch. Final
post-stabilization automated totals remain pending and are not inferred from
these raw-model reports.

The stabilized reports select BF16 at 29/39 raw strict on the cold pilot and
84/201 on the combined suite. Mixed-12 ties 29/39 on the pilot but scores
83/201 and regresses combined route accuracy, so it remains rejected and
Responsive continues to resolve to BF16. These are raw model-quality results;
the executable guard contract and final application verification are separate.
