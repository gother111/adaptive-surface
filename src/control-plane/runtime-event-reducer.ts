import {
  CONTROL_PLANE_PROTOCOL_VERSION,
  type ArtifactEnvelope,
  type ControlPlaneSessionSnapshot,
  type RuntimeEventEnvelope,
  type RuntimeTerminalStatus,
  type SubmitObjectiveResponse,
  type TaskGraph,
} from "@/types/control-plane";
import type {
  FoundationSurfaceProps,
  FoundationSurfaceProvenance,
  SurfaceInstance,
  WorkspacePatch,
  WorkspaceSession,
} from "@/workspace/types";
import { applyWorkspacePatches } from "@/workspace/workspace-reducer";
import { buildInboxDashboard, type EmailTriageMessage } from "@/email-intelligence";
import { withMailActionGroupComparisonMetadata } from "@/email-intelligence/mail-action-group-comparison";
import { withDeterministicMailCommandCenter } from "@/email-intelligence/mail-command-center";
import {
  extractDailyMailTriageIntent,
  hasUnsafeMailRouteWording,
} from "@/email-intelligence/daily-mail-intent";
import { buildEmailDashboardSurfaceProps } from "@/surfaces/email-dashboard/email-dashboard-contract";
import {
  CONTROL_PLANE_DEPENDENCY_SURFACE_ID,
  createWorkflowDependencyMapFromPlanCreated,
  updateWorkflowDependencyUnitState,
  workflowDependencyAuthorityMatches,
  type WorkflowDependencyInspectionAuthorityV1,
  type WorkflowDependencyMapV1,
} from "@/control-plane/workflow-dependency-map";

const CONTROL_PLANE_SURFACE_ID = CONTROL_PLANE_DEPENDENCY_SURFACE_ID;

export interface ControlPlaneProjection {
  phase: "idle" | "routing" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out" | "fallback";
  sessionId: string | null;
  objectiveId: string | null;
  runId: string | null;
  graphId: string | null;
  planRevision: number;
  lastSequence: number;
  needsCatchUpFrom: number | null;
  seenEventIds: string[];
  lastError: string | null;
  pendingApprovalCount: number;
  workflowKind: "inbox_triage" | null;
  contextSource: "apple_mail" | null;
  workflowDependencyMap: WorkflowDependencyMapV1 | null;
  dependencyInspectionAuthority: WorkflowDependencyInspectionAuthorityV1 | null;
}

export function createControlPlaneProjection(): ControlPlaneProjection {
  return {
    phase: "idle",
    sessionId: null,
    objectiveId: null,
    runId: null,
    graphId: null,
    planRevision: 0,
    lastSequence: 0,
    needsCatchUpFrom: null,
    seenEventIds: [],
    lastError: null,
    pendingApprovalCount: 0,
    workflowKind: null,
    contextSource: null,
    workflowDependencyMap: null,
    dependencyInspectionAuthority: null,
  };
}

export function isAppleMailControlPlaneProjection(projection: ControlPlaneProjection) {
  return projection.workflowKind === "inbox_triage" && projection.contextSource === "apple_mail";
}

export function isAppleMailControlPlaneEvent(
  event: RuntimeEventEnvelope,
  projection: ControlPlaneProjection,
) {
  if (
    isAppleMailControlPlaneProjection(projection) &&
    (!projection.sessionId || projection.sessionId === event.sessionId)
  ) {
    return true;
  }
  if (event.payload.type === "plan_created") {
    return isAppleMailInboxTriageGraph(event.payload.data.graph);
  }
  return false;
}

