import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CompiledAlignedTable,
  type CompiledAlignedTableModel,
} from "@/components/workspace/CompiledAlignedTable";
import { CompiledClaimSourceMatrix } from "@/components/workspace/CompiledClaimSourceMatrix";
import { CompiledComparisonMatrix } from "@/components/workspace/CompiledComparisonMatrix";
import {
  CompiledDependencyMap,
  type CompiledDependencyMapModel,
} from "@/components/workspace/CompiledDependencyMap";
import {
  CompiledSequenceFlow,
  type CompiledSequenceFlowModel,
} from "@/components/workspace/CompiledSequenceFlow";
import {
  MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES,
  WorkspacePresentationScrollProvider,
  WorkspacePresentationSurfaceScope,
  isWorkspacePresentationNestedScrollKey,
  logicalScrollXFromPhysical,
  physicalScrollLeftFromLogical,
  pruneWorkspacePresentationNestedScrollEntries,
  recordWorkspacePresentationNestedScrollPosition,
  resolveWorkspacePresentationKeyboardScroll,
  resolveWorkspacePresentationScrollBounds,
  resolveWorkspacePresentationScrollKey,
  synchronizeWorkspacePresentationScrollElement,
} from "@/components/workspace/workspace-presentation-scroll";
import {
  clampPresentationScrollPosition,
  createInitialPresentationState,
  readPresentationScroll,
  readPresentationScrollPosition,
  recordPresentationScroll,
  recordPresentationScrollPosition,
} from "@/surface-system/reconciliation";
import type { ClaimSourceMatrixV1, CompiledSurfacePlanV1 } from "@/surface-compiler";

const repoRoot = resolve(import.meta.dirname, "../..");

