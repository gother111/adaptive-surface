import type { VisualizationSize, VisualizationSpec } from "./contracts";
import { useSurfaceAnnouncementsEnabled } from "@/surface-engine/surface-announcement-context";
import { VisualizationRenderer } from "./VisualizationRenderer";
import "./visualizations.css";

export interface VisualizationCardProps {
  spec: VisualizationSpec;
  size?: VisualizationSize;
  selectedId?: string | null;
  onSelectionChange?: (selectedId: string | null) => void;
  className?: string;
}

export function VisualizationCard({
  spec,
  size,
  selectedId,
  onSelectionChange,
  className,
}: VisualizationCardProps) {
  const announcementsEnabled = useSurfaceAnnouncementsEnabled();
  const resolvedSize = size ?? spec.defaultSize ?? "standard";
  const status = spec.status ?? "ready";
  const titleId = `${spec.id.replace(/[^A-Za-z0-9_-]/g, "-")}-title`;

  return (
    <article
      className={["visualization-toolbox", "viz-card", className].filter(Boolean).join(" ")}
      data-visualization-kind={spec.kind}
      data-visualization-size={resolvedSize}
      data-visualization-status={status}
      aria-labelledby={titleId}
      aria-busy={status === "loading"}
    >
      <header className="viz-card-header">
        <div className="viz-card-heading">
          <div className="viz-card-meta-row">
            <span className="viz-kind-label">{formatKind(spec.kind)}</span>
            <span
              className="viz-status"
              data-status={status}
              role={announcementsEnabled ? "status" : undefined}
            >
              <span className="viz-status-dot" aria-hidden="true" />
              {formatStatus(status)}
            </span>
          </div>
          <h3 id={titleId}>{spec.title}</h3>
          {spec.subtitle ? <p className="viz-card-subtitle">{spec.subtitle}</p> : null}
        </div>
        {spec.takeaway ? <p className="viz-takeaway">{spec.takeaway}</p> : null}
      </header>

      <div className="viz-card-canvas">
        <VisualizationRenderer
          spec={spec}
          size={resolvedSize}
          selectedId={selectedId}
          onSelectionChange={onSelectionChange}
        />
      </div>

      {spec.source || spec.caveat ? (
        <footer className="viz-card-footer">
          {spec.source ? (
            <div className="viz-source">
              <span className="viz-source-label">Source</span>
              <span>{spec.source.label}</span>
              {spec.source.updatedAt ? (
                <time dateTime={spec.source.updatedAt}>{formatUpdatedAt(spec.source.updatedAt)}</time>
              ) : null}
              {spec.source.detail ? <span className="viz-source-detail">{spec.source.detail}</span> : null}
            </div>
          ) : null}
          {spec.caveat ? <p className="viz-caveat">{spec.caveat}</p> : null}
        </footer>
      ) : null}
    </article>
  );
}

function formatKind(kind: VisualizationSpec["kind"]) {
  return kind.replaceAll("_", " ");
}

function formatStatus(status: NonNullable<VisualizationSpec["status"]>) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatUpdatedAt(value: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}
