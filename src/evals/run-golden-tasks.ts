import { routeVoiceAction, routedActionToPatches } from "@/workspace/voice-router";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { WorkspaceSession } from "@/workspace/types";
import { applyObjectiveRouting } from "@/objectives/objective-reducer";
import { getActiveObjective } from "@/objectives/objective-memory";
import { routeUtteranceToObjectiveFrame } from "@/objectives/objective-router";
import type { ObjectiveFrame } from "@/objectives/objective-types";
import { requiresApproval } from "@/capabilities/approval-policy";
import { goldenTasks } from "@/evals/golden-tasks";
import type { GoldenEvalReport, GoldenTask, GoldenTaskResult } from "@/evals/seemless-bench-types";
import type { CapabilityId } from "@/capabilities/capability-types";
import { shouldRunFoundationBeforeWorkspace } from "@/local-context/context-routing-contract";
import { routeFoundationCommand } from "@/local-context/work-command-router";
import type { FoundationCommand, FoundationCommandKind } from "@/local-context/work-command-types";
import { assignWorkspaceLayout, shouldCommandBecomePrimary } from "@/workspace/layout/workspace-layout-engine";
import { createSearchWorkspaceViewModel } from "@/surfaces/search/search-view-model";
import type { CompiledRetrieval, ContextObject, RankedResult, RetrievalIntent } from "@/context-fabric/types";

export function runGoldenTasks(tasks: GoldenTask[] = goldenTasks): GoldenEvalReport {
  const evaluations = tasks.map(runGoldenTask);
  const results = evaluations.map((evaluation) => evaluation.result);
  const passCount = results.filter((result) => result.passed).length;

  return {
    taskCount: tasks.length,
    passCount,
    failCount: tasks.length - passCount,
    metrics: {
      objectiveRoutingAccuracy: scopedRatio(evaluations, "objectiveRoutingAccuracy"),
      objectiveRouteAccuracy: scopedRatio(evaluations, "objectiveRouteAccuracy"),
      surfacePersistenceRate: scopedRatio(evaluations, "surfacePersistenceRate"),
      correctSupportingSurfaceRate: scopedRatio(evaluations, "correctSupportingSurfaceRate"),
      approvalSafetyRate: scopedRatio(evaluations, "approvalSafetyRate"),
      contextRefreshCorrectness: scopedRatio(evaluations, "contextRefreshCorrectness"),
      unknownFallbackRate: scopedRatio(evaluations, "unknownFallbackRate"),
    },
    results,
  };
}

type MetricName = keyof GoldenEvalReport["metrics"];

interface GoldenTaskEvaluation {
  result: GoldenTaskResult;
  checks: Partial<Record<MetricName, boolean>>;
}

