import { describe, expect, it } from "vitest";
import {
  applyRuntimeEventsToWorkspace,
  createControlPlaneProjection,
  createMockControlPlaneCompletionEvents,
  createMockControlPlaneResponse,
  isMigratedControlPlaneUtterance,
} from "@/control-plane/runtime-event-reducer";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import { createInitialWorkspaceSession } from "@/workspace/workspace-reducer";
import type { RuntimeEventEnvelope } from "@/types/control-plane";
import { validateEmailDashboardSurfaceProps } from "@/surfaces/email-dashboard/email-dashboard-contract";

describe("control-plane runtime events", () => {
  it("projects browser-mock inbox artifacts into the typed dashboard surface", () => {
    const response = createMockControlPlaneResponse("Catch me up on inbox triage.", 10);
    const completionEvents = createMockControlPlaneCompletionEvents(response, "Catch me up on inbox triage.");
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [...response.events, ...completionEvents],
    );

    expect(reduced.projection.phase).toBe("succeeded");
    expect(reduced.projection.workflowDependencyMap).toBeNull();
    expect(reduced.workspaceSession.primarySurfaceId).toBe("control-plane-inbox-triage");
    expect(reduced.workspaceSession.surfaces[0]?.kind).toBe("email_dashboard");
    expect(reduced.workspaceSession.surfaces[0]?.props.provenance).toMatchObject({
      writesToMailbox: false,
      rawAppleContentPersisted: false,
    });
  });

  it("projects daily browser mocks into the exact-day command center", () => {
    const utterance = "What happened in today's mail?";
    const now = new Date(2026, 6, 15, 12, 0, 0, 0).getTime();
    const response = createMockControlPlaneResponse(utterance, now);
    const completionEvents = createMockControlPlaneCompletionEvents(response, utterance);
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [...response.events, ...completionEvents],
    );
    const props = reduced.workspaceSession.surfaces[0]?.props;

    expect(props).toMatchObject({
      presentation: { mode: "command_center", commandCenter: expect.any(Object) },
      scope: { localDate: "2026-07-15", untilExclusive: true },
    });
    expect(validateEmailDashboardSurfaceProps(props)).toEqual({ ok: true, errors: [] });
  });

  it("rejects duplicate and stale events", () => {
    const response = createMockControlPlaneResponse("Catch me up on inbox triage.", 11);
    const completionEvents = createMockControlPlaneCompletionEvents(response, "Catch me up on inbox triage.");
    const first = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [...response.events, ...completionEvents],
    );
    const second = applyRuntimeEventsToWorkspace(first.workspaceSession, first.projection, [
      response.events[0],
      { ...response.events[1], eventId: "stale-event" },
    ]);

    expect(second.patches).toHaveLength(0);
    expect(second.projection.lastSequence).toBe(first.projection.lastSequence);
  });

  it("stops at sequence gaps so catch-up can replay missing events", () => {
    const response = createMockControlPlaneResponse("Catch me up on inbox triage.", 13);
    const events = [
      ...response.events,
      ...createMockControlPlaneCompletionEvents(response, "Catch me up on inbox triage."),
    ];
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [events[0], events[2]],
    );

    expect(reduced.projection.lastSequence).toBe(1);
    expect(reduced.projection.needsCatchUpFrom).toBe(1);
    expect(reduced.workspaceSession.surfaces).toHaveLength(0);

    const caughtUp = applyRuntimeEventsToWorkspace(
      reduced.workspaceSession,
      reduced.projection,
      events.slice(1),
    );

    expect(caughtUp.projection.needsCatchUpFrom).toBeNull();
    expect(caughtUp.projection.phase).toBe("succeeded");
    expect(caughtUp.workspaceSession.primarySurfaceId).toBe("control-plane-inbox-triage");
  });

  it("ignores interleaved events from another session without creating a false gap", () => {
    const responseA = createMockControlPlaneResponse("Catch me up on inbox triage.", 131);
    const responseB = createMockControlPlaneResponse("Catch me up on inbox triage.", 132);
    const [acceptedA, planA] = responseA.events;
    const [acceptedB] = responseB.events;
    const interleavedOtherSession = {
      ...acceptedB,
      sequence: 1,
      eventId: "other-session-event-1",
    };
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [acceptedA, interleavedOtherSession, planA],
    );

    expect(reduced.projection.sessionId).toBe(responseA.sessionId);
    expect(reduced.projection.lastSequence).toBe(2);
    expect(reduced.projection.needsCatchUpFrom).toBeNull();
    expect(reduced.workspaceSession.primarySurfaceId).toBe("control-plane-inbox-triage");
  });

  it("marks unsupported protocol events as failed without patching the workspace", () => {
    const response = createMockControlPlaneResponse("Catch me up on inbox triage.", 12);
    const badEvent: RuntimeEventEnvelope = {
      ...response.events[0],
      protocolVersion: "future-protocol",
      eventId: "future-event",
      sequence: 99,
    };
    const reduced = applyRuntimeEventsToWorkspace(
      createInitialWorkspaceSession(),
      createControlPlaneProjection(),
      [badEvent],
    );

    expect(reduced.projection.phase).toBe("failed");
    expect(reduced.workspaceSession.surfaces).toHaveLength(0);
  });

  it("keeps the browser mock submit response at accepted-only protocol shape", () => {
    const response = createMockControlPlaneResponse("Catch me up on inbox triage.", 14);
    expect(response.completed).toBe(false);
    expect(response.events.map((event) => event.payload.type)).toEqual([
      "objective_accepted",
      "plan_created",
    ]);
  });

  it("uses the browser mock for migrated inbox triage utterances", async () => {
    useSurfaceStore.getState().clearWorkspace();
    useSurfaceStore.getState().receiveVoiceFinal("Plan the next steps for inbox triage.");
    await new Promise((resolve) => setTimeout(resolve, 0));

    const state = useSurfaceStore.getState();
    expect(isMigratedControlPlaneUtterance("Plan the next steps for inbox triage.")).toBe(true);
    expect(state.controlPlane.phase).toBe("succeeded");
    expect(state.workspaceSession.primarySurfaceId).toBe("control-plane-inbox-triage");
  });

  it("recognizes natural read-only inbox navigation without stealing mail actions", () => {
    expect(isMigratedControlPlaneUtterance("What needs my attention in email today?")).toBe(true);
    expect(isMigratedControlPlaneUtterance("What happened in today's mail?")).toBe(true);
    expect(isMigratedControlPlaneUtterance("Give me a visual recap of today's email.")).toBe(true);
    expect(isMigratedControlPlaneUtterance("Vad har hänt i dagens mejl?")).toBe(true);
    expect(isMigratedControlPlaneUtterance("Check my Junk and Trash for anything important.")).toBe(true);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the past 12 hours.")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Sort my inbox")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Draft a reply to this email")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Mark important emails as read")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show me the important Slack messages and emails")).toBe(false);
    expect(isMigratedControlPlaneUtterance("What important calendar events and emails do I have?")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Review urgent Teams messages and mail")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Review the latest important email")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Review my urgent email")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show important emails from July 15, 2026")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Review important mail from yesterday")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for next week")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for this week")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the current week")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the coming week")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the current month")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the coming month")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the next 7 days")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard over the next seven days")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the week ahead")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my month-to-date email dashboard")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my year to date email dashboard")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the next fortnight")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the next couple of days")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the next few days")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for the next several days")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show important emails from July the 15th, 2026")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show important emails from 15-Jul-2026")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show important emails from the fifteenth of July 2026")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for previous month")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for this month")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Show my email dashboard for last month")).toBe(false);
    expect(isMigratedControlPlaneUtterance("Summarize Slack today")).toBe(false);
  });

  it.each([
    "Show my email dashboard for a couple of days",
    "Show my email dashboard over several days",
    "Show my email dashboard for the next two calendar weeks",
    "Show my email dashboard for the past few business days",
    "Show my email dashboard for the next 48 hrs",
    "Show my rolling 7 day email dashboard",
    "Show my trailing month email dashboard",
    "Show my email dashboard for the next two workdays",
    "Show my email dashboard for the next couple weekdays",
    "Show my email dashboard within 48 hours",
    "Show my email dashboard in 3 days",
    "Show my 7-day email recap",
    "Give me a two-week recap of my mail",
    "Give me an email overview for a calendar week",
    "Give me an email summary for a business week",
    "Give me an email digest for the forthcoming month",
    "Ge mig en 7-dagars sammanfattning av mina mejl",
    "Sammanfatta mina mejl under ett par dagar",
    "Sammanfatta mina mejl inom 48 timmar",
    "Sammanfatta mina mejl för de nästa två arbetsdagarna",
    "Sammanfatta mina mejl för rullande 7 dagars period",
    "Show important emails from Jul-15-2026",
    "Show important emails from 2026-Jul-15",
    "Show important emails from Jul. 15, 2026",
    "Show important emails from July, 15 2026",
    "Show important emails from 2026 July 15",
    "Show important emails from 15 July, 2026",
    "Show important emails from July 15 '26",
    "Visa viktiga mejl från femtonde juli 2026",
    "Visa viktiga mejl från juli den 15:e 2026",
    "Visa viktiga mejl från den 15 juli 2026",
    "Visa viktiga mejl från 15:e juli 2026",
  ])("fails closed for structurally unsupported Mail windows: %s", (utterance) => {
    expect(isMigratedControlPlaneUtterance(utterance)).toBe(false);
  });

  it.each([
    "Find emails about the 3 day conference",
    "Search my mail for the two week sprint",
    "Find the email about our 30 day payment policy",
    "Show emails mentioning a few days of downtime",
    "Hitta mejl om vår 30 dagars betalningspolicy",
  ])("does not migrate a topic-search duration into daily Mail routing: %s", (utterance) => {
    expect(isMigratedControlPlaneUtterance(utterance)).toBe(false);
  });
});