describe("workspace presentation scroll", () => {
  it("stores logical x/y positions while preserving the top-level offset API", () => {
    const initial = createInitialPresentationState();
    const key = "workspace:one:surface:table:nested:aligned-table";
    const recorded = recordPresentationScrollPosition(initial, key, { x: 144, y: 88 });

    expect(readPresentationScrollPosition(recorded, key)).toEqual({ x: 144, y: 88 });
    expect(readPresentationScroll(recorded, key)).toEqual({ top: 88, left: 144 });
    expect(recordPresentationScroll(recorded, key, { top: 120, left: 32 }))
      .not.toBe(recorded);
    expect(recordPresentationScrollPosition(recorded, "", { x: 1, y: 1 })).toBe(recorded);
    expect(recordPresentationScrollPosition(recorded, key, { x: -1, y: 1 })).toBe(recorded);
    expect(recordPresentationScrollPosition(recorded, key, { x: 1, y: Number.NaN }))
      .toBe(recorded);
  });

  it("clamps stale positions and converts RTL scrollLeft to a logical inline offset", () => {
    expect(clampPresentationScrollPosition(
      { x: 280, y: 160 },
      { maxX: 120, maxY: 90 },
    )).toEqual({ x: 120, y: 90 });
    expect(clampPresentationScrollPosition(
      { x: Number.NaN, y: -20 },
      { maxX: Number.POSITIVE_INFINITY, maxY: -1 },
    )).toEqual({ x: 0, y: 0 });
    expect(logicalScrollXFromPhysical(-120, "rtl")).toBe(120);
    expect(physicalScrollLeftFromLogical(120, "rtl")).toBe(-120);
    expect(logicalScrollXFromPhysical(120, "ltr")).toBe(120);
    expect(physicalScrollLeftFromLogical(120, "ltr")).toBe(120);
  });

  it("derives axis-specific bounds and collision-safe semantic keys", () => {
    const metrics = {
      clientHeight: 200,
      clientWidth: 300,
      scrollHeight: 520,
      scrollWidth: 900,
    };
    expect(resolveWorkspacePresentationScrollBounds(metrics, "both"))
      .toEqual({ maxX: 600, maxY: 320 });
    expect(resolveWorkspacePresentationScrollBounds(metrics, "x"))
      .toEqual({ maxX: 600, maxY: 0 });
    expect(resolveWorkspacePresentationScrollBounds(metrics, "y"))
      .toEqual({ maxX: 0, maxY: 320 });
    expect(resolveWorkspacePresentationScrollKey({
      sessionId: "session:one",
      surfaceId: "surface/one",
      regionId: "comparison-matrix:viewport",
    })).toBe(
      "workspace:session%3Aone:surface:surface%2Fone:nested:comparison-matrix%3Aviewport",
    );
  });

  it("resolves deterministic logical keyboard scrolling without stealing unsupported keys", () => {
    const base = {
      axes: "both" as const,
      bounds: { maxX: 600, maxY: 320 },
      current: { x: 120, y: 80 },
      direction: "ltr" as const,
      shiftKey: false,
      viewportHeight: 200,
      viewportWidth: 300,
    };

    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "ArrowRight",
    })).toEqual({ x: 160, y: 80 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      direction: "rtl",
      key: "ArrowLeft",
    })).toEqual({ x: 160, y: 80 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      direction: "rtl",
      key: "ArrowRight",
    })).toEqual({ x: 80, y: 80 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "ArrowDown",
    })).toEqual({ x: 120, y: 120 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "PageDown",
    })).toEqual({ x: 120, y: 260 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "PageDown",
      shiftKey: true,
    })).toEqual({ x: 390, y: 80 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "End",
    })).toEqual({ x: 120, y: 320 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "Home",
      shiftKey: true,
    })).toEqual({ x: 0, y: 80 });
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      axes: "y",
      key: "ArrowRight",
    })).toBeNull();
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      current: { x: 600, y: 80 },
      key: "ArrowRight",
    })).toBeNull();
    expect(resolveWorkspacePresentationKeyboardScroll({
      ...base,
      key: "Enter",
    })).toBeNull();
  });

  it("retries a stored restoration after an initially unmeasurable region becomes visible", () => {
    const scrollKey = resolveWorkspacePresentationScrollKey({
      sessionId: "session:hidden",
      surfaceId: "surface:table",
      regionId: "aligned-table:viewport",
    });
    expect(scrollKey).not.toBeNull();
    if (scrollKey === null) return;

    const stateRef = {
      current: recordWorkspacePresentationNestedScrollPosition(
        createInitialPresentationState(),
        scrollKey,
        { x: 320, y: 180 },
      ),
    };
    const metrics = {
      clientHeight: 0,
      clientWidth: 0,
      scrollHeight: 580,
      scrollLeft: 0,
      scrollTop: 0,
      scrollWidth: 900,
    };
    const element = metrics as unknown as HTMLElement;

    const hidden = synchronizeWorkspacePresentationScrollElement({
      axes: "both",
      element,
      restoredIdentity: null,
      scrollKey,
      stateRef,
    });
    expect(hidden).toEqual({ restoredIdentity: null, synchronized: false });
    expect(metrics.scrollLeft).toBe(0);
    expect(metrics.scrollTop).toBe(0);

    metrics.clientWidth = 300;
    metrics.clientHeight = 200;
    const visible = synchronizeWorkspacePresentationScrollElement({
      axes: "both",
      element,
      restoredIdentity: hidden.restoredIdentity,
      scrollKey,
      stateRef,
    });
    expect(visible.synchronized).toBe(true);
    expect(metrics.scrollLeft).toBe(320);
    expect(metrics.scrollTop).toBe(180);
  });

  it("caps only allowlisted nested entries and preserves top-level presentation scroll", () => {
    const stageKey = "workspace:session:nested:literal:surface:stage:stage";
    const contextKey = "workspace:session:scope:goal:rail:context";
    let state = recordPresentationScroll(
      createInitialPresentationState(),
      stageKey,
      { top: 91, left: 0 },
    );
    state = recordPresentationScroll(state, contextKey, { top: 47, left: 0 });

    const nestedKeys: string[] = [];
    for (let index = 0; index < MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES + 3; index += 1) {
      const key = resolveWorkspacePresentationScrollKey({
        sessionId: `session:${index}`,
        surfaceId: `surface:${index}`,
        regionId: "comparison-matrix:viewport",
      });
      expect(key).not.toBeNull();
      if (key === null) continue;
      nestedKeys.push(key);
      state = recordWorkspacePresentationNestedScrollPosition(
        state,
        key,
        { x: index + 1, y: 0 },
      );
    }

    const retainedNestedKeys = Object.keys(state.scrollByNodeId)
      .filter(isWorkspacePresentationNestedScrollKey);
    expect(retainedNestedKeys).toHaveLength(
      MAX_WORKSPACE_PRESENTATION_NESTED_SCROLL_ENTRIES,
    );
    expect(retainedNestedKeys).not.toContain(nestedKeys[0]);
    expect(retainedNestedKeys).not.toContain(nestedKeys[1]);
    expect(retainedNestedKeys).not.toContain(nestedKeys[2]);
    expect(retainedNestedKeys).toContain(nestedKeys.at(-1));
    expect(readPresentationScroll(state, stageKey)).toEqual({ top: 91, left: 0 });
    expect(readPresentationScroll(state, contextKey)).toEqual({ top: 47, left: 0 });
    expect(isWorkspacePresentationNestedScrollKey(stageKey)).toBe(false);
    expect(pruneWorkspacePresentationNestedScrollEntries(state)).toBe(state);
  });

  it("retains the active nested key when pruning a legacy over-limit state", () => {
    const keys = ["a", "b", "c"].map((surfaceId) => (
      resolveWorkspacePresentationScrollKey({
        sessionId: "session:legacy",
        surfaceId,
        regionId: "comparison-matrix:viewport",
      })
    ));
    expect(keys.every((key) => key !== null)).toBe(true);
    const [activeKey, middleKey, newestKey] = keys as [string, string, string];
    let state = createInitialPresentationState();
    state = recordPresentationScrollPosition(state, activeKey, { x: 10, y: 0 });
    state = recordPresentationScrollPosition(state, middleKey, { x: 20, y: 0 });
    state = recordPresentationScrollPosition(state, newestKey, { x: 30, y: 0 });

    const pruned = recordWorkspacePresentationNestedScrollPosition(
      state,
      activeKey,
      { x: 10, y: 0 },
      2,
    );
    expect(pruned.scrollByNodeId[activeKey]).toEqual({ x: 10, y: 0 });
    expect(pruned.scrollByNodeId[newestKey]).toEqual({ x: 30, y: 0 });
    expect(pruned.scrollByNodeId[middleKey]).toBeUndefined();
  });

  it("binds each allowlisted renderer to its scoped semantic scroll identity", () => {
    const cases: Array<{
      surfaceId: string;
      regionId:
        | "aligned-table:viewport"
        | "comparison-matrix:viewport"
        | "claim-source-matrix:viewport"
        | "dependency-map:layers"
        | "sequence-flow:steps";
      content: ReactNode;
    }> = [
      {
        surfaceId: "surface:table",
        regionId: "aligned-table:viewport",
        content: <CompiledAlignedTable model={alignedTableModel} />,
      },
      {
        surfaceId: "surface:comparison",
        regionId: "comparison-matrix:viewport",
        content: <CompiledComparisonMatrix plan={comparisonPlan} />,
      },
      {
        surfaceId: "surface:evidence",
        regionId: "claim-source-matrix:viewport",
        content: <CompiledClaimSourceMatrix matrix={claimSourceMatrix} />,
      },
      {
        surfaceId: "surface:dependencies",
        regionId: "dependency-map:layers",
        content: <CompiledDependencyMap model={dependencyMapModel} />,
      },
      {
        surfaceId: "surface:calendar",
        regionId: "sequence-flow:steps",
        content: <CompiledSequenceFlow model={sequenceFlowModel} />,
      },
    ];

    for (const testCase of cases) {
      const stateRef = { current: createInitialPresentationState() };
      const html = renderToStaticMarkup(
        <WorkspacePresentationScrollProvider sessionId="session:workspace" stateRef={stateRef}>
          <WorkspacePresentationSurfaceScope surfaceId={testCase.surfaceId}>
            {testCase.content}
          </WorkspacePresentationSurfaceScope>
        </WorkspacePresentationScrollProvider>,
      );
      const expectedKey = resolveWorkspacePresentationScrollKey({
        sessionId: "session:workspace",
        surfaceId: testCase.surfaceId,
        regionId: testCase.regionId,
      });
      expect(expectedKey).not.toBeNull();
      expect(html).toContain(`data-presentation-scroll-id="${expectedKey}"`);
    }
  });

  it("restores by direct property assignment without focus or animated travel", () => {
    const source = readFileSync(
      resolve(repoRoot, "src/components/workspace/workspace-presentation-scroll.tsx"),
      "utf8",
    );
    const workspaceSource = readFileSync(
      resolve(repoRoot, "src/components/workspace/WorkspaceGrid.tsx"),
      "utf8",
    );
    expect(source).toContain("element.scrollLeft =");
    expect(source).toContain("element.scrollTop =");
    expect(source).not.toContain(".scrollTo(");
    expect(source).not.toContain(".scrollIntoView(");
    expect(source).not.toContain(".focus(");
    expect(source).not.toContain('behavior: "smooth"');
    expect(source).toContain("event.target !== event.currentTarget");
    expect(source).toContain("event.preventDefault()");
    expect(source).toContain("resolveWorkspacePresentationKeyboardScroll");
    expect(source).toContain("new ResizeObserverConstructor");
    expect(source).toContain('addEventListener("toggle"');
    expect(source).toContain("MAX_WORKSPACE_PRESENTATION_SCROLL_FRAME_RETRIES");
    expect(workspaceSource).toContain("<WorkspacePresentationScrollProvider");
    expect(workspaceSource).toContain("<WorkspacePresentationSurfaceScope surfaceId={surface.id}>");
    expect(workspaceSource).toContain("event.target === event.currentTarget");
    expect(workspaceSource.match(/handleWorkspaceVerticalScrollKeyDown\(\{/g)).toHaveLength(3);
    expect(workspaceSource).toContain("element.scrollTop = nextScrollTop");
    expect(workspaceSource).toContain("onScrollPositionChange(scrollKey, element.scrollTop)");
    expect(workspaceSource).toContain("inert: element.inert");
    expect(workspaceSource).not.toContain("recordWorkspacePresentationNestedScrollPosition(");

    for (const renderer of [
      "CompiledAlignedTable.tsx",
      "CompiledComparisonMatrix.tsx",
      "CompiledClaimSourceMatrix.tsx",
      "CompiledDependencyMap.tsx",
      "CompiledSequenceFlow.tsx",
    ]) {
      const rendererSource = readFileSync(
        resolve(repoRoot, `src/components/workspace/${renderer}`),
        "utf8",
      );
      expect(rendererSource, renderer).toContain(
        "onKeyDown={presentationScroll.onKeyDown}",
      );
    }
  });
});

