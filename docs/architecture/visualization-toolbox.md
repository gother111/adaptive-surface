# Visualization Toolbox

## Scope and approval

The visualization toolbox is a frontend-only foundation for Seemless surfaces.
It provides typed, allowlisted renderers and responsive presentation policies.
The cognitive compiler now has two bounded chart bindings. A focal
`common_scale_chart` can transform validated non-negative workspace chart values
into the grouped-bar renderer. A focal chart with a strictly ordered ISO date,
weekday, month, or quarter label sequence is instead compiled as `time_series`
and rendered through the typed line-and-area renderer. Ambiguous categories,
mixed temporal labels, malformed data, and unsupported shapes keep the existing
surface fallback. Broader source-aware data binding, persistence, and export
remain later phases.

This phase is deliberately code-native and has no image-generation runtime
dependency. The rendered desktop and mobile screenshots are the visual
acceptance artifacts for this phase.

The public [Attio reporting page](https://attio.com/platform/reporting) is used
only as a principle study. Seemless does not copy Attio source, brand, assets,
text, layout, or private reporting logic. Reused principles are SVG-first marks,
HTML labels and controls, a restrained semantic palette, purposeful card spans,
and separate responsive composition.

## Reading path

1. Show one focal geographic or analytical view first.
2. Keep its insight, direct labels, and provenance visible without hover.
3. Place coordinated supporting comparisons after the focal evidence.
4. Let compact, standard, and expanded modes change information density rather
   than scale one desktop composition down.
5. Keep the command bar and Seemless shell stable around the work.

## Typed runtime contract

`src/visualizations/contracts.ts` defines the serializable visualization union,
stable visualization and datum IDs, size policy, semantic color roles, status,
source, and caveat fields. `data_visualization` is an allowlisted
`SurfaceComponentType`, so JSON blueprints and the exhaustive workspace
representation registry can request only known renderers. The renderer validates
incoming props again before drawing.

Runtime input may contain labels, values, series, region keys, node IDs, and
edge relationships. It may not contain arbitrary HTML, CSS, React, SVG paths,
remote map tiles, or model-authored map and network geometry. Geographic shapes
and layout algorithms are owned by code.

Stable node and datum IDs survive size and surface morphs. This preserves future
selection, focus, provenance, and sizing state across compact, standard, and
expanded presentations.

## Renderer inventory

| Family | Analytical job | Primary marks | Responsive continuation |
| --- | --- | --- | --- |
| Metric and sparkline | Current value and short trend | Number, delta, compact path | Keeps value and latest direction; reduces sparkline labels |
| Line and area | Change over time | Directly labelled paths, area, target line | Reduces ticks and keeps endpoint labels |
| Grouped bar | Category comparison | Rounded bars and value labels | Reduces categories before shrinking labels |
| Donut | Composition | Arc segments and direct share labels | Moves detail to a short key when space is narrow |
| Funnel | Ordered conversion | Centred stage bands and rates | Uses fewer stage annotations in compact mode |
| Network | Relationship structure | Deterministic nodes and edges | Opens on a curated important subgraph |
| Geographic map | Regional distribution | Built-in schematic regions and data marks | Uses fewer labels and a mobile-specific key |
| Scatter | Correlation and clusters | Points with redundant shape/labels | Uses larger hit regions and fewer labels |
| Heatmap | Matrix intensity | Cells, row/column labels, values | Preserves the most important rows and columns |
| Timeline | Ordered milestones and states | Track, milestones, status marks | Uses a horizontal wide state in mobile landscape |

All ten layers are owned by the React/SVG visualization core. Accessibility and
browser QA are shared responsibilities across the toolbox.

## Technical design

### Surface shape

- Expected page load: one focal visualization plus up to nine supporting views.
- Desktop: editorial four-column grid with larger spans for map, line, network,
  and timeline views.
- Mobile portrait: one primary view per row, main evidence before controls and
  secondary analysis.
- Short mobile landscape: two columns, with wide-substrate views prioritized.
- Compact, standard, and expanded policies are explicit component inputs.

### Data and interaction

- Expected scale is tens of marks per instance, with no live update loop in this
  phase. A chart is static unless its trusted caller binds an explicit
  `onSelectionChange` callback. A supplied selected ID alone is display state and
  does not create button semantics.
- Bound charts use one roving Tab stop. Arrow keys move through the stable mark
  order, Home and End move to its boundaries, and Enter or Space toggles the
  active selection. Unbound charts expose no dead buttons or datum Tab stops.
- Essential values never require hover. Every retained metric or line-series
  point and every network edge has a bounded, non-focusable HTML table
  equivalent. Narrow cards add a reflowing HTML key-value summary instead of
  relying on scaled SVG labels.
- Motion explains selection or resize only. Reduced motion preserves a complete
  static frame.
- `ready`, `partial`, `stale`, and `empty` remain distinct renderer states.

### State and persistence

- The showcase keeps presentation mode in local React state.
- Generated surfaces bind analysis state through typed blueprint props and stable
  IDs. The chart workspace bridges derive bounded stable category or point IDs
  from labels because the legacy chart shape has no datum IDs. Time-series point
  identity therefore survives value updates while ordered labels stay stable.
  URL state, saved views, and cross-session persistence are deferred until the
  broader data and intent workflow is defined.
- Raw or private payloads must never be encoded in shareable URLs.

### Rendering and fallback

- Primary renderer: React-owned HTML structure with SVG-owned data geometry.
- Labels, controls, source notes, and caveats remain HTML for crisp typography
  and reflow.
- SVG is appropriate for the expected instance and mark counts and supports
  screenshots without a raster export dependency.
- Canvas2D is the future fallback for dense flat marks. WebGL is not justified
  by this phase.

### Performance and maintenance

- No new dependency or chart runtime is added.
- Geometry helpers are deterministic and testable.
- Multi-instance cost stays bounded because charts contain tens, not thousands,
  of DOM/SVG marks and run no continuous animation loop.
- Separate contracts, geometry, fixtures, renderers, and surface composition keep
  later data logic independent from presentation.

## Color-role ledger

- Primary: electric blue for the focal series or region.
- Comparison: mint for a meaningful comparison series.
- Attention: amber for a target or noteworthy state.
- Selection: violet for the locally selected object.
- Neutral and grid: cool slate for context, axes, and connective structure.
- Risk: semantic error red only for genuine risk.

Components consume `--viz-*` semantic tokens in light and dark themes. Color is
paired with labels, shapes, dash patterns, or position so it is never the only
encoding.

## Verification contract

- Contract guards reject malformed or unknown visualization specs.
- Registry tests prove every compiler representation kind is explicitly mapped
  to a renderer or to the existing surface-kind fallback.
- Geometry tests cover deterministic paths and bounded coordinates.
- Runtime integration tests prove `data_visualization` is allowlisted and a
  valid blueprint can render it.
- Typecheck, full tests, and production build must pass.
- Browser QA covers dark and light desktop, mobile portrait, short mobile
  landscape, keyboard focus, compact/standard/expanded switching, and reduced
  motion where the available browser surface permits it.
- Static-render tests enforce fail-closed interaction, one roving Tab stop for
  explicitly bound charts, complete time-series and relationship tables,
  reflowing mobile summaries, HTML provenance, and reference-line focus,
  selection, and forced-colors rules.
- The built-in browser recheck at 375 × 812 exposed ten mobile summaries,
  three complete data tables with 24 retained rows, zero static datum buttons,
  zero gallery Tab stops, one main landmark, zero page overflow, and no console
  errors.
- Actual VoiceOver traversal, WebKit SVG role exposure, platform high-contrast
  modes, and 200%/400% zoom remain rendered manual acceptance requirements.
- Installed bundle verification remains separate from rendered browser proof.

## Future logic phase

The later logic phase should broaden the analytical request schema, data-source
binding, chart-selection policy, aggregation and uncertainty rules, meaningful
URL or saved-view state, export requirements, and live/stale/offline behavior.
It should reuse these renderers rather than emitting arbitrary interface code.
