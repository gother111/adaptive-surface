import { Braces, ChartNoAxesCombined, Layers3 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  syntheticVisualizationFixtures,
  VisualizationCard,
  type VisualizationKind,
  type VisualizationSize,
} from "@/visualizations";
import "./visualization-toolbox.css";

const presentationModes: Array<{ id: VisualizationSize; label: string }> = [
  { id: "compact", label: "Compact" },
  { id: "standard", label: "Balanced" },
  { id: "expanded", label: "Expanded" },
];

const fixtureOrder: VisualizationKind[] = [
  "geographic_map",
  "line_area",
  "metric",
  "grouped_bar",
  "donut",
  "funnel",
  "network",
  "scatter",
  "heatmap",
  "timeline",
];

export function VisualizationToolboxSurface() {
  const [presentationMode, setPresentationMode] = useState<VisualizationSize>("standard");
  const fixtures = useMemo(
    () => fixtureOrder.map((kind) => syntheticVisualizationFixtures[kind]),
    [],
  );

  return (
    <div className="visualization-toolbox-surface no-drag h-full overflow-y-auto" data-layout-mode={presentationMode}>
      <section
        className="visualization-toolbox-shell"
        aria-labelledby="visualization-toolbox-title"
      >
        <header className="visualization-toolbox-header">
          <div className="min-w-0">
            <div className="visualization-toolbox-eyebrow">
              <ChartNoAxesCombined aria-hidden="true" className="size-4" />
              Visualization foundation
            </div>
            <h1 id="visualization-toolbox-title">Dashboard component toolbox</h1>
            <p>
              A code-native collection of maps, charts, diagrams, and figures prepared for future Seemless
              surfaces. Every example is synthetic, typed, resizable, and rendered locally.
            </p>
          </div>

          <fieldset className="visualization-toolbox-density">
            <legend>Presentation mode</legend>
            <div className="surface-segmented" aria-label="Visualization presentation mode">
              {presentationModes.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={presentationMode === mode.id}
                  className="visualization-toolbox-density-button"
                  onClick={() => setPresentationMode(mode.id)}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </fieldset>
        </header>

        <section className="visualization-toolbox-ledger" aria-label="Toolbox capabilities">
          <Capability icon={<Braces aria-hidden="true" className="size-4" />} label="Typed contract" value="10 renderers" />
          <Capability icon={<Layers3 aria-hidden="true" className="size-4" />} label="Responsive modes" value="Compact to expanded" />
          <Capability icon={<ChartNoAxesCombined aria-hidden="true" className="size-4" />} label="Output" value="Editable SVG and HTML" />
        </section>

        <section className="visualization-toolbox-grid" aria-label="Visualization renderer gallery">
          {fixtures.map((spec) => (
            <VisualizationCard
              key={spec.id}
              spec={spec}
              size={resolveCardSize(spec.kind, presentationMode)}
              className="visualization-toolbox-card"
            />
          ))}
        </section>

        <footer className="visualization-toolbox-footer">
          <span>Synthetic demonstration data</span>
          <span aria-hidden="true">•</span>
          <span>No network or private context</span>
          <span aria-hidden="true">•</span>
          <span>Future logic will bind the same typed renderers to real surface data</span>
        </footer>
      </section>
    </div>
  );
}

function Capability({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="visualization-toolbox-capability">
      <span className="visualization-toolbox-capability-icon">{icon}</span>
      <span>
        <span className="visualization-toolbox-capability-label">{label}</span>
        <strong>{value}</strong>
      </span>
    </div>
  );
}

function resolveCardSize(kind: VisualizationKind, mode: VisualizationSize): VisualizationSize {
  if (mode !== "standard") {
    return mode;
  }

  if (kind === "geographic_map" || kind === "line_area") {
    return "expanded";
  }

  if (kind === "metric") {
    return "compact";
  }

  return "standard";
}
