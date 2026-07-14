# Static asset QA report

Date: 2026-07-13
Scope: 20 accepted ImageGen PNG masters

## Deterministic verification

- File count: 20 total, split 10 vertical and 10 horizontal.
- Decode: all 20 PNGs opened and verified with Pillow 12.2.0.
- Dimensions: every vertical is 941 x 1672; every horizontal is 1672 x 941.
- Aspect deviation: 0.0532% from 9:16 for verticals and 0.0531% from 16:9 for horizontals.
- Non-zero size: every file is between 1.5 MB and 2.1 MB.
- Exact duplicates: none; all 20 SHA-256 hashes are unique.
- Perceptual separation: 256-bit dHash minimum pair distance is 78 bits. The closest pair is SIM-IMG-H06 and SIM-IMG-V06, which remain visibly distinct in orientation, camera grammar, subject, and scene.
- OCR: Tesseract returned no readable text for any accepted master.

## Visual and claims inspection

All accepted files were opened locally at original resolution and reviewed individually and through the contact sheets. No accepted image contains a real email, inbox, name, address, calendar detail, customer record, product screenshot, generated claim copy, CTA, price, metric, rating, badge, logo, Apple mark, cloud/lock guarantee icon, neon hologram, or unsupported interface behavior.

Hands, faces, devices, envelopes, cards, trays, folders, and workspaces are visually plausible at intended ad scale. Screens are blank or device exteriors are unbranded. The scenes remain human-review metaphors and do not imply sending, moving, deleting, archiving, automatic recovery, attachment analysis, remote fetching, guaranteed accuracy, or hidden automation.

## Commands run

```bash
python3 <Pillow decode, dimension, SHA-256, and dHash verification script>
tesseract <each accepted PNG> stdout
sips -g pixelWidth -g pixelHeight <accepted PNGs>
```

All checks passed. Source-file hashes are in `SHA256SUMS.txt`; the final review boards are `static-contact-sheet-all.jpg`, `static-contact-sheet-vertical.jpg`, and `static-contact-sheet-horizontal.jpg`.
