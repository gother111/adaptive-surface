import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
  type UIEventHandler,
} from "react";
import {
  clampPresentationScrollPosition,
  readPresentationScrollPosition,
  recordPresentationScrollPosition,
  type PresentationScrollBounds,
  type PresentationScrollPosition,
  type PresentationState,
} from "@/surface-system/reconciliation";

export const WORKSPACE_PRESENTATION_SCROLL_REGIONS = [
  "aligned-table:viewport",
  "comparison-matrix:viewport",
  "claim-source-matrix:viewport",
  "dependency-map:layers",
  "sequence-flow:steps",
] as const;

export const MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES = 128;

const MAX_WORKSPACE_PRESENTATION_SCROLL_FRAME_RETRIES = 8;

export type WorkspacePresentationScrollRegionId =
  (typeof WORKSPACE_PRESENTATION_SCROLL_REGIONS)[number];

export type WorkspacePresentationScrollAxes = "x" | "y" | "both";
export type WorkspacePresentationScrollDirection = "ltr" | "rtl";

export interface WorkspacePresentationStateRef {
  current: PresentationState;
}

interface WorkspacePresentationScrollRuntime {
  sessionId: string;
  stateRef: WorkspacePresentationStateRef;
}

export interface WorkspacePresentationScrollBinding {
  ref: RefObject<HTMLDivElement | null>;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  onScroll: UIEventHandler<HTMLDivElement>;
  scrollKey: string | null;
}

export interface WorkspacePresentationScrollSynchronization {
  restoredIdentity: string | null;
  synchronized: boolean;
}

const WorkspacePresentationScrollRuntimeContext =
  createContext<WorkspacePresentationScrollRuntime | null>(null);
const WorkspacePresentationSurfaceIdContext = createContext<string | null>(null);
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function WorkspacePresentationScrollProvider({
  children,
  sessionId,
  stateRef,
}: {
  children: ReactNode;
  sessionId: string;
  stateRef: WorkspacePresentationStateRef;
}) {
  const runtime = useMemo(
    () => ({ sessionId, stateRef }),
    [sessionId, stateRef],
  );
  return (
    <WorkspacePresentationScrollRuntimeContext.Provider value={runtime}>
      {children}
    </WorkspacePresentationScrollRuntimeContext.Provider>
  );
}

export function WorkspacePresentationSurfaceScope({
  children,
  surfaceId,
}: {
  children: ReactNode;
  surfaceId: string;
}) {
  return (
    <WorkspacePresentationSurfaceIdContext.Provider value={surfaceId}>
      {children}
    </WorkspacePresentationSurfaceIdContext.Provider>
  );
}

export function resolveWorkspacePresentationScrollKey(input: {
  sessionId: string;
  surfaceId: string;
  regionId: WorkspacePresentationScrollRegionId;
}): string | null {
  const sessionId = input.sessionId.trim();
  const surfaceId = input.surfaceId.trim();
  if (!sessionId || !surfaceId) return null;
  return [
    "workspace",
    encodeURIComponent(sessionId),
    "surface",
    encodeURIComponent(surfaceId),
    "nested",
    encodeURIComponent(input.regionId),
  ].join(":");
}

export function isWorkspacePresentationNestedScrollKey(key: string) {
  const segments = key.split(":");
  return segments.length === 6
    && segments[0] === "workspace"
    && Boolean(segments[1])
    && segments[2] === "surface"
    && Boolean(segments[3])
    && segments[4] === "nested"
    && WORKSPACE_PRESENTATION_SCROLL_REGIONS.some((regionId) => (
      segments[5] === encodeURIComponent(regionId)
    ));
}

export function pruneWorkspacePresentationNestedScrollEntries(
  state: PresentationState,
  maxEntries = MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES,
): PresentationState {
  const normalizedLimit = Number.isFinite(maxEntries) && maxEntries > 0
    ? Math.floor(maxEntries)
    : MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES;
  const nestedKeys = Object.keys(state.scrollByNodeId)
    .filter(isWorkspacePresentationNestedScrollKey);
  if (nestedKeys.length <= normalizedLimit) return state;

  const keysToRemove = new Set(
    nestedKeys.slice(0, nestedKeys.length - normalizedLimit),
  );
  return {
    ...state,
    scrollByNodeId: Object.fromEntries(
      Object.entries(state.scrollByNodeId).filter(([key]) => !keysToRemove.has(key)),
    ),
  };
}

