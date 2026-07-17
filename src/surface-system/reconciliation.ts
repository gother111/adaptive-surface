import type {
  SurfaceNode,
  SurfacePatch,
  SurfacePatchOperation,
  SurfaceRecipe,
} from "@/surface-system/contracts";

export type InteractionState =
  | "idle"
  | "typing"
  | "dictating"
  | "dragging"
  | "resizing"
  | "selecting"
  | "reading-change"
  | "commit-control";

export type AdaptationClass =
  | "content"
  | "emphasis"
  | "disclosure"
  | "insertion"
  | "relocation"
  | "surface-transition"
  | "removal";

export interface PresentationState {
  focusedNodeId: string | null;
  selectedNodeIds: string[];
  pinnedNodeIds: string[];
  manuallySizedNodeIds: string[];
  interactionState: InteractionState;
  scrollByNodeId: Record<string, PresentationScrollPosition>;
}

export interface PresentationScrollPosition {
  /** Non-negative logical inline distance from the scroll region's inline start. */
  x: number;
  /** Non-negative block-axis distance from the scroll region's top edge. */
  y: number;
}

/** Compatibility shape used by the existing vertical Stage and rail callers. */
export interface PresentationScrollOffset {
  top: number;
  left: number;
}

export interface PresentationScrollBounds {
  maxX: number;
  maxY: number;
}

export interface ReconciliationResult {
  recipe: SurfaceRecipe;
  applied: SurfacePatchOperation[];
  deferred: SurfacePatchOperation[];
  reason?: string;
}

const protectedInteractionStates: InteractionState[] = [
  "typing",
  "dictating",
  "dragging",
  "resizing",
  "selecting",
  "reading-change",
  "commit-control",
];

export function createInitialPresentationState(
  overrides: Partial<PresentationState> = {},
): PresentationState {
  return {
    focusedNodeId: null,
    selectedNodeIds: [],
    pinnedNodeIds: [],
    manuallySizedNodeIds: [],
    interactionState: "idle",
    scrollByNodeId: {},
    ...overrides,
  };
}

export function shouldFreezeStructuralAdaptation(state: PresentationState) {
  return protectedInteractionStates.includes(state.interactionState);
}

export function readPresentationScroll(
  state: PresentationState,
  nodeId: string,
): PresentationScrollOffset {
  const position = readPresentationScrollPosition(state, nodeId);
  return { top: position.y, left: position.x };
}

export function readPresentationScrollPosition(
  state: PresentationState,
  nodeId: string,
): PresentationScrollPosition {
  const value = state.scrollByNodeId[nodeId];
  return value
    && Number.isFinite(value.x)
    && value.x >= 0
    && Number.isFinite(value.y)
    && value.y >= 0
    ? value
    : { x: 0, y: 0 };
}

export function recordPresentationScroll(
  state: PresentationState,
  nodeId: string,
  offset: PresentationScrollOffset,
): PresentationState {
  return recordPresentationScrollPosition(state, nodeId, {
    x: offset.left,
    y: offset.top,
  });
}

export function recordPresentationScrollPosition(
  state: PresentationState,
  nodeId: string,
  position: PresentationScrollPosition,
): PresentationState {
  if (
    !nodeId.trim()
    || !Number.isFinite(position.x)
    || position.x < 0
    || !Number.isFinite(position.y)
    || position.y < 0
  ) {
    return state;
  }

  const current = state.scrollByNodeId[nodeId];
  if (current?.x === position.x && current.y === position.y) {
    return state;
  }

  return {
    ...state,
    scrollByNodeId: {
      ...state.scrollByNodeId,
      [nodeId]: { ...position },
    },
  };
}

export function clampPresentationScrollPosition(
  position: PresentationScrollPosition,
  bounds: PresentationScrollBounds,
): PresentationScrollPosition {
  const maxX = Number.isFinite(bounds.maxX) && bounds.maxX > 0 ? bounds.maxX : 0;
  const maxY = Number.isFinite(bounds.maxY) && bounds.maxY > 0 ? bounds.maxY : 0;
  const x = Number.isFinite(position.x) && position.x > 0 ? position.x : 0;
  const y = Number.isFinite(position.y) && position.y > 0 ? position.y : 0;
  return {
    x: Math.min(x, maxX),
    y: Math.min(y, maxY),
  };
}

