# ImageGen production record: SIM-IMG-V01 through SIM-IMG-V05

Generator: OpenAI built-in ImageGen
Reference inputs: none
Exact prompts: `../production-manifest.md`

| Asset | Selected ImageGen source | Final file | Dimensions | SHA-256 | QA |
|---|---|---|---:|---|---|
| SIM-IMG-V01 | `generated-image-source/019f5c27-28c7-7e71-a09a-66ce0f3c8643/exec-b4ae13a0-aa03-44ab-80c8-025f0a859356.png` | `../images/vertical/sim-img-v01-morning-calm-review.png` | 941 x 1672 | `c1ca43fb695f1f0f29399ebc9fd0c301a167c639b76cbb46d26782a8ee46ccb8` | Accepted; text-free, unbranded, privacy-safe calm review scene. |
| SIM-IMG-V02 | `generated-image-source/019f5c27-28c7-7e71-a09a-66ce0f3c8643/exec-dd74a02e-dc34-4ee3-be39-2737c8837139.png` | `../images/vertical/sim-img-v02-ask-naturally.png` | 941 x 1672 | `3737850061109e18d250edf8e201a333e06088c102f56d003e1112cb058731ab` | Accepted; natural question, blank screen, plausible hands. |
| SIM-IMG-V03 | `generated-image-source/019f5c27-28c7-7e71-a09a-66ce0f3c8643/exec-80840a6e-d71e-441c-a9c0-34f11f1bab1c.png` | `../images/vertical/sim-img-v03-visible-uncertainty.png` | 941 x 1672 | `1d739d49a613ba647a9937fff63e49560c2c0f9c41742b0bcaebae93e19f9c86` | Accepted; visible pause without a certainty claim. |
| SIM-IMG-V04 | `generated-image-source/019f5c27-28c7-7e71-a09a-66ce0f3c8643/exec-a41eafb0-ff9d-4b9b-93e2-707e29e003dc.png` | `../images/vertical/sim-img-v04-recovery-review.png` | 941 x 1672 | `f22907c0607b4fc0216f8b3a795f47cb7240cbc9f04ddb4a0846b821321fd8c8` | Accepted replacement; overlooked items remain a human review metaphor. |
| SIM-IMG-V05 | `generated-image-source/019f5c3c-b87f-7511-9b0e-5a83f9d272f9/exec-7f13dd8c-5892-4ac4-86df-309cb3edb03f.png` | `../images/vertical/sim-img-v05-local-evening.png` | 941 x 1672 | `7f51286efe0743f3e7aac9919597afa8475312366c08b33c6c17f4ce335d7947` | Accepted; contained evening work without cloud or guarantee iconography. |

All five files passed local decode, dimension, orientation, exact-hash, OCR, privacy, claims, anatomy, and visual-distinctness QA.
