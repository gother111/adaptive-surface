import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CompiledConsequencePreview,
  selectCompiledConsequencePreview,
  type LocalConsequenceActionId,
} from "@/components/workspace/CompiledConsequencePreview";
import { selectWorkspaceRepresentation } from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import { runFoundationCommand } from "@/local-context/work-command-runner";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";
import {
  applyWorkspacePatches,
  createInitialWorkspaceSession,
} from "@/workspace/workspace-reducer";

const previews: Record<LocalConsequenceActionId, Record<string, unknown>> = {
  create_reminder: {
    title: "Follow up with Lina",
    dueAt: "2026-07-17 10:00",
    listName: null,
    notes: "Bring the revised plan.",
  },
  create_calendar_event: {
    title: "Launch review",
    startAt: "2026-07-18 14:00",
    endAt: "2026-07-18 15:00",
    calendarName: "Work",
    notes: null,
  },
  create_note: {
    title: "Decision rationale",
    body: "Plan <script>alert(1)</script> remains a draft.",
    folderName: "Project notes",
  },
};

function makeApprovalSurface(
  actionId: LocalConsequenceActionId = "create_reminder",
  overrides: Partial<SurfaceInstance> = {},
  approvalOverrides: Record<string, unknown> = {},
): SurfaceInstance {
  return {
    id: "foundation-approval",
    kind: "approval",
    role: "temporary",
    zone: "bottomDock",
    status: "active",
    createdAt: 1,
    updatedAt: 2,
    props: {
      title: "Approval required",
      status: "needs_approval",
      command: "Create the exact preview",
      adapter: actionId,
      summary: "Review this local write action.",
      approval: {
        actionId,
        label: actionId.replaceAll("_", " "),
        preview: previews[actionId],
        previewRevision: `approval-preview:${actionId}:fixture-revision`,
        ...approvalOverrides,
      },
    },
    ...overrides,
  };
}

function compilePlan(surfaces: SurfaceInstance[]): CompiledSurfacePlanV1 {
  const session: WorkspaceSession = {
    id: "workspace:approval-preview",
    active: true,
    primarySurfaceId: null,
    surfaces,
    currentGoal: "Review the pending action",
    mode: "idle",
    transcriptHistory: [],
    recentContext: {},
    debugVisible: false,
  };
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:approval-preview",
    revision: 1,
    previousPlan: null,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: "new",
    reducedMotion: false,
  }));
}

