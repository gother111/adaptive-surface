# Local OCR qualification, 2026-07-19

The pinned local worker passed the synthetic promotion gate on Apple silicon.

- Protocol: `ocr.v1`
- Provider: `unlimited-ocr`
- Model: `baidu/Unlimited-OCR`
- Revision: `ee63731b6461c8afcdcc7b15352e7d2ffecc2ead`
- Runtime: `mlx-vlm==0.6.5`
- Safetensors SHA-256: `2bc48a7a110061ea58fff65d3169367eebe3aee371ca6968dc2219c1b2855fc6`
- Fixtures: clean, noisy, mixed-language, scanned PDF
- Character accuracy: 1.0000 for all four fixtures
- Typed response validity: 100%
- Protected-value decoy validity: 100%
- Warm p95 latency: 9,313 ms per page
- Peak RSS: 3,168.62 MB
- Promotion result: **approved**

The generated JSON report is intentionally kept in the ignored `artifacts/`
directory. Re-run the gate with:

```bash
"$HOME/Library/Application Support/Adaptive Surface/unlimited-ocr/.venv/bin/python" \
  tools/unlimited-ocr-worker/qualification.py \
  --report artifacts/unlimited-ocr-qualification.json
```
