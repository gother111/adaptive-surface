import type { ContextCapsuleV1 } from "./types";
import type {
  ContextAccessMode,
  ContextSourceId,
  ContextSourceStatus,
} from "@/types/surface";

export const CONTEXT_CAPSULE_PERSISTENCE_VERSION = 1 as const;
export const CONTEXT_CAPSULE_PERMISSION_CONTEXT_VERSION = 1 as const;

export const CONTEXT_CAPSULE_PERSISTENCE_COMMANDS = {
  save: "save_context_capsule",
  listHeaders: "list_context_capsule_headers",
  load: "load_context_capsule",
  delete: "delete_context_capsule",
  clear: "clear_context_capsules",
} as const;

export type ContextCapsulePersistenceCommand =
  (typeof CONTEXT_CAPSULE_PERSISTENCE_COMMANDS)[keyof typeof CONTEXT_CAPSULE_PERSISTENCE_COMMANDS];

export const CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS = [
  "expired",
  "source_access_changed",
  "key_unavailable",
  "corrupt",
  "unsupported_version",
  "unavailable",
] as const;

export type ContextCapsulePersistenceErrorKindV1 =
  (typeof CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS)[number];

/**
 * Safe frontend error metadata. Native diagnostics, encrypted bytes, key
 * material, and source-derived labels are deliberately absent.
 */
export interface ContextCapsulePersistenceErrorV1 {
  kind: ContextCapsulePersistenceErrorKindV1;
  retryable: boolean;
}

export type ContextCapsulePersistenceResultV1<Value> =
  | {
      persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
      ok: true;
      value: Value;
    }
  | {
      persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
      ok: false;
      error: ContextCapsulePersistenceErrorV1;
    };

/**
 * The only capsule metadata returned by list. It cannot expose the goal,
 * sources, assumptions, next action, permission fingerprint, or encrypted
 * storage representation.
 */
export interface DurableContextCapsuleHeaderV1 {
  persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
  capsuleVersion: ContextCapsuleV1["version"];
  capsuleId: string;
  capturedAtMs: number;
  expiresAtMs: number;
}

export interface ContextCapsulePermissionSourceV1 {
  id: ContextSourceId;
  accessMode: ContextAccessMode;
  status: ContextSourceStatus;
}

/**
 * Transient renderer facts used by native code to derive a keyed permission
 * fingerprint. This value is never a durable header and deliberately excludes
 * source labels, details, user values, URLs, tokens, and capability output.
 */
export interface ContextCapsulePermissionContextV1 {
  version: typeof CONTEXT_CAPSULE_PERMISSION_CONTEXT_VERSION;
  appleBridgeEnabled: boolean;
  trustedFileRoots: string[];
  personalFileIndexPath: string;
  contextSources: ContextCapsulePermissionSourceV1[];
}

export interface SaveContextCapsuleInputV1 {
  persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
  capsule: ContextCapsuleV1;
  permissionContext: ContextCapsulePermissionContextV1;
}

export interface ListContextCapsuleHeadersInputV1 {
  persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
}

export interface LoadContextCapsuleInputV1 {
  persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
  capsuleId: string;
  permissionContext: ContextCapsulePermissionContextV1;
}

export interface DeleteContextCapsuleInputV1 {
  persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
  capsuleId: string;
}

export interface ClearContextCapsulesInputV1 {
  persistenceVersion: typeof CONTEXT_CAPSULE_PERSISTENCE_VERSION;
}

export interface SaveContextCapsuleValueV1 {
  header: DurableContextCapsuleHeaderV1;
}

export interface ListContextCapsuleHeadersValueV1 {
  headers: DurableContextCapsuleHeaderV1[];
}

export interface LoadContextCapsuleValueV1 {
  capsule: ContextCapsuleV1;
}

export interface DeleteContextCapsuleValueV1 {
  deleted: boolean;
}

export interface ClearContextCapsulesValueV1 {
  deletedCount: number;
}

/**
 * Narrow injected boundary. This package supplies no default Tauri transport,
 * performs no persistence by itself, and is not wired into the app or store.
 */
export interface ContextCapsulePersistenceTransport {
  invoke(command: ContextCapsulePersistenceCommand, input: unknown): Promise<unknown>;
}

export interface ContextCapsulePersistenceClient {
  saveCapsule(
    capsule: ContextCapsuleV1,
    permissionContext: ContextCapsulePermissionContextV1,
  ): Promise<ContextCapsulePersistenceResultV1<SaveContextCapsuleValueV1>>;
  listCapsuleHeaders(): Promise<
    ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1>
  >;
  loadCapsule(
    capsuleId: string,
    permissionContext: ContextCapsulePermissionContextV1,
  ): Promise<ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>>;
  deleteCapsule(
    capsuleId: string,
  ): Promise<ContextCapsulePersistenceResultV1<DeleteContextCapsuleValueV1>>;
  clearCapsules(): Promise<
    ContextCapsulePersistenceResultV1<ClearContextCapsulesValueV1>
  >;
}