export function isMigratedControlPlaneUtterance(
  utterance: string,
  context: { activeSurfaceKind?: string | null; semanticHint?: string | null } = {},
) {
  if (extractDailyMailTriageIntent(utterance, context)) return true;
  if (hasUnsafeMailRouteWording(utterance)) return false;
  const text = utterance.toLowerCase().replace(/\s+/g, " ").trim();
  if (!/\b(inbox|email|emails|mail|messages?|junk|spam|trash|deleted messages)\b/.test(text)) return false;
  if (/\b(send|draft|compose|reply|forward|delete|archive|move|sort)\b/.test(text)) return false;
  return text.includes("inbox triage")
    || text.includes("email dashboard")
    || text.includes("inbox navigator")
    || /\btriage\b/.test(text)
    || /\b(catch me up|what (?:needs|deserves) my attention|important|urgent|might have missed|worth my attention|review my inbox)\b/.test(text)
    || /\b(check|look|review)\b.*\b(junk|spam|trash|deleted messages)\b/.test(text);
}

export function applyRuntimeEventsToWorkspace(
  workspaceSession: WorkspaceSession,
  projection: ControlPlaneProjection,
  events: RuntimeEventEnvelope[],
): {
  workspaceSession: WorkspaceSession;
  projection: ControlPlaneProjection;
  patches: WorkspacePatch[];
} {
  const ordered = [...events].sort((a, b) => a.sequence - b.sequence);
  let nextProjection = { ...projection, seenEventIds: [...projection.seenEventIds] };
  const patches: WorkspacePatch[] = [];

  for (const event of ordered) {
    if (event.protocolVersion !== CONTROL_PLANE_PROTOCOL_VERSION) {
      nextProjection = {
        ...nextProjection,
        phase: "failed",
        lastError: `Unsupported control-plane protocol ${event.protocolVersion}`,
      };
      continue;
    }

    if (!nextProjection.sessionId && nextProjection.phase !== "routing") {
      const canStartIdleProjection =
        nextProjection.phase === "idle"
        && event.sequence === 1
        && event.payload.type === "objective_accepted";
      if (!canStartIdleProjection) {
        continue;
      }
    }

    if (!nextProjection.sessionId && nextProjection.phase !== "routing" && nextProjection.phase !== "idle") {
      continue;
    }

    if (nextProjection.sessionId && event.sessionId !== nextProjection.sessionId) {
      continue;
    }

    if (
      nextProjection.runId
      && event.runId !== nextProjection.runId
      && nextProjection.phase !== "routing"
    ) {
      continue;
    }

    if (nextProjection.seenEventIds.includes(event.eventId) || event.sequence <= nextProjection.lastSequence) {
      continue;
    }

    if (event.sequence > nextProjection.lastSequence + 1) {
      nextProjection = {
        ...nextProjection,
        sessionId: event.sessionId,
        needsCatchUpFrom: nextProjection.lastSequence,
      };
      continue;
    }

    nextProjection.seenEventIds.push(event.eventId);
    if (nextProjection.seenEventIds.length > 160) {
      nextProjection.seenEventIds = nextProjection.seenEventIds.slice(-160);
    }
    nextProjection = {
      ...nextProjection,
      sessionId: event.sessionId,
      objectiveId: event.objectiveId,
      runId: event.runId,
      graphId: event.graphId ?? nextProjection.graphId,
      planRevision: event.planRevision,
      lastSequence: event.sequence,
      needsCatchUpFrom: null,
    };
    const eventDependencyAuthority = {
      sessionId: event.sessionId,
      objectiveId: event.objectiveId,
      graphId: event.graphId ?? null,
      planRevision: event.planRevision,
    };
    if (
      nextProjection.workflowDependencyMap !== null
      && !workflowDependencyAuthorityMatches(
        nextProjection.workflowDependencyMap,
        eventDependencyAuthority,
      )
    ) {
      nextProjection.workflowDependencyMap = null;
      nextProjection.dependencyInspectionAuthority = null;
    }
    if (
      nextProjection.dependencyInspectionAuthority !== null
      && !workflowDependencyAuthorityMatches(
        nextProjection.workflowDependencyMap,
        nextProjection.dependencyInspectionAuthority,
      )
    ) {
      nextProjection.dependencyInspectionAuthority = null;
    }

    switch (event.payload.type) {
      case "objective_accepted":
        nextProjection.phase = "running";
        patches.push({
          type: "APPEND_UTTERANCE",
          utterance: {
            id: event.eventId,
            text: event.payload.data.utterance,
            createdAt: event.occurredAtMs,
          },
        });
        break;
      case "plan_created":
        nextProjection.phase = "running";
        nextProjection.workflowDependencyMap = createWorkflowDependencyMapFromPlanCreated(
          event.payload.data.graph,
          {
            sessionId: event.sessionId,
            objectiveId: event.objectiveId,
            graphId: event.graphId ?? null,
            planRevision: event.planRevision,
          },
        );
        if (
          nextProjection.workflowDependencyMap === null
          || !workflowDependencyAuthorityMatches(
            nextProjection.workflowDependencyMap,
            nextProjection.dependencyInspectionAuthority,
          )
        ) {
          nextProjection.dependencyInspectionAuthority = null;
        }
        if (isAppleMailInboxTriageGraph(event.payload.data.graph)) {
          nextProjection.workflowKind = "inbox_triage";
          nextProjection.contextSource = "apple_mail";
        }
        patches.push(upsertLoadingSurface(event.payload.data.summary, event.payload.data.graph, event.occurredAtMs));
        patches.push({ type: "SET_PRIMARY_SURFACE", surfaceId: CONTROL_PLANE_SURFACE_ID });
        break;
      case "work_unit_lifecycle":
        nextProjection.workflowDependencyMap = updateWorkflowDependencyUnitState(
          nextProjection.workflowDependencyMap,
          {
            sessionId: event.sessionId,
            objectiveId: event.objectiveId,
            graphId: event.graphId ?? null,
            planRevision: event.planRevision,
            workUnitId: event.payload.data.workUnitId,
            state: event.payload.data.state,
          },
        );
        if (nextProjection.workflowDependencyMap === null) {
          nextProjection.dependencyInspectionAuthority = null;
        }
        if (event.payload.data.state === "failed") {
          nextProjection.phase = "failed";
          nextProjection.lastError = event.payload.data.message;
          patches.push(updateFoundationSurface({
            title: "Inbox triage",
            status: "adapter_error",
            command: "Inbox triage",
            adapter: "control-plane",
            provider: "Rust ControlPlaneService",
            summary: event.payload.data.message,
            detail: {
              sessionId: event.sessionId,
              planRevision: event.planRevision,
              workUnitId: event.payload.data.workUnitId,
            },
          }));
        } else if (event.payload.data.state === "cancelled" || event.payload.data.state === "expired") {
          nextProjection.phase = event.payload.data.state === "expired" ? "timed_out" : "cancelled";
          nextProjection.lastError = event.payload.data.message;
          patches.push(updateFoundationSurface({
            title: "Inbox triage",
            status: "adapter_error",
            command: "Inbox triage",
            adapter: "control-plane",
            provider: "Rust ControlPlaneService",
            summary: event.payload.data.message,
            detail: {
              sessionId: event.sessionId,
              planRevision: event.planRevision,
              workUnitId: event.payload.data.workUnitId,
              progress: event.payload.data.progress,
            },
          }));
        } else if (event.payload.data.state === "running" || event.payload.data.state === "ready") {
          nextProjection.phase = "running";
          patches.push(updateFoundationSurface({
            title: "Inbox triage",
            status: "loading",
            command: "Inbox triage",
            adapter: "control-plane",
            provider: "Rust ControlPlaneService",
            summary: event.payload.data.message,
            detail: {
              sessionId: event.sessionId,
              planRevision: event.planRevision,
              workUnitId: event.payload.data.workUnitId,
              progress: event.payload.data.progress,
            },
          }));
        }
        break;
      case "artifact_added":
        nextProjection.phase = "running";
        patches.push(upsertArtifactSurface(
          event.payload.data.artifact,
          event.occurredAtMs,
          isAppleMailControlPlaneProjection(nextProjection),
        ));
        patches.push({ type: "SET_PRIMARY_SURFACE", surfaceId: CONTROL_PLANE_SURFACE_ID });
        break;
      case "execution_completed":
        nextProjection.phase = event.payload.data.status === "succeeded"
          ? "succeeded"
          : event.payload.data.status === "legacy_fallback"
            ? "fallback"
            : event.payload.data.status === "cancelled"
              ? "cancelled"
              : event.payload.data.status === "timed_out"
                ? "timed_out"
                : "failed";
        if (event.payload.data.status !== "succeeded" && event.payload.data.status !== "legacy_fallback") {
          nextProjection.lastError = event.payload.data.summary;
        }
        break;
      case "approval_required":
        nextProjection.pendingApprovalCount += 1;
        break;
      case "approval_resolved":
        nextProjection.pendingApprovalCount = Math.max(0, nextProjection.pendingApprovalCount - 1);
        break;
      case "legacy_fallback_requested":
        nextProjection.phase = "fallback";
        break;
      case "conflict_detected":
        nextProjection.phase = "failed";
        nextProjection.lastError = event.payload.data.safeDiagnostic.message;
        break;
      case "snapshot_recovered":
        break;
    }
  }

  return {
    workspaceSession: applyWorkspacePatches(workspaceSession, patches),
    projection: nextProjection,
    patches,
  };
}

