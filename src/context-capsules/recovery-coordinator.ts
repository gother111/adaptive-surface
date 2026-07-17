import {
  CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS,
  type ContextCapsulePersistenceClient,
  type ContextCapsulePersistenceErrorKindV1,
  type ContextCapsulePersistenceErrorV1,
  type ContextCapsulePermissionContextV1,
  type DurableContextCapsuleHeaderV1,
} from "./persistence-contracts";
import {
  ContextCapsulePersistenceValidationError,
  parseClearContextCapsulesResultV1,
  parseDeleteContextCapsuleResultV1,
  parseListContextCapsuleHeadersResultV1,
  parseLoadContextCapsuleResultV1,
  parsePersistableContextCapsuleV1,
} from "./persistence-validation";
import {
  areContextCapsulePermissionContextsEqual,
  parseContextCapsulePermissionContextV1,
} from "./permission-context";
import type { ContextCapsuleV1 } from "./types";

export const CONTEXT_CAPSULE_RECOVERY_STATE_VERSION = 1 as const;

export type ContextCapsuleRecoveryPhaseV1 =
  | "disabled"
  | "idle"
  | "listing"
  | "empty"
  | "available"
  | "loading"
  | "reconstructing"
  | "reconstructed"
  | "deleting"
  | "clearing"
  | "error";

export type ContextCapsuleRecoveryOperationV1 =
  | "list"
  | "load"
  | "reconstruct"
  | "delete"
  | "clear";

/**
 * Closed presentation-safe error metadata. No transport, source, crypto, or
 * reconstruction diagnostics are retained by the coordinator.
 */
export interface ContextCapsuleRecoveryErrorV1 extends ContextCapsulePersistenceErrorV1 {
  operation: ContextCapsuleRecoveryOperationV1;
}

/**
 * Header-only availability state. Decrypted capsules and reconstructed domain
 * results never enter this state object.
 */
export interface ContextCapsuleRecoveryStateV1 {
  version: typeof CONTEXT_CAPSULE_RECOVERY_STATE_VERSION;
  enabled: boolean;
  phase: ContextCapsuleRecoveryPhaseV1;
  headers: readonly Readonly<DurableContextCapsuleHeaderV1>[];
  selectedCapsuleId: string | null;
  activeRequestId: number | null;
  error: Readonly<ContextCapsuleRecoveryErrorV1> | null;
}

export type ContextCapsuleSemanticReconstructionResultV1 =
  | { ok: true }
  | { ok: false; error: ContextCapsulePersistenceErrorV1 };

/**
 * Control-only request metadata lets caller-owned reconstruction suppress its
 * own stale commits. The capsule remains the only semantic data payload.
 */
export interface ContextCapsuleSemanticReconstructionControlV1 {
  requestId: number;
  signal: AbortSignal;
  isCurrent(): boolean;
}

export type ContextCapsuleSemanticReconstructionCallbackV1 = (
  capsule: ContextCapsuleV1,
  control: Readonly<ContextCapsuleSemanticReconstructionControlV1>,
) => ContextCapsuleSemanticReconstructionResultV1
  | Promise<ContextCapsuleSemanticReconstructionResultV1>;

export type ContextCapsulePermissionContextProviderV1 = () =>
  ContextCapsulePermissionContextV1;

export interface ContextCapsuleRecoveryCoordinatorV1 {
  getState(): Readonly<ContextCapsuleRecoveryStateV1>;
  subscribe(
    listener: (state: Readonly<ContextCapsuleRecoveryStateV1>) => void,
  ): () => void;
  /** Enables the dormant coordinator without listing or decrypting anything. */
  enable(): boolean;
  /** Lists privacy-minimized headers only. */
  refreshAvailability(): Promise<boolean>;
  /** Loads exactly one known header and reconstructs only after validation. */
  selectCapsule(capsuleId: string): Promise<boolean>;
  deleteCapsule(capsuleId: string): Promise<boolean>;
  clearCapsules(): Promise<boolean>;
  disable(): void;
  dispose(): void;
}

interface RequestToken {
  epoch: number;
  requestId: number;
  controller: AbortController;
}

const ERROR_KINDS = new Set<string>(CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS);

const DISABLED_STATE: ContextCapsuleRecoveryStateV1 = {
  version: CONTEXT_CAPSULE_RECOVERY_STATE_VERSION,
  enabled: false,
  phase: "disabled",
  headers: [],
  selectedCapsuleId: null,
  activeRequestId: null,
  error: null,
};

/**
 * Creates a dormant frontend coordinator around explicit caller-owned
 * persistence and reconstruction boundaries. Construction, enablement, and
 * subscription perform no I/O.
 */
