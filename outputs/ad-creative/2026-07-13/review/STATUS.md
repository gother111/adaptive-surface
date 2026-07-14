# Review surface status

The static review set is complete:

- `static-contact-sheet-all.jpg`: 20 accepted ImageGen assets.
- `static-contact-sheet-vertical.jpg`: 10 accepted portrait 9:16 assets.
- `static-contact-sheet-horizontal.jpg`: 10 accepted landscape 16:9 assets.
- `qa-report.md`: decode, dimension, orientation, hash, perceptual-distance, OCR, privacy, claims, and visual QA results.
- `SHA256SUMS.txt`: exact hashes for the 20 native PNG masters.

Every contact-sheet tile is rendered from an accepted native file and uses only deterministic asset-ID labels added during local review. Generated source images remain text-free and privacy-safe.

The video index remains prompt-and-shot-beat only. No video thumbnail exists because Flow produced no local video file; the exact shortfall remains 3 portrait and 2 landscape videos.
