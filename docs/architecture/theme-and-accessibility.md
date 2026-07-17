# Theme and Accessibility

The frontend now treats light and dark themes as first-class states rather than a forced dark wrapper.

## Theme Behavior

- Preferences: `system`, `light`, `dark`
- Persistence: `localStorage` key `adaptive-surface.theme`
- Resolution: system media query when preference is `system`
- First paint: inline script in `index.html`
- Runtime control: theme segmented control in the floating shell controls

## Accessibility Requirements

- Visible focus uses semantic focus-ring tokens.
- Keyboard controls are native buttons and inputs.
- The Continuity Bar, Focus Stage, rails, Action Dock, and the five allowlisted
  nested-scroll renderers expose named regions or landmarks.
- Dense tables, matrices, and dependency layers remain horizontally local and
  sequence flow remains vertically local; each region is keyboard focusable
  instead of forcing document-level overflow. Their logical x/y positions
  restore without focus movement or animation.
- Leading and trailing shell behavior uses logical properties; RTL mirrors rail
  travel, toggle glyphs, table separators, history placement, and visualization
  callouts without changing semantic DOM order.
- The Continuity Bar is the only compiler/Foundation polite live region. It
  emits one bounded allowlisted transition message, removes duplicate clauses
  within that message, and never speaks arbitrary Foundation detail or domain
  payloads. Distinct events may intentionally reannounce the same safe generic
  copy. Semantic
  echoes, matrix summaries, and the Inspector change inventory remain readable
  content without duplicating that update; domain surfaces may still announce
  their own independent asynchronous status.
- Forced-colors mode preserves focus, pressed, selected, primary-action,
  changed, recommendation, and constraint-violation states with system-color
  borders or outlines.
- Reduced motion removes large travel and repeated animation.
- Settings context navigation uses immediate scrolling when reduced motion is
  requested; changing voice partials remain readable but non-live while the
  microphone exposes only bounded listening and attention announcements.
- Static visualization blueprints do not expose dead datum buttons or datum Tab
  stops. Bound interactive charts use one roving Tab stop, and retained
  time-series points plus network edges have complete HTML table equivalents.
  Mobile summaries replace tiny SVG labels at narrow widths.
- Semantic zones are rendered with landmarks where practical.
- Contrast must be checked independently in light and dark themes during visual QA.

## Remaining Work

Automated contracts now cover keyboard access and stable semantic identities for
the five nested-scroll regions, logical x/y restoration and RTL conversion,
logical-direction CSS, named cognitive-shell regions, one transition-gated
workspace announcer, privacy-safe bounded change disclosure, forced-colors
selectors, native controls, and reduced-motion planning. These source and render
contracts do not prove real assistive-technology behavior or the announcement
order of independent domain live regions.

In-app browser acceptance covers the deterministic cognitive-shell route at
1440 × 900 and 320 × 800, plus the current 1280 × 720 and 390 × 844 RTL
rechecks. The shell has no document- or workspace-level
horizontal overflow at either size, the narrow Continuity controls wrap without
reordering, both 44 × 44 rail controls remain reachable, and the primary scroll
region accepts focus. This is responsive-layout evidence, not a substitute for
real browser zoom or assistive-technology acceptance.

The current 375 × 812 toolbox recheck rendered one main landmark, ten readable
mobile summaries, three complete data equivalents with 24 retained rows, zero
static chart buttons or Tab stops, zero page overflow, and no console errors.
This validates the browser-exposed static contract, not VoiceOver or platform
high-contrast behavior.

Release acceptance still requires VoiceOver traversal and announcement order,
real 200% and 400% browser zoom, Arabic or Hebrew content with actual `lang` and
`dir`, macOS Increase Contrast, Windows High Contrast, a complete keyboard-only
workspace journey across the four nested renderers not yet exercised live,
focus visibility above the floating command bar, and a full-workspace check for
announcement order when compiler and domain status updates coincide. The
aligned table already has one browser-accepted horizontal-keyboard and
unmount/remount restoration slice; broader live nested-scroll restoration and
focus-obstruction checks remain explicit rather than being inferred from
automated tests.
