# Local OCR layer

Adaptive Surface can make text in user-approved images and scanned PDFs searchable without sending the document to a remote service. OCR is a separate `ocr.v1` Context Fabric layer. It does not replace ordinary PDF/Office extraction, embeddings, generation, or action routing.

## Providers

- `unlimited-ocr` is the preferred provider. It uses `mlx-vlm==0.6.5` with `baidu/Unlimited-OCR` pinned to revision `ee63731b6461c8afcdcc7b15352e7d2ffecc2ead` on Apple silicon.
- `apple-vision` is the in-process reference and automatic fallback. It uses `VNRecognizeTextRequest` and CoreGraphics PDF rendering.
- `disabled` prevents new OCR runs. It does not erase OCR text already indexed.

The official Baidu Transformers path targets NVIDIA CUDA. This integration instead uses MLX-VLM's Apple-silicon implementation. PDFs are rendered and processed one page at a time. One-shot multi-page inference remains disabled because a failed long request is harder to resume and current long-document quality must be qualified separately.

## Permission and privacy boundary

OCR requires the existing Context Fabric Level 3 Content grant for the selected Finder source. It adds no trusted roots and no new macOS permission prompt.

The MLX worker binds only to `127.0.0.1:11436`. The Rust client requires plain loopback HTTP, bypasses proxies, rejects redirects, verifies the exact protocol/model/revision, caps request and response sizes, and sends file bytes rather than arbitrary worker-readable paths. The listener is unauthenticated, so the Settings UI explicitly treats the local process bound to that port as a trusted recipient. The worker does not access Context Fabric or action capabilities and does not retain request bodies or OCR output.

OCR output is untrusted text. A closed response schema, page/output bounds, control-character filtering, and a strict control-plane separation prevent model output from becoming an OS, shell, filesystem, AppleScript, network, or connector action.

## Storage and resumability

Each successful object records provider identity, exact revision, source modification time, page count, fallback state, and timing under `media.contentExtraction.ocr`. Text is capped for the object preview and FTS index. No OCR text is copied into the audit log. Changing the provider or changing the source file makes that object eligible again. Runs are backgrounded and checkpoint after every file.

Text-bearing PDFs with at least 80 extracted preview characters stay on the ordinary deterministic PDF extractor. OCR focuses on images and scanned/near-empty PDFs. A successful OCR update invalidates the old embedding so semantic search can rebuild against the new text.

## Runtime installation and rollback

`scripts/install-unlimited-ocr.sh` creates an isolated Python 3.12 environment under `~/Library/Application Support/Adaptive Surface/unlimited-ocr`, downloads the exact Hugging Face snapshot, verifies the 6,672,547,120-byte safetensors SHA-256, and registers a per-user LaunchAgent. The lightweight worker stays resident, loads the model only for a request, and unloads model memory after five idle minutes.

`scripts/uninstall-unlimited-ocr.sh` unloads the LaunchAgent and moves both the runtime and plist to the user's Trash. Source rollback is the inverse commit; indexed OCR text remains until the corresponding Context source is re-indexed or revoked through the existing Context Fabric lifecycle.

## Qualification gate

`tools/unlimited-ocr-worker/qualification.py` uses only generated fixtures. Promotion requires exact identity, 100% typed responses, no invented protected decoys, at least 97% clean/PDF character accuracy, at least 90% noisy/mixed character accuracy, warm p95 below 30 seconds per page, and peak worker memory below 16 GB. Failing a gate keeps Apple Vision as the safe runtime fallback and must be reported rather than hidden.