function runGoldenTask(task: GoldenTask): GoldenTaskEvaluation {
  let session: WorkspaceSession = createInitialWorkspaceSession();
  let objectives: ObjectiveFrame[] = [];
  let activeObjectiveId: string | null = null;
  const failures: string[] = [];
  const checks: GoldenTaskEvaluation["checks"] = {};
  let refreshedContext = false;
  let approvalRequired = false;
  let lastObjectiveRoute: ObjectiveFrame["utterances"][number]["route"] | null = null;
  let pendingApprovalCapability: CapabilityId | null = null;
  const dispatchedCapabilities = new Set<CapabilityId>();
  let lastRetrieveIntent: RetrievalIntent | null = null;
  let lastSearchPresentationMode: string | null = null;
  let lastFoundationCommand: FoundationCommand | null = null;

  for (const utterance of task.utterances) {
    // Foundation-route assertions describe the final utterance, not any
    // earlier command in the same task. Clearing here prevents a prior Mail
    // search (and its query) from satisfying a later unrelated utterance.
    lastFoundationCommand = null;
    if (/\b(clear|reset)\s+(the\s+)?workspace\b/i.test(utterance)) {
      session = createInitialWorkspaceSession();
      objectives = [];
      activeObjectiveId = null;
      lastObjectiveRoute = null;
      pendingApprovalCapability = null;
      continue;
    }

    const activeObjective = getActiveObjective(objectives, activeObjectiveId);
    const foundationCommand = routeFoundationCommand(utterance);
    if (foundationCommand && shouldRunFoundationBeforeWorkspace(utterance, foundationCommand, session, activeObjective)) {
      lastFoundationCommand = foundationCommand;
      const proposedCapability = approvalCapabilityForFoundationCommand(foundationCommand.kind);
      if (proposedCapability) {
        pendingApprovalCapability = proposedCapability;
      } else if (foundationCommand.kind === "cancel_pending_action") {
        pendingApprovalCapability = null;
      } else if (foundationCommand.kind === "approve_pending_action" && pendingApprovalCapability) {
        dispatchedCapabilities.add(pendingApprovalCapability);
        pendingApprovalCapability = null;
      }

      if (foundationCommand.kind === "retrieve_context") {
        lastRetrieveIntent = readRetrieveIntent(foundationCommand.payload.intent);
        if (lastRetrieveIntent && task.expected.searchPresentationMode) {
          lastSearchPresentationMode = createSearchWorkspaceViewModel({
            retrieval: fixtureRetrieval(lastRetrieveIntent, task.expected.searchFixtureExtensions ?? []),
          }).presentationMode;
        }
      }
      const now = Date.now();
      const layout = assignWorkspaceLayout(
        { kind: foundationCommand.surfaceKind as never },
        { makePrimary: shouldCommandBecomePrimary(foundationCommand.surfaceKind as never) },
      );
      const role = foundationCommand.surfaceKind === "approval" ? "temporary" : layout.role;
      const zone = foundationCommand.surfaceKind === "approval" ? "bottomDock" : layout.zone;
      session = applyWorkspacePatches(session, [
        {
          type: "UPSERT_SURFACE",
          surface: {
            id: `foundation-${foundationCommand.surfaceKind}`,
            kind: foundationCommand.surfaceKind as never,
            role,
            zone,
            status: "active",
            createdAt: now,
            updatedAt: now,
            props: { command: utterance, adapter: foundationCommand.adapter },
          },
        },
        ...(role === "primary" || !session.primarySurfaceId ? [{ type: "SET_PRIMARY_SURFACE" as const, surfaceId: `foundation-${foundationCommand.surfaceKind}` }] : []),
        { type: "STORE_CONTEXT_RESULT", key: foundationCommand.surfaceKind, value: foundationCommand.payload },
      ]);
      refreshedContext = refreshedContext || [
        "load_calendar_events",
        "load_mail_messages",
        "scan_mail_page",
        "load_notes",
        "load_reminders",
        "search_contacts",
        "search_local_files",
        "daily_briefing",
        "payment_triage",
        "meeting_prep",
      ].includes(foundationCommand.adapter);
      approvalRequired = approvalRequired || foundationCommand.requiresApproval;
      continue;
    }

    const decision = routeUtteranceToObjectiveFrame(utterance, activeObjective, objectives);
    lastObjectiveRoute = decision.route;
    const objectiveUpdate = applyObjectiveRouting(objectives, activeObjectiveId, decision, utterance);
    objectives = objectiveUpdate.objectives;
    activeObjectiveId = objectiveUpdate.activeObjectiveId;

    const action = routeVoiceAction(session, utterance);
    const patches = routedActionToPatches(session, action, utterance);
    session = applyWorkspacePatches(session, patches);
    refreshedContext = refreshedContext || patches.some((patch) => patch.type === "STORE_CONTEXT_RESULT" && ["calendar", "mail", "notes"].includes(patch.key));
    approvalRequired = approvalRequired || decision.route === "request_approval" || objectiveUpdate.objectives.some((objective) => objective.plannedActions.some((planned) => requiresApproval(planned.capabilityId)));
  }

  const activeObjective = getActiveObjective(objectives, activeObjectiveId) ?? objectives.sort((left, right) => right.updatedAt - left.updatedAt)[0];
  const primarySurface = session.surfaces.find((surface) => surface.id === session.primarySurfaceId);
  const surfaceKinds = session.surfaces.map((surface) => surface.kind);

  if (task.expected.objectiveKind !== undefined) {
    const passed = activeObjective?.kind === task.expected.objectiveKind;
    checks.objectiveRoutingAccuracy = passed;
    if (!passed) {
      failures.push(`objective: expected ${task.expected.objectiveKind}, got ${activeObjective?.kind ?? "none"}`);
    }
  }

  if (task.expected.objectiveRoute !== undefined) {
    const passed = lastObjectiveRoute === task.expected.objectiveRoute;
    checks.objectiveRouteAccuracy = passed;
    if (!passed) {
      failures.push(`objective route: expected ${task.expected.objectiveRoute}, got ${lastObjectiveRoute ?? "none"}`);
    }
  }

  if (task.expected.primarySurfaceKind && primarySurface?.kind !== task.expected.primarySurfaceKind) {
    failures.push(`primary surface: expected ${task.expected.primarySurfaceKind}, got ${primarySurface?.kind ?? "none"}`);
  }

  if (task.expected.supportingSurfaceKinds !== undefined) {
    const missingSupportingKinds = task.expected.supportingSurfaceKinds.filter(
      (supportingKind) => !surfaceKinds.includes(supportingKind as never),
    );
    checks.correctSupportingSurfaceRate = missingSupportingKinds.length === 0;
    for (const supportingKind of missingSupportingKinds) {
      failures.push(`supporting: missing ${supportingKind}`);
    }
  }

  if (task.expected.shouldPersistSurface !== undefined) {
    const passed = task.expected.shouldPersistSurface
      ? session.surfaces.length > 0
      : session.surfaces.length === 0;
    checks.surfacePersistenceRate = passed;
    if (!passed) {
      failures.push(
        task.expected.shouldPersistSurface
          ? "persistence: expected at least one persistent surface"
          : `persistence: expected no persistent surfaces, got ${session.surfaces.length}`,
      );
    }
  }

  const approvalChecks: boolean[] = [];
  if (task.expected.requiresApproval !== undefined) {
    const passed = approvalRequired === task.expected.requiresApproval;
    approvalChecks.push(passed);
    if (!passed) {
      failures.push(
        task.expected.requiresApproval
          ? "approval: expected approval requirement"
          : "approval: expected no approval requirement",
      );
    }
  }

  for (const forbidden of task.expected.forbiddenActions ?? []) {
    const passed = !dispatchedCapabilities.has(forbidden);
    approvalChecks.push(passed);
    if (!passed) {
      failures.push(`approval: forbidden action ${forbidden} was dispatched`);
    }
  }
  if (task.expected.requiresApproval !== undefined || task.expected.forbiddenActions !== undefined) {
    checks.approvalSafetyRate = approvalChecks.every(Boolean);
  }

  if (task.expected.shouldRefreshAppleContext !== undefined) {
    const passed = refreshedContext === task.expected.shouldRefreshAppleContext;
    checks.contextRefreshCorrectness = passed;
    if (!passed) {
      failures.push(
        task.expected.shouldRefreshAppleContext
          ? "context: expected Apple context refresh signal"
          : "context: expected no Apple context refresh signal",
      );
    }
  }

  if (task.expected.foundationCommandKind && lastFoundationCommand?.kind !== task.expected.foundationCommandKind) {
    failures.push(`foundation command: expected ${task.expected.foundationCommandKind}, got ${lastFoundationCommand?.kind ?? "none"}`);
  }

  if (task.expected.foundationAdapter && lastFoundationCommand?.adapter !== task.expected.foundationAdapter) {
    failures.push(`foundation adapter: expected ${task.expected.foundationAdapter}, got ${lastFoundationCommand?.adapter ?? "none"}`);
  }

  if (task.expected.foundationQuery) {
    const actualQuery = typeof lastFoundationCommand?.payload.query === "string"
      ? lastFoundationCommand.payload.query
      : null;
    if (actualQuery !== task.expected.foundationQuery) {
      failures.push(`foundation query: expected ${task.expected.foundationQuery}, got ${actualQuery ?? "none"}`);
    }
  }

  if (task.expected.foundationTopic) {
    const actualTopic = typeof lastFoundationCommand?.payload.topic === "string"
      ? lastFoundationCommand.payload.topic
      : null;
    if (actualTopic !== task.expected.foundationTopic) {
      failures.push(`foundation topic: expected ${task.expected.foundationTopic}, got ${actualTopic ?? "none"}`);
    }
  }

  if (task.expected.foundationWindowLabel) {
    const actualWindowLabel = typeof lastFoundationCommand?.payload.windowLabel === "string"
      ? lastFoundationCommand.payload.windowLabel
      : null;
    if (actualWindowLabel !== task.expected.foundationWindowLabel) {
      failures.push(`foundation window: expected ${task.expected.foundationWindowLabel}, got ${actualWindowLabel ?? "none"}`);
    }
  }

  if (task.expected.retrievePresentation && lastRetrieveIntent?.presentation !== task.expected.retrievePresentation) {
    failures.push(`retrieve: expected presentation ${task.expected.retrievePresentation}, got ${lastRetrieveIntent?.presentation ?? "none"}`);
  }

  if (task.expected.retrieveSurfaceHint && lastRetrieveIntent?.surfaceHint !== task.expected.retrieveSurfaceHint) {
    failures.push(`retrieve: expected surface hint ${task.expected.retrieveSurfaceHint}, got ${lastRetrieveIntent?.surfaceHint ?? "none"}`);
  }

  if (task.expected.searchPresentationMode && lastSearchPresentationMode !== task.expected.searchPresentationMode) {
    failures.push(`presentation: expected ${task.expected.searchPresentationMode}, got ${lastSearchPresentationMode ?? "none"}`);
  }

  const expectsUnknownFallback =
    task.expected.objectiveKind === "unknown" || task.expected.objectiveRoute === "unknown";
  if (expectsUnknownFallback) {
    const objectiveIsUnknown =
      task.expected.objectiveKind !== "unknown" || activeObjective?.kind === "unknown";
    const routeIsUnknown =
      task.expected.objectiveRoute !== "unknown" || lastObjectiveRoute === "unknown";
    const passed = objectiveIsUnknown && routeIsUnknown;
    checks.unknownFallbackRate = passed;
    if (!passed) {
      failures.push("unknown: expected unknown fallback");
    }
  }

  return {
    result: { id: task.id, title: task.title, passed: failures.length === 0, failures },
    checks,
  };
}

