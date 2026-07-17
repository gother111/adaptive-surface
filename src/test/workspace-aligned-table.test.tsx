import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  selectWorkspaceRepresentation,
} from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import {
  WORKSPACE_ALIGNED_TABLE_LIMITS,
  WORKSPACE_ALIGNED_TABLE_VERSION,
  WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  readWorkspaceAlignedTableV1,
  type CompiledSurfacePlanV1,
  type WorkspaceAlignedTableV1,
} from "@/surface-compiler";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";

function makeTable(): WorkspaceAlignedTableV1 {
  return {
    version: WORKSPACE_ALIGNED_TABLE_VERSION,
    title: "Context signals",
    columns: [
      { id: "column:item", label: "Item", role: "row_header" },
      { id: "column:signal", label: "Signal", role: "data" },
      { id: "column:use", label: "Use", role: "data" },
    ],
    rows: [
      {
        id: "row:calendar",
        cells: [
          { columnId: "column:item", value: "Calendar" },
          { columnId: "column:signal", value: "Friday after 3 PM" },
          { columnId: "column:use", value: "Availability" },
        ],
      },
      {
        id: "row:notes",
        cells: [
          { columnId: "column:item", value: "Notes" },
          { columnId: "column:signal", value: "Warm tone" },
          { columnId: "column:use", value: "Email style" },
        ],
      },
    ],
  };
}

function semanticMetadata(alignedTable: unknown) {
  return {
    version: WORKSPACE_SURFACE_SEMANTIC_METADATA_VERSION,
    comparison: null,
    relations: [],
    alignedTable,
  };
}

function makeSurface(alignedTable: unknown = makeTable()): SurfaceInstance {
  return {
    id: "surface:context-signals",
    kind: "table",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props: {
      title: "Legacy context table",
      columns: ["Item", "Signal", "Use"],
      rows: [{ Item: "Calendar", Signal: "Friday after 3 PM", Use: "Availability" }],
      surfaceCompilerMetadata: semanticMetadata(alignedTable),
    },
  };
}

function compileTablePlan(
  surface: SurfaceInstance,
  selectedObjectIds: string[] = [surface.id],
  previousPlan: CompiledSurfacePlanV1 | null = null,
): CompiledSurfacePlanV1 {
  const session: WorkspaceSession = {
    id: "workspace:aligned-table",
    active: true,
    primarySurfaceId: surface.id,
    surfaces: [surface],
    currentGoal: "Inspect exact context values",
    mode: "idle",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
  const objective: ObjectiveFrame = {
    id: "objective:aligned-table",
    kind: "analyze_file_or_table",
    status: "active",
    title: "Inspect exact context values",
    userGoal: "Inspect exact context values",
    primarySurfaceId: surface.id,
    activeObjectIds: selectedObjectIds,
    requiredContext: [],
    plannedActions: [],
    completedActions: [],
    utterances: [],
    slots: {},
    createdAt: 1,
    updatedAt: surface.updatedAt,
  };
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, objective, {
    requestId: `request:aligned-table:${surface.updatedAt}`,
    revision: previousPlan === null ? 1 : previousPlan.revision + 1,
    previousPlan,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: "continuation",
    reducedMotion: false,
  }));
}