export function projectionFromSnapshot(snapshot: ControlPlaneSessionSnapshot): ControlPlaneProjection {
  const terminalEvent = lastExecutionCompletedEvent(snapshot.recentEvents);
  const phase = terminalEvent
    ? terminalEvent.payload.data.status === "succeeded"
      ? "succeeded"
      : terminalEvent.payload.data.status === "legacy_fallback"
        ? "fallback"
        : terminalEvent.payload.data.status === "cancelled"
          ? "cancelled"
          : terminalEvent.payload.data.status === "timed_out"
            ? "timed_out"
            : "failed"
    : snapshot.activeGraphId
      ? "running"
      : "idle";
  const appleMailInboxTriage = snapshot.taskGraphs.some(isAppleMailInboxTriageGraph);
  const activeGraphs = snapshot.activeGraphId === null
    ? []
    : snapshot.taskGraphs.filter((graph) => graph.graphId === snapshot.activeGraphId);
  const activeGraph = activeGraphs.length === 1 ? activeGraphs[0]! : null;
  const workflowDependencyMap = activeGraph !== null && snapshot.objectiveId
    ? createWorkflowDependencyMapFromPlanCreated(activeGraph, {
        sessionId: snapshot.sessionId,
        objectiveId: snapshot.objectiveId,
        graphId: snapshot.activeGraphId ?? null,
        planRevision: snapshot.planRevision,
      })
    : null;
  return {
    phase,
    sessionId: snapshot.sessionId,
    objectiveId: snapshot.objectiveId ?? null,
    runId: snapshot.recentEvents.at(-1)?.runId ?? null,
    graphId: snapshot.activeGraphId ?? null,
    planRevision: snapshot.planRevision,
    lastSequence: Math.max(0, ...snapshot.recentEvents.map((event) => event.sequence)),
    needsCatchUpFrom: null,
    seenEventIds: snapshot.recentEvents.map((event) => event.eventId).slice(-160),
    lastError: terminalEvent && terminalEvent.payload.data.status !== "succeeded"
      ? terminalEvent.payload.data.summary
      : null,
    pendingApprovalCount: snapshot.pendingApprovals.length,
    workflowKind: appleMailInboxTriage ? "inbox_triage" : null,
    contextSource: appleMailInboxTriage ? "apple_mail" : null,
    workflowDependencyMap,
    dependencyInspectionAuthority: null,
  };
}

