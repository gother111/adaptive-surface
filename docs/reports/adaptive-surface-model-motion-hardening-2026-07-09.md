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
- Shared controls now use M3 shape, tonal, and state-layer roles.
- Context Fabric Search, Evidence, Onboarding, Permission, and Settings surfaces
  now use reusable M3 filled-card, list-row, event-card, and side-sheet patterns.
- Product-facing errors use calm fallback language while raw provider details
  are retained in the Debug HUD.
- Legacy loading and summary surfaces use reduced-motion-safe solid shimmer and
  the completed expressive hierarchy.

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
npm test
CARGO_TARGET_DIR=target-codex cargo check
CARGO_TARGET_DIR=target-codex cargo test
npm run build
```

Then verify in the native app that Settings labels `qwen3.5:27b` generation-ready,
partial dictation forms a surface before commit, and a generated email replaces
the deterministic fallback without bypassing approval controls.

Frontend completion verification on 2026-07-09:

- `npm run typecheck` passed.
- `npm test` passed: 55 files, 273 tests.
- `npm run build` passed.
- Internal-browser QA passed in light and dark themes at 1280x720 and at the
  compact 900x720 desktop viewport, with zero browser console errors.

## Open follow-ups

- Add automated native visual capture for reduced-motion and light-theme runs;
  native-app launch was outside this cleanup's approval boundary.
- Sign and notarize distribution builds with a stable Developer ID identity.
