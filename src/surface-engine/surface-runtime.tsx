import { Component, memo, useMemo, type CSSProperties, type ReactNode } from "react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { createMotionTransition } from "@/components/motion/presets";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { getSurfaceComponent, SafeFallback } from "@/surface-engine/component-registry";
import type { SurfaceBlueprint, SurfaceNode } from "@/surface-engine/blueprint";
import { isKnownComponentType, isSurfaceBlueprint } from "@/surface-engine/validation";

const sharedObjectTransition = createMotionTransition("shared-object-move");

interface SurfaceRuntimeProps {
  blueprint: SurfaceBlueprint;
  surfaceId?: string;
  onSelectNode?: (surfaceId: string, nodeId: string) => void;
  onFocusNode?: (surfaceId: string, nodeId: string) => void;
}

export function SurfaceRuntime({ blueprint, surfaceId, onSelectNode, onFocusNode }: SurfaceRuntimeProps) {
  const validBlueprint = useMemo(() => isSurfaceBlueprint(blueprint), [blueprint]);
  const reducedMotion = useReducedMotion() === true;

  if (!validBlueprint) {
    return (
      <ScrollArea className="h-[calc(100vh-13rem)]">
        <div className="mx-auto max-w-4xl px-8 py-8">
          <div className="rounded-lg border border-destructive/35 bg-destructive/10 p-5">
            <h2 className="text-sm font-semibold">Surface could not be rendered safely</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              The blueprint did not match the approved runtime schema.
            </p>
          </div>
        </div>
      </ScrollArea>
    );
  }

  if (blueprint.layout.type === "spatial_canvas") {
    return (
      <div className="h-full min-h-0 overflow-hidden">
        <div className="surface-spatial-canvas relative h-full min-h-[calc(100vh-13rem)] overflow-hidden">
          {blueprint.components.map((node) => (
            <SurfaceRuntimeNode
              key={node.id}
              node={node}
              blueprint={blueprint}
              spatial
              surfaceId={surfaceId}
              onSelectNode={onSelectNode}
              onFocusNode={onFocusNode}
              layoutAnimationsEnabled={!reducedMotion}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <ScrollArea className="h-[calc(100vh-13rem)]">
      <div className="min-h-[calc(100vh-13rem)]">
        <RuntimeHeader blueprint={blueprint} />
        {blueprint.components.map((node) => (
          <SurfaceRuntimeNode
            key={node.id}
            node={node}
            blueprint={blueprint}
            surfaceId={surfaceId}
            onSelectNode={onSelectNode}
            onFocusNode={onFocusNode}
            layoutAnimationsEnabled={!reducedMotion}
          />
        ))}
      </div>
    </ScrollArea>
  );
}

const SurfaceRuntimeNode = memo(function SurfaceRuntimeNode({
  node,
  blueprint,
  spatial = false,
  surfaceId,
  onSelectNode,
  onFocusNode,
  layoutAnimationsEnabled,
}: {
  node: SurfaceNode;
  blueprint: SurfaceBlueprint;
  spatial?: boolean;
  surfaceId?: string;
  onSelectNode?: (surfaceId: string, nodeId: string) => void;
  onFocusNode?: (surfaceId: string, nodeId: string) => void;
  layoutAnimationsEnabled: boolean;
}) {
  if (node.visibility?.state === "hidden" || node.visibility?.state === "collapsed") {
    return null;
  }

  if (!isKnownComponentType(node.type)) {
    return <SafeFallback node={node} />;
  }

  const Component = getSurfaceComponent(node.type);
  const children = node.children?.map((child) => (
    <SurfaceRuntimeNode
      key={child.id}
      node={child}
      blueprint={blueprint}
      surfaceId={surfaceId}
      onSelectNode={onSelectNode}
      onFocusNode={onFocusNode}
      layoutAnimationsEnabled={layoutAnimationsEnabled}
    />
  ));
  const focused = blueprint.context?.metadata?.focusedNodeId === node.id;
  const selected = blueprint.context?.metadata?.selectedNodeId === node.id;
  const minimized = node.visibility?.state === "minimized";
  const nodeContent = (
    <NodeErrorBoundary node={node}>
      {minimized ? (
        <button
          type="button"
          className="rounded-lg border border-border-subtle bg-card/80 px-4 py-3 text-left text-sm text-muted-foreground"
          onClick={() => surfaceId && onSelectNode?.(surfaceId, node.id)}
        >
          {node.name ?? node.semanticText ?? "Minimized surface object"}
        </button>
      ) : (
        <Component node={node}>{children}</Component>
      )}
    </NodeErrorBoundary>
  );

  if (!spatial || !node.geometry) {
    return nodeContent;
  }

  return (
    <m.div
      className={cn(
        "absolute",
        selected && "rounded-xl ring-1 ring-primary/55",
        focused && "rounded-xl shadow-[var(--shadow-surface)] ring-1 ring-primary/45",
      )}
      data-motion-path={layoutAnimationsEnabled ? "flip" : "instant"}
      layout={layoutAnimationsEnabled}
      layoutId={surfaceId ? `surface-node:${surfaceId}:${node.id}` : `surface-node:${node.id}`}
      transition={{ layout: sharedObjectTransition }}
      style={geometryStyle(node)}
      role={node.interaction?.selectable ? "button" : undefined}
      tabIndex={node.interaction?.focusable ? 0 : undefined}
      onMouseDown={() => surfaceId && onSelectNode?.(surfaceId, node.id)}
      onFocus={() => surfaceId && onFocusNode?.(surfaceId, node.id)}
    >
      {nodeContent}
    </m.div>
  );
});

class NodeErrorBoundary extends Component<
  { node: SurfaceNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <SafeFallback node={this.props.node} />;
    }

    return this.props.children;
  }
}

function RuntimeHeader({ blueprint }: SurfaceRuntimeProps) {
  return (
    <div className="px-6 pb-2 pt-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <h1 className="truncate text-xl font-semibold">{blueprint.title}</h1>
        {blueprint.subtitle ? (
          <p className="mt-1 line-clamp-2 max-w-3xl text-sm leading-6 text-muted-foreground">{blueprint.subtitle}</p>
        ) : null}
        <span className="sr-only">
          {blueprint.kind.replace(/_/g, " ")} surface, {blueprint.mode.replace(/_/g, " ")} mode
        </span>
      </div>
    </div>
  );
}

function geometryStyle(node: SurfaceNode): CSSProperties {
  const geometry = node.geometry;
  if (!geometry) {
    return {};
  }

  return {
    left: geometry.x,
    top: geometry.y,
    width: geometry.width,
    height: node.visibility?.state === "minimized" ? undefined : geometry.height,
    minWidth: geometry.minWidth,
    minHeight: geometry.minHeight,
    maxWidth: geometry.maxWidth,
    maxHeight: geometry.maxHeight,
    zIndex: geometry.zIndex,
  };
}