describe("workspace aligned table", () => {
  it("focuses an existing typed table when the user explicitly asks to inspect it", () => {
    const table = makeSurface();
    const session: WorkspaceSession = {
      id: "workspace:table-support",
      active: true,
      primarySurfaceId: "surface:brief",
      surfaces: [
        {
          id: "surface:brief",
          kind: "document",
          role: "primary",
          zone: "main",
          status: "active",
          createdAt: 1,
          updatedAt: 1,
          props: { title: "Decision brief", content: "Review the current decision." },
        },
        { ...table, role: "supporting", zone: "left" },
      ],
      currentGoal: "Review a decision",
      mode: "reviewing",
      transcriptHistory: [],
      recentContext: {},
      debugVisible: false,
    };
    const action = routeVoiceAction(session, "Inspect the table.");

    expect(action).toEqual({
      kind: "focus_existing_surface",
      targetSurfaceId: table.id,
      instruction: "Inspect the table.",
    });
    expect(routedActionToPatches(session, action, "Inspect the table.")).toEqual(
      expect.arrayContaining([
        { type: "SET_PRIMARY_SURFACE", surfaceId: table.id },
      ]),
    );
  });

  it("binds the real voice sample-table producer through the compiler and registry", () => {
    const emptySession: WorkspaceSession = {
      id: "workspace:voice-table",
      active: true,
      primarySurfaceId: null,
      surfaces: [],
      currentGoal: "Inspect a table",
      mode: "idle",
      transcriptHistory: [],
      recentContext: {},
      debugVisible: false,
    };
    const utterance = "show a table";
    const patches = routedActionToPatches(
      emptySession,
      routeVoiceAction(emptySession, utterance),
      utterance,
    );
    const created = patches.find((patch) => patch.type === "CREATE_SURFACE");
    if (created?.type !== "CREATE_SURFACE") {
      throw new Error("Expected the voice route to create the sample table surface.");
    }
    const plan = compileTablePlan(created.surface);

    expect(created.surface.kind).toBe("table");
    expect(plan.representation.kind).toBe("aligned_table");
    expect(selectWorkspaceRepresentation(created.surface, plan)).toMatchObject({
      representationKind: "aligned_table",
      rendererId: "compiled_aligned_table",
      model: {
        columns: expect.arrayContaining([
          expect.objectContaining({ id: "sample-table:column:item", role: "row_header" }),
        ]),
        rows: expect.arrayContaining([
          expect.objectContaining({ id: "sample-table:row:calendar" }),
        ]),
      },
    });
  });

  it("binds stable producer row and column IDs across label changes and reordering", () => {
    const initialSurface = makeSurface();
    const initialPlan = compileTablePlan(
      initialSurface,
      [initialSurface.id, "row:calendar"],
    );
    const initial = selectWorkspaceRepresentation(initialSurface, initialPlan);
    expect(initialPlan.representation.kind).toBe("aligned_table");
    expect(initial?.rendererId).toBe("compiled_aligned_table");
    if (initial?.rendererId !== "compiled_aligned_table") {
      throw new Error("Expected the typed aligned-table renderer.");
    }

    const updatedTable = makeTable();
    updatedTable.title = "Context signals, revised";
    updatedTable.columns = [
      { id: "column:use", label: "Applied to", role: "data" },
      { id: "column:item", label: "Source", role: "row_header" },
      { id: "column:signal", label: "Latest signal", role: "data" },
    ];
    updatedTable.rows = [
      {
        id: "row:notes",
        cells: [
          { columnId: "column:use", value: "Email style" },
          { columnId: "column:item", value: "Notes, renamed" },
          { columnId: "column:signal", value: "Warm tone" },
        ],
      },
      {
        id: "row:calendar",
        cells: [
          { columnId: "column:use", value: "Availability" },
          { columnId: "column:item", value: "Calendar, renamed" },
          { columnId: "column:signal", value: "Friday after 3 PM" },
        ],
      },
    ];
    const updatedSurface = {
      ...makeSurface(updatedTable),
      updatedAt: 3,
    };
    const updatedPlan = compileTablePlan(
      updatedSurface,
      [updatedSurface.id, "row:calendar"],
      initialPlan,
    );
    const updated = selectWorkspaceRepresentation(updatedSurface, updatedPlan);
    if (updated?.rendererId !== "compiled_aligned_table") {
      throw new Error("Expected the reordered table to retain the typed renderer.");
    }

    expect(initial.model.columns.map((column) => column.id).sort()).toEqual(
      updated.model.columns.map((column) => column.id).sort(),
    );
    expect(initial.model.rows.map((row) => row.id).sort()).toEqual(
      updated.model.rows.map((row) => row.id).sort(),
    );
    expect(updated.model.columns.map((column) => column.id)).toEqual([
      "column:use",
      "column:item",
      "column:signal",
    ]);
    expect(updated.model.rows.map((row) => row.id)).toEqual(["row:notes", "row:calendar"]);
    expect(updated.model.selectedRowIds).toEqual(["row:calendar"]);
    expect(updatedPlan.selectedObjectIds).toContain("row:calendar");
    expect(updatedPlan.stableAnchors.map((anchor) => anchor.objectId)).toEqual(
      expect.arrayContaining(["column:item", "column:signal", "column:use", "row:calendar", "row:notes"]),
    );
    const semanticCellIds = (html: string) => [...html.matchAll(
      /data-semantic-id="(row:[^"]+:column:[^"]+)"/g,
    )].map((match) => match[1]).sort();
    const initialCellIds = semanticCellIds(
      renderToStaticMarkup(renderWorkspaceSurfaceForPlan(initialSurface, initialPlan)),
    );
    const updatedCellIds = semanticCellIds(
      renderToStaticMarkup(renderWorkspaceSurfaceForPlan(updatedSurface, updatedPlan)),
    );
    expect(updatedCellIds).toEqual(initialCellIds);
  });

  it("rejects malformed, oversized, duplicate, and unknown table data", () => {
    const base = makeTable();
    const cases: unknown[] = [
      { ...base, unknown: true },
      {
        ...base,
        columns: [{ ...base.columns[0], unknown: true }, ...base.columns.slice(1)],
      },
      {
        ...base,
        rows: [{ ...base.rows[0], unknown: true }],
      },
      {
        ...base,
        rows: [{
          ...base.rows[0],
          cells: [{ ...base.rows[0]!.cells[0], unknown: true }, ...base.rows[0]!.cells.slice(1)],
        }],
      },
      {
        ...base,
        columns: [base.columns[0], { ...base.columns[1], id: base.columns[0]!.id }],
      },
      {
        ...base,
        rows: [base.rows[0], { ...base.rows[1], id: base.rows[0]!.id }],
      },
      {
        ...base,
        rows: [{
          ...base.rows[0],
          cells: [
            base.rows[0]!.cells[0],
            base.rows[0]!.cells[1],
            { ...base.rows[0]!.cells[2], columnId: "column:signal" },
          ],
        }],
      },
      {
        ...base,
        rows: [{
          ...base.rows[0],
          cells: base.rows[0]!.cells.map((cell, index) => (
            index === 2 ? { ...cell, columnId: "column:unknown" } : cell
          )),
        }],
      },
      {
        ...base,
        rows: [{
          ...base.rows[0],
          cells: base.rows[0]!.cells.map((cell, index) => (
            index === 1
              ? { ...cell, value: "x".repeat(WORKSPACE_ALIGNED_TABLE_LIMITS.cellStringLength + 1) }
              : cell
          )),
        }],
      },
      {
        ...base,
        columns: Array.from(
          { length: WORKSPACE_ALIGNED_TABLE_LIMITS.columns + 1 },
          (_, index) => ({
            id: `column:${index}`,
            label: `Column ${index}`,
            role: index === 0 ? "row_header" : "data",
          }),
        ),
      },
      {
        ...base,
        rows: Array.from(
          { length: WORKSPACE_ALIGNED_TABLE_LIMITS.rows + 1 },
          (_, index) => ({ ...base.rows[0], id: `row:${index}` }),
        ),
      },
    ];

    for (const candidate of cases) {
      expect(readWorkspaceAlignedTableV1(candidate).status).toBe("invalid");
    }
  });

  it("renders a semantic, scrollable table and escapes producer text", () => {
    const table = makeTable();
    table.title = "Context <script>alert(1)</script>";
    table.rows[0]!.cells[1]!.value = "<img src=x onerror=alert(1)>";
    table.rows[0]!.cells[2]!.value = false;
    table.rows[1]!.cells[2]!.value = null;
    const surface = makeSurface(table);
    const plan = compileTablePlan(surface, [surface.id, "row:calendar"]);
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));

    expect(html).toContain('data-compiler-representation="aligned_table"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_aligned_table"');
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('<table');
    expect(html).toContain('scope="col"');
    expect(html).toContain('scope="row"');
    expect(html).toContain('data-semantic-id="column:item"');
    expect(html).toContain('data-semantic-id="row:calendar"');
    expect(html).toContain('data-semantic-id="row:calendar:column:signal"');
    expect(html).toContain('data-selection-state="selected"');
    expect(html).toContain('<span class="sr-only">, selected</span>');
    expect(html).toContain("sticky top-0");
    expect(html).toContain("sticky start-0");
    expect(html).toContain("Context &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain(">false<");
    expect(html).toContain(">Null<");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<button");
  });

  it("fails closed to the legacy table for missing or invalid semantic data", () => {
    const missingMetadata = makeSurface();
    delete missingMetadata.props.surfaceCompilerMetadata;
    const malformedMetadata = makeSurface({ ...makeTable(), version: 99 });

    for (const surface of [missingMetadata, malformedMetadata]) {
      const plan = compileTablePlan(surface);
      expect(plan.representation.kind).toBe("aligned_table");
      expect(selectWorkspaceRepresentation(surface, plan)).toBeNull();
      const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
      expect(html).toContain("Legacy context table");
      expect(html).not.toContain("compiled_aligned_table");
    }
  });

  it("requires the exact focal, active table surface", () => {
    const surface = makeSurface();
    const plan = compileTablePlan(surface);
    expect(selectWorkspaceRepresentation({ ...surface, status: "collapsed" }, plan)).toBeNull();
    expect(selectWorkspaceRepresentation(surface, { ...plan, focalObjectId: "surface:other" })).toBeNull();
    expect(selectWorkspaceRepresentation({ ...surface, kind: "chart" }, plan)).toBeNull();
  });
});
