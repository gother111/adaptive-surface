import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompiledCapabilityExceptionDashboard } from "@/components/workspace/CompiledCapabilityExceptionDashboard";
import { selectWorkspaceRepresentation } from "@/components/workspace/workspace-representation-registry";
import { renderWorkspaceSurfaceForPlan } from "@/components/workspace/WorkspaceStage";
import {
  CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP,
  createCapabilityExceptionDashboard,
  readCapabilityExceptionDashboardSurfaceProps,
  readStrictCapabilityDiagnostics,
  type CapabilityExceptionDashboardV1,
} from "@/local-context/capability-exception-dashboard";
import {
  localCapabilityRegistry,
  type LocalCapabilityId,
  type LocalCapabilityStatus,
} from "@/local-context/capability-registry";
import { runFoundationCommand } from "@/local-context/work-command-runner";
import { adaptWorkspaceToCompilerInput, compileCognitiveSurface } from "@/surface-compiler";
import type { CapabilityDiagnostic } from "@/types/context";
import type { WorkspaceSession } from "@/workspace/types";
import { applyWorkspacePatches, createInitialWorkspaceSession } from "@/workspace/workspace-reducer";

const contextMocks = vi.hoisted(() => ({
  loadCapabilityDiagnostics: vi.fn(),
}));

vi.mock("@/lib/context-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/context-api")>();
  return {
    ...actual,
    loadCapabilityDiagnostics: contextMocks.loadCapabilityDiagnostics,
  };
});

const capabilityIds = Object.keys(localCapabilityRegistry) as LocalCapabilityId[];
const checkedAt = 1_752_688_800_000;

describe("capability exception dashboard contract", () => {
  it("accepts one complete native snapshot and canonicalizes stable capability IDs", () => {
    const raw = completeDiagnostics({
      "apple.mail": "failed",
      "apple.calendar": "needs-permission",
      gmail: "needs-configuration",
    }).reverse();
    const validated = readStrictCapabilityDiagnostics(raw);
    const dashboard = createCapabilityExceptionDashboard(raw);

    expect(validated?.map((diagnostic) => diagnostic.id)).toEqual(capabilityIds);
    expect(dashboard?.diagnostics.map((diagnostic) => diagnostic.id)).toEqual(capabilityIds);
    expect(dashboard).toMatchObject({
      version: 1,
      source: "load_capability_diagnostics",
    });

    raw[0]!.provider = "mutated after validation";
    expect(dashboard?.diagnostics.at(-1)?.provider).not.toBe("mutated after validation");
  });

  it("fails closed for incomplete, duplicate, unknown, extra-key, or contradictory raw diagnostics", () => {
    const baseline = completeDiagnostics();
    const records = () => baseline.map((diagnostic) => (
      { ...diagnostic } as Record<string, unknown>
    ));
    const duplicate = records();
    duplicate[duplicate.length - 1] = { ...duplicate[0]! };
    const unknown = records();
    unknown[0] = { ...unknown[0]!, id: "unknown.capability" };
    const extraKey = records();
    extraKey[0] = { ...extraKey[0]!, privateFact: "must not enter the presentation contract" };
    const invalidStatus = records();
    invalidStatus[0] = { ...invalidStatus[0]!, status: "mostly-available" };
    const invalidTimestamp = records();
    invalidTimestamp[0] = { ...invalidTimestamp[0]!, lastCheckedAt: Number.NaN };
    const invalidOperation = records();
    invalidOperation[0] = { ...invalidOperation[0]!, supportedOperations: ["read", "execute-shell"] };
    const contradictoryAvailable = records();
    contradictoryAvailable[0] = { ...contradictoryAvailable[0]!, lastError: "stale error" };

    for (const invalid of [
      baseline.slice(0, -1),
      duplicate,
      unknown,
      extraKey,
      invalidStatus,
      invalidTimestamp,
      invalidOperation,
      contradictoryAvailable,
    ]) {
      expect(readStrictCapabilityDiagnostics(invalid)).toBeNull();
      expect(createCapabilityExceptionDashboard(invalid)).toBeNull();
    }
  });

  it("rejects incomplete or extended presentation envelopes", () => {
    const dashboard = requireDashboard(completeDiagnostics({ "apple.mail": "failed" }));
    const first = dashboard.diagnostics[0]!;
    const cases = [
      { ...dashboard, copiedPrivateBody: "reject this envelope" },
      { ...dashboard, diagnostics: dashboard.diagnostics.slice(0, -1) },
      {
        ...dashboard,
        diagnostics: [{ ...first, privateFact: "reject this row" }, ...dashboard.diagnostics.slice(1)],
      },
      {
        ...dashboard,
        diagnostics: [{ ...first, status: "available", lastError: "contradiction" }, ...dashboard.diagnostics.slice(1)],
      },
    ];

    for (const candidate of cases) {
      expect(readCapabilityExceptionDashboardSurfaceProps({
        [CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP]: candidate,
      })).toBeNull();
    }
  });
});

