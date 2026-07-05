# Fluid Motion Plan — Shell + Core Surfaces

Status: approved for implementation (branch `feat/fluid-motion`, PR to main).
Scope: motion foundation + app shell + surface transitions + overlays. Remaining surfaces adopt the same primitives later.
Supersedes the aspirational parts of `docs/architecture/motion-and-stability.md` where they conflict; keeps its intent vocabulary.

## Goals

Replace every hard mount/unmount and `display:none` toggle in the shell path with smooth move / resize / morph / crossfade. Aesthetic reference: Wispr Flow's Flow Bar — dark, minimal, calm; smooth non-bouncy crossfades and fluid pill resize between compact and expanded states. No gradients anywhere (this pass also removes existing ones). No glow/colored shadows (already a design-system rule).

## Non-goals

- No native window changes (`transparent` stays `false`, no decoration changes). Window "summon" polish is CSS-only, keyed off Tauri window events.
- No tldraw-internal animation work.
- No animation of `width`/`height`/`top`/`left` in JS loops; no animated `backdrop-filter`.

## Performance ground rules (WKWebView-specific)

1. WKWebView caps JS `requestAnimationFrame` at 60fps (private WebKit flag, unfixable from Tauri). CSS transitions/animations on `transform`/`opacity` run on the compositor at native refresh (120Hz on ProMotion). Therefore: **CSS-driven for anything continuous or frequent** (rails, hover, geometry, listening indicator); **motion (JS) only for orchestration** — enter/exit sequencing, shared-element morphs, interruptible transitions — where 60fps is acceptable.
2. Animate only `transform` and `opacity`. Never animate layout properties, blur, or box-shadow at high frequency (box-shadow crossfade ≤ 200ms is fine).
3. `will-change: transform` applied just-in-time (on data-state change), removed after; never left on statically.
4. Never animate elements with `backdrop-filter`; fade a pre-blurred scrim's opacity instead.
5. Reduced motion: keep the global 1ms clamp in `styles.css`; in JS use `useReducedMotion()` → replace all translate/scale with 120ms opacity crossfade (Apple HIG pattern).
6. High-frequency interactions (keyboard-driven palette navigation, per-keystroke updates) get **no** animation.

## Library