function lastExecutionCompletedEvent(events: RuntimeEventEnvelope[]) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.payload.type === "execution_completed") {
      return event as RuntimeEventEnvelope & {
        payload: { type: "execution_completed"; data: { status: RuntimeTerminalStatus; summary: string } };
      };
    }
  }
  return null;
}

export function createMockControlPlaneResponse(utterance: string, now = Date.now()): SubmitObjectiveResponse {
  const sessionId = `mock-session-${now}`;
  const objectiveId = `mock-objective-${now}`;
  const graphId = `mock-graph-${now}`;
  const runId = `mock-run-${now}`;
  const graph: TaskGraph = {
    graphId,
    sessionId,
    objectiveId,
    planRevision: 1,
    createdAtMs: now,
    workUnits: [],
  };
  const events: RuntimeEventEnvelope[] = [
    event(1, sessionId, objectiveId, graphId, runId, now, {
      type: "objective_accepted",
      data: { utterance, objective: "Run read-only inbox triage", routedBy: "browser-mock" },
    }),
    event(2, sessionId, objectiveId, graphId, runId, now, {
      type: "plan_created",
      data: { graph, summary: "Created browser-only mock control-plane graph." },
    }),
  ];
  const snapshot: ControlPlaneSessionSnapshot = {
    protocolVersion: CONTROL_PLANE_PROTOCOL_VERSION,
    sessionId,
    objectiveId,
    activeGraphId: graphId,
    planRevision: 1,
    nextSequence: 3,
    taskGraphs: [graph],
    artifacts: [],
    pendingApprovals: [],
    recentEvents: events,
  };
  return {
    route: "handled",
    sessionId,
    objectiveId,
    runId: `mock-run-${now}`,
    graphId,
    planRevision: 1,
    acceptedSequence: 1,
    completed: false,
    events,
    snapshot,
    pendingApprovals: [],
  };
}

