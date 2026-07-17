import {
  localCapabilityRegistry,
  type LocalCapabilityId,
  type LocalCapabilityOperation,
  type LocalCapabilityStatus,
} from "@/local-context/capability-registry";

export const CAPABILITY_EXCEPTION_DASHBOARD_VERSION = 1 as const;
export const CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP = "exceptionDashboard" as const;
export const CAPABILITY_EXCEPTION_DASHBOARD_SOURCE = "load_capability_diagnostics" as const;

export interface ValidatedCapabilityDiagnostic {
  id: LocalCapabilityId;
  label: string;
  provider: string;
  status: LocalCapabilityStatus;
  supportedOperations: LocalCapabilityOperation[];
  lastCheckedAt: number;
  lastError: string | null;
  permissionInstructions: string;
  testCommandExamples: string[];
  works: string[];
  doesNotWork: string[];
}

export interface CapabilityExceptionDashboardDiagnosticV1 {
  id: LocalCapabilityId;
  label: string;
  provider: string;
  status: LocalCapabilityStatus;
  lastCheckedAt: number;
  lastError: string | null;
  permissionInstructions: string;
}

export interface CapabilityExceptionDashboardV1 {
  version: typeof CAPABILITY_EXCEPTION_DASHBOARD_VERSION;
  source: typeof CAPABILITY_EXCEPTION_DASHBOARD_SOURCE;
  diagnostics: CapabilityExceptionDashboardDiagnosticV1[];
}

const capabilityIds = Object.keys(localCapabilityRegistry) as LocalCapabilityId[];
const capabilityIdSet = new Set<string>(capabilityIds);
const capabilityStatuses = new Set<string>([
  "available",
  "needs-permission",
  "needs-configuration",
  "failed",
  "not-implemented",
] satisfies LocalCapabilityStatus[]);
const capabilityOperations = new Set<string>([
  "read",
  "list",
  "search",
  "create",
  "update",
  "delete",
  "draft",
  "send",
] satisfies LocalCapabilityOperation[]);

const rawDiagnosticKeys = new Set([
  "id",
  "label",
  "provider",
  "status",
  "supportedOperations",
  "lastCheckedAt",
  "lastError",
  "permissionInstructions",
  "testCommandExamples",
  "works",
  "doesNotWork",
]);
const envelopeKeys = new Set(["version", "source", "diagnostics"]);
const presentationDiagnosticKeys = new Set([
  "id",
  "label",
  "provider",
  "status",
  "lastCheckedAt",
  "lastError",
  "permissionInstructions",
]);

/**
 * Runtime-validates the complete native diagnostics result before any static
 * registry fallback is applied. Incomplete or contradictory snapshots fail
 * closed so fallback capability definitions cannot be presented as live facts.
 */
export function readStrictCapabilityDiagnostics(
  value: unknown,
): ValidatedCapabilityDiagnostic[] | null {
  if (!Array.isArray(value) || value.length !== capabilityIds.length) return null;

  const diagnosticsById = new Map<LocalCapabilityId, ValidatedCapabilityDiagnostic>();
  for (const candidate of value) {
    if (!isPlainRecord(candidate) || !hasExactKeys(candidate, rawDiagnosticKeys)) return null;

    const id = readCapabilityId(candidate.id);
    if (id === null || diagnosticsById.has(id)) return null;
    const registryDefinition = localCapabilityRegistry[id];
    if (candidate.label !== registryDefinition.label) return null;
    if (!isBoundedText(candidate.provider, 500)) return null;
    if (typeof candidate.status !== "string" || !capabilityStatuses.has(candidate.status)) return null;
    if (!isSafeTimestamp(candidate.lastCheckedAt)) return null;
    const lastError = readNullableText(candidate.lastError, 2_000);
    if (lastError === undefined) return null;
    if (candidate.status === "available" && lastError !== null) return null;
    if (!isBoundedText(candidate.permissionInstructions, 1_000)) return null;

    const supportedOperations = readStringArray(
      candidate.supportedOperations,
      1,
      capabilityOperations,
      8,
      64,
    );
    if (
      supportedOperations === null
      || !sameMembers(supportedOperations, registryDefinition.supportedOperations)
    ) {
      return null;
    }
    const testCommandExamples = readStringArray(candidate.testCommandExamples, 0, null, 12, 500);
    const works = readStringArray(candidate.works, 0, null, 32, 1_000);
    const doesNotWork = readStringArray(candidate.doesNotWork, 0, null, 32, 1_000);
    if (testCommandExamples === null || works === null || doesNotWork === null) return null;

    diagnosticsById.set(id, {
      id,
      label: registryDefinition.label,
      provider: candidate.provider.trim(),
      status: candidate.status as LocalCapabilityStatus,
      supportedOperations: supportedOperations as LocalCapabilityOperation[],
      lastCheckedAt: candidate.lastCheckedAt,
      lastError,
      permissionInstructions: candidate.permissionInstructions.trim(),
      testCommandExamples,
      works,
      doesNotWork,
    });
  }

  if (diagnosticsById.size !== capabilityIds.length) return null;
  return capabilityIds.map((id) => diagnosticsById.get(id)!).map(cloneValidatedDiagnostic);
}

