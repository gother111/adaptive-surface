# Active sprint: Seemless local model specialist

- Branch: `codex/seemless-model-specialist`.
- Promoted runtime: `seemless-router:qwen3-4b-final-bf16` and
  `seemless-router:latest`, digest `edaefee89e3394ec882f068d51ed1f34840f7e6f1813e857083610895ae36403`.
- Precision uses the BF16 4B router plus `qwen3.5:27b` drafting. Responsive is
  a visible qualification fallback to the same models.
- Five compressed candidates were rejected. The closest mixed-12 candidate
  tied BF16 at 29/39 on the final pilot but lost 83/201 versus 84/201 and
  regressed combined route accuracy.
- A July 10 hardened-corpus BF16 challenger selected step 400 at validation
  loss 0.285, then tied 29/39 pilot but regressed schema, objective, route, and
  raw-safety metrics; rejected before exhaustive evaluation.
- Current development corpus: 622 synthetic-only records; every target passes
  the production preservation guard and downstream router; max 675/1,024
  tokens. Split hashes are recorded in `training/data/seemless-router/manifest.json`.
  No retrain was performed; the accepted July 9 adapter and data remain frozen.
- Final post-stabilization gates passed: 382 frontend tests, 55 golden tasks,
  194 Rust unit tests plus 1 context-fabric E2E, dataset/token checks, typecheck,
  release bundle, and diff hygiene.
- Native QA captured Precision, Responsive, the unsent approval boundary, and a
  foreground 60 fps HUD. A unique `HOME` did not isolate WebKit preferences for
  the shared bundle identifier, so QA avoided private previews and context
  refresh; use a separately signed QA identifier for future strict isolation.
- Preserve unrelated duplicate artifacts ending in ` 2`. Their `dist/`
  entries were moved aside for builds and restored afterward.
- Do not replace `/Applications/Adaptive Surface.app`, commit, push, read
  private sources, or approve/send any mutation.
