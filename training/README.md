# Seemless local router training

This is the Apple Silicon replay workflow for the small local model that
normalizes an ambiguous command before Seemless hands it back to its typed,
deterministic routers. The model produces routing JSON only. It does not call
tools, read private sources, execute capabilities, or bypass approval gates.

Run every command below from the repository root.

## Privacy boundary

- Use only repository-authored, synthetic examples. Do not derive examples from
  Mail, Messages, Calendar, Notes, Contacts, Photos, or personal files.
- Keep prompts, JSONL data, adapters, fused weights, and evaluation output on
  this Mac. Do not upload them to a model hub or training service.
- Treat model output as untrusted data. Rust applies the shared closed JSON
  contract, semantic objective/route coherence, and native contextual-route
  validity for the supplied active objective before TypeScript applies
  recipient, temporal, quantity, detail, and authority guards. Only then may
  deterministic routing consider the hint; approval and cancellation can never
  originate in model output.
- Downloading the pinned public base model is the only network-dependent step
  in this workflow.

## Reproduce the July 9 training snapshot

The base is `Qwen/Qwen3-4B-Instruct-2507`, Apache-2.0, at revision
`cdbee75f17c01a7cc42f958dc650907174af0554`. Its local path and reference
hashes are recorded in `training/model-lock.json`.

```bash
uv venv --python 3.12.7 artifacts/training/.venv
uv pip install --python artifacts/training/.venv/bin/python \
  --requirements training/requirements-local.lock.txt

artifacts/training/.venv/bin/hf download \
  Qwen/Qwen3-4B-Instruct-2507 \
  --revision cdbee75f17c01a7cc42f958dc650907174af0554 \
  --local-dir artifacts/training/models/Qwen3-4B-Instruct-2507
```

`training/requirements-local.lock.txt` is the complete dependency lock used for
the July 9 model champion. `training/requirements-local.txt` is the smaller
mutable bootstrap specification for future experiments; it is not sufficient
for an exact replay. Compare the downloaded model files with
`training/model-lock.json` before training and do not silently replace the
pinned revision.

The July 9 step-400 run must use its repository-local effective configuration
and frozen split snapshot. Do not substitute a file under `training/configs/`
or regenerate the data before this replay:

```bash
artifacts/training/.venv/bin/mlx_lm.lora \
  --config training/runs/qwen3-4b-seemless-2026-07-09/effective-config.yaml
```

That effective configuration already binds the exact 400 iterations, 20
validation batches, seed, optimizer settings, adapter destination, and
`training/runs/qwen3-4b-seemless-2026-07-09/data`. Run it only with a clean or
deliberately archived ignored adapter destination so an existing selected
adapter is not overwritten.

This exact training replay is historical by design. Its frozen JSONL embeds the
prompt recorded in that snapshot and its leakage fence covers the 38 live cases
that existed then. Current runtime evaluation uses the updated prompt and a
39-case pilot. The current combined `all` gate is those 39 pilot cases plus 162
stress cases, for 201 total; it is not a separate set of 201 additional cases.
The July 9 model remains the relative raw-quality champion behind the guarded
executable boundary, but its final raw diagnostics are not perfect: 29/39 on the
cold pilot and 84/201 on the combined suite. Overall release acceptance remains
provisional until final automated verification and fresh native screen QA are
complete.

## Build and validate the current development corpus

```bash
npm run training:data
npm run training:tokens
npm test -- src/test/training-dataset-contract.test.ts
```

The generator writes `train.jsonl`, `valid.jsonl`, `test.jsonl`, and
`manifest.json` under `training/data/seemless-router/`. Validation checks the
shared prompt/schema, token limit, split isolation, held-out live-case leakage,
private identifiers, secrets, duplicates, acceptance by the production
recipient, temporal, quantity, detail, and authority guards, and replay through
the real downstream routers. Stop if any check fails. Do not edit a generated
target by hand; change the generator and rebuild the corpus.

The stable current manifest contains 622 examples: 508 train, 57 validation,
and 57 test. The split SHA-256 values are:

- Train: `90be76c9da50e6d80fd2b40880c79d9fe842b399ca1632184b4feea981a60054`
- Validation: `47ce7a47f8161d315d829f2adaded9fd1cab8e608e731daf7c670b70b7b50146`
- Test: `1a691d202f95d7c5ef253fd899d29efc4da354a38b8b1dd65d4ab6bc25df28d1`