export function recordWorkspacePresentationNestedScrollPosition(
  state: PresentationState,
  scrollKey: string,
  position: PresentationScrollPosition,
  maxEntries = MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES,
): PresentationState {
  if (!isWorkspacePresentationNestedScrollKey(scrollKey)) return state;

  let recorded = recordPresentationScrollPosition(state, scrollKey, position);
  const activePosition = recorded.scrollByNodeId[scrollKey];
  const normalizedLimit = Number.isFinite(maxEntries) && maxEntries > 0
    ? Math.floor(maxEntries)
    : MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES;
  if (activePosition) {
    const entries = Object.entries(recorded.scrollByNodeId)
      .filter(([key]) => key !== scrollKey);
    recorded = {
      ...recorded,
      scrollByNodeId: {
        ...Object.fromEntries(entries),
        [scrollKey]: activePosition,
      },
    };
  }
  return pruneWorkspacePresentationNestedScrollEntries(recorded, normalizedLimit);
}

export function logicalScrollXFromPhysical(
  scrollLeft: number,
  direction: WorkspacePresentationScrollDirection,
): number {
  if (!Number.isFinite(scrollLeft)) return 0;
  return Math.max(0, direction === "rtl" ? -scrollLeft : scrollLeft);
}

export function physicalScrollLeftFromLogical(
  logicalX: number,
  direction: WorkspacePresentationScrollDirection,
): number {
  const normalizedX = Number.isFinite(logicalX) && logicalX > 0 ? logicalX : 0;
  return direction === "rtl" ? -normalizedX : normalizedX;
}

export function resolveWorkspacePresentationScrollBounds(
  metrics: Pick<HTMLElement, "clientHeight" | "clientWidth" | "scrollHeight" | "scrollWidth">,
  axes: WorkspacePresentationScrollAxes,
): PresentationScrollBounds {
  return {
    maxX: axes === "y" ? 0 : Math.max(0, metrics.scrollWidth - metrics.clientWidth),
    maxY: axes === "x" ? 0 : Math.max(0, metrics.scrollHeight - metrics.clientHeight),
  };
}

export function resolveWorkspacePresentationKeyboardScroll(input: {
  axes: WorkspacePresentationScrollAxes;
  bounds: PresentationScrollBounds;
  current: PresentationScrollPosition;
  direction: WorkspacePresentationScrollDirection;
  key: string;
  shiftKey?: boolean;
  viewportHeight: number;
  viewportWidth: number;
}): PresentationScrollPosition | null {
  const current = clampPresentationScrollPosition(input.current, input.bounds);
  const inlineStep = 40;
  const blockStep = 40;
  const inlinePage = Math.max(inlineStep, Math.floor(input.viewportWidth * 0.9));
  const blockPage = Math.max(blockStep, Math.floor(input.viewportHeight * 0.9));
  const inlineEnabled = input.axes !== "y";
  const blockEnabled = input.axes !== "x";
  const horizontalPage = input.axes === "x" || (input.axes === "both" && input.shiftKey);
  let next = current;

  switch (input.key) {
    case "ArrowLeft":
      if (!inlineEnabled) return null;
      next = {
        ...current,
        x: current.x + (input.direction === "rtl" ? inlineStep : -inlineStep),
      };
      break;
    case "ArrowRight":
      if (!inlineEnabled) return null;
      next = {
        ...current,
        x: current.x + (input.direction === "rtl" ? -inlineStep : inlineStep),
      };
      break;
    case "ArrowUp":
      if (!blockEnabled) return null;
      next = { ...current, y: current.y - blockStep };
      break;
    case "ArrowDown":
      if (!blockEnabled) return null;
      next = { ...current, y: current.y + blockStep };
      break;
    case "PageUp":
      next = horizontalPage
        ? { ...current, x: current.x - inlinePage }
        : blockEnabled
          ? { ...current, y: current.y - blockPage }
          : current;
      break;
    case "PageDown":
      next = horizontalPage
        ? { ...current, x: current.x + inlinePage }
        : blockEnabled
          ? { ...current, y: current.y + blockPage }
          : current;
      break;
    case "Home":
      next = horizontalPage
        ? { ...current, x: 0 }
        : blockEnabled
          ? { ...current, y: 0 }
          : current;
      break;
    case "End":
      next = horizontalPage
        ? { ...current, x: input.bounds.maxX }
        : blockEnabled
          ? { ...current, y: input.bounds.maxY }
          : current;
      break;
    default:
      return null;
  }

  const clamped = clampPresentationScrollPosition(next, input.bounds);
  return clamped.x === current.x && clamped.y === current.y ? null : clamped;
}