const alignedTableModel: CompiledAlignedTableModel = {
  surfaceId: "surface:table",
  title: "Exact values",
  columns: [
    { id: "column:item", label: "Item", role: "row_header" },
    { id: "column:value", label: "Value", role: "data" },
  ],
  rows: [{
    id: "row:one",
    cells: [
      { columnId: "column:item", value: "Budget" },
      { columnId: "column:value", value: 165_000 },
    ],
  }],
  selectedRowIds: [],
};

const comparisonPlan = {
  goal: { id: "goal:compare", label: "Compare options" },
  focalObjectId: "surface:comparison",
  selectedObjectIds: [],
  comparison: {
    criteria: [{
      id: "criterion:cost",
      label: "Cost",
      valueType: "number",
      direction: "minimize",
      weight: 1,
      hardMinimum: null,
      hardMaximum: null,
    }],
    alternatives: [{
      id: "option:a",
      label: "Option A",
      values: { "criterion:cost": 100 },
    }],
    evaluations: [{
      objectId: "option:a",
      score: 1,
      feasible: true,
      violatedCriterionIds: [],
    }],
    recommendation: null,
  },
  actions: [],
  sourceBindings: [],
  delta: {
    changed: false,
    changedObjectIds: [],
    items: [],
    recommendationChanged: false,
  },
} as unknown as CompiledSurfacePlanV1;