export function createMockControlPlaneCompletionEvents(
  response: SubmitObjectiveResponse,
  utterance: string,
): RuntimeEventEnvelope[] {
  const now = response.events[0]?.occurredAtMs ?? Date.now();
  const artifact = createMockArtifact(utterance, now);
  const graphId = response.graphId ?? `mock-graph-${now}`;
  return [
    event(3, response.sessionId, response.objectiveId, graphId, response.runId, now, {
      type: "artifact_added",
      data: { artifact },
    }),
    event(4, response.sessionId, response.objectiveId, graphId, response.runId, now, {
      type: "execution_completed",
      data: { status: "succeeded", summary: "Browser mock completed." },
    }),
  ];
}

function createMockArtifact(utterance: string, now: number): ArtifactEnvelope {
  return {
    artifactId: `mock-artifact-${now}`,
    artifactType: "text/markdown",
    title: "Inbox triage catch-up",
    summary: "Created a browser-only mock inbox triage artifact.",
    body: "# Inbox triage catch-up\n\nBrowser mock only. No local Mail metadata was read.",
    items: [],
    status: "derived_interpretation",
    sourceCapabilityId: "artifact.create",
    sourceReferences: [],
    metadata: {
      source: "browser mock",
      writesToDisk: "false",
      writesToMailbox: "false",
      fullBodiesRead: "false",
      mode: "catch_up",
      command: utterance,
    },
    createdAtMs: now,
  };
}

function event(
  sequence: number,
  sessionId: string,
  objectiveId: string,
  graphId: string,
  runId: string,
  now: number,
  payload: RuntimeEventEnvelope["payload"],
): RuntimeEventEnvelope {
  return {
    protocolVersion: CONTROL_PLANE_PROTOCOL_VERSION,
    eventId: `mock-event-${now}-${sequence}`,
    sequence,
    sessionId,
    objectiveId,
    planRevision: 1,
    graphId,
    workUnitId: null,
    runId,
    occurredAtMs: now,
    payload,
  };
}

function upsertLoadingSurface(summary: string, graph: TaskGraph, now: number): WorkspacePatch {
  const provenance = isAppleMailInboxTriageGraph(graph)
    ? appleMailInboxTriageProvenance("mail.search")
    : undefined;
  return {
    type: "UPSERT_SURFACE",
    surface: {
      id: CONTROL_PLANE_SURFACE_ID,
      kind: "document",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: now,
      updatedAt: now,
      props: {
        title: "Inbox triage",
        status: "loading",
        command: graph.workUnits.find((unit) => unit.input.utterance)?.input.utterance ?? "Inbox triage",
        adapter: "control-plane",
        provider: "Rust ControlPlaneService",
        provenance,
        summary,
        detail: {
          sessionId: graph.sessionId,
          graphId: graph.graphId,
          planRevision: graph.planRevision,
        },
      } satisfies FoundationSurfaceProps,
    },
  };
}