Add `motion` (v12, `motion/react`). Use `LazyMotion` + `domMax` loaded via dynamic import so initial bundle stays lean; import `m.*` components only (lint-guard against bare `motion.*`). Motion is the only library covering `layout`/`layoutId` FLIP morphs + `AnimatePresence` exit animations with React 19 support. No react-spring, no auto-animate, no View Transitions dependency (system-WebKit version can't be guaranteed).

## Token unification (single source of truth)

`styles.css` `@theme` motion tokens become canonical; `src/surface-system/motion.ts` reads the same values (export a TS mirror object; one place documents that CSS is canonical). Final scale:

| Token | Value | Use |
|---|---|---|
| `--motion-control-feedback` | 110ms | hover/press/toggle color+shadow |
| `--motion-content-update` | 170ms | in-place content swap, crossfades |
| `--motion-local-expand` | 210ms | disclosure, bubble grow/shrink |
| `--motion-structural` | 260ms | rails, drawers, panel moves |
| `--motion-stage-morph` | 320ms | surface/stage switches |
| `--ease-standard` | cubic-bezier(0.2, 0, 0, 1) | default (ease-out family) |
| `--ease-emphasized` | cubic-bezier(0.32, 0.72, 0, 1) | drawers/sheets (iOS-sheet curve) |
| exit rule | exit ≈ 0.75 × enter, ease-out | all AnimatePresence exits |
| stagger | 30ms/item, total cap 400ms | list/card entrances |

Springs only for gesture-adjacent motion (mic bubble, future drag): `{ type: "spring", duration: 0.5, bounce: 0.15 }` — low bounce, per the calm/non-bouncy reference.

## New primitives — `src/components/motion/`

- `MotionProvider.tsx` — `LazyMotion` (dynamic `domMax`) + `MotionConfig` with reducedMotion="user"; mounted once in `App.tsx`.
- `presets.ts` — typed variants keyed by existing `MotionIntent` names (`content-update`, `local-expand`, `rail-open`, `stage-morph`, `commit-enter`, `commit-exit`…), durations read from CSS vars.
- `Presence.tsx` — thin `AnimatePresence` wrapper: `mode` prop, reduced-motion fallback to crossfade, `popLayout` support.
- `StaggerGroup.tsx` / `StaggerItem.tsx` — tokenized stagger (30ms, 400ms cap) replacing ad-hoc `animationDelay` math.
- `useJustInTimeWillChange` helper (or data-attr convention) for rule 3.

## Work packages

### WP-M1 — Foundation
Install `motion`; add primitives above; unify tokens; remove the `.surface-app` `linear-gradient` (flat token color) and audit for any other gradient; verify `--surface-glow` in `GazeFocusOverlay.tsx` against no-glow rule (replace with border/opacity treatment). Typecheck + tests green.

### WP-M2 — Shell & stage transitions
- `AppShell.tsx`: wrap `WorkspaceStage`/`SurfaceStage` swap in `Presence` — outgoing fades+scales to 0.985, incoming from 1.01→1, `--motion-stage-morph`, exits at 0.75×. `mode="wait"` unless crossfade proves clean.
- `SurfaceRenderer.tsx` / `SurfaceStage.tsx`: keyed `m.div` per surface kind with the same stage-morph variants; `SurfaceHeader` gets `layoutId="surface-header"` so title/status morph across surface switches (stretch — behind a flag if flaky).
- Empty-state ↔ populated swaps in `SurfaceStage` and `WorkspaceStage`: crossfade at `--motion-content-update`.

### WP-M3 — Workspace rails & grid (CSS-first)
- `WorkspaceGrid.tsx` + `styles.css`: rails stay mounted; replace `display:none` with animated collapse. Preferred: transition `grid-template-columns` (supported in current Safari) + rail inner content `transform: translateX` + opacity at `--motion-structural`/`--ease-emphasized`; fallback to width+transform on a wrapper if grid interpolation is janky in WKWebView. Content pane must visibly reflow smoothly, not jump.
- Stage viewport: `layout` animations on surface cards in the grid so relayouts (add/remove/resize of surfaces) FLIP-animate. Respect `reconciliation.ts` protected-interaction windows: defer relocation animations while the user is typing/dictating/dragging (wire `shouldDeferRelocation` into the layout-animation gate).
- Breakpoint swap at 1100px: same transition path so it morphs instead of jumping.

### WP-M4 — Overlays & voice HUD
- `CommandPalette.tsx`: replace `if (!open) return null` with `Presence`; scrim fades (`--motion-content-update`), panel translateY(8px)+scale(0.98→1) fade at 180ms enter / ~130ms exit. No animation on internal list navigation.
- `DebugHUD.tsx`, `DevDrawer.tsx`, gaze panel in `AppShell.tsx`: same pattern via shared preset (`local-expand` / `rail-open` intents).
- `FloatingMicButton.tsx`: the Wispr-style moment. Bubble (transcript/intent/error) animates size fluidly between states using `layout` on a persistent container — pill grows/shrinks rather than popping; content crossfades at `--motion-content-update`; low-bounce spring on expand. Listening state: waveform-ish CSS-only bar animation (transform scaleY, compositor-driven), replacing abrupt color flip.
- `tooltip.tsx`: add `data-[state=closed]:animate-out fade-out-0 zoom-out-95` exit.
- Toasts stay on sonner defaults.

### WP-M5 — Core surface content polish
- `AdaptiveSurface.tsx`: replace ad-hoc `animate-in ... animationDelay` stagger with `StaggerGroup`; section cards get `layout` so streaming updates resize smoothly; remove the raw inline mega-shadow in favor of `--shadow-elevated`.
- `BriefSurface` / `DecisionSurface` / `ApprovalSurface` / `SearchWorkspace`+`EvidenceDrawer`: list entrances via `StaggerGroup`; EvidenceDrawer empty↔populated crossfade + `layout` resize; approval action rows animate out on resolve (`commit-exit`).
- `SettingsSurface` / onboarding: `content-update` crossfade on load/refresh and step changes only — no full-page choreography.

### WP-M6 — Window summon polish (CSS-only)
On Tauri `focus`/window-shown event (hook into `useGlobalShortcut.ts` show path), toggle a root `data-summon` attribute: app content plays a 200ms opacity + scale(0.99→1) entrance. On Escape-hide, no exit animation needed (window hides natively).

## Failure/edge handling

Every Presence exit must be cancellable (AnimatePresence handles interruption); rapid surface toggling must not queue stale exits (key by surface id). Reduced-motion path tested for each WP. If `layoutId` header morph or grid-template transition misbehaves in WKWebView, ship the crossfade fallback — never block on a flourish.

## Verification (each WP, and final)

1. `npm run typecheck` and `npm test` green.
2. `npm run dev` manual pass: surface switch, rail toggle, palette open/close, mic bubble states, reduced-motion mode.
3. Grep gate: no `linear-gradient|radial-gradient|conic-gradient` in `src/` (except tldraw vendor CSS); no new `if (!open) return null` in shell/overlay paths.
4. Perf spot-check in `tauri:dev`: no animation of layout properties or blur; no long frames during rail toggle (Safari Web Inspector timeline if needed).

## Definition of done

Surface switches, rail toggles, overlays, and the mic HUD all move/resize/crossfade smoothly with tokenized timing; zero gradients; reduced-motion falls back to crossfades; typecheck/tests green; works offline in plain `npm run dev`.

## Precedence & coordination (added 2026-07-05, planner takeover)

This effort is now orchestrated by the Context Fabric planner (Claude Code
session). Binding rules:

1. **`feature/context-fabric` is the upstream authority.** Fluid-motion work
   implements SECOND and adapts to Context Fabric surfaces, never the
   reverse. Before each motion WP is dispatched, `feat/fluid-motion` is
   rebased/fast-forwarded onto the current Context Fabric tip.
2. **Scope extension (mandatory):** the motion pass must cover the Context
   Fabric surfaces that did not exist when this plan was drafted:
   `OnboardingContextMap` + `PermissionCard` (pack toggles, scan reveal),
   `SearchWorkspace` (result group entrances via StaggerGroup, empty-state
   crossfades), `EvidenceDrawer` (local-expand disclosure), and the
   Settings "Context sources" section (grant/revoke state changes at
   content-update speed). Same primitives, same tokens.
3. **Sequencing:** motion WPs (M1–M6) begin only after Context Fabric
   Sprint 6 lands. Original chunk briefs (/tmp/wp12.md, wp34.md, wp56.md)
   are superseded by planner-issued briefs derived from them.
4. Original execution attempt (WP-M1/M2, 2026-07-05) failed before any
   edits — no salvage needed; branch was empty and has been fast-forwarded.
