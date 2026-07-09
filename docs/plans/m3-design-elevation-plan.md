# M3 Design Elevation Plan — "pretty, fluid, mesmerizing"

Status: implementation complete through WP-D5 on 2026-07-09. Frontend
acceptance is browser-verified; native-only camera-rig acceptance remains
separately gated because this cleanup did not launch the Tauri app. Product
owner chose m3.material.io as the reference. Planner: Claude Code session;
executor: Codex. Baseline screenshots are committed under
`docs/design/baseline/`.

## Direction

Adopt **Material 3 as the design system machinery**, keep **macOS as the
platform accent**:

| Adopt from M3 | Keep from macOS |
|---|---|
| Tonal color palettes from a seed (mineral indigo stays the seed) | System font stack (SF Pro) — M3 type SCALE, not Roboto |
| Color roles: primary/on-primary/…-container, surface-container-lowest→highest, outline/outline-variant | Traffic lights, overlay titlebar, native menus |
| Tonal elevation (surface tint levels, not shadow stacks) — aligns with the repo "borders before shadows" rule | Existing window behavior |
| Shape scale (xs 4 → full): 12–16 cards, 28 dialogs, full pills | |
| State layers (hover 8% / focus 10% / press 12% of on-color) | |
| M3 motion spec — standard easing = cubic-bezier(0.2,0,0,1) (already our token!), emphasized set, M3 Expressive springs for hero moments | Reduced-motion behavior already built |

"Mesmerizing" = M3 Expressive applied selectively — ONE hero moment per
surface, not constant spectacle (the fluid-motion plan's calm/non-bouncy
rule still governs everything that is not a hero moment):

- Window summon: existing entrance + tonal surface bloom.
- Mic listening: shape-morphing pill with the live waveform (exists) inside
  an M3 expressive container.
- Search results: container-transform from event card → expanded group.
- Onboarding scan: staggered tonal card reveal.
- Loading states: M3 shimmer, never spinners where shimmer fits.

## Grounding: baseline findings (updated as the tour completes)

1. BUG: onboarding does not auto-show on a zero-grant install (dismissal
   flag persists across builds and/or readiness race with a timeout toast).
2. BUG: raw error strings leak into user-facing toasts ("Cancelled: timeout").
3. Launch state is a void: no source health, no suggestions, no product
   argument. Empty ≠ minimal.
4. Toolbar hierarchy: "Camera off" pill crowds traffic lights; top-right
   cluster is utilitarian.
(…more per-surface findings appended after stations 2–6.)

## Work packages

- **WP-D1 — M3 token foundation.** Build-time script (node, using
  `@material/material-color-utilities`) generates tonal palettes from the
  indigo seed → CSS custom properties for all M3 color roles, light+dark,
  written into a generated `src/styles/m3-tokens.css` (committed, with the
  generator in `scripts/`). Shape/type-scale/state-layer/elevation tokens in
  `styles.css` @theme. Map existing semantic tokens onto M3 roles so every
  current component picks up the new system without per-component edits.
  Both themes verified. No component redesign yet.
- **WP-D2 — Shell & launch redesign.** The void becomes the product's
  opening: greeting, 2–3 suggested commands (source-aware), compact
  SourceHealthPanel, M3 search-bar treatment of the command input, single
  primary CTA. Fix BUG 1 (onboarding trigger: version the dismissal flag)
  and toolbar hierarchy. Hero moment: summon bloom.
- **WP-D3 — Component pass.** Buttons/inputs/cards/toasts/tooltips/badges to
  M3 shapes + state layers + tonal elevation. Fix BUG 2: toast taxonomy
  (product language, severity styling, raw errors only in a debug channel).
- **WP-D4 — Context Fabric surfaces in M3.** SearchWorkspace (event cards as
  M3 filled cards w/ container-transform hero), EvidenceDrawer (tonal
  side-sheet), OnboardingContextMap + PermissionCard (tonal card grid, scan
  reveal hero), Settings/Context sources (M3 list + switch patterns).
- **WP-D5 — Expressive layer + polish sweep.** Remaining hero moments,
  shimmer loading states, light-theme QA, density/typography pass over
  legacy surfaces (Brief/Decision/Approval/Adaptive).

## Acceptance model (new for this effort)

