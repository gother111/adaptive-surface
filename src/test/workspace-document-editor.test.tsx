import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CompiledDocumentEditor,
  selectCompiledDocumentEditor,
} from "@/components/workspace/CompiledDocumentEditor";
import {
  selectWorkspaceRepresentation,
  workspaceRepresentationRegistry,
} from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
  createProjectCatchUpJudgeFollowUpPatches,
} from "@/project-catchup/judge-actions";
import { createFictionalDemoWorkspaceSession } from "@/project-catchup/judge-workspace";
import {
  adaptWorkspaceToCompilerInput,
  compileCognitiveSurface,
  type CompiledSurfacePlanV1,
} from "@/surface-compiler";
import {
  WORKSPACE_EMAIL_DRAFT_PRODUCER,
  WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
} from "@/workspace/email-draft-contract";
import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import type { SurfaceInstance, WorkspaceSession } from "@/workspace/types";
import {
  applyWorkspacePatches,
  createInitialWorkspaceSession,
} from "@/workspace/workspace-reducer";

function createRealDraftSession() {
  const initial = createInitialWorkspaceSession();
  const utterance = "write an email to Lina saying I checked my calendar and notes, and the launch review moved to Friday";
  const action = routeVoiceAction(initial, utterance);
  return applyWorkspacePatches(
    initial,
    routedActionToPatches(initial, action, utterance),
  );
}

function compileSession(
  session: WorkspaceSession,
  revision = 1,
  previousPlan: CompiledSurfacePlanV1 | null = null,
) {
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: `request:document-editor:${revision}`,
    revision,
    previousPlan,
    requestedGrammar: null,
    representationNeed: null,
    precisionRequirement: null,
    densityPreference: null,
    familiarity: "occasional",
    interruption: revision === 1 ? "new" : "continuation",
    reducedMotion: false,
  }));
}