export function createCapabilityExceptionDashboard(
  rawDiagnostics: unknown,
): CapabilityExceptionDashboardV1 | null {
  const diagnostics = readStrictCapabilityDiagnostics(rawDiagnostics);
  if (diagnostics === null) return null;

  const candidate: CapabilityExceptionDashboardV1 = {
    version: CAPABILITY_EXCEPTION_DASHBOARD_VERSION,
    source: CAPABILITY_EXCEPTION_DASHBOARD_SOURCE,
    diagnostics: diagnostics.map((diagnostic) => ({
      id: diagnostic.id,
      label: diagnostic.label,
      provider: diagnostic.provider,
      status: diagnostic.status,
      lastCheckedAt: diagnostic.lastCheckedAt,
      lastError: diagnostic.lastError,
      permissionInstructions: diagnostic.permissionInstructions,
    })),
  };
  return readCapabilityExceptionDashboardSurfaceProps({
    [CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP]: candidate,
  });
}

/**
 * Reads the only presentation payload allowed to drive the compiled capability
 * exception dashboard. Unknown keys and incomplete capability coverage fail
 * closed to the existing capability-status renderer.
 */
export function readCapabilityExceptionDashboardSurfaceProps(
  props: Readonly<Record<string, unknown>>,
): CapabilityExceptionDashboardV1 | null {
  const value = props[CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP];
  if (!isPlainRecord(value) || !hasExactKeys(value, envelopeKeys)) return null;
  if (
    value.version !== CAPABILITY_EXCEPTION_DASHBOARD_VERSION
    || value.source !== CAPABILITY_EXCEPTION_DASHBOARD_SOURCE
    || !Array.isArray(value.diagnostics)
    || value.diagnostics.length !== capabilityIds.length
  ) {
    return null;
  }

  const diagnosticsById = new Map<LocalCapabilityId, CapabilityExceptionDashboardDiagnosticV1>();
  for (const candidate of value.diagnostics) {
    if (!isPlainRecord(candidate) || !hasExactKeys(candidate, presentationDiagnosticKeys)) return null;
    const id = readCapabilityId(candidate.id);
    if (id === null || diagnosticsById.has(id)) return null;
    const registryDefinition = localCapabilityRegistry[id];
    if (candidate.label !== registryDefinition.label) return null;
    if (!isBoundedText(candidate.provider, 500)) return null;
    if (typeof candidate.status !== "string" || !capabilityStatuses.has(candidate.status)) return null;
    if (!isSafeTimestamp(candidate.lastCheckedAt)) return null;
    const lastError = readNullableText(candidate.lastError, 2_000);
    if (lastError === undefined) return null;
    if (candidate.status === "available" && lastError !== null) return null;
    if (!isBoundedText(candidate.permissionInstructions, 1_000)) return null;

    diagnosticsById.set(id, {
      id,
      label: registryDefinition.label,
      provider: candidate.provider.trim(),
      status: candidate.status as LocalCapabilityStatus,
      lastCheckedAt: candidate.lastCheckedAt,
      lastError,
      permissionInstructions: candidate.permissionInstructions.trim(),
    });
  }

  if (diagnosticsById.size !== capabilityIds.length) return null;
  return {
    version: CAPABILITY_EXCEPTION_DASHBOARD_VERSION,
    source: CAPABILITY_EXCEPTION_DASHBOARD_SOURCE,
    diagnostics: capabilityIds.map((id) => ({ ...diagnosticsById.get(id)! })),
  };
}

function cloneValidatedDiagnostic(
  diagnostic: ValidatedCapabilityDiagnostic,
): ValidatedCapabilityDiagnostic {
  return {
    ...diagnostic,
    supportedOperations: [...diagnostic.supportedOperations],
    testCommandExamples: [...diagnostic.testCommandExamples],
    works: [...diagnostic.works],
    doesNotWork: [...diagnostic.doesNotWork],
  };
}

function readCapabilityId(value: unknown): LocalCapabilityId | null {
  return typeof value === "string" && capabilityIdSet.has(value)
    ? value as LocalCapabilityId
    : null;
}

function readNullableText(value: unknown, maximumLength: number): string | null | undefined {
  if (value === null) return null;
  return isBoundedText(value, maximumLength) ? value.trim() : undefined;
}

function readStringArray(
  value: unknown,
  minimumLength: number,
  allowlist: ReadonlySet<string> | null,
  maximumItems: number,
  maximumTextLength: number,
): string[] | null {
  if (!Array.isArray(value) || value.length < minimumLength || value.length > maximumItems) {
    return null;
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isBoundedText(item, maximumTextLength)) return null;
    const normalized = item.trim();
    if (seen.has(normalized) || (allowlist && !allowlist.has(normalized))) return null;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function sameMembers(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((value) => right.includes(value));
}

function isSafeTimestamp(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value > 0
    && value <= 8_640_000_000_000_000;
}

function isBoundedText(value: unknown, maximumLength: number): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= maximumLength
    && !/[\u0000-\u001F\u007F]/.test(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, expected: ReadonlySet<string>) {
  const keys = Object.keys(value);
  return keys.length === expected.size && keys.every((key) => expected.has(key));
}
