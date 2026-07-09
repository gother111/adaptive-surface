# Adaptive Surface model and motion hardening, 2026-07-09

## What changed

- Generation and embedding capabilities are detected independently.
- `qwen3.5:27b` is the recommended 32 GB local generation model. Inference is
  non-thinking and bounded for desktop latency and memory safety.
- Ollama chunked HTTP responses are decoded by the semantic embedding path, and
  complete provider failure is reported as failure rather than a green run.
- Partial dictation once again produces a typed live surface. Stable semantic
  surface IDs preserve continuity into committed and workspace states.
- The floating dictation control exits through Presence rather than disappearing
  through a hard conditional.

## Why

The installed `nomic-embed-text` model supported embeddings only, yet it was
presented as the routing and drafting model. Separately, the indexer could not
decode Ollama's chunked response framing. Together those defects caused generic
draft fallbacks and the misleading state "50,000 indexed, 0 embedded".

The motion system already had good tokens and primitives, but the primary
intent-to-preview-to-workspace corridor did not use them. Restoring that corridor
creates one meaningful product-level morph instead of adding decorative motion.

## Verification

Run:

```bash
npm run typecheck
npm test -- --run
CARGO_TARGET_DIR=target-codex cargo check
CARGO_TARGET_DIR=target-codex cargo test
npm run build
```

Then verify in the native app that Settings labels `qwen3.5:27b` generation-ready,
partial dictation forms a surface before commit, and a generated email replaces
the deterministic fallback without bypassing approval controls.

## Open follow-ups

- Complete M3 work packages D3 through D5.
- Add automated native visual capture for reduced-motion and light-theme runs.
- Sign and notarize distribution builds with a stable Developer ID identity.