export function createContextCapsuleRecoveryCoordinator(
  client: ContextCapsulePersistenceClient,
  reconstruct: ContextCapsuleSemanticReconstructionCallbackV1,
  readPermissionContext: ContextCapsulePermissionContextProviderV1,
): ContextCapsuleRecoveryCoordinatorV1 {
  assertClient(client);
  if (typeof reconstruct !== "function") {
    throw new TypeError("A semantic Context Capsule reconstruction callback is required.");
  }
  if (typeof readPermissionContext !== "function") {
    throw new TypeError("A Context Capsule permission-context provider is required.");
  }

  let state = freezeState(DISABLED_STATE);
  let disposed = false;
  let epoch = 0;
  let requestSequence = 0;
  let currentController: AbortController | null = null;
  const listeners = new Set<(
    nextState: Readonly<ContextCapsuleRecoveryStateV1>,
  ) => void>();

  function publish(nextState: ContextCapsuleRecoveryStateV1): void {
    state = freezeState(nextState);
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        // A presentation subscriber cannot alter recovery state or expose its
        // diagnostic through this privacy-minimized boundary.
      }
    }
  }

  function invalidatePending(): void {
    epoch += 1;
    currentController?.abort();
    currentController = null;
  }

  function begin(
    phase: ContextCapsuleRecoveryPhaseV1,
    selectedCapsuleId: string | null,
  ): RequestToken | null {
    if (disposed || !state.enabled) return null;
    invalidatePending();
    requestSequence = requestSequence >= Number.MAX_SAFE_INTEGER
      ? 1
      : requestSequence + 1;
    const controller = new AbortController();
    currentController = controller;
    const token: RequestToken = { epoch, requestId: requestSequence, controller };
    publish({
      ...state,
      phase,
      selectedCapsuleId,
      activeRequestId: token.requestId,
      error: null,
    });
    return token;
  }

  function isCurrent(token: RequestToken): boolean {
    return !disposed
      && state.enabled
      && epoch === token.epoch
      && currentController === token.controller
      && state.activeRequestId === token.requestId;
  }

  function finish(
    token: RequestToken,
    nextState: Omit<ContextCapsuleRecoveryStateV1, "activeRequestId">,
  ): boolean {
    if (!isCurrent(token)) return false;
    currentController = null;
    publish({ ...nextState, activeRequestId: null });
    return true;
  }

  function fail(
    token: RequestToken,
    operation: ContextCapsuleRecoveryOperationV1,
    error: ContextCapsulePersistenceErrorV1,
  ): boolean {
    return finish(token, {
      ...state,
      phase: "error",
      error: {
        operation,
        kind: error.kind,
        retryable: error.retryable,
      },
    });
  }

  function failThrown(
    token: RequestToken,
    operation: ContextCapsuleRecoveryOperationV1,
    thrown: unknown,
  ): boolean {
    return fail(token, operation, thrown instanceof ContextCapsulePersistenceValidationError
      ? { kind: "corrupt", retryable: false }
      : { kind: "unavailable", retryable: true });
  }

  function finishWithHeaders(
    token: RequestToken,
    headers: readonly DurableContextCapsuleHeaderV1[],
  ): boolean {
    const orderedHeaders = [...headers].sort((left, right) => (
      right.capturedAtMs - left.capturedAtMs
      || compareIdentifiers(left.capsuleId, right.capsuleId)
    ));
    return finish(token, {
      ...state,
      phase: orderedHeaders.length > 0 ? "available" : "empty",
      headers: orderedHeaders,
      selectedCapsuleId: null,
      error: null,
    });
  }

  const coordinator: ContextCapsuleRecoveryCoordinatorV1 = {
    getState() {
      return state;
    },

    subscribe(listener) {
      if (disposed || typeof listener !== "function") return () => undefined;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    enable() {
      if (disposed) return false;
      if (state.enabled) return true;
      invalidatePending();
      publish({
        ...DISABLED_STATE,
        enabled: true,
        phase: "idle",
      });
      return true;
    },

    async refreshAvailability() {
      const token = begin("listing", null);
      if (token === null) return false;
      try {
        const result = parseListContextCapsuleHeadersResultV1(
          await client.listCapsuleHeaders(),
        );
        if (!isCurrent(token)) return false;
        if (!result.ok) {
          fail(token, "list", result.error);
          return false;
        }
        return finishWithHeaders(token, result.value.headers);
      } catch (error) {
        if (!isCurrent(token)) return false;
        failThrown(token, "list", error);
        return false;
      }
    },

    async selectCapsule(capsuleId) {
      if (!state.enabled || disposed) return false;
      if (!state.headers.some((header) => header.capsuleId === capsuleId)) return false;
      const token = begin("loading", capsuleId);
      if (token === null) return false;

      let capsule: ContextCapsuleV1;
      let permissionContext: ContextCapsulePermissionContextV1;
      try {
        permissionContext = parseContextCapsulePermissionContextV1(readPermissionContext());
        const result = parseLoadContextCapsuleResultV1(
          await client.loadCapsule(capsuleId, permissionContext),
        );
        if (!isCurrent(token)) return false;
        if (!result.ok) {
          fail(token, "load", result.error);
          return false;
        }
        capsule = parsePersistableContextCapsuleV1(result.value.capsule);
        if (capsule.id !== capsuleId) {
          fail(token, "load", { kind: "corrupt", retryable: false });
          return false;
        }
        const currentPermissionContext = parseContextCapsulePermissionContextV1(
          readPermissionContext(),
        );
        if (!areContextCapsulePermissionContextsEqual(
          currentPermissionContext,
          permissionContext,
        )) {
          fail(token, "load", { kind: "source_access_changed", retryable: false });
          return false;
        }
      } catch (error) {
        if (!isCurrent(token)) return false;
        failThrown(token, "load", error);
        return false;
      }

      if (!isCurrent(token)) return false;
      publish({ ...state, phase: "reconstructing" });

      let reconstruction: ContextCapsuleSemanticReconstructionResultV1;
      try {
        const control = Object.freeze<ContextCapsuleSemanticReconstructionControlV1>({
          requestId: token.requestId,
          signal: token.controller.signal,
          isCurrent: () => isCurrent(token),
        });
        const candidate = await reconstruct(capsule, control);
        const parsed = parseReconstructionResult(candidate);
        if (parsed === null) {
          if (!isCurrent(token)) return false;
          fail(token, "reconstruct", { kind: "corrupt", retryable: false });
          return false;
        }
        reconstruction = parsed;
      } catch (error) {
        if (!isCurrent(token)) return false;
        failThrown(token, "reconstruct", error);
        return false;
      }

      if (!isCurrent(token)) return false;
      if (!reconstruction.ok) {
        fail(token, "reconstruct", reconstruction.error);
        return false;
      }
      return finish(token, {
        ...state,
        phase: "reconstructed",
        selectedCapsuleId: capsuleId,
        error: null,
      });
    },

    async deleteCapsule(capsuleId) {
      if (!state.enabled || disposed) return false;
      if (!state.headers.some((header) => header.capsuleId === capsuleId)) return false;
      const token = begin("deleting", capsuleId);
      if (token === null) return false;
      try {
        const result = parseDeleteContextCapsuleResultV1(
          await client.deleteCapsule(capsuleId),
        );
        if (!isCurrent(token)) return false;
        if (!result.ok) {
          fail(token, "delete", result.error);
          return false;
        }
        // `deleted: false` means the listed header was already stale. In both
        // success cases the local header is no longer an available record.
        return finishWithHeaders(
          token,
          state.headers.filter((header) => header.capsuleId !== capsuleId),
        );
      } catch (error) {
        if (!isCurrent(token)) return false;
        failThrown(token, "delete", error);
        return false;
      }
    },

    async clearCapsules() {
      const token = begin("clearing", null);
      if (token === null) return false;
      try {
        const result = parseClearContextCapsulesResultV1(
          await client.clearCapsules(),
        );
        if (!isCurrent(token)) return false;
        if (!result.ok) {
          fail(token, "clear", result.error);
          return false;
        }
        return finishWithHeaders(token, []);
      } catch (error) {
        if (!isCurrent(token)) return false;
        failThrown(token, "clear", error);
        return false;
      }
    },

    disable() {
      if (disposed) return;
      invalidatePending();
      publish(DISABLED_STATE);
    },

    dispose() {
      if (disposed) return;
      invalidatePending();
      disposed = true;
      publish(DISABLED_STATE);
      listeners.clear();
    },
  };

  return coordinator;
}