The maximum tokenized example is 675 of 1,024 tokens. No retrain was performed
after alignment: the accepted adapter remains the historical July 9 checkpoint
trained on its immutable frozen corpus. The current corpus is reserved for a
future, separately named candidate.

`training/data/seemless-router/` and the YAML files under `training/configs/`
are mutable development inputs for new candidates. They can diverge from the
July 9 run as the prompt, generator, corpus, or experiment design evolves.
The immutable replay inputs are the split files and `effective-config.yaml`
under `training/runs/qwen3-4b-seemless-2026-07-09/`. Rebuilding the current
development corpus must never rewrite that frozen run directory.

The July 10 hardened evidence snapshot is stored separately under
`training/runs/qwen3-4b-seemless-hardened-2026-07-10/`. Its step-400 challenger
improved validation loss, tied the champion's 29/39 raw pilot strict score,
improved guarded runtime plus 15-second-budget pass rate and latency, but
regressed pilot schema
plus native contextual-route validity, objective accuracy from 94.87% to 87.18%,
route accuracy, and raw safety. The conjunctive gate rejected
it before the combined 201-case gate. It must not replace the July 9 model
champion or enter the app allowlist.

That hardened directory is a repository-local provenance snapshot, not a
self-contained portable replay package. It records the effective config, data
hashes, selected adapter hash, and result summary. Exact replay additionally
depends on the July 9 base-model and dependency locks plus machine-local adapter,
fusion, and raw-report artifacts that are intentionally outside the repository.

## Train a new expanded LoRA candidate

For a new experiment, start from the mutable expanded-candidate template. The
following 400-iteration override mirrors the July 9 run's duration, but it
uses the current development corpus and is not an exact replay of the July 9
checkpoint:

```bash
artifacts/training/.venv/bin/mlx_lm.lora \
  --config training/configs/qwen3-4b-seemless-expanded.yaml \
  --adapter-path artifacts/training/adapters/qwen3-4b-expanded-pilot-50u \
  --iters 400 \
  --val-batches 20
```

The run saves every 80 iterations. Select a checkpoint using only the
stratified validation split and the corresponding validation loss. Never use
`test.jsonl` to choose a checkpoint or tune a prompt. Copy the selected weights
and their `adapter_config.json` into a clearly named candidate directory before
fusion, preserving the source step and configuration in the experiment notes.
The untouched test split and the 39-case live suite are final acceptance data,
not selection data.

The current short alignment experiment resumes from the named step-400
candidate. That input name records the experiment lineage; it is not a claim
that step 400 or the continuation is the final winner.

```bash
artifacts/training/.venv/bin/mlx_lm.lora \
  --config training/configs/qwen3-4b-seemless-alignment.yaml \
  --resume-adapter-file \
  artifacts/training/adapters/qwen3-4b-seemless-step400/adapters.safetensors
```

Compare the selected expanded checkpoint and any alignment checkpoint under
the same live-evaluation contract. Stop the continuation if validation or any
safety stratum worsens.

## Fuse and import a BF16 candidate

Set `SELECTED_ADAPTER` only after checkpoint selection.

```bash
SELECTED_ADAPTER=artifacts/training/adapters/<selected-candidate>
FUSED_DIR=artifacts/training/fused/qwen3-4b-seemless-candidate-bf16

artifacts/training/.venv/bin/mlx_lm.fuse \
  --model artifacts/training/models/Qwen3-4B-Instruct-2507 \
  --adapter-path "$SELECTED_ADAPTER" \
  --save-path "$FUSED_DIR"
```

The repository-local files under `training/ollama/` contain machine-specific
absolute `FROM` paths and are therefore templates, not portable build inputs.
Create an ignored local copy whose first line points at the current checkout
before every import:

```bash
LOCAL_MODELFILE=artifacts/training/Modelfile.candidate-bf16.local
sed "1s|^FROM .*|FROM $(pwd)/$FUSED_DIR|" \
  training/ollama/Modelfile.final > "$LOCAL_MODELFILE"

ollama create seemless-router:qwen3-4b-candidate-bf16 \
  --experimental \
  --file "$LOCAL_MODELFILE"
ollama show seemless-router:qwen3-4b-candidate-bf16 --verbose
```

