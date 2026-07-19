import { describe, expect, it } from "vitest";
import {
  getCommandResultSurfaceStatus,
  getCommandRunPresentation,
  getSettledCommandPresentation,
  type CommandRunSignals,
} from "@/components/command/FoundationCommandBar";
import { createCapabilityExceptionDashboard } from "@/local-context/capability-exception-dashboard";
import {
  localCapabilityRegistry,
  type LocalCapabilityId,
} from "@/local-context/capability-registry";

const baseSignals: CommandRunSignals = {
  foundationCommandActive: false,
  controlPlanePhase: "idle",
  controlPlaneWorkflowKind: null,
  modelRoutingPhase: "idle",
  primarySurfaceStatus: null,
  primarySurfaceSynthesisStatus: null,
  command: null,
};

describe("foundation command bar status", () => {
  it("stays quiet before the user submits a command", () => {
    expect(getCommandRunPresentation({
      ...baseSignals,
      controlPlanePhase: "running",
      controlPlaneWorkflowKind: "inbox_triage",
    })).toBeNull();
  });

  it("shows a domain-specific running state for foundation reads", () => {
    expect(getCommandRunPresentation({
      ...baseSignals,
      command: "show my reminders",
      foundationCommandActive: true,
    })).toEqual({
      kind: "foundation",
      state: "running",
      label: "Checking Reminders…",
    });
  });

  it("distinguishes Mail scanning from local summary refinement", () => {
    expect(getCommandRunPresentation({
      ...baseSignals,
      command: "catch me up on today's emails",
      controlPlanePhase: "running",
      controlPlaneWorkflowKind: "inbox_triage",
      primarySurfaceStatus: "scanning",
      primarySurfaceSynthesisStatus: "pending",
    })?.label).toBe("Checking today’s Mail…");

    expect(getCommandRunPresentation({
      ...baseSignals,
      command: "catch me up on today's emails",
      controlPlanePhase: "running",
      controlPlaneWorkflowKind: "inbox_triage",
      primarySurfaceStatus: "complete",
      primarySurfaceSynthesisStatus: "pending",
    })?.label).toBe("Refining your Mail summary locally…");
  });

  it("announces local intent routing without inventing progress", () => {
    expect(getCommandRunPresentation({
      ...baseSignals,
      command: "help me with this",
      modelRoutingPhase: "routing",
    })).toEqual({
      kind: "model",
      state: "running",
      label: "Understanding your request locally…",
    });
  });

  it("reports a supporting foundation surface failure instead of a false ready state", () => {
    expect(getSettledCommandPresentation({
      kind: "foundation",
      command: "show capability status",
      controlPlanePhase: "idle",
      modelRoutingPhase: "idle",
      resultSurfaceStatus: "adapter_error",
    })).toEqual({
      kind: "foundation",
      state: "error",
      label: "Access check needs your attention",
    });
  });

  it("reports attention when a completed capability dashboard contains unavailable sources", () => {
    const exceptionDashboard = capabilityDashboard({ "apple.mail": "needs-permission" });
    expect(exceptionDashboard).not.toBeNull();

    const resultSurfaceStatus = getCommandResultSurfaceStatus([
      commandResultSurface("show capability status", 10, exceptionDashboard),
    ], "show capability status");
    expect(getSettledCommandPresentation({
      kind: "foundation",
      command: "show capability status",
      controlPlanePhase: "idle",
      modelRoutingPhase: "idle",
      resultSurfaceStatus,
    })).toEqual({
      kind: "foundation",
      state: "error",
      label: "Access check needs your attention",
    });
  });

  it("reports ready only when every validated capability is available", () => {
    const exceptionDashboard = capabilityDashboard();
    expect(getCommandResultSurfaceStatus([
      commandResultSurface("show capability status", 10, exceptionDashboard),
    ], "show capability status")).toBe("available");
  });

  it("does not let an unrelated newer foundation surface decide the submitted result", () => {
    const exceptionDashboard = capabilityDashboard({ "apple.mail": "needs-permission" });
    expect(getCommandResultSurfaceStatus([
      commandResultSurface("show capability status", 10, exceptionDashboard),
      {
        id: "foundation-email_list",
        kind: "email_list",
        updatedAt: 20,
        props: { command: "show recent emails", status: "available" },
      },
    ], "show capability status")).toBe("capability_attention");
  });
});

function capabilityDashboard(
  statuses: Partial<Record<LocalCapabilityId, "available" | "needs-permission">> = {},
) {
  return createCapabilityExceptionDashboard(
    (Object.keys(localCapabilityRegistry) as LocalCapabilityId[]).map((id, index) => {
      const definition = localCapabilityRegistry[id];
      const status = statuses[id] ?? "available";
      return {
        id,
        label: definition.label,
        provider: `${definition.provider} runtime`,
        status,
        supportedOperations: [...definition.supportedOperations],
        lastCheckedAt: 1_750_000_000_000 + index,
        lastError: status === "available" ? null : `${definition.label} permission is not available.`,
        permissionInstructions: definition.permissionInstructions,
        testCommandExamples: [...definition.testCommandExamples],
        works: status === "available" ? ["Available"] : [],
        doesNotWork: status === "available" ? [] : ["Permission required"],
      };
    }),
  );
}

function commandResultSurface(
  command: string,
  updatedAt: number,
  exceptionDashboard: ReturnType<typeof capabilityDashboard>,
) {
  return {
    id: "foundation-capability_status",
    kind: "capability_status" as const,
    updatedAt,
    props: {
      command,
      status: "available",
      exceptionDashboard,
    },
  };
}