function parseReconstructionResult(
  value: unknown,
): ContextCapsuleSemanticReconstructionResultV1 | null {
  if (!isRecord(value) || typeof value.ok !== "boolean") return null;
  const keys = Object.keys(value);
  if (value.ok) {
    return keys.length === 1 && keys[0] === "ok" ? { ok: true } : null;
  }
  if (keys.length !== 2 || !keys.includes("ok") || !keys.includes("error")) return null;
  if (!isRecord(value.error)) return null;
  const errorKeys = Object.keys(value.error);
  if (
    errorKeys.length !== 2
    || !errorKeys.includes("kind")
    || !errorKeys.includes("retryable")
    || typeof value.error.kind !== "string"
    || !ERROR_KINDS.has(value.error.kind)
    || typeof value.error.retryable !== "boolean"
  ) {
    return null;
  }
  return {
    ok: false,
    error: {
      kind: value.error.kind as ContextCapsulePersistenceErrorKindV1,
      retryable: value.error.retryable,
    },
  };
}

function freezeState(
  candidate: ContextCapsuleRecoveryStateV1,
): Readonly<ContextCapsuleRecoveryStateV1> {
  const headers = candidate.headers.map((header) => Object.freeze({ ...header }));
  const error = candidate.error === null ? null : Object.freeze({ ...candidate.error });
  return Object.freeze({
    ...candidate,
    headers: Object.freeze(headers),
    error,
  });
}

function assertClient(client: ContextCapsulePersistenceClient): void {
  if (
    !client
    || typeof client.listCapsuleHeaders !== "function"
    || typeof client.loadCapsule !== "function"
    || typeof client.deleteCapsule !== "function"
    || typeof client.clearCapsules !== "function"
  ) {
    throw new TypeError("An explicit Context Capsule persistence client is required.");
  }
}

function compareIdentifiers(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
