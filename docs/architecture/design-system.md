# Frontend Design System

Adaptive Surface now uses semantic CSS tokens as the source of visual truth. Component code should consume tokens through Tailwind theme names or shared classes such as `surface-panel`, `surface-subpanel`, `surface-row`, `surface-toolbar`, and the motion classes in `src/styles.css`.

## Theme Model

`src/surface-system/theme.tsx` owns `system`, `light`, and `dark` preferences. It resolves system preference, persists the user override in `localStorage`, applies classes on `document.documentElement`, and keeps `color-scheme` in sync.

`index.html` contains a small first-paint script so the document receives the right light or dark class before React loads.

## Palette Direction

Light theme uses a soft neutral canvas, near-white working surfaces, restrained borders, and mineral indigo accent. Dark theme uses graphite surfaces rather than pure black. Success, warning, error, and info are semantic colors and should be paired with text or icons.

## Rules

- Do not add component-specific dark or light colors.
- Do not reintroduce neon green/cyan, glowing borders, or colored shadows as brand styling.
- Use borders and spacing before shadows.
- Use macOS/system typography; do not add novelty fonts without a product reason.

## M3 Token Foundation

M3 generated roles in `src/styles/m3-tokens.css` are now the color source of truth. Regenerate them with `npm run m3:tokens`. The seed token is `--m3-seed-mineral-indigo: #555ba3`, derived from the previous light-theme mineral indigo accent `--accent: oklch(0.5 0.115 278)`.

The June pass rules still apply: no glow treatment, no colored shadow branding, borders before shadows, and macOS/system typography. The type scale uses M3 role sizes, line heights, weights, and non-negative tracking on the existing system font stack.

| Semantic token | Light mapping | Dark mapping | Notes |
|---|---|---|---|
| `--canvas`, `--background` | `--m3-surface` | `--m3-surface-dim` | App background. |
| `--canvas-subtle`, `--muted` | `--m3-surface-container-lowest` | `--m3-surface` | Subtle background band. |
| `--surface-1`, `--card` | `--m3-surface-container-low` | `--m3-surface-container-low` | Standard panels. |
| `--surface-2` | `--m3-surface-container` | `--m3-surface-container` | Subpanels and rows. |
| `--surface-elevated`, `--popover` | `--m3-surface-container-high` | `--m3-surface-container-high` | Elevated surfaces. Highest overlays use `--m3-elevation-4`. |
| `--surface-selected`, `--selection` | `--m3-primary-container` | `--m3-primary-container` | Selected state fill. |
| `--text-primary`, `--foreground`, `--card-foreground`, `--popover-foreground` | `--m3-on-surface` | `--m3-on-surface` | Primary text. |
| `--text-secondary`, `--text-tertiary`, `--muted-foreground` | `--m3-on-surface-variant` | `--m3-on-surface-variant` | Secondary and tertiary text. |
| `--text-inverse` | `--m3-inverse-on-surface` | `--m3-inverse-on-surface` | Inverse surfaces. |
| `--accent`, `--primary` | `--m3-primary` | `--m3-primary` | Brand/accent action color. |
| `--primary-foreground`, `--accent-foreground` | `--m3-on-primary` | `--m3-on-primary` | Text on primary. |
| `--secondary` | `--m3-secondary-container` | `--m3-secondary-container` | Secondary controls. |
| `--secondary-foreground` | `--m3-on-secondary-container` | `--m3-on-secondary-container` | Text on secondary container. |
| `--border-subtle`, `--border`, `--input` | `--m3-outline-variant` | `--m3-outline-variant` | Subtle borders. |
| `--border-strong` | `--m3-outline` | `--m3-outline` | Strong borders. |
| `--focus-ring`, `--ring` | `--m3-primary` | `--m3-primary` | Focus affordance. |
| `--error`, `--destructive` | `--m3-error` | `--m3-error` | Error/destructive status. |
| `--success` | `--m3-tertiary` | `--m3-tertiary` | M3 has no dedicated success role in this WP. |
| `--warning` | `--m3-secondary` | `--m3-secondary` | M3 has no dedicated warning role in this WP. |
| `--info` | `--m3-primary` | `--m3-primary` | Informational accent. |
| `--scrim` | `--m3-scrim` at 32% | `--m3-scrim` at 48% | Modal/backdrop scrim. |

Tonal elevation is implemented as solid surface-container aliases, not shadow stacks:

| Alias | Mapping |
|---|---|
| `--m3-elevation-0` | `--m3-surface-container-lowest` |
| `--m3-elevation-1` | `--m3-surface-container-low` |
| `--m3-elevation-2` | `--m3-surface-container` |
| `--m3-elevation-3` | `--m3-surface-container-high` |
| `--m3-elevation-4` | `--m3-surface-container-highest` |