function upsertArtifactSurface(
  artifact: ArtifactEnvelope,
  now: number,
  appleMailInboxTriage: boolean,
): WorkspacePatch {
  if (artifact.metadata.source === "browser mock") {
    return upsertMockEmailDashboardSurface(now, artifact.metadata.command ?? "");
  }
  const provenance = appleMailInboxTriage
    ? appleMailInboxTriageProvenance("artifact.create")
    : undefined;
  return {
    type: "UPSERT_SURFACE",
    surface: {
      id: CONTROL_PLANE_SURFACE_ID,
      kind: "document",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: artifact.createdAtMs || now,
      updatedAt: now,
      props: {
        title: artifact.title,
        status: artifact.items.length ? "available" : "empty",
        command: artifact.metadata.command ?? "Inbox triage",
        adapter: "control-plane",
        provider: "Rust ControlPlaneService",
        provenance,
        summary: artifact.summary,
        items: artifact.items,
        detail: {
          artifactId: artifact.artifactId,
          artifactType: artifact.artifactType,
          sourceCapabilityId: artifact.sourceCapabilityId,
          source: artifact.metadata.source,
          mailCount: artifact.metadata.mailCount,
          unreadCount: artifact.metadata.unreadCount,
          writesToDisk: artifact.metadata.writesToDisk,
          externalWrite: artifact.metadata.externalWrite,
          writesToMailbox: artifact.metadata.writesToMailbox,
          fullBodiesRead: artifact.metadata.fullBodiesRead,
          mode: artifact.metadata.mode,
        },
        body: artifact.body ?? undefined,
      } satisfies FoundationSurfaceProps,
    },
  };
}

