import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { selectCompiledResumeSummary } from "@/components/workspace/CompiledResumeSummary";
import {
  selectWorkspaceRepresentation,
  workspaceRepresentationRegistry,
} from "@/components/workspace/workspace-representation-registry";
import {
  renderWorkspaceSurfaceForPlan,
  selectResumedWorkspaceEmailDraftEditor,
} from "@/components/workspace/WorkspaceStage";
import {
  buildResumeBrief,
  readContextResumeBrief,
  type ContextCapsuleV1,
} from "@/context-capsules";
import { defaultContextSources } from "@/lib/context-sources";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";

const privateRecentContextValue = "UNTRUSTED_RECENT_CONTEXT_3141";
const privateSurfaceValue = "PRIVATE_SURFACE_FIELD_2718";

const capturedWorkspace: WorkspaceSession = {
  id: "workspace:resume-summary",
  active: true,
  primarySurfaceId: "surface:launch-options",
  surfaces: [{
    id: "surface:launch-options",
    kind: "table",
    role: "primary",
    zone: "main",
    status: "active",
    createdAt: 10,
    updatedAt: 11,
    props: {
      title: "Launch options",
      columns: ["Option", "Cost"],
      rows: [
        { Option: "Plan A", Cost: "$142k" },
        { Option: "Plan B", Cost: "$168k" },
      ],
      privateValue: privateSurfaceValue,
    },
  }],
  currentGoal: "Choose a launch plan",
  mode: "reviewing",
  transcriptHistory: [],
  recentContext: {
    unresolvedQuestions: ["Confirm revised budget"],
    arbitraryResumeCopy: privateRecentContextValue,
  },
  debugVisible: false,
};

function resetSurfaceState() {
  useSurfaceStore.setState({
    workspaceSession: createInitialWorkspaceSession(),
    contextCapsules: [],
    contextCapsuleSnapshots: {},
    lastResumedContextCapsuleId: null,
    activeObjectiveId: null,
    objectives: [],
    objectiveHistory: [],
    relevantContextObjectIds: [],
    workObjects: {},
    workspacePatches: [],
    lastRoutedAction: null,
    foundationCommandMemory: {},
    lastCapabilityAction: null,
    lastApprovalRequired: false,
    surfaceDensity: "standard",
    surfaceDensityPreference: null,
  });
  useSurfaceStore.getState().updateSettings({
    appleScriptEnabled: false,
    trustedFileRoots: [],
    personalFileIndexPath: "",
    contextSources: defaultContextSources.map((source) => ({ ...source })),
  });
}

function captureAndResume() {
  useSurfaceStore.setState({ workspaceSession: capturedWorkspace });
  useSurfaceStore.getState().clearWorkspace();
  const capsule = useSurfaceStore.getState().contextCapsules[0];
  if (!capsule) throw new Error("Expected the real store lifecycle to retain a capsule.");
  expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);

  const resumed = useSurfaceStore.getState();
  const surface = resumed.workspaceSession.surfaces.find(
    (candidate) => candidate.id === resumed.workspaceSession.primarySurfaceId,
  );
  if (!surface) throw new Error("Expected the store to restore the focal surface.");
  const retainedCapsule = resumed.contextCapsules.find((candidate) => candidate.id === capsule.id);
  if (!retainedCapsule) throw new Error("Expected the resumed capsule to remain retained.");
  const resumeBrief = readContextResumeBrief(
    resumed.workspaceSession.recentContext.contextResumeBrief,
    retainedCapsule,
  );
  if (!resumeBrief) throw new Error("Expected the store to retain a validated resume brief.");

  const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
    resumed.workspaceSession,
    null,
    {
      requestId: "request:resume-summary",
      revision: 1,
      previousPlan: null,
      requestedGrammar: null,
      representationNeed: null,
      precisionRequirement: null,
      densityPreference: null,
      familiarity: "occasional",
      interruption: "resumption",
      reducedMotion: false,
    },
  ));
  return { capsule: retainedCapsule, plan, resumeBrief, resumed, surface };
}

function cloneCapsule(capsule: ContextCapsuleV1): ContextCapsuleV1 {
  return structuredClone(capsule);
}