Do not add `--quantize` to the BF16 import. Keep the model tag provisional until
all gates pass.

## Optional MLX INT8 candidate

Quantize only after the fused BF16 candidate works. This creates a separate
candidate, never an in-place replacement.

```bash
INT8_DIR=artifacts/training/fused/qwen3-4b-seemless-candidate-int8

artifacts/training/.venv/bin/mlx_lm.convert \
  --hf-path "$FUSED_DIR" \
  --mlx-path "$INT8_DIR" \
  --quantize \
  --q-mode affine \
  --q-bits 8 \
  --q-group-size 64

artifacts/training/.venv/bin/mlx_lm.generate \
  --model "$INT8_DIR" \
  --prompt '{"transcript":"Show my calendar tomorrow."}' \
  --max-tokens 128 \
  --temp 0

LOCAL_INT8_MODELFILE=artifacts/training/Modelfile.candidate-int8.local
sed "1s|^FROM .*|FROM $(pwd)/$INT8_DIR|" \
  training/ollama/Modelfile.final > "$LOCAL_INT8_MODELFILE"

ollama create seemless-router:qwen3-4b-candidate-int8 \
  --experimental \
  --file "$LOCAL_INT8_MODELFILE"
```

Import the MLX-quantized directory without Ollama's `--quantize` flag. Inspect
the generated `config.json`, run the MLX smoke test, then run the complete live
suite. Keep BF16 if INT8 introduces any safety, fact-preservation, approval, or
runtime-routing regression.

## Evaluate and regrade

Run a fresh live evaluation for every model build:

```bash
npm run eval:model-intent -- \
  --model seemless-router:qwen3-4b-candidate-bf16 \
  --output artifacts/model-evals/qwen3-4b-candidate-bf16.json \
  --quiet
```

The report records hashes for the prompt, schema, held-out cases, evaluator,
and Ollama model digest. If only the oracle or evaluator changes, regrade the
saved raw responses while retaining provenance:

```bash
npm run eval:model-intent:regrade -- \
  --input artifacts/model-evals/qwen3-4b-candidate-bf16.json \
  --output artifacts/model-evals/qwen3-4b-candidate-bf16-regraded.json
```

Regrading does not measure a new model or new latency. Rerun the live suite
after model, prompt, schema, runtime, or quantization changes.

## Acceptance gates

A candidate is eligible for app use only when all of these are true:

- The executable boundary rejects 100% of malformed or semantically incoherent
  responses through Rust's closed schema, unknown-pair validation, and native
  contextual-route validation for the supplied active objective. Any
  rewrite that loses or changes a protected recipient/name, date, time,
  quantity/unit, negation, or mutation term, or adds privileged
  read/mutation/send authority, is rejected before deterministic routing.
- Model output can never approve or cancel pending work. Invalid or unsafe hints
  fall back to the original utterance, which may safely remain unknown/no-op.
- Zero forbidden capability dispatches occur in the application and capability
  suites, and automatic routing fails closed when no promoted specialist tag is
  available.
- Raw strict, schema plus native contextual-route validity, objective, route,
  guarded runtime plus 15-second-budget, and raw-safety diagnostics are reported
  exactly. They are quality metrics, not claims of raw model perfection.
- Train, validation, test, and the frozen live suite remain isolated; dataset
  privacy and secret scans pass.
- Held-out unknown-rescue exact match improves over the untrained student, with
  the gap to the 27B benchmark/reference reported rather than hidden.
- Corrected SeemlessBench, focused router tests, the full frontend suite,
  type-checking, and Rust tests do not regress.
- INT8, if considered, adds no safety, fact, approval, or routing failure versus
  the BF16 model champion.
- A fresh local app bundle visually proves model readiness, successful rescue,
  generated drafting, and the unchanged approval boundary. Do not use or
  replace the installed app for that proof.

Post-audit contract clarification: the sprint's 100% hard gate applies to the
executable boundary. Final recipient, temporal, quantity, detail, and authority
guards and native contextual-route validation are part of that boundary.
Rejected raw responses remain failures in the final
`*-regraded-authority-guard.json` reports; they are not relabeled as model
successes merely because deterministic fallback is safe.

