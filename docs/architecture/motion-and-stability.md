# Motion and Stability

Motion exists to explain what changed, what stayed, and where an object belongs.
The implementation uses semantic CSS tokens, typed presets, and Motion for React.

## Motion Tokens

`src/styles.css` defines semantic timing variables for control feedback, content updates, local expansion, structural movement, and stage morphs. `src/surface-system/motion.ts` exposes matching typed motion plans.

## Frame Budget

The interactive target is 60 frames per second, or 16.67 ms per frame. The
workspace rails and spatial runtime snap to their new layout state and use
Motion's FLIP projection for visible continuity, so movement is expressed with
compositor transforms rather than CSS transitions over `grid-template-*`,
`max-height`, `left`, `top`, `width`, or `height`. Layout and paint containment
bound invalidation to the adaptive grid and spatial canvas.

`src/components/motion/frame-budget.ts` exposes the shared budget constants,
pure cadence summarization, and a low-overhead visible-tab monitor. The Debug
HUD samples only while it is open, publishes once per second, and reports
observed fps, p95 frame time, and long frames. It is diagnostic evidence, not a
claim that hardware, background load, or WebView throttling can never miss a
frame.

Live partial speech creates a deterministic typed surface immediately. Stable
surface IDs are shared across preview, committed surface, and workspace cards so
Motion can preserve object continuity during a stage morph instead of treating
each state as unrelated content.

## Reduced Motion

Reduced motion plans remove transform travel and keep opacity, border, and background emphasis. CSS also respects `prefers-reduced-motion` globally.

The FLIP path is disabled when reduced motion is requested. Geometry changes
apply immediately while presence changes retain the existing 120 ms opacity
crossfade.

## Protected Interaction

Presentation reconciliation freezes relocation/removal while the user is typing, dictating, dragging, resizing, selecting, reading a new change, or operating a commit control.

## Shell Stability

The app shell uses five semantic zones:

- Continuity bar
- Context rail
- Stage
- Inspector rail
- Interaction dock

Context and inspector rails have persisted open/closed state. The stage keeps a stable reserved region so supporting context does not redefine the main artifact area.

Rail content slides and fades inside an already-mounted semantic zone. The
stage and rail bounds use shared 260 ms layout projection, and the voice bubble
uses the 210 ms emphasized tween rather than a bounce spring. Static blur was
removed from moving shell descendants so surface morphs do not carry an
expensive backdrop-filter layer.