export function adaptationClassForOperation(operation: SurfacePatchOperation): AdaptationClass {
  switch (operation.type) {
    case "upsertNode":
      return "insertion";
    case "updateNode":
      return "content";
    case "setDisclosure":
      return "disclosure";
    case "moveNode":
      return "relocation";
    case "collapseNode":
      return "removal";
    case "removeNode":
      return "removal";
  }
}

export function reconcileSurfacePatch(
  recipe: SurfaceRecipe,
  patch: SurfacePatch,
  presentation: PresentationState,
): ReconciliationResult {
  if (patch.sessionId !== recipe.sessionId || patch.baseRevision !== recipe.revision) {
    return {
      recipe,
      applied: [],
      deferred: patch.operations,
      reason: "patch revision did not match the active recipe",
    };
  }

  const structuralFreeze = shouldFreezeStructuralAdaptation(presentation);
  const applied: SurfacePatchOperation[] = [];
  const deferred: SurfacePatchOperation[] = [];
  let nodes = recipe.nodes;

  for (const operation of patch.operations) {
    if (shouldDeferOperation(operation, presentation, structuralFreeze)) {
      deferred.push(operation);
      continue;
    }

    nodes = applyOperation(nodes, operation, presentation);
    applied.push(operation);
  }

  return {
    recipe: {
      ...recipe,
      revision: patch.revision,
      nodes,
      transitionReason: patch.reason,
    },
    applied,
    deferred,
  };
}

function shouldDeferOperation(
  operation: SurfacePatchOperation,
  presentation: PresentationState,
  structuralFreeze: boolean,
) {
  const adaptationClass = adaptationClassForOperation(operation);
  if (structuralFreeze && (adaptationClass === "relocation" || adaptationClass === "removal")) {
    return true;
  }

  if (
    operation.type !== "moveNode" &&
    operation.type !== "collapseNode" &&
    operation.type !== "removeNode"
  ) {
    return false;
  }

  const protectedIds = new Set([
    presentation.focusedNodeId,
    ...presentation.selectedNodeIds,
    ...presentation.pinnedNodeIds,
    ...presentation.manuallySizedNodeIds,
  ].filter((id): id is string => Boolean(id)));

  return protectedIds.has(operation.nodeId);
}

function applyOperation(
  nodes: SurfaceNode[],
  operation: SurfacePatchOperation,
  presentation: PresentationState,
) {
  switch (operation.type) {
    case "upsertNode":
      return nodes.some((node) => node.id === operation.node.id)
        ? nodes.map((node) => (node.id === operation.node.id ? { ...node, ...operation.node } : node))
        : [...nodes, operation.node];
    case "updateNode":
      return nodes.map((node) =>
        node.id === operation.nodeId
          ? {
              ...node,
              ...operation.changes,
              accessibility: operation.changes.accessibility
                ? { ...node.accessibility, ...operation.changes.accessibility }
                : node.accessibility,
            }
          : node,
      );
    case "setDisclosure":
      return nodes.map((node) =>
        node.id === operation.nodeId ? { ...node, disclosureLevel: operation.disclosureLevel } : node,
      );
    case "moveNode":
      return nodes.map((node) =>
        node.id === operation.nodeId && node.placement.canRelocate
          ? { ...node, zoneHint: operation.zoneHint }
          : node,
      );
    case "collapseNode":
      return nodes.map((node) =>
        node.id === operation.nodeId && node.placement.canCollapse
          ? { ...node, disclosureLevel: 0 as const }
          : node,
      );
    case "removeNode":
      if (presentation.pinnedNodeIds.includes(operation.nodeId)) {
        return nodes.map((node) =>
          node.id === operation.nodeId ? { ...node, disclosureLevel: 0 as const } : node,
        );
      }

      return nodes.filter((node) => node.id !== operation.nodeId);
  }
}