export function useWorkspacePresentationScroll(
  regionId: WorkspacePresentationScrollRegionId,
  axes: WorkspacePresentationScrollAxes,
): WorkspacePresentationScrollBinding {
  const runtime = useContext(WorkspacePresentationScrollRuntimeContext);
  const surfaceId = useContext(WorkspacePresentationSurfaceIdContext);
  const ref = useRef<HTMLDivElement>(null);
  const restoredIdentityRef = useRef<string | null>(null);
  const scrollKey = runtime && surfaceId
    ? resolveWorkspacePresentationScrollKey({
        sessionId: runtime.sessionId,
        surfaceId,
        regionId,
      })
    : null;

  useBrowserLayoutEffect(() => {
    const element = ref.current;
    if (!runtime || !scrollKey || !element) return;

    const synchronize = () => {
      const result = synchronizeWorkspacePresentationScrollElement({
        axes,
        element,
        restoredIdentity: restoredIdentityRef.current,
        scrollKey,
        stateRef: runtime.stateRef,
      });
      restoredIdentityRef.current = result.restoredIdentity;
      return result.synchronized;
    };
    if (synchronize()) return;

    const browserWindow = element.ownerDocument?.defaultView
      ?? (typeof window === "undefined" ? null : window);
    const requestFrame = browserWindow
      && typeof browserWindow.requestAnimationFrame === "function"
      ? browserWindow.requestAnimationFrame.bind(browserWindow)
      : null;
    const cancelFrame = browserWindow
      && typeof browserWindow.cancelAnimationFrame === "function"
      ? browserWindow.cancelAnimationFrame.bind(browserWindow)
      : null;
    const enclosingDisclosure = element.closest("details");
    let active = true;
    let frameAttempts = 0;
    let frameId: number | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const cleanup = () => {
      if (!active) return;
      active = false;
      resizeObserver?.disconnect();
      enclosingDisclosure?.removeEventListener("toggle", handleDisclosureToggle);
      browserWindow?.removeEventListener("resize", handleWindowResize);
      if (frameId !== null) cancelFrame?.(frameId);
    };
    const retry = () => {
      if (!active || !synchronize()) return false;
      cleanup();
      return true;
    };
    const handleDisclosureToggle = () => {
      retry();
    };
    const handleWindowResize = () => {
      retry();
    };
    const scheduleFrameRetry = () => {
      if (
        !active
        || !requestFrame
        || frameAttempts >= MAX_WORKSPACE_PRESENTATION_SCROLL_FRAME_RETRIES
      ) {
        return;
      }
      frameId = requestFrame(() => {
        frameId = null;
        frameAttempts += 1;
        if (!retry()) scheduleFrameRetry();
      });
    };

    const ResizeObserverConstructor = browserWindow?.ResizeObserver;
    if (typeof ResizeObserverConstructor === "function") {
      resizeObserver = new ResizeObserverConstructor(() => {
        retry();
      });
      resizeObserver.observe(element);
    }
    enclosingDisclosure?.addEventListener("toggle", handleDisclosureToggle);
    browserWindow?.addEventListener("resize", handleWindowResize);
    scheduleFrameRetry();

    return cleanup;
  });

  const onScroll = useCallback<UIEventHandler<HTMLDivElement>>((event) => {
    if (
      !runtime
      || !scrollKey
      || event.target !== event.currentTarget
      || !isMeasurable(event.currentTarget, axes)
    ) {
      return;
    }
    const element = event.currentTarget;
    const direction = readScrollDirection(element);
    const position = clampPresentationScrollPosition(
      readElementPresentationScrollPosition(element, axes, direction),
      resolveWorkspacePresentationScrollBounds(element, axes),
    );
    runtime.stateRef.current = recordWorkspacePresentationNestedScrollPosition(
      runtime.stateRef.current,
      scrollKey,
      position,
    );
  }, [axes, runtime, scrollKey]);

  const onKeyDown = useCallback<KeyboardEventHandler<HTMLDivElement>>((event) => {
    if (
      event.defaultPrevented
      || event.target !== event.currentTarget
      || event.altKey
      || event.ctrlKey
      || event.metaKey
      || !isMeasurable(event.currentTarget, axes)
    ) {
      return;
    }
    const element = event.currentTarget;
    const direction = readScrollDirection(element);
    const bounds = resolveWorkspacePresentationScrollBounds(element, axes);
    const next = resolveWorkspacePresentationKeyboardScroll({
      axes,
      bounds,
      current: readElementPresentationScrollPosition(element, axes, direction),
      direction,
      key: event.key,
      shiftKey: event.shiftKey,
      viewportHeight: element.clientHeight,
      viewportWidth: element.clientWidth,
    });
    if (next === null) return;

    event.preventDefault();
    applyPresentationScrollPosition(element, next, axes, direction);
    if (runtime && scrollKey) {
      runtime.stateRef.current = recordWorkspacePresentationNestedScrollPosition(
        runtime.stateRef.current,
        scrollKey,
        next,
      );
    }
  }, [axes, runtime, scrollKey]);

  return { ref, onKeyDown, onScroll, scrollKey };
}

