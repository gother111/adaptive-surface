import type { IntegrationSettings } from "@/types/surface";
import {
  CONTEXT_CAPSULE_PERMISSION_CONTEXT_VERSION,
  type ContextCapsulePermissionContextV1,
  type ContextCapsulePermissionSourceV1,
} from "./persistence-contracts";
import { ContextCapsulePersistenceValidationError } from "./persistence-validation";

export const CONTEXT_CAPSULE_PERMISSION_MAX_TRUSTED_ROOTS = 32;
export const CONTEXT_CAPSULE_PERMISSION_MAX_PATH_BYTES = 4_096;
export const CONTEXT_CAPSULE_PERMISSION_MAX_SOURCES = 16;

const SOURCE_IDS = new Set<string>([
  "local-files",
  "apple-calendar",
  "apple-reminders",
  "apple-notes",
  "apple-mail",
  "email-account",
  "github",
  "slack",
  "chatgpt-history",
]);
const ACCESS_MODES = new Set<string>(["disabled", "read", "approval"]);
const SOURCE_STATUSES = new Set<string>([
  "ready",
  "needs-permission",
  "needs-auth",
  "needs-oauth-config",
  "needs-path",
  "planned",
]);
const textEncoder = new TextEncoder();

export function createContextCapsulePermissionContextV1(
  settings: IntegrationSettings,
): ContextCapsulePermissionContextV1 {
  const sourcesById = new Map<string, ContextCapsulePermissionSourceV1>();
  for (const source of settings.contextSources) {
    sourcesById.set(source.id, {
      id: source.id,
      accessMode: source.accessMode,
      status: source.status,
    });
  }
  const permissionContext: ContextCapsulePermissionContextV1 = {
    version: CONTEXT_CAPSULE_PERMISSION_CONTEXT_VERSION,
    appleBridgeEnabled: settings.appleScriptEnabled,
    trustedFileRoots: [...new Set(settings.trustedFileRoots)]
      .filter((root) => root.length > 0)
      .sort(compareText),
    personalFileIndexPath: settings.personalFileIndexPath,
    contextSources: [...sourcesById.values()].sort((left, right) => (
      compareText(left.id, right.id)
    )),
  };
  return parseContextCapsulePermissionContextV1(permissionContext);
}

export function parseContextCapsulePermissionContextV1(
  value: unknown,
): ContextCapsulePermissionContextV1 {
  const record = exactRecord(value, "permissionContext", [
    "version",
    "appleBridgeEnabled",
    "trustedFileRoots",
    "personalFileIndexPath",
    "contextSources",
  ]);
  if (record.version !== CONTEXT_CAPSULE_PERMISSION_CONTEXT_VERSION) {
    invalid("permissionContext.version", "must be the supported V1 literal");
  }
  if (typeof record.appleBridgeEnabled !== "boolean") {
    invalid("permissionContext.appleBridgeEnabled", "must be a boolean");
  }
  if (!Array.isArray(record.trustedFileRoots)) {
    invalid("permissionContext.trustedFileRoots", "must be an array");
  }
  if (record.trustedFileRoots.length > CONTEXT_CAPSULE_PERMISSION_MAX_TRUSTED_ROOTS) {
    invalid(
      "permissionContext.trustedFileRoots",
      `must contain at most ${CONTEXT_CAPSULE_PERMISSION_MAX_TRUSTED_ROOTS} items`,
    );
  }
  const trustedFileRoots = record.trustedFileRoots.map((root, index) => (
    requirePath(root, `permissionContext.trustedFileRoots[${index}]`, false)
  ));
  requireSortedUnique(trustedFileRoots, "permissionContext.trustedFileRoots");
  const personalFileIndexPath = requirePath(
    record.personalFileIndexPath,
    "permissionContext.personalFileIndexPath",
    true,
  );
  if (!Array.isArray(record.contextSources)) {
    invalid("permissionContext.contextSources", "must be an array");
  }
  if (record.contextSources.length > CONTEXT_CAPSULE_PERMISSION_MAX_SOURCES) {
    invalid(
      "permissionContext.contextSources",
      `must contain at most ${CONTEXT_CAPSULE_PERMISSION_MAX_SOURCES} items`,
    );
  }
  const contextSources = record.contextSources.map((source, index) => (
    parsePermissionSource(source, `permissionContext.contextSources[${index}]`)
  ));
  requireSortedUnique(
    contextSources.map((source) => source.id),
    "permissionContext.contextSources",
  );

  return {
    version: CONTEXT_CAPSULE_PERMISSION_CONTEXT_VERSION,
    appleBridgeEnabled: record.appleBridgeEnabled,
    trustedFileRoots,
    personalFileIndexPath,
    contextSources,
  };
}

export function areContextCapsulePermissionContextsEqual(
  left: ContextCapsulePermissionContextV1,
  right: ContextCapsulePermissionContextV1,
): boolean {
  return JSON.stringify(parseContextCapsulePermissionContextV1(left))
    === JSON.stringify(parseContextCapsulePermissionContextV1(right));
}

function parsePermissionSource(
  value: unknown,
  path: string,
): ContextCapsulePermissionSourceV1 {
  const record = exactRecord(value, path, ["id", "accessMode", "status"]);
  if (typeof record.id !== "string" || !SOURCE_IDS.has(record.id)) {
    invalid(`${path}.id`, "must use the closed context-source vocabulary");
  }
  if (typeof record.accessMode !== "string" || !ACCESS_MODES.has(record.accessMode)) {
    invalid(`${path}.accessMode`, "must use the closed access-mode vocabulary");
  }
  if (typeof record.status !== "string" || !SOURCE_STATUSES.has(record.status)) {
    invalid(`${path}.status`, "must use the closed source-status vocabulary");
  }
  return {
    id: record.id as ContextCapsulePermissionSourceV1["id"],
    accessMode: record.accessMode as ContextCapsulePermissionSourceV1["accessMode"],
    status: record.status as ContextCapsulePermissionSourceV1["status"],
  };
}

function requirePath(value: unknown, path: string, allowEmpty: boolean): string {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    invalid(path, allowEmpty ? "must be a string" : "must be a non-empty string");
  }
  if (value.length > 0 && value.trim() !== value) {
    invalid(path, "must be unpadded");
  }
  if (textEncoder.encode(value).byteLength > CONTEXT_CAPSULE_PERMISSION_MAX_PATH_BYTES) {
    invalid(path, `must be at most ${CONTEXT_CAPSULE_PERMISSION_MAX_PATH_BYTES} UTF-8 bytes`);
  }
  if (/\u0000/.test(value)) invalid(path, "must not contain NUL");
  return value;
}

function requireSortedUnique(values: readonly string[], path: string): void {
  for (let index = 1; index < values.length; index += 1) {
    if (compareText(values[index - 1]!, values[index]!) >= 0) {
      invalid(path, "must be sorted and unique");
    }
  }
}

function exactRecord(
  value: unknown,
  path: string,
  keys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    invalid(path, "must be an object");
  }
  const record = value as Record<string, unknown>;
  const actualKeys = Object.keys(record).sort(compareText);
  const expectedKeys = [...keys].sort(compareText);
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    invalid(path, "contains missing or unsupported fields");
  }
  return record;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function invalid(path: string, rule: string): never {
  throw new ContextCapsulePersistenceValidationError(path, rule);
}