describe("compiled document editor", () => {
  it("upgrades an unversioned normal draft on the next real voice transformation", () => {
    const legacySurface: SurfaceInstance = {
      id: "workspace-email-draft",
      kind: "email_draft",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      props: {
        to: "Lina",
        subject: "Legacy draft",
        body: "Hi Lina,\n\nThe launch review is Friday.\n\nBest,",
        tone: "direct",
      },
    };
    const legacySession: WorkspaceSession = {
      ...createInitialWorkspaceSession(),
      active: true,
      primarySurfaceId: legacySurface.id,
      surfaces: [legacySurface],
      currentGoal: "Revise the legacy draft",
      mode: "drafting",
    };
    const utterance = "make it warmer";
    const action = routeVoiceAction(legacySession, utterance);
    const upgraded = applyWorkspacePatches(
      legacySession,
      routedActionToPatches(legacySession, action, utterance),
    );

    expect(action).toMatchObject({
      kind: "transform_existing_content",
      targetSurfaceId: legacySurface.id,
    });
    expect(upgraded.surfaces[0]?.props).toMatchObject({
      schemaVersion: WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
      producer: WORKSPACE_EMAIL_DRAFT_PRODUCER,
      contentRevision: 1,
      editedFields: [],
      tone: "warm",
    });
    expect(selectCompiledDocumentEditor(
      upgraded.surfaces[0]!,
      compileSession(upgraded),
    )).not.toBeNull();
  });

  it("binds the real voice email producer to a distinct controlled editor", () => {
    const session = createRealDraftSession();
    const surface = session.surfaces.find((candidate) => candidate.kind === "email_draft");
    if (!surface) throw new Error("Expected the voice router to create an email draft.");
    const plan = compileSession(session);
    const model = selectCompiledDocumentEditor(surface, plan);
    const selection = selectWorkspaceRepresentation(surface, plan);

    expect(surface.props).toMatchObject({
      schemaVersion: WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
      producer: WORKSPACE_EMAIL_DRAFT_PRODUCER,
      contentRevision: 1,
      editedFields: [],
    });
    expect(surface.props).not.toHaveProperty("sourceChips");
    expect(plan).toMatchObject({
      cognitiveGrammar: "compose",
      workflow: { objectType: "message", lifecycleOperation: "revise" },
      representation: { kind: "document_editor" },
      approval: { required: false },
    });
    expect(model).toMatchObject({
      surfaceId: "workspace-email-draft",
      planRevision: 1,
      contentRevision: 1,
      to: "Lina",
      editedFields: [],
    });
    expect(model).not.toHaveProperty("sourceChips");
    expect(workspaceRepresentationRegistry.document_editor?.rendererId).toBe(
      "compiled_document_editor",
    );
    expect(selection).toMatchObject({
      representationKind: "document_editor",
      rendererId: "compiled_document_editor",
      model,
    });
    if (!model) throw new Error("Expected a compiled document-editor model.");

    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-compiler-representation="document_editor"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_document_editor"');
    expect(html).toContain('data-surface-id="workspace-email-draft"');
    expect(html).toContain('id="workspace-email-draft-document-editor-to"');
    expect(html).toContain('id="workspace-email-draft-document-editor-subject"');
    expect(html).toContain('id="workspace-email-draft-document-editor-body"');
    expect(html).toContain('name="email-draft-body"');
    expect(html).not.toContain('aria-label="Draft sources"');
    expect(html).not.toContain("<button");
    expect(html).not.toContain("open_mail_compose");
  });

  it("keeps field identity stable across producer revisions and escapes draft text", () => {
    const initialSession = createRealDraftSession();
    const initialSurface = initialSession.surfaces.find((candidate) => candidate.kind === "email_draft");
    if (!initialSurface) throw new Error("Expected an initial draft.");
    const initialPlan = compileSession(initialSession);
    const updatedSurface: SurfaceInstance = {
      ...initialSurface,
      updatedAt: initialSurface.updatedAt + 1,
      props: {
        ...initialSurface.props,
        contentRevision: 2,
        editedFields: ["body"],
        body: "Hi Lina,\n\n<script>alert('draft')</script>\n\nBest,",
      },
    };
    const updatedSession = {
      ...initialSession,
      surfaces: [updatedSurface],
    };
    const updatedPlan = compileSession(updatedSession, 2, initialPlan);
    const initialModel = selectCompiledDocumentEditor(initialSurface, initialPlan);
    const updatedModel = selectCompiledDocumentEditor(updatedSurface, updatedPlan);
    if (!initialModel || !updatedModel) throw new Error("Expected both editor revisions.");

    const initialHtml = renderToStaticMarkup(<CompiledDocumentEditor model={initialModel} />);
    const updatedHtml = renderToStaticMarkup(<CompiledDocumentEditor model={updatedModel} />);
    for (const id of [
      "workspace-email-draft-document-editor-to",
      "workspace-email-draft-document-editor-subject",
      "workspace-email-draft-document-editor-body",
    ]) {
      expect(initialHtml).toContain(`id="${id}"`);
      expect(updatedHtml).toContain(`id="${id}"`);
    }
    expect(updatedHtml).toContain('data-content-revision="2"');
    expect(updatedHtml).toContain('data-field-edited="true"');
    expect(updatedHtml).toContain("&lt;script&gt;alert(&#x27;draft&#x27;)&lt;/script&gt;");
    expect(updatedHtml).not.toContain("<script>");
  });

  it("fails closed for malformed surfaces and non-compose plans", () => {
    const session = createRealDraftSession();
    const surface = session.surfaces.find((candidate) => candidate.kind === "email_draft");
    if (!surface) throw new Error("Expected an email draft.");
    const plan = compileSession(session);
    const invalidSurfaces: SurfaceInstance[] = [
      { ...surface, status: "collapsed" },
      { ...surface, role: "supporting" },
      { ...surface, zone: "rightRail" },
      { ...surface, id: "workspace-email-draft:other" },
      { ...surface, props: { ...surface.props, executeNow: true } },
      {
        ...surface,
        props: {
          ...surface.props,
          approval: {
            actionId: "open_mail_compose",
            previewRevision: "approval-preview:1",
          },
        },
      },
      { ...surface, props: { ...surface.props, sourceChips: ["Calendar"] } },
    ];
    for (const invalidSurface of invalidSurfaces) {
      expect(selectCompiledDocumentEditor(invalidSurface, plan)).toBeNull();
      expect(selectWorkspaceRepresentation(invalidSurface, plan)).toBeNull();
    }

    const invalidPlans: CompiledSurfacePlanV1[] = [
      { ...plan, focalObjectId: "surface:other" },
      { ...plan, cognitiveGrammar: "commit" },
      { ...plan, workflow: { objectType: "message", lifecycleOperation: "approve" } },
      { ...plan, representation: { kind: "consequence_preview", reason: "Review impact." } },
      {
        ...plan,
        approval: {
          required: true,
          reason: "Approval required.",
          actionId: "send-email",
          planRevision: plan.revision,
        },
      },
    ];
    for (const invalidPlan of invalidPlans) {
      expect(selectCompiledDocumentEditor(surface, invalidPlan)).toBeNull();
      expect(selectWorkspaceRepresentation(surface, invalidPlan)).toBeNull();
    }

    const malformedSurface = invalidSurfaces[4];
    if (!malformedSurface) throw new Error("Expected a malformed surface fixture.");
    const fallbackHtml = renderToStaticMarkup(
      renderWorkspaceSurfaceForPlan(malformedSurface, plan),
    );
    expect(fallbackHtml).toContain("Email draft");
    expect(fallbackHtml).not.toContain("compiled_document_editor");
  });

  it("does not bind the synthetic judge reply even under a fabricated editor plan", () => {
    const briefSession = createFictionalDemoWorkspaceSession();
    if (!briefSession) throw new Error("Expected the bounded judge workspace.");
    const transition = createProjectCatchUpJudgeFollowUpPatches(
      briefSession,
      PROJECT_CATCHUP_JUDGE_FOLLOW_UP,
    );
    if (!transition.ok) throw new Error(`Expected judge transition: ${transition.reason}`);
    const judgeSession = applyWorkspacePatches(briefSession, transition.patches);
    const reply = judgeSession.surfaces.find((surface) => surface.kind === "email_draft");
    if (!reply) throw new Error("Expected the synthetic reply surface.");
    const actualPlan = compileSession(judgeSession);
    const fabricatedEditorPlan: CompiledSurfacePlanV1 = {
      ...actualPlan,
      focalObjectId: reply.id,
      cognitiveGrammar: "compose",
      workflow: { objectType: "message", lifecycleOperation: "revise" },
      representation: { kind: "document_editor", reason: "Test contract isolation." },
      approval: {
        required: false,
        reason: null,
        actionId: null,
        planRevision: actualPlan.revision,
      },
    };

    expect(actualPlan.representation.kind).toBe("consequence_preview");
    expect(reply.props.projectCatchUpJudge).toBe(true);
    expect(selectCompiledDocumentEditor(reply, actualPlan)).toBeNull();
    expect(selectCompiledDocumentEditor(reply, fabricatedEditorPlan)).toBeNull();
    expect(selectWorkspaceRepresentation(reply, actualPlan)).toBeNull();
    expect(selectWorkspaceRepresentation(reply, fabricatedEditorPlan)).toBeNull();
  });
});