describe("compiled consequence preview", () => {
  it("binds the actual local-command approval producer without executing it", async () => {
    const initial = createInitialWorkspaceSession();
    const result = await runFoundationCommand({
      kind: "create_reminder",
      utterance: "create a reminder to review the launch plan tomorrow",
      surfaceKind: "approval",
      adapter: "create_reminder",
      requiresApproval: true,
      payload: {
        title: "review the launch plan",
        dueAt: "2026-07-17 10:00",
      },
    }, initial, {});
    const session = applyWorkspacePatches(initial, result.patches);
    const surface = session.surfaces[0];
    if (!surface) throw new Error("Expected the local command to create a preview surface.");
    const plan = compilePlan([surface]);
    const model = selectCompiledConsequencePreview(surface, plan);
    const selected = selectWorkspaceRepresentation(surface, plan);

    expect(result.memory.pendingApproval?.kind).toBe("create_reminder");
    expect(surface).toMatchObject({
      id: "foundation-approval",
      kind: "approval",
      role: "temporary",
      zone: "bottomDock",
    });
    expect(model?.actionId).toBe("create_reminder");
    expect(model?.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Reminder", value: "review the launch plan" }),
      expect.objectContaining({ label: "Due", value: "2026-07-17 10:00" }),
      expect.objectContaining({ label: "List", value: "Not specified" }),
    ]));
    expect(selected).toMatchObject({
      representationKind: "consequence_preview",
      rendererId: "compiled_consequence_preview",
    });
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-workspace-representation-renderer="compiled_consequence_preview"');
    expect(html).toContain("review the launch plan");
  });

  it.each(Object.keys(previews) as LocalConsequenceActionId[])(
    "binds the exact %s preview without adding execution controls",
    (actionId) => {
      const surface = makeApprovalSurface(actionId);
      const plan = compilePlan([surface]);
      const model = selectCompiledConsequencePreview(surface, plan);

      expect(plan.representation.kind).toBe("consequence_preview");
      expect(plan.approval.required).toBe(true);
      expect(model).toMatchObject({
        actionId,
        previewRevision: `approval-preview:${actionId}:fixture-revision`,
        planRevision: 1,
      });
      if (!model) throw new Error("Expected a validated consequence preview.");

      const html = renderToStaticMarkup(createElement(CompiledConsequencePreview, { model }));
      expect(html).toContain('data-compiler-representation="consequence_preview"');
      expect(html).toContain('data-workspace-representation-renderer="compiled_consequence_preview"');
      expect(html).toContain("Approval required");
      expect(html).toContain("Nothing runs from this preview by itself");
      expect(html).not.toContain("<button");
      expect(html).not.toContain("previewRevision");
      expect(html).not.toContain("{&quot;");
      expect(html).not.toContain("<script>");
    },
  );

  it("preserves exact nullable and empty values without fabricating defaults", () => {
    const surface = makeApprovalSurface("create_note", {}, {
      preview: { title: "Empty note", body: "", folderName: null },
    });
    const model = selectCompiledConsequencePreview(surface, compilePlan([surface]));

    expect(model?.fields).toEqual([
      { id: "consequence-field:title", label: "Note", value: "Empty note", empty: false },
      { id: "consequence-field:body", label: "Body", value: "Empty", empty: true },
      { id: "consequence-field:folderName", label: "Folder", value: "Not set", empty: true },
    ]);
  });

  it.each([
    ["unknown action", makeApprovalSurface("create_reminder", {}, { actionId: "delete_everything" })],
    ["stale revision", makeApprovalSurface("create_reminder", {}, { previewRevision: "stale" })],
    ["extra approval field", makeApprovalSurface("create_reminder", {}, { authority: "model" })],
    ["extra preview field", makeApprovalSurface("create_reminder", {}, {
      preview: { ...previews.create_reminder, executeNow: true },
    })],
    ["missing required value", makeApprovalSurface("create_reminder", {}, {
      preview: { dueAt: "2026-07-17 10:00" },
    })],
    ["wrong adapter", makeApprovalSurface("create_reminder", {
      props: {
        ...makeApprovalSurface().props,
        adapter: "approval",
      },
    })],
    ["wrong layout", makeApprovalSurface("create_reminder", { zone: "main" })],
    ["collapsed surface", makeApprovalSurface("create_reminder", { status: "collapsed" })],
  ] as const)("fails closed for %s", (_label, surface) => {
    expect(selectCompiledConsequencePreview(surface, compilePlan([surface]))).toBeNull();
  });

  it("rejects ambiguous workspaces with more than one approval surface", () => {
    const surface = makeApprovalSurface();
    const second = makeApprovalSurface("create_note", { id: "foundation-approval:second" });
    const plan = compilePlan([surface, second]);

    expect(selectCompiledConsequencePreview(surface, plan)).toBeNull();
    expect(selectCompiledConsequencePreview(second, plan)).toBeNull();
  });

  it("does not replace the specialized project-catch-up approval contract", () => {
    const surface = makeApprovalSurface("create_reminder", {
      id: "project:demo:approval",
      props: {
        title: "Reminder approval preview",
        status: "needs_approval",
        command: "Simulate reminder",
        adapter: "in-memory-approval-simulator",
        approval: {
          actionId: "project:demo:proposal",
          label: "Simulated reminder",
          preview: { title: "Synthetic reminder" },
        },
      },
    });

    expect(selectCompiledConsequencePreview(surface, compilePlan([surface]))).toBeNull();
  });

  it("requires compiler approval metadata to agree with the primary action", () => {
    const surface = makeApprovalSurface();
    const plan = compilePlan([surface]);
    const mismatchedPlan: CompiledSurfacePlanV1 = {
      ...plan,
      approval: { ...plan.approval, actionId: "different-action" },
    };

    expect(selectCompiledConsequencePreview(surface, mismatchedPlan)).toBeNull();
  });
});
