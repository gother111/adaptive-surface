# Seemless 60 fps motion implementation, 2026-07-10

## Status

Implemented, bundled, and verified in a foreground native window. The live
frame-budget HUD reported 60 fps, p95 17.0 ms, and zero long frames. The
installed app was not launched or replaced.

## Product motion direction

The repository now records the existing product register in `PRODUCT.md`:
calm, precise, premium, and quietly technical. Motion is reserved for state,
continuity, feedback, and loading. Bounce, decorative choreography, and
movement during protected interactions remain out of scope.

The signature motion is object continuity: the stage, rails, spatial nodes, and
selected model preset visibly retain their identity when the surrounding UI
changes.

## Implementation

- Added a 60 fps contract: 16.67 ms/frame, a 55 fps smoothness floor, p95 and
  long-frame accounting, and background-throttling detection.
- Added a Debug HUD readout that samples only while the HUD is open and reports
  fps, p95 frame time, and long frames once per second.
- Replaced workspace `grid-template-*` and `max-height` CSS transitions with
  Motion FLIP projection on stable rail and stage elements.
- Replaced spatial surface transitions over `left`, `top`, `width`, and `height`
  with stable semantic `layoutId` projection.
- Kept all structural projection disabled during typing, dictation, dragging,
  and reduced-motion mode.
- Replaced the microphone's 500 ms bounce spring with the existing 210 ms
  emphasized product tween.
- Added a shared selection surface between Precision and Responsive presets and
  a reduced-motion opacity fallback.
- Removed static backdrop blur from moving workspace and runtime-header
  descendants.
- Removed backdrop blur from the animated command-palette and developer-drawer
  scrims so their full-window entrances do not force repeated background paint.
- Added layout/paint containment around the workspace and spatial canvas.
- Moved tldraw and its CSS behind a lazy Canvas surface boundary.
- Moved Motion's full `domMax` feature bundle behind its LazyMotion feature
  boundary and switched animated elements to the minimal `motion/react-m`
  entrypoint.

## Build evidence

Before this pass, the production build emitted:

- initial JS: 2,420.98 kB raw / 713.39 kB gzip
- global CSS: 147.93 kB raw / 26.55 kB gzip

After lazy Canvas and Motion feature splitting:

- main JS: 887.36 kB raw / 255.25 kB gzip
- Motion feature chunk: 84.09 kB raw / 27.58 kB gzip
- main CSS: 76.42 kB raw / 12.75 kB gzip
- Canvas JS, on demand: 1,438.80 kB raw / 429.33 kB gzip
- Canvas CSS, on demand: 72.00 kB raw / 13.81 kB gzip

The initial main plus Motion feature JavaScript is about 282.83 kB gzip,
inside the 300 kB product budget. Canvas weight is no longer paid by users who
do not open the canvas.

## Rendered browser QA

Target: `http://127.0.0.1:1420/`, 1280 × 720, normal-motion preference.

Verified through the Codex in-app Browser:

- Home rendered with no console errors.
- Settings rendered with Precision selected.
- Responsive could be selected through its radio control; the checked state,
  fallback explanation, and `Preset: Responsive` state all updated.
- The Debug HUD exposed `60 fps target · 16.67 ms/frame`.
- A deterministic email command rendered the workspace draft with recipient
  Jacob, subject `Friday availability`, and body `Friday works`.
- Context, stage, and inspector semantic regions remained present across the
  workspace surface.

The in-app Browser throttled `requestAnimationFrame` to about one frame per
second in its automation/background surface. The monitor correctly reports
that condition as `paused`, not as application jank. Its screenshot endpoint
also timed out three times. Native cadence and screenshots were therefore
verified separately in foreground app windows.

## Native visual and motion QA

The fresh release bundle was built at
`src-tauri/target/release/bundle/macos/Adaptive Surface.app`. The seven
user-owned `dist` paths ending in ` 2` were backed up before the build and
restored afterward. `/Applications/Adaptive Surface.app` was neither launched
nor replaced.

Verified in the fresh release bundle:

- Precision rendered as the selected default preset with the promoted BF16
  router and `qwen3.5:27b` drafter.