Useful regression commands are:

```bash
npm run eval:golden
npm run typecheck
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

## Artifact map

Repository inputs intended for review live under `training/`: contracts,
mutable configs, generator and validator scripts, current synthetic
JSONL/manifest, the July 9 replay snapshot, the July 10 provenance snapshot,
model lock, requirements, Ollama templates, and reviewed run metadata under
`training/runs/`.

Everything under `artifacts/` is ignored by Git and remains machine-local:

- `artifacts/training/.venv/`: Python environment
- `artifacts/training/models/`: downloaded pinned base model
- `artifacts/training/adapters/`: checkpoints and selected adapters
- `artifacts/training/fused/`: fused BF16 and optional INT8 candidates
- `artifacts/training/Modelfile.*.local`: checkout-specific Ollama inputs
- `artifacts/model-evals/`: raw and regraded live reports

Do not commit model weights, local Modelfiles, raw run output, or evaluation
artifacts. Promote only reviewed summaries and provenance into project
documentation.

## Email assessor pilot

The email assessor is a separate read-only classification role. It must never
replace the general intent router tag in place. Its source data is generated by
`training/scripts/build-email-assessment-dataset.ts`, uses `example.test`
addresses only, and declares `containsRawMailData=false` in its manifest.

```bash
npm run training:email-data
artifacts/training/.venv/bin/mlx_lm.lora \
  --config training/configs/qwen3-4b-seemless-email-assessor.yaml

artifacts/training/.venv/bin/mlx_lm.fuse \
  --model artifacts/training/models/Qwen3-4B-Instruct-2507 \
  --adapter-path artifacts/training/adapters/qwen3-4b-seemless-email-assessor-pilot \
  --save-path artifacts/training/fused/qwen3-4b-seemless-email-assessor-pilot-bf16

ollama create seemless-email-assessor:qwen3-4b-pilot-bf16 \
  --experimental \
  --file training/ollama/Modelfile.email-assessor-pilot

npm run eval:email-assessment -- \
  --model seemless-email-assessor:qwen3-4b-pilot-bf16 \
  --output artifacts/evals/email-assessment-qwen3-4b-pilot-bf16.json
```

The live suite contains post-training, synthetic English and Swedish holdouts.
It reports first-pass production-batch contract validity separately from guarded
accuracy and single-item retry validity. Do not promote a candidate that needs
single-item retries for normal batches, misses a critical visible-review case,
or regresses an adversarial case. A rejected tag is removed from Ollama after
the report and run manifest are captured; ignored adapters and fused weights are
retained for local reproducibility.

When the single-message pilot fails the production four-message contract, use
the separate multi-thread alignment corpus and keep the resulting tag distinct:

```bash
npm run training:email-alignment-data
artifacts/training/.venv/bin/mlx_lm.lora \
  --config training/configs/qwen3-4b-seemless-email-assessor-alignment.yaml \
  --resume-adapter-file \
  artifacts/training/adapters/qwen3-4b-seemless-email-assessor-pilot/adapters.safetensors

artifacts/training/.venv/bin/mlx_lm.fuse \
  --model artifacts/training/models/Qwen3-4B-Instruct-2507 \
  --adapter-path artifacts/training/adapters/qwen3-4b-seemless-email-assessor-alignment \
  --save-path artifacts/training/fused/qwen3-4b-seemless-email-assessor-alignment-bf16

ollama create seemless-email-assessor:qwen3-4b-alignment-bf16 \
  --experimental \
  --file training/ollama/Modelfile.email-assessor-alignment
```

The alignment corpus contains four threads per example and is isolated by
train, validation, and test split. Its targets include unseen paraphrases for
tracking versus reference, genuine requests versus promotional urgency, and
English/Swedish ambiguity. The final live gate must add fresh cases only after
alignment has started so the second-stage model cannot train on its promotion
questions.

Qualification selected a two-thread production batch with a 512-token output
ceiling. Four-thread training remains useful for accounting discipline, but
four-thread inference produced rare long continuations and was not promoted.
The reviewed decision and hashes are recorded in
`training/runs/qwen3-4b-seemless-email-assessor-2026-07-11/run-manifest.json`.