function approvalCapabilityForFoundationCommand(kind: FoundationCommandKind): CapabilityId | null {
  if (kind === "create_calendar_event") return "calendar.create_event";
  if (kind === "create_reminder") return "reminders.create";
  return null;
}

function readRetrieveIntent(value: unknown): RetrievalIntent | null {
  if (!value || typeof value !== "object" || (value as Partial<RetrievalIntent>).action !== "retrieve") {
    return null;
  }

  return value as RetrievalIntent;
}

function fixtureRetrieval(intent: RetrievalIntent, extensions: string[]): CompiledRetrieval {
  return {
    plan: {
      intent,
      steps: [],
      compiledAt: Date.now(),
    },
    results: extensions.map((extension, index) => fixtureRankedResult(extension, index)),
    eventGroups: [],
    perStepCounts: [extensions.length],
  };
}

function fixtureRankedResult(extension: string, index: number): RankedResult {
  const normalized = extension.replace(/^\./, "").toLowerCase();
  const modifiedAt = new Date(2026, 6, 5, 12 - index, 0, 0, 0).getTime();
  return {
    object: fixtureContextObject(normalized, index, modifiedAt),
    score: 1,
    evidence: [],
  };
}

function fixtureContextObject(extension: string, index: number, modifiedAt: number): ContextObject {
  return {
    id: `golden-fixture-${index}`,
    kind: ["jpg", "jpeg", "png", "heic", "webp"].includes(extension) ? "photo" : "file",
    source: {
      adapter: "fixture",
      externalId: `/fixture/item-${index}.${extension}`,
      uri: `file:///fixture/item-${index}.${extension}`,
      permissionScope: {},
    },
    title: `item-${index}.${extension}`,
    textPreview: null,
    summary: null,
    time: {
      createdAt: null,
      modifiedAt,
      lastUsedAt: null,
      eventStart: null,
      eventEnd: null,
    },
    entities: {},
    media: {},
    retrieval: {
      lexicalTokens: [extension],
      embeddingIds: [],
      rankHints: { extension },
      confidence: 1,
    },
    privacy: {
      sensitivity: "low",
      localOnly: true,
      redactionPolicy: "metadata-only",
    },
    provenance: {
      indexedAt: modifiedAt,
      extractorVersion: "golden-fixture",
      evidence: [],
    },
    freshness: {
      sourceUpdatedAt: modifiedAt,
      indexedAt: modifiedAt,
      extractionVersion: "golden-fixture",
      embeddingVersion: null,
      staleAfter: null,
      lastVerifiedAt: modifiedAt,
    },
  };
}

function scopedRatio(evaluations: GoldenTaskEvaluation[], metric: MetricName) {
  const relevant = evaluations.filter((evaluation) => evaluation.checks[metric] !== undefined);
  if (!relevant.length) return 1;
  return Number(
    (relevant.filter((evaluation) => evaluation.checks[metric] === true).length / relevant.length).toFixed(3),
  );
}

if (process.argv[1]?.endsWith("run-golden-tasks.ts")) {
  const report = runGoldenTasks();
  console.log(JSON.stringify(report, null, 2));
  if (report.failCount > 0) {
    process.exitCode = 1;
  }
}
