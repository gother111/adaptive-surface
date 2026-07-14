# ImageGen production record: SIM-IMG-H01 through SIM-IMG-H05

Generator: OpenAI built-in ImageGen
Reference inputs: none
Exact prompts: `../production-manifest.md`

| Asset | Selected ImageGen source | Final file | Dimensions | SHA-256 | QA |
|---|---|---|---:|---|---|
| SIM-IMG-H01 | `generated-image-source/019f5c28-18f8-7c40-bd67-473d4df66061/exec-127599ce-7bb2-45eb-af90-bb5c265a8302.png` | `../images/horizontal/sim-img-h01-wide-calm-coverage.png` | 1672 x 941 | `ec26b8af8cbafcfc6adc0a6b6ea862f8f0ed33a20202364e2d04256f566d81ba` | Accepted; wide calm coverage scene with blank screen and copy field. |
| SIM-IMG-H02 | `generated-image-source/019f5c28-18f8-7c40-bd67-473d4df66061/exec-112f7477-83d9-44e0-b8e3-aac7ed2113a5.png` | `../images/horizontal/sim-img-h02-natural-question.png` | 1672 x 941 | `009c9927fa2153ffaae82e1d35ea4d05fc82c3c8fe354736add60c8c6a318647` | Accepted; natural speaking gesture without waveform or magic effect. |
| SIM-IMG-H03 | `generated-image-source/019f5c28-18f8-7c40-bd67-473d4df66061/exec-cb6faa27-1d20-4131-8ba7-7a549fa22657.png` | `../images/horizontal/sim-img-h03-device-scale-private-work.png` | 1672 x 941 | `22f4e97016d6bdda7b717402d3beda60bfd3a359e1bcde0e453aa535a67f5620` | Accepted; contained device-scale evening scene. |
| SIM-IMG-H04 | `generated-image-source/019f5c07-6910-7812-b172-e64107986501/exec-b144f970-22fb-4a79-a0ae-7332c6ea83a1.png` | `../images/horizontal/sim-img-h04-evidence-on-desk.png` | 1672 x 941 | `91a6c86c771cd1bda317ad55137d846f7d5a5ba9da3b6a1faf672e3307bc13ad` | Accepted after regeneration; four blank cards, realistic hand, closed device corner, no keyboard glyphs. |
| SIM-IMG-H05 | `generated-image-source/019f5c28-18f8-7c40-bd67-473d4df66061/exec-80598df2-2267-4e37-a1ab-629580c7d9f1.png` | `../images/horizontal/sim-img-h05-no-hidden-gaps.png` | 1672 x 941 | `1f2eaa549d011167740a180a65711ad429970ab01b66f0b4a478bdb68dd8cd7f` | Accepted; every unlabeled folder remains visible, with no guarantee claim. |

All five files passed local decode, dimension, orientation, exact-hash, OCR, privacy, claims, anatomy, and visual-distinctness QA.