describe("compiled resume summary", () => {
  beforeEach(resetSurfaceState);
  afterEach(resetSurfaceState);

  it("binds the actual retained capsule after store capture and resume, then keeps the restored focal surface beneath it", () => {
    const { capsule, plan, resumeBrief, resumed, surface } = captureAndResume();

    expect(resumed.lastResumedContextCapsuleId).toBe(capsule.id);
    expect(resumed.workspaceSession.surfaces[0]?.props).toEqual(
      capturedWorkspace.surfaces[0]?.props,
    );
    expect(plan).toMatchObject({
      sessionId: capturedWorkspace.id,
      cognitiveGrammar: "orient",
      focalObjectId: surface.id,
      representation: { kind: "resume_summary" },
    });
    expect(workspaceRepresentationRegistry.resume_summary?.rendererId).toBe(
      "compiled_resume_summary",
    );

    const selected = selectWorkspaceRepresentation(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: resumeBrief,
    });
    expect(selected?.rendererId).toBe("compiled_resume_summary");

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: resumeBrief,
    }));
    expect(html).toContain('data-compiler-representation="resume_summary"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_resume_summary"');
    expect(html).toContain(`data-context-capsule-id="${capsule.id}"`);
    expect(html).toContain('role="region" aria-label="Restored focal surface"');
    expect(html).toContain(`data-restored-focal-surface-id="${surface.id}"`);
    expect(html).toContain("You were: comparing information for &quot;Choose a launch plan&quot;.");
    expect(html).toContain("Since then: No new changes were recorded.");
    expect(html).toContain("Next: Resolve the remaining open question.");
    expect(html).toContain("Launch options");
    expect(html).toContain("Plan A");
    expect(html).toContain("$142k");
    expect(html.indexOf("Resume brief")).toBeLessThan(html.indexOf("Launch options"));
    expect(html).not.toContain(privateRecentContextValue);
    expect(html).not.toContain(privateSurfaceValue);
    expect(html).not.toContain("<button");
  });

  it("uses the active objective as the capsule goal authority for a real voice draft resume", () => {
    const utterance = "write an email to Lina saying the launch review moved to Friday";
    useSurfaceStore.getState().receiveVoiceFinal(utterance);

    const active = useSurfaceStore.getState();
    const activeObjective = active.objectives.find(
      (objective) => objective.id === active.activeObjectiveId,
    );
    expect(active.workspaceSession.currentGoal).toBe("Draft an email");
    expect(activeObjective?.userGoal).toBe(utterance);

    useSurfaceStore.getState().clearWorkspace();
    const capsule = useSurfaceStore.getState().contextCapsules[0];
    if (!capsule) throw new Error("Expected the voice workspace to retain a capsule.");
    expect(capsule.workspace.currentGoal).toBe(utterance);
    expect(useSurfaceStore.getState().resumeContextCapsule(capsule.id)).toBe(true);

    const resumed = useSurfaceStore.getState();
    const restoredObjective = resumed.objectives.find(
      (objective) => objective.id === resumed.activeObjectiveId,
    ) ?? null;
    const surface = resumed.workspaceSession.surfaces.find(
      (candidate) => candidate.id === resumed.workspaceSession.primarySurfaceId,
    );
    if (!surface) throw new Error("Expected the voice draft surface to be restored.");
    const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      resumed.workspaceSession,
      restoredObjective,
      {
        requestId: "request:voice-draft-resume-summary",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "resumption",
        reducedMotion: false,
      },
    ));

    expect(plan).toMatchObject({
      goal: { label: utterance },
      representation: { kind: "resume_summary" },
      focalObjectId: surface.id,
    });
    expect(selectWorkspaceRepresentation(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: readContextResumeBrief(
        resumed.workspaceSession.recentContext.contextResumeBrief,
        capsule,
      ),
    })?.rendererId).toBe("compiled_resume_summary");
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: readContextResumeBrief(
        resumed.workspaceSession.recentContext.contextResumeBrief,
        capsule,
      ),
    }));
    expect(html).toContain('data-workspace-representation-renderer="compiled_resume_summary"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_document_editor"');
    expect(html).toContain(utterance);
    expect(html).toContain('aria-label="Restored focal surface"');
    expect(html).toContain(`id="${surface.id}-document-editor-to"`);
    expect(html).toContain(`id="${surface.id}-document-editor-subject"`);
    expect(html).toContain(`id="${surface.id}-document-editor-body"`);
    expect(html).not.toContain("readonly");

    const editor = selectResumedWorkspaceEmailDraftEditor(surface, plan);
    expect(editor).toMatchObject({
      surfaceId: surface.id,
      to: "Lina",
    });
    expect(useSurfaceStore.getState().updateWorkspaceEmailDraftField(
      surface.id,
      "subject",
      "Launch review on Friday",
    )).toBe(true);
    expect(useSurfaceStore.getState().workspaceSession.surfaces.find(
      (candidate) => candidate.id === surface.id,
    )?.props.subject).toBe("Launch review on Friday");

    expect(selectResumedWorkspaceEmailDraftEditor({
      ...surface,
      props: {
        ...surface.props,
        approval: {
          actionId: "open_mail_compose",
          previewRevision: "preview:1",
        },
      },
    }, plan)).toBeNull();
  });

  it("renders a fixed-vocabulary three-part brief after durable reconstruction", () => {
    const privateUtterance = "Draft an email to Casey saying the private restart sentinel is ready.";
    useSurfaceStore.getState().receiveVoiceFinal(privateUtterance);
    const durable = useSurfaceStore.getState().createDurableContextCapsuleCheckpoint();
    if (!durable) throw new Error("Expected a durable Context Capsule checkpoint.");

    expect(JSON.stringify(durable)).not.toContain("Casey");
    expect(JSON.stringify(durable)).not.toContain("private restart sentinel");
    expect(useSurfaceStore.getState().reconstructDurableContextCapsule(durable)).toBe(true);

    const restored = useSurfaceStore.getState();
    const capsule = restored.contextCapsules.find((candidate) => candidate.id === durable.id);
    const surface = restored.workspaceSession.surfaces.find(
      (candidate) => candidate.id === restored.workspaceSession.primarySurfaceId,
    );
    if (!capsule || !surface) throw new Error("Expected the durable orientation to remain bound.");
    const brief = readContextResumeBrief(
      restored.workspaceSession.recentContext.contextResumeBrief,
      capsule,
    );
    if (!brief) throw new Error("Expected a validated durable resume brief.");
    const plan = compileCognitiveSurface(adaptWorkspaceToCompilerInput(
      restored.workspaceSession,
      null,
      {
        requestId: "request:durable-resume-summary",
        revision: 1,
        previousPlan: null,
        requestedGrammar: null,
        representationNeed: null,
        precisionRequirement: null,
        densityPreference: null,
        familiarity: "occasional",
        interruption: "resumption",
        reducedMotion: false,
      },
    ));

    const selected = selectWorkspaceRepresentation(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: brief,
    });
    expect(selected?.rendererId).toBe("compiled_resume_summary");
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: brief,
    }));
    expect(html).toContain('data-workspace-representation-renderer="compiled_resume_summary"');
    expect(html).toContain("You were: composing a message workflow; source refresh is required.");
    expect(html).toContain(
      "Since then: Saved context was reopened; source freshness has not yet been checked.",
    );
    expect(html).toContain("Next: Refresh permitted sources before continuing.");
    expect(html).toContain('data-durable-context-orientation="true"');
    expect(html).toContain("Live details are closed");
    expect(html).not.toContain("Representation fallback");
    expect(html).not.toContain("Friday availability");
    expect(html).not.toContain("Recipient forming");
    expect(html).not.toContain("Casey");
    expect(html).not.toContain("private restart sentinel");
  });

  it("keeps capsule-derived semantic IDs stable across presentation density changes", () => {
    const { capsule, plan, resumeBrief, surface } = captureAndResume();
    const first = selectCompiledResumeSummary(surface, plan, capsule, resumeBrief);
    const dense = selectCompiledResumeSummary(surface, {
      ...plan,
      density: "dense",
      representation: { ...plan.representation, reason: "Orient after resumption." },
    }, capsule, resumeBrief);

    expect(first?.semanticBaseId).toBeDefined();
    expect(dense?.semanticBaseId).toBe(first?.semanticBaseId);
  });

  it("renders the store-reconciled delta and next step instead of rebuilding generic copy", () => {
    const { capsule, plan, resumeBrief, surface } = captureAndResume();
    const reconciled = readContextResumeBrief({
      ...resumeBrief,
      sinceThen: "Since then: The saved approval preview expired.",
      next: "Next: Request a fresh approval preview.",
    }, capsule);
    expect(reconciled).not.toBeNull();

    const model = selectCompiledResumeSummary(surface, plan, capsule, reconciled);
    expect(model).toMatchObject({
      changesSinceCapture: "Since then: The saved approval preview expired.",
      nextStep: "Next: Request a fresh approval preview.",
    });

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan, {
      resumedContextCapsule: capsule,
      resumedContextBrief: reconciled,
    }));
    expect(html).toContain("The saved approval preview expired");
    expect(html).toContain("Request a fresh approval preview");
    expect(html).not.toContain("No new changes were recorded");
  });

  it("fails closed unless the retained capsule, plan, and restored focal surface match exactly", () => {
    const { capsule, plan, resumeBrief, surface } = captureAndResume();
    const wrongVersion = cloneCapsule(capsule);
    (wrongVersion as { version: number }).version = 2;
    const wrongSession = cloneCapsule(capsule);
    wrongSession.workspace.sessionId = "workspace:other";
    const wrongPrimary = cloneCapsule(capsule);
    wrongPrimary.workspace.primarySurfaceId = "surface:other";
    const wrongPresentation = cloneCapsule(capsule);
    wrongPresentation.semantic.presentationId = "surface:other";
    const changedSurface = cloneCapsule(capsule);
    changedSurface.workspace.surfaces[0]!.updatedAt += 1;
    const extraRootKey = cloneCapsule(capsule) as ContextCapsuleV1 & { injected?: string };
    extraRootKey.injected = "not part of ContextCapsuleV1";
    const collapsedSurface: SurfaceInstance = { ...surface, status: "collapsed" };
    const nonFocalPlan: CompiledSurfacePlanV1 = { ...plan, focalObjectId: "surface:other" };
    const activeObjectiveGoalMismatchPlan: CompiledSurfacePlanV1 = {
      ...plan,
      goal: { ...plan.goal, label: "Complete a different active objective" },
    };
    const nonResumePlan: CompiledSurfacePlanV1 = {
      ...plan,
      representation: { kind: "decision_brief", reason: "Not a resumption." },
    };

    expect(selectCompiledResumeSummary(surface, plan, null, resumeBrief)).toBeNull();
    expect(selectCompiledResumeSummary(surface, plan, capsule, null)).toBeNull();
    for (const candidate of [
      wrongVersion,
      wrongSession,
      wrongPrimary,
      wrongPresentation,
      changedSurface,
      extraRootKey,
    ]) {
      expect(selectCompiledResumeSummary(surface, plan, candidate, resumeBrief)).toBeNull();
    }
    expect(selectCompiledResumeSummary(collapsedSurface, plan, capsule, resumeBrief)).toBeNull();
    expect(selectCompiledResumeSummary(surface, nonFocalPlan, capsule, resumeBrief)).toBeNull();
    expect(selectCompiledResumeSummary(surface, activeObjectiveGoalMismatchPlan, capsule, resumeBrief)).toBeNull();
    expect(selectCompiledResumeSummary(surface, nonResumePlan, capsule, resumeBrief)).toBeNull();
    expect(selectWorkspaceRepresentation(surface, plan)).toBeNull();
  });

  it("renders untrusted capsule labels as text rather than markup", () => {
    const { capsule, plan, surface } = captureAndResume();
    const escaped = cloneCapsule(capsule);
    escaped.workspace.currentGoal = "Choose <script>alert(1)</script>";
    const escapedPlan: CompiledSurfacePlanV1 = {
      ...plan,
      goal: { ...plan.goal, label: escaped.workspace.currentGoal },
    };
    const model = selectCompiledResumeSummary(
      surface,
      escapedPlan,
      escaped,
      buildResumeBrief(escaped),
    );
    expect(model).not.toBeNull();
    const html = renderToStaticMarkup(createElement(
      "div",
      null,
      model?.previousState,
    ));
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });
});