describe("compiled capability exception dashboard", () => {
  it("renders exceptions first, groups them deterministically, and compresses normal states", () => {
    const dashboard = requireDashboard(completeDiagnostics({
      "apple.mail": "failed",
      "apple.calendar": "needs-permission",
      gmail: "needs-configuration",
      "google.calendar": "not-implemented",
    }));
    const html = renderToStaticMarkup(
      <CompiledCapabilityExceptionDashboard dashboard={dashboard} />,
    );

    expect(html).toContain('data-compiler-representation="exception_dashboard"');
    expect(html).toContain('data-workspace-representation-renderer="compiled_exception_dashboard"');
    expect(html).toContain('data-capability-id="apple.mail"');
    expect(html).toContain('data-capability-status="failed"');
    expect(html).toContain("A permission prompt may follow an explicit source command or Settings action");
    expect(html).toContain("Open Settings");
    expect(html).toContain("Technical details");
    expect(html.indexOf("Failed checks")).toBeLessThan(html.indexOf("Permission needed"));
    expect(html.indexOf("Permission needed")).toBeLessThan(html.indexOf("Developer setup needed"));
    expect(html.indexOf("Developer setup needed")).toBeLessThan(html.indexOf("Unavailable in this build"));
    expect(html.indexOf("Unavailable in this build")).toBeLessThan(html.indexOf("Available capabilities"));
    expect(html).toContain('data-normal-capabilities="true"');
  });

  it("preserves stable IDs across source order and status changes", () => {
    const initial = requireDashboard(completeDiagnostics({ "apple.mail": "failed" }));
    const updated = requireDashboard(completeDiagnostics({ "apple.calendar": "failed" }).reverse());
    const initialHtml = renderToStaticMarkup(
      <CompiledCapabilityExceptionDashboard dashboard={initial} />,
    );
    const updatedHtml = renderToStaticMarkup(
      <CompiledCapabilityExceptionDashboard dashboard={updated} />,
    );

    expect(capabilityIdsFromMarkup(initialHtml)).toEqual(new Set(capabilityIds));
    expect(capabilityIdsFromMarkup(updatedHtml)).toEqual(new Set(capabilityIds));
    expect(initialHtml).toContain('data-capability-id="apple.mail"');
    expect(updatedHtml).toContain('data-capability-id="apple.mail"');
  });

  it("escapes exact provider and diagnostic text", () => {
    const diagnostics = completeDiagnostics({ "apple.mail": "failed" });
    diagnostics[0] = {
      ...diagnostics[0]!,
      provider: "Provider <script>alert(1)</script>",
      lastError: "Failure <img onerror=alert(1)>",
    };
    const html = renderToStaticMarkup(
      <CompiledCapabilityExceptionDashboard dashboard={requireDashboard(diagnostics)} />,
    );

    expect(html).toContain("Provider &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Failure &lt;img onerror=alert(1)&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
  });
});

describe("capability-status runner binding", () => {
  beforeEach(() => {
    contextMocks.loadCapabilityDiagnostics.mockReset();
  });

  it("attaches the envelope only to a complete real capability-status result", async () => {
    contextMocks.loadCapabilityDiagnostics.mockResolvedValue(completeDiagnostics({
      "apple.mail": "failed",
      gmail: "needs-configuration",
    }));
    const initial = createInitialWorkspaceSession();
    const result = await runFoundationCommand({
      kind: "show_capability_status",
      utterance: "Show capability status",
      surfaceKind: "capability_status",
      adapter: "load_capability_diagnostics",
      requiresApproval: false,
      payload: {},
    }, initial, {});
    const session = applyWorkspacePatches(initial, result.patches);
    const surface = session.surfaces.find((candidate) => candidate.kind === "capability_status");

    expect(surface).toMatchObject({
      id: "foundation-capability_status",
      status: "active",
      props: {
        status: "available",
        adapter: "load_capability_diagnostics",
        didOpenExternalApp: false,
      },
    });
    expect(surface && readCapabilityExceptionDashboardSurfaceProps(surface.props)).not.toBeNull();
    if (!surface) throw new Error("Expected a capability-status surface.");

    const plan = compilePlan(session);
    const selected = selectWorkspaceRepresentation(surface, plan);
    expect(plan).toMatchObject({
      cognitiveGrammar: "monitor",
      representation: { kind: "exception_dashboard" },
      focalObjectId: surface.id,
    });
    expect(selected).toMatchObject({
      representationKind: "exception_dashboard",
      rendererId: "compiled_exception_dashboard",
    });
    const html = renderToStaticMarkup(renderWorkspaceSurfaceForPlan(surface, plan));
    expect(html).toContain('data-workspace-representation-renderer="compiled_exception_dashboard"');

    expect(selectWorkspaceRepresentation({
      ...surface,
      props: { ...surface.props, adapter: "model-proposed-diagnostics" },
    }, plan)).toBeNull();
    expect(selectWorkspaceRepresentation(surface, {
      ...plan,
      focalObjectId: "surface:other",
    })).toBeNull();
  });

  it("keeps the existing generic fallback and omits the envelope for incomplete diagnostics", async () => {
    contextMocks.loadCapabilityDiagnostics.mockResolvedValue(completeDiagnostics().slice(0, -1));
    const initial = createInitialWorkspaceSession();
    const result = await runFoundationCommand({
      kind: "show_capability_status",
      utterance: "Show capability status",
      surfaceKind: "capability_status",
      adapter: "load_capability_diagnostics",
      requiresApproval: false,
      payload: {},
    }, initial, {});
    const session = applyWorkspacePatches(initial, result.patches);
    const surface = session.surfaces.find((candidate) => candidate.kind === "capability_status");

    expect(surface).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(
      surface?.props,
      CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP,
    )).toBe(false);
    expect(surface && readCapabilityExceptionDashboardSurfaceProps(surface.props)).toBeNull();
    expect(surface?.props.items).toHaveLength(capabilityIds.length);
  });
});