export function synchronizeWorkspacePresentationScrollElement(input: {
  axes: WorkspacePresentationScrollAxes;
  element: HTMLElement;
  restoredIdentity: string | null;
  scrollKey: string;
  stateRef: WorkspacePresentationStateRef;
}): WorkspacePresentationScrollSynchronization {
  if (!isMeasurable(input.element, input.axes)) {
    return { restoredIdentity: null, synchronized: false };
  }

  const direction = readScrollDirection(input.element);
  const bounds = resolveWorkspacePresentationScrollBounds(input.element, input.axes);
  const restoredIdentity = `${input.scrollKey}:${input.axes}:${direction}`;

  if (input.restoredIdentity !== restoredIdentity) {
    const stored = readPresentationScrollPosition(input.stateRef.current, input.scrollKey);
    const restored = clampPresentationScrollPosition(stored, bounds);
    applyPresentationScrollPosition(input.element, restored, input.axes, direction);
    input.stateRef.current = recordWorkspacePresentationNestedScrollPosition(
      input.stateRef.current,
      input.scrollKey,
      restored,
    );
    return { restoredIdentity, synchronized: true };
  }

  const current = readElementPresentationScrollPosition(
    input.element,
    input.axes,
    direction,
  );
  const clamped = clampPresentationScrollPosition(current, bounds);
  if (clamped.x !== current.x || clamped.y !== current.y) {
    applyPresentationScrollPosition(input.element, clamped, input.axes, direction);
  }
  const stored = readPresentationScrollPosition(input.stateRef.current, input.scrollKey);
  if (stored.x !== clamped.x || stored.y !== clamped.y) {
    input.stateRef.current = recordWorkspacePresentationNestedScrollPosition(
      input.stateRef.current,
      input.scrollKey,
      clamped,
    );
  }
  return { restoredIdentity, synchronized: true };
}

function readElementPresentationScrollPosition(
  element: HTMLElement,
  axes: WorkspacePresentationScrollAxes,
  direction: WorkspacePresentationScrollDirection,
): PresentationScrollPosition {
  return {
    x: axes === "y" ? 0 : logicalScrollXFromPhysical(element.scrollLeft, direction),
    y: axes === "x" ? 0 : Math.max(0, element.scrollTop),
  };
}

function applyPresentationScrollPosition(
  element: HTMLElement,
  position: PresentationScrollPosition,
  axes: WorkspacePresentationScrollAxes,
  direction: WorkspacePresentationScrollDirection,
) {
  if (axes !== "y") {
    element.scrollLeft = physicalScrollLeftFromLogical(position.x, direction);
  }
  if (axes !== "x") {
    element.scrollTop = position.y;
  }
}

function readScrollDirection(element: HTMLElement): WorkspacePresentationScrollDirection {
  if (typeof getComputedStyle !== "function") return "ltr";
  return getComputedStyle(element).direction === "rtl" ? "rtl" : "ltr";
}

function isMeasurable(element: HTMLElement, axes: WorkspacePresentationScrollAxes) {
  if (axes === "x") return element.clientWidth > 0;
  if (axes === "y") return element.clientHeight > 0;
  return element.clientWidth > 0 && element.clientHeight > 0;
}