Every WP ships with BOTH:
1. The standard gates (typecheck, vitest, goldens — all stay green).
2. **Screenshot evidence**: the planner drives the app via the Codex
   camera rig and reads the images; a WP is not done until the planner's
   visual review passes against the bar: pretty (M3-faithful), fluid
   (motion rules hold), mesmerizing (the surface's hero moment lands),
   calm (no spectacle outside hero moments).

## Constraints

- All fluid-motion plan performance rules still bind (compositor-only
  animation, m.-only, reduced-motion, no per-keystroke animation).
- No gradients EXCEPT where M3 tonal surfaces require subtle tint layering
  (tonal elevation is implemented as solid computed colors, not CSS
  gradients — so effectively the no-gradient rule stands).
- No new deps beyond the pre-installed `@material/material-color-utilities`.
- macOS conventions preserved (fonts, window chrome, menus).
- Protected zones per AGENTS.md unchanged.

## Baseline verdict (2026-07-06 tour, screenshots in docs/design/baseline/)

Per-surface, judged against "pretty, fluid, mesmerizing" + the original
"calm, precise, premium, quietly technical" bar:

- **01 Launch (dark):** a void. No product argument, no source health, no
  suggestions. Toast leak ("Cancelled: timeout") bottom-right. "Camera off"
  pill crowds traffic lights. Verdict: calm ✓, premium ✗, mesmerizing ✗.
- **02 Search empty state:** fabric-visibility panel is the best content on
  screen (right instinct), but everything is wireframe-grade: dashed
  borders, flat gray boxes, dead side panels ("Context…nothing pinned",
  "Inspector stays quiet") that spend 40% of width saying nothing —
  the master prompt's "over-panelized / regions competing" hypothesis is
  CONFIRMED. Breadcrumb "Focus / Local-first scope / 1 checkpoints" is
  developer language.
- **05 Context Readiness Map:** honest copy, correct structure, zero
  ceremony — reads as a settings form. Step boxes flat; scan should be a
  hero moment. LAYOUT BUG: floating command bar + Speak button clip the
  pack cards (content hidden behind overlay).
- **06 Light theme:** coherent, soft canvas + white cards (June pass did
  its job), but flat: no tonal depth, hierarchy carried almost entirely
  by borders.

**Product gaps caught by the tour (fix inside D-WPs):**
- G1: granting a source does NOT trigger indexing — "Files: pavlosamoshko"
  granted, 0 objects indexed, search shows nothing. Grant → auto-index
  (metadata level) + progress visibility. (WP-D2)
- G2: typed command "open settings" does not route anywhere. (WP-D2)
- G3: raw error toasts persist indefinitely. (WP-D3)
- G4: bottom command overlay overlaps surface content — needs reserved
  space or auto-hide. (WP-D2)
- G5: onboarding auto-show blocked by stale dismissal flag across builds —
  version the flag. (WP-D2)

## 2026-07-09 completion checkpoint

- Restored the live partial-speech preview corridor: deterministic intent now
  creates the real typed surface before final transcription.
- Added stable shared surface identities across preview and workspace cards,
  plus presence-managed microphone entry/exit.
- Kept protected interaction gates and reduced-motion fallbacks intact.
- Corrected the local-model boundary so embedding-only models cannot be chosen
  for writing, and fixed chunked Ollama embedding-response decoding.
- Completed D3 through shared M3 buttons, inputs, badges, switches, tooltips,
  toast severity styling, and a product-language error boundary. Raw provider
  details now stay in the Debug HUD instead of leaking into product surfaces.
- Completed D4 with reusable filled-card, list-row, event-card, side-sheet,
  permission-card, and Settings patterns across Search, Evidence, Context Map,
  Permission, and Settings surfaces.
- Completed D5 with a reduced-motion-safe solid shimmer, legacy Brief,
  Decision, Approval, and Adaptive surface hierarchy, and a density/reflow pass.
- Verification: `npm run typecheck`, 273 Vitest tests, and `npm run build` pass.
  Codex internal-browser QA covered dark and light themes at 1280x720, compact
  reflow at 900x720, onboarding, Settings, Search-unavailable, and Brief, with
  zero browser console errors and no horizontal overflow.
- Native source scanning, native permission prompts, and native-only camera-rig
  screenshots were not exercised because the Tauri app was not launched.