function completeDiagnostics(
  statuses: Partial<Record<LocalCapabilityId, LocalCapabilityStatus>> = {},
): CapabilityDiagnostic[] {
  return capabilityIds.map((id, index) => {
    const definition = localCapabilityRegistry[id];
    const status = statuses[id] ?? "available";
    return {
      id,
      label: definition.label,
      provider: `${definition.provider} runtime`,
      status,
      supportedOperations: [...definition.supportedOperations],
      lastCheckedAt: checkedAt + index,
      lastError: status === "available" ? null : `${status} diagnostic for ${definition.label}`,
      permissionInstructions: definition.permissionInstructions,
      testCommandExamples: [...definition.testCommandExamples],
      works: status === "available" ? [`${definition.label} is available`] : [],
      doesNotWork: status === "available" ? ["No external app action"] : [`${status} reported`],
    };
  });
}

function requireDashboard(raw: unknown): CapabilityExceptionDashboardV1 {
  const dashboard = createCapabilityExceptionDashboard(raw);
  if (dashboard === null) throw new Error("Expected a valid capability exception dashboard fixture.");
  return dashboard;
}

function capabilityIdsFromMarkup(markup: string) {
  return new Set(
    [...markup.matchAll(/data-capability-id="([^"]+)"/g)]
      .map((match) => match[1]!),
  );
}

function compilePlan(session: WorkspaceSession) {
  return compileCognitiveSurface(adaptWorkspaceToCompilerInput(session, null, {
    requestId: "request:capability-exception-dashboard",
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
