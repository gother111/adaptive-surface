# Motion and Stability

Motion exists to explain what changed, what stayed, and where an object belongs.
The implementation uses semantic CSS tokens, typed presets, and Motion for React.

## Motion Tokens

`src/styles.css` defines semantic timing variables for control feedback, content updates, local expansion, structural movement, and stage morphs. `src/surface-system/motion.ts` exposes matching typed motion plans.

Live partial speech creates a deterministic typed surface immediately. Stable
surface IDs are shared across preview, committed surface, and workspace cards so
Motion can preserve object continuity during a stage morph instead of treating
each state as unrelated content.

## Reduced Motion

Reduced motion plans remove transform travel and keep opacity, border, and background emphasis. CSS also respects `prefers-reduced-motion` globally.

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