- Responsive selected through its native radio control, rendered its explicit
  qualification fallback, and kept the same guarded model roles.
- The Responsive synthetic command produced a reviewable Jacob email draft in
  7,899 ms with subject `Friday availability` and body `Friday works for me`.
- A subsequent Precision route exercised the deterministic fallback after a
  15,076 ms specialist timeout; the reviewable draft remained available.
- `send it` stopped at the explicit approval boundary and reported `No mail has
  been sent.` No approval or send action was performed.

For foreground cadence proof, the existing debug binary was placed inside a
temporary QA-only app wrapper so macOS accessibility could target it without
confusing it with the release bundle. The wrapper loaded the normal Vite dev
surface, was stopped after capture, and did not modify repository output or the
installed app. With the HUD open in the foreground, the native readout was:

- target: 60 fps / 16.67 ms per frame
- status: `smooth`
- measured cadence: 60 fps
- p95 frame time: 17.0 ms
- long frames: 0

Active transition sampling then exercised the full-window drawer and palette:

- drawer close: 60 fps, p95 18.0 ms, 0 long frames;
- first cold palette open: 60 fps, p95 18.0 ms, 1 long frame;
- warm palette reopen: 60 fps, p95 17.0 ms, 0 long frames.

The cold-start outlier is retained rather than averaged away. The monitor still
classified the interval as smooth, while the steady and warm transition paths
met the zero-long-frame target.

Native evidence:

| Evidence | SHA-256 |
| --- | --- |
| `docs/qa/screenshots/seemless-motion-60fps-2026-07-10/native-precision-settings.png` | `af9289823536c1e488b940a6f7aa8a703f9aa21a67b996fbbe1333035aa78497` |
| `docs/qa/screenshots/seemless-motion-60fps-2026-07-10/native-responsive-settings.jpg` | `cc86b5d84588b224e096d7a94fcbc9231256f48ff5e716fa967173da24414fe4` |
| `docs/qa/screenshots/seemless-motion-60fps-2026-07-10/native-responsive-workspace.jpg` | `2630fe2eb8df95854aa3ee01739f6dbe394ee68f617fdd1fdb87d267f48dc657` |

The inspected motion-HUD capture is intentionally omitted because it included
a machine-local account label. The timing measurements above remain the source
of truth for that run.

The generic macOS window-capture path intermittently omitted compositor
layers. Those invalid images were discarded after a second accessibility-based
capture showed the live window was complete. Only inspected clean captures are
listed above.

## Automated verification

- `npm test`: 69 files, 382 tests passed.
- `npm run typecheck`: passed.
- `npm run eval:golden`: 55/55 tasks passed.
- `npm run training:data`: passed, 622 examples, stable split hashes.
- `npm run training:tokens`: passed, maximum 675/1,024 tokens.
- `npm run build`: passed.
- `git diff --check`: passed.

The new focused contracts verify:

- synthetic 60 fps cadence is classified smooth;
- sustained 30 fps cadence is classified strained;
- one-frame-per-second browser throttling is classified paused;
- workspace CSS does not transition grid tracks or max-height;
- spatial nodes use FLIP rather than positional CSS transitions;
- the microphone path contains no spring or bounce;
- animated full-window overlays contain no backdrop blur;
- Canvas and full Motion features remain split from the main bundle.

## Native QA limitation

Launching the release binary with a unique `HOME` did not isolate WebKit
preferences because the bundle identifier still resolved to the existing
macOS web-data container. QA therefore avoided context refresh, Apple previews,
permission prompts, and private-source reads. It changed only the runtime
preset, restored Precision before exit, used synthetic command text, and
stopped before approval. A future fully isolated privacy test should use a
separately signed QA bundle identifier rather than relying on `HOME` alone.

## Rollback

The motion pass is frontend-only. Revert the files under
`src/components/motion/`, the FLIP changes in `WorkspaceGrid` and
`surface-runtime`, the Settings selection treatment, the lazy Canvas boundary,
and the associated tests/docs. No native permission, database, model, or
installed-app rollback is required.