const claimSourceMatrix: ClaimSourceMatrixV1 = {
  version: 1,
  title: "Grounded evidence",
  claims: [{
    id: "claim:one",
    label: "The budget changed",
    groupLabel: "Changes",
    grounding: "supported",
    sourceIds: ["source:one"],
  }],
  sources: [{
    id: "source:one",
    label: "Budget record",
    kind: "local_file",
    provenanceSummary: "Approved budget record",
  }],
};

const sequenceFlowModel: CompiledSequenceFlowModel = {
  surfaceId: "surface:calendar",
  title: "Today",
  goalLabel: "Review today's sequence",
  reason: "Events are ordered in time.",
  steps: [{
    id: "event:one",
    title: "Planning review",
    calendarName: "Work",
    startAt: "2026-07-17T09:00:00+02:00",
    endAt: "2026-07-17T09:30:00+02:00",
    location: null,
  }],
};

const dependencyMapModel: CompiledDependencyMapModel = {
  surfaceId: "surface:dependencies",
  map: {
    version: 1,
    authority: "control_plane_plan_created",
    complete: true,
    graphId: "graph:dependencies",
    sessionId: "session:workspace",
    objectiveId: "objective:dependencies",
    planRevision: 1,
    dependencyCount: 1,
    units: [
      {
        id: "unit:search",
        kind: "mail_search",
        label: "Search mail",
        state: "planned",
        joinPolicy: "all_succeeded",
        dependencies: [],
      },
      {
        id: "unit:synthesis",
        kind: "pure_synthesis",
        label: "Synthesize result",
        state: "planned",
        joinPolicy: "all_succeeded",
        dependencies: [{
          upstreamUnitId: "unit:search",
          kind: "requires_success",
        }],
      },
    ],
  },
};