function upsertMockEmailDashboardSurface(now: number, utterance: string): WorkspacePatch {
  const dailyIntent = extractDailyMailTriageIntent(utterance, { now: new Date(now) });
  const comparisonRequested = dailyIntent?.comparisonMode === "action_groups";
  const dailyStartMs = dailyIntent ? dailyIntent.window.sinceReceivedAtSeconds * 1_000 : null;
  const messages: EmailTriageMessage[] = [
    {
      id: "mock-invoice",
      threadId: "mock-invoice",
      accountId: "local-apple-mail",
      identityStatus: "complete",
      mailbox: "Inbox",
      mailboxRole: "inbox",
      subject: "Invoice 472 needs approval",
      sender: "finance@example.test",
      receivedAt: new Date(dailyStartMs === null ? now - 12 * 60_000 : dailyStartMs + 11 * 60 * 60_000).toISOString(),
      isRead: false,
      preview: null,
      body: "Please approve invoice 472 by Friday at 15:00 to avoid a late fee.",
      bodyAvailable: true,
    },
    {
      id: "mock-project",
      threadId: "mock-project",
      accountId: "local-apple-mail",
      identityStatus: "complete",
      mailbox: "Inbox",
      mailboxRole: "inbox",
      subject: "Supplier sample is on its way",
      sender: "studio@example.test",
      receivedAt: new Date(dailyStartMs === null ? now - 48 * 60_000 : dailyStartMs + 10 * 60 * 60_000).toISOString(),
      isRead: false,
      preview: null,
      body: "The sample shipped today. Tracking will follow tomorrow.",
      bodyAvailable: true,
    },
    {
      id: "mock-junk",
      threadId: "mock-junk",
      accountId: "local-apple-mail",
      identityStatus: "complete",
      mailbox: "Junk",
      mailboxRole: "junk",
      subject: "Interview availability",
      sender: "recruiting@example.test",
      receivedAt: new Date(dailyStartMs === null ? now - 70 * 60_000 : dailyStartMs + 9 * 60 * 60_000).toISOString(),
      isRead: false,
      preview: null,
      body: "Could you confirm an interview time tomorrow?",
      bodyAvailable: true,
    },
    {
      id: "mock-unavailable",
      threadId: "mock-unavailable",
      accountId: "local-apple-mail",
      identityStatus: "complete",
      mailbox: "Trash",
      mailboxRole: "trash",
      subject: comparisonRequested ? "Security alert needs review" : "Message body unavailable",
      sender: "unknown@example.test",
      receivedAt: new Date(dailyStartMs === null ? now - 90 * 60_000 : dailyStartMs + 8 * 60 * 60_000).toISOString(),
      isRead: true,
      preview: null,
      body: comparisonRequested
        ? "Please review a security alert for this account."
        : null,
      bodyAvailable: comparisonRequested,
    },
  ];
  const dashboard = buildInboxDashboard({
    messages,
    generatedAt: now,
    assessments: [{
      threadId: "mock-project",
      lane: "tracking",
      reason: "A shipment is active and a tracking update is still outstanding.",
      suggestedAction: "Track the promised update tomorrow.",
      evidence: [{ source: "body", quote: "The sample shipped today. Tracking will follow tomorrow." }],
      uncertaintyReasons: [],
      guarded: false,
    }],
  });
  let props = buildEmailDashboardSurfaceProps({
    dashboard,
    messages,
    dashboardId: `browser-inbox-dashboard-${now}`,
    revision: 1,
    scope: {
      accountScope: "all_configured",
      accountIds: ["local-apple-mail"],
      mailboxRoles: ["inbox", "junk", "trash"],
      since: dailyIntent
        ? new Date(dailyIntent.window.sinceReceivedAtSeconds * 1_000).toISOString()
        : new Date(now - 24 * 60 * 60_000).toISOString(),
      until: dailyIntent
        ? new Date(dailyIntent.window.beforeReceivedAtSeconds * 1_000).toISOString()
        : new Date(now).toISOString(),
      untilExclusive: Boolean(dailyIntent),
      localDate: dailyIntent?.window.localDate ?? null,
      timeZone: dailyIntent?.window.timeZone ?? null,
    },
    presentationMode: dailyIntent?.presentationMode ?? "detailed",
  });
  if (dailyIntent?.presentationMode === "command_center") {
    props.coverage.accountRoles = (["inbox", "junk", "trash"] as const).map((role) => ({
      accountId: "local-apple-mail",
      role,
      status: "present" as const,
      mailboxIds: props.coverage.mailboxes.filter((mailbox) => mailbox.role === role).map((mailbox) => mailbox.mailboxId),
      discovered: props.coverage.mailboxes
        .filter((mailbox) => mailbox.role === role)
        .reduce((sum, mailbox) => sum + mailbox.discovered, 0),
    }));
    props = withDeterministicMailCommandCenter(
      props,
      messages,
      "fallback",
      ["Browser preview uses deterministic categorization; isolated Qwen review runs only in the desktop runtime."],
    );
    props = withMailActionGroupComparisonMetadata(props, dailyIntent);
  }
  return {
    type: "UPSERT_SURFACE",
    surface: {
      id: CONTROL_PLANE_SURFACE_ID,
      kind: "email_dashboard",
      role: "primary",
      zone: "main",
      status: "active",
      createdAt: now,
      updatedAt: now,
      props: props as unknown as Record<string, unknown>,
    },
  };
}

function updateFoundationSurface(props: FoundationSurfaceProps): WorkspacePatch {
  return {
    type: "UPDATE_SURFACE",
    surfaceId: CONTROL_PLANE_SURFACE_ID,
    props: { ...props },
  };
}

function isAppleMailInboxTriageGraph(graph: TaskGraph) {
  return graph.workUnits.some((unit) => unit.kind === "mail_search" && unit.capabilityId === "mail.search");
}

function appleMailInboxTriageProvenance(
  sourceCapabilityId: FoundationSurfaceProvenance["sourceCapabilityId"],
): FoundationSurfaceProvenance {
  return {
    owner: "control_plane",
    kind: "inbox_triage",
    source: "apple_mail",
    sourceCapabilityId,
  };
}
