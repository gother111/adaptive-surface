# Seemless advertising asset production

Date: 2026-07-13

## Confirmed outcome

- Completed static image files: **20**
  - vertical 9:16: **10**
  - horizontal 16:9: **10**
- Completed video files: **0**
- Static shortfall: **0**
- Video shortfall: **5** (3 portrait, 2 landscape)

No preview, prompt, disabled Create state, or inaccessible cloud result is counted as a completed asset.

## Product truth used for the campaign

The repository confirms a macOS-first, local-first, read-only email navigator that:

- accounts for Inbox, Junk, and Trash coverage;
- keeps unavailable or conflicting evidence visible as Unsure;
- shows evidence and deliberately avoids calibrated numeric confidence;
- does not send, move, archive, delete, mark, label, or open Apple Mail in the navigator flow;
- does not persist raw Mail content or send it to a cloud model;
- does not analyze attachments in the current version.

Campaign prompts preserve these boundaries and avoid automation, accuracy, privacy, speed, and outcome claims that the repository does not approve.

## Static production

The user clarified that the required static service was ImageGen, not Imagen. The final library therefore uses the OpenAI built-in ImageGen service and includes 20 purpose-made native PNG masters. No reference image, private data, repository screenshot, real email, calendar record, customer record, or production UI was uploaded.

Every image was opened locally and verified for decode health, intended orientation and aspect, non-zero dimensions, exact-hash uniqueness, perceptual separation, OCR-readable generated text, privacy safety, supported product posture, anatomy, objects, device geometry, and copy-safe space. One H04 result was regenerated with a stricter closed-device composition to remove visible keyboard glyphs.

## Remaining video blocker

Google Flow video generation was available with Omni Flash at 8 seconds, 1 output, and a 12-credit generation cost shown in the interface. Both the in-app Browser and the permitted Chrome fallback could configure the project, model, duration, output count, and aspect ratio. However, Flow's Slate prompt editor did not bind automated text input to application state. Typed or pasted text appeared only inside the placeholder node, and Create remained disabled. No video job was submitted, no credits were spent, and no preview is counted as a file.

## Durable production state

- `production-manifest.md`: all 25 planned assets with concepts, audiences, formats, exact prompt bodies, filenames, statuses, and QA notes.
- `images/vertical/`: 10 accepted 941 x 1672 ImageGen PNG masters.
- `images/horizontal/`: 10 accepted 1672 x 941 ImageGen PNG masters.
- `review/static-contact-sheet-all.jpg`: combined 20-asset review board.
- `review/static-contact-sheet-vertical.jpg` and `review/static-contact-sheet-horizontal.jpg`: orientation-specific contact sheets.
- `review/qa-report.md` and `review/SHA256SUMS.txt`: deterministic file QA and provenance checks.
- `prompts/static-explorer/`: canonical Ads Explorer prompt-pack output.
- `review/video-index.md`: approved Flow shot beats and exact missing-file state.

## Workspace path note

During production, macOS relocated the project from the vanished local Documents alias to the intact canonical iCloud Documents path. Work resumed only after the Git root, branch, existing tracked edits, and output tree were verified as the same project. No replacement alias or symlink was created. The durable local root is:

`./outputs/ad-creative/2026-07-13/`

No application code, dependencies, native permissions, installed apps, deployments, commits, or external publishing state were changed.
