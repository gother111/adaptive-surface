# Frontend Design System

Adaptive Surface now uses semantic CSS tokens as the source of visual truth. Component code should consume tokens through Tailwind theme names or shared classes such as `surface-panel`, `surface-subpanel`, `surface-row`, `surface-toolbar`, and the motion classes in `src/styles.css`.

## Theme Model

`src/surface-system/theme.tsx` owns `system`, `light`, and `dark` preferences. It resolves system preference, persists the user override in `localStorage`, applies classes on `document.documentElement`, and keeps `color-scheme` in sync.

`index.html` contains a small first-paint script so the document receives the right light or dark class before React loads.

## Palette Direction

Adaptive Surface uses an original Cosmic Glass visual system informed by the public design language of the [COSMOQ Framer template](https://cosmoq.framer.website/). Dark theme uses a black `#000000` canvas, deep `#06070a` and `#0c0f16` working surfaces, electric blue `#0175ff`, amber `#ffac0a`, champagne `#ffcd7d`, white primary text, `#d1d4e3` secondary text, and `#9ba9c4` tertiary text. Light theme keeps the same cool and warm atmosphere on an accessible frost-white canvas.

COSMOQ is a paid template, not an open-source dependency. Its logo, copy, video, images, font files, generated Framer classes, and runtime code must not be copied, hotlinked, or bundled. Adaptive Surface reproduces only the public visual principles with its own components, system typography, and CSS-authored ambient fields.

## Rules

- Do not add component-specific dark or light colors.
- Keep decorative cosmic color inside semantic tokens in `src/styles.css`.
- Static blue and amber ambient gradients and restrained edge lighting are allowed as brand styling. They must never replace semantic error, warning, success, privacy, or approval signals.
- Use three material tiers: refractive glass for stable chrome, translucent/specular fill without blur for top-level content, and tonal rows without blur for nested content.
- Do not animate `backdrop-filter`, blur, full-screen gradients, or shadow stacks. Keep the existing 110 to 320ms motion system and reduced-motion behavior.
- Use borders and spacing before shadows. Shadows add optical separation, not hierarchy by themselves.
- Maintain an opaque fallback for browsers without `backdrop-filter` and honor reduced transparency when available.
- Use macOS/system typography; do not add novelty fonts without a product reason.
- Preserve visible focus, keyboard access, 44px primary targets, body-text contrast, zoom/reflow, and all approval/privacy evidence.

## M3 Token Foundation

M3 generated roles in `src/styles/m3-tokens.css` supply the base palette. Regenerate them with `npm run m3:tokens`. The seed token is `--m3-seed-mineral-indigo: #0175ff`. Semantic Cosmic Glass aliases in `src/styles.css` then define the app canvas, material fills, borders, typography colors, ambient light, and optical shadows.

The type scale stays on the macOS/system font stack. Display and headline roles use restrained negative tracking to match the compact, editorial feel of the visual reference. Body and control typography remains optimized for a working desktop interface rather than a marketing page.

## Material Tiers

| Tier | Surfaces | Treatment |
|---|---|---|
| Refractive chrome | Command bar, floating toolbar, tooltip, stable glass panel | 10 to 12px static backdrop blur, translucent fill, specular hairline, elevated shadow |
| Content glass | Primary panels, cards, side sheets | Deep or frosted translucent fill, subtle inset highlight, no nested blur |
| Tonal interior | Rows, inputs, chips, evidence, settings details | Tonal fill and border only, no blur |

The ambient shell is strongest on the empty home screen, fades behind active work, and becomes quiet behind Settings. It is static and pointer-inert. Approval, destructive, privacy, error, and active-capture states remain semantically colored and must not rely on decorative blue or amber lighting.

| Semantic token | Light mapping | Dark mapping | Notes |
|---|---|---|---|
| `--canvas`, `--background` | `#f5f7fb` | `#000000` | App background. |
| `--canvas-subtle`, `--muted` | `#edf1f7` | `#06070a` | Opaque fallback and quiet canvas. |
| `--surface-1`, `--card` | Frost white at 74% | `#06070a` at 88% | Standard panels. |
| `--surface-2` | Frost white at 82% | `#0c0f16` at 84% | Subpanels and rows. |
| `--surface-elevated`, `--popover` | Frost white at 88% | `#0c0f16` at 78% | Elevated surfaces. |
| `--surface-selected`, `--selection` | Blue at 12% | Blue at 18% | Selected-state fill. |
| `--text-primary`, `--foreground`, `--card-foreground`, `--popover-foreground` | `#11151e` | `#ffffff` | Primary text. |
| `--text-secondary`, `--muted-foreground` | `#4e5b70` | `#d1d4e3` | Secondary text. |
| `--text-tertiary` | `#657288` | `#9ba9c4` | Tertiary metadata. |
| `--text-inverse` | `--m3-inverse-on-surface` | `--m3-inverse-on-surface` | Inverse surfaces. |
| `--accent`, `--primary` | `--m3-primary` | `--m3-primary` | Brand/accent action color. |
| `--primary-foreground`, `--accent-foreground` | `--m3-on-primary` | `--m3-on-primary` | Text on primary. |
| `--secondary` | `--m3-secondary-container` | `--m3-secondary-container` | Secondary controls. |
| `--secondary-foreground` | `--m3-on-secondary-container` | `--m3-on-secondary-container` | Text on secondary container. |
| `--border-subtle`, `--border`, `--input` | Slate at 16% | Blue slate at 16% | Subtle borders. |
| `--border-strong` | Slate at 34% | `#2f3950` | Strong borders. |
| `--focus-ring`, `--ring` | `#0175ff` | `#70a8ff` | Focus affordance. |
| `--error`, `--destructive` | `--m3-error` | `--m3-error` | Error/destructive status. |
| `--success` | `--m3-tertiary` | `--m3-tertiary` | M3 has no dedicated success role in this WP. |
| `--warning` | `--m3-secondary` | `--m3-secondary` | M3 has no dedicated warning role in this WP. |
| `--info` | `--m3-primary` | `--m3-primary` | Informational accent. |
| `--scrim` | `--m3-scrim` at 32% | `--m3-scrim` at 48% | Modal/backdrop scrim. |

M3 elevation aliases remain available for legacy components, but new product surfaces should use the semantic material classes above:

| Alias | Mapping |
|---|---|
| `--m3-elevation-0` | `--m3-surface-container-lowest` |
| `--m3-elevation-1` | `--m3-surface-container-low` |
| `--m3-elevation-2` | `--m3-surface-container` |
| `--m3-elevation-3` | `--m3-surface-container-high` |
| `--m3-elevation-4` | `--m3-surface-container-highest` |

## Visualization semantics

The dashboard component foundation uses the `--viz-*` roles documented in
`docs/architecture/visualization-toolbox.md`. Visualization components must keep
data geometry code-native, preserve direct labels and provenance, and use the
same role meaning across maps, charts, diagrams, sizes, and themes.
