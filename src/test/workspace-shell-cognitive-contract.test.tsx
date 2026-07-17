import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ContinuityBar,
  resolveResponsiveRailToggle,
  resolveCompiledSurfaceZone,
  shouldOpenCompiledRailByDefault,
  type WorkspaceContinuityModel,
} from "@/components/workspace/WorkspaceGrid";
import { resolveWorkspaceCompilerInterruption } from "@/components/workspace/WorkspaceStage";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

const continuity: WorkspaceContinuityModel = {
  goal: "Choose a launch plan",
  operation: "Compare",
  workflowStep: "Step 2 of 3",
  progressLabel: "Three options",
  latestChange: "Plan B now exceeds budget",
  morphReason: "The task changed from investigating to comparing",
  unresolvedCount: 2,
  primaryActionLabel: "Approve Plan B",
  changedSurfaceIds: ["plan-b"],
};

describe("workspace cognitive shell contract", () => {
  it("renders goal, operation, delta, unresolved count, density, and accessible history", () => {
    const html = renderToStaticMarkup(createElement(ContinuityBar, {
      continuity,
      deltaSummary: "Workspace updated: 1 changed.",
      politeAnnouncement: "Plan B changed. Finance source is ready.",
      density: "standard",
      automaticDensity: true,
      history: [{ id: "checkpoint-1", text: "Compare Plans A, B, and C", createdAt: 1 }],
      judgeMode: false,
      contextAvailable: true,
      inspectorAvailable: true,
      contextOpen: false,
      inspectorOpen: false,
      onDensityChange: vi.fn(),
      onDensityAuto: vi.fn(),
      onToggleContext: vi.fn(),
      onToggleInspector: vi.fn(),
    }));

    expect(html).toContain("Choose a launch plan");
    expect(html).toContain("Compare");
    expect(html).toContain("2 unresolved");
    expect(html).toContain("Plan B now exceeds budget");
    expect(html).toContain("Next: Approve Plan B");
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(html).toContain("Plan B changed. Finance source is ready.");
    expect(html).toContain('role="region" aria-labelledby=');
    expect(html).toContain("Workspace continuity</h2>");
    expect(html).toContain('aria-label="Focus workspace density"');
    expect(html).toContain('<select aria-label="Workspace density"');
    expect(html).toContain('value="auto" selected=""');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-controls="workspace-history-list"');
    expect(html).toContain('data-rail-toggle="context"');
    expect(html).toContain('data-rail-toggle="inspector"');
    expect(html).toContain("Compare Plans A, B, and C");
  });

  it("uses the Continuity Bar as the sole compiler and Foundation polite announcer", () => {
    const stageSource = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceStage.tsx"), "utf8");
    const cognitiveSource = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceCognitiveInspector.tsx"), "utf8");

    expect(stageSource).not.toContain('aria-live="polite"');
    expect(cognitiveSource).not.toContain('role="status"');
  });

  it("uses named landmarks and logical-direction styles for the cognitive shell", () => {
    const gridSource = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceGrid.tsx"), "utf8");
    const styles = readFileSync(resolve(repoRoot, "src/styles.css"), "utf8");
    const matrixSource = readFileSync(resolve(repoRoot, "src/components/workspace/CompiledComparisonMatrix.tsx"), "utf8");
    const alignedTableSource = readFileSync(resolve(repoRoot, "src/components/workspace/CompiledAlignedTable.tsx"), "utf8");
    const emailDashboardSource = readFileSync(resolve(repoRoot, "src/surfaces/email-dashboard/EmailDashboardSurface.tsx"), "utf8");
    const visualizationStyles = readFileSync(resolve(repoRoot, "src/visualizations/visualizations.css"), "utf8");

    expect(gridSource).toContain('data-action-dock="actions"');
    expect(gridSource).toContain('data-action-binding={actionDock.reviewAction ? "review_only"');
    expect(gridSource).toContain("Focus the current surface; no external action will run.");
    expect(gridSource).toContain(
      "onClick={() => document.getElementById(stageRegionId)?.focus({ preventScroll: true })}",
    );
    expect(gridSource).toContain('"overflow-x-hidden overflow-y-auto pb-24"');
    expect(gridSource).toContain('aria-labelledby={actionDockHeadingId}');
    expect(gridSource).toContain('<h2 id={actionDockHeadingId} className="sr-only">Action Dock</h2>');
    expect(gridSource).not.toContain('className="surface-panel-elevated absolute right-0');
    expect(gridSource).not.toContain("rounded-md pr-1");
    expect(matrixSource).not.toContain("border-r");
    expect(matrixSource).not.toContain("text-left");
    expect(alignedTableSource).not.toContain("border-r");
    expect(alignedTableSource).not.toContain("text-left");
    expect(alignedTableSource).toContain("border-e");
    expect(alignedTableSource).toContain("text-start");
    expect(alignedTableSource).toContain("start-0");
    expect(emailDashboardSource).not.toContain("text-left");
    expect(emailDashboardSource).not.toContain("lg:border-l");
    expect(emailDashboardSource).not.toMatch(/\bpl-[0-9]/);
    expect(emailDashboardSource).toContain("text-start");
    expect(emailDashboardSource).toContain("lg:border-s");
    expect(emailDashboardSource).toContain("mail-disclosure-chevron");
    expect(styles).toContain("padding-inline-end");
    expect(styles).toContain("inset-inline-end: 0");
    expect(styles).toContain("border-inline-end");
    expect(styles).toContain("inset-inline-start: 0");
    expect(styles).toContain("inset-block-start: 0");
    expect(styles).toContain(":dir(rtl) .mail-disclosure-chevron");
    expect(styles).toContain("@media (max-width: 420px)");
    expect(styles).toContain(".workspace-continuity-controls");
    expect(styles).toContain(".workspace-density-mobile");
    expect(styles).toContain(":dir(rtl) [data-rail-toggle] svg");
    expect(styles).not.toContain(":dir(rtl) .adaptive-workspace-grid {");
    expect(styles).not.toMatch(
      /:dir\(rtl\)\s+\.adaptive-workspace-grid\s*>\s*\[data-zone="(?:context|inspector)"\]\s*\{\s*grid-column:/,
    );
    expect(visualizationStyles).toContain("border-inline-start");
    expect(visualizationStyles).toContain("padding-inline-start");
  });

  it("owns focus while Mail inspection is open and restores the bound trigger when it closes", () => {
    const source = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceStage.tsx"), "utf8");

    expect(source).toContain("const inspectTriggerRef = useRef<HTMLButtonElement>(null)");
    expect(source).toContain("const inspectionRegionRef = useRef<HTMLElement>(null)");
    expect(source).toContain("inspectionRegionRef.current?.focus()");
    expect(source).toContain("inspectTriggerRef.current?.focus()");
    expect(source).toContain("inspectButtonRef={inspectTriggerRef}");
    expect(source).toContain("aria-labelledby={inspectionHeadingId}");
    expect(source).toContain("tabIndex={-1}");
    expect(source).toContain("onClick={closeInspection}");
  });

  it("preserves workspace state cues in forced-colors mode", () => {
    const styles = readFileSync(resolve(repoRoot, "src/styles.css"), "utf8");

    expect(styles).toContain("@media (forced-colors: active)");
    expect(styles).toContain('.workspace-density-button[aria-pressed="true"]');
    expect(styles).toContain('.surface-segmented-item[aria-pressed="true"]');
    expect(styles).toContain('.workspace-surface-card[data-change-state="changed"]');
    expect(styles).toContain('[data-delta-highlight="changed"]');
    expect(styles).toContain('[data-constraint-state="violates"]');
  });

  it("marks the command bar as the stable Action Dock input without adding compiler actions", () => {
    const source = readFileSync(resolve(repoRoot, "src/components/command/FoundationCommandBar.tsx"), "utf8");

    expect(source).toContain('aria-label="Action Dock voice and text input"');
    expect(source).toContain('data-action-dock="command-input"');
    expect(source).toContain('data-primary-input="true"');
  });

  it("exposes the resolved runtime transition state instead of claiming every plan is staged", () => {
    const source = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceGrid.tsx"), "utf8");

    expect(source).toContain("data-transition-state={effectiveTransitionState}");
    expect(source).toContain("workspaceSnapshotRuntime.deferred");
    expect(source).not.toContain('structuralCompilerPlan ? "staged"');
  });

  it("restores independent top-level rail scroll without moving focus or animating travel", () => {
    const source = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceGrid.tsx"), "utf8");

    expect(source).toContain("resolveWorkspaceRailScrollKey");
    expect(source).toContain("data-presentation-scroll-id={scrollKey ?? undefined}");
    expect(source).toContain("rail.scrollTop = restoredScrollTop");
    expect(source).toContain("event.target === event.currentTarget");
    expect(source).not.toContain("rail.scrollTo({");
  });

  it("derives compiler familiarity from objective history at the workspace boundary", () => {
    const source = readFileSync(resolve(repoRoot, "src/components/workspace/WorkspaceStage.tsx"), "utf8");

    expect(source).toContain("deriveObjectiveFamiliarity(activeObjective, objectives)");
    expect(source).toContain("familiarity: objectiveFamiliarity");
    expect(source).not.toMatch(/familiarity:\s*["']/);
  });

  it("treats a restored capsule as a one-shot resumption instead of a sticky grammar", () => {
    expect(resolveWorkspaceCompilerInterruption(true, 7, null)).toBe("resumption");
    expect(resolveWorkspaceCompilerInterruption(true, 7, 7)).toBeNull();
    expect(resolveWorkspaceCompilerInterruption(false, 8, 7)).toBeNull();
    expect(resolveWorkspaceCompilerInterruption(true, 8, 7)).toBe("resumption");
  });

  it("applies compiled disclosure groups without moving the focal object or Action Dock", () => {
    const supportingSurface: SurfaceInstance = {
      id: "surface:support",
      kind: "document",
      role: "supporting",
      zone: "leftRail",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      props: {},
    };
    const actionSurface: SurfaceInstance = {
      ...supportingSurface,
      id: "surface:approval",
      kind: "approval",
      zone: "bottomDock",
    };
    const plan = {
      focalObjectId: "surface:primary",
      supportGroups: [{
        id: "support:inspection",
        label: "Assumptions",
        disclosure: "inspection",
        itemIds: [supportingSurface.id, actionSurface.id],
        priority: 1,
        zone: "inspector",
        collapsedByDefault: true,
      }],
    } as CompiledSurfacePlanV1;

    expect(resolveCompiledSurfaceZone(supportingSurface, plan)).toBe("rightRail");
    expect(resolveCompiledSurfaceZone(actionSurface, plan)).toBe("bottomDock");
    expect(resolveCompiledSurfaceZone({
      ...supportingSurface,
      id: "surface:primary",
      zone: "main",
    }, plan)).toBe("main");
    expect(shouldOpenCompiledRailByDefault(plan, "inspector")).toBe(false);

    const expandedPlan = {
      ...plan,
      supportGroups: plan.supportGroups.map((group) => ({
        ...group,
        collapsedByDefault: false,
      })),
    };
    expect(shouldOpenCompiledRailByDefault(expandedPlan, "inspector")).toBe(true);
  });

  it("keeps the Focus Stage dominant by allowing only one open rail on narrow screens", () => {
    expect(resolveResponsiveRailToggle({
      contextOpen: false,
      inspectorOpen: true,
      target: "context",
      wideWorkspace: false,
    })).toEqual({ contextOpen: true, inspectorOpen: false });
    expect(resolveResponsiveRailToggle({
      contextOpen: true,
      inspectorOpen: false,
      target: "inspector",
      wideWorkspace: false,
    })).toEqual({ contextOpen: false, inspectorOpen: true });
    expect(resolveResponsiveRailToggle({
      contextOpen: true,
      inspectorOpen: false,
      target: "inspector",
      wideWorkspace: true,
    })).toEqual({ contextOpen: true, inspectorOpen: true });
  });
});
