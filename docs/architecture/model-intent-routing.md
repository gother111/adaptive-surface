# Model Intent Routing

Adaptive Surface keeps partial voice handling local and immediate. Deterministic
routing renders first, then an optional local Ollama refinement can normalize the
final utterance into a routing hint.

## Provider

- Provider: Ollama on this Mac.
- Default base URL: `http://127.0.0.1:11434`.
- Override: `ADAPTIVE_SURFACE_OLLAMA_BASE_URL`.
- Status command: `load_local_model_status`.
- Refinement command: `refine_intent_local`.
- Recommended 32 GB model: `qwen3.5:27b` (`Q4_K_M`, 17 GB). It provides better
  memory headroom than the 35B variant while retaining current Qwen 3.5 routing,
  multilingual, and drafting capability. Requests set `think: false` and use
  bounded context and output budgets.
- Semantic search uses a separate embedding-capable model such as
  `nomic-embed-text`; capability inspection prevents it from being selected for
  routing or drafting.

## Routing Boundary

The model returns a compact JSON object with a routed utterance, objective kind,
route, confidence, reason, and warnings. That output does not execute actions.
Existing local objective routing, workspace routing, capability policy, and
approval gates still decide what the app may do.

Generation responses must match a closed JSON schema. The app constrains local
context and output size so a desktop request cannot consume the model's full
advertised context window by accident.

If Ollama is missing, unavailable, low-confidence, or returns invalid JSON,
Adaptive Surface falls back to deterministic local routing.

## Privacy Boundary

Model calls stay local to the configured Ollama server. The app does not require
or read a cloud model API key for model-intent routing.
