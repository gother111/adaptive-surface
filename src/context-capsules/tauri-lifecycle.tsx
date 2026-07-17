import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isTauriRuntime } from "@/lib/tauri";
import {
  getAppleAppBridgeGateStatus,
  isAppleAppBridgeGateSynchronized,
  subscribeAppleAppBridgeGateStatus,
} from "@/lib/context-api";
import { isProjectCatchUpJudgeMode } from "@/project-catchup/judge-workspace";
import { useSurfaceStore } from "@/stores/useSurfaceStore";
import {
  type ContextCapsulePersistenceClient,
  type ContextCapsulePersistenceCommand,
  type ContextCapsulePersistenceTransport,
} from "./persistence-contracts";
import { createContextCapsulePersistenceClient } from "./persistence-client";
import {
  areContextCapsulePermissionContextsEqual,
  createContextCapsulePermissionContextV1,
  parseContextCapsulePermissionContextV1,
} from "./permission-context";
import {
  createContextCapsuleRecoveryCoordinator,
  type ContextCapsuleRecoveryStateV1,
} from "./recovery-coordinator";
import type { ContextCapsuleV1 } from "./types";
import type { ContextCapsulePermissionContextV1 } from "./persistence-contracts";

export const CONTEXT_CAPSULE_CHECKPOINT_DEBOUNCE_MS = 600;
const CONTEXT_CAPSULE_TRACKED_ID_LIMIT = 16;

export type ContextCapsuleDurableSavePhaseV1 =
  | "disabled"
  | "idle"
  | "saving"
  | "saved"
  | "error";

export interface ContextCapsulePersistenceLifecycleStateV1 {
  enabled: boolean;
  savePhase: ContextCapsuleDurableSavePhaseV1;
  recovery: Readonly<ContextCapsuleRecoveryStateV1>;
}

export interface ContextCapsulePersistenceStoreAdapterV1 {
  readCapturedCapsules(): readonly ContextCapsuleV1[];
  createActiveCheckpoint(): ContextCapsuleV1 | null;
  readPermissionContext(): ContextCapsulePermissionContextV1;
  subscribe(listener: () => void): () => void;
  reconstructDurableCapsule(capsule: ContextCapsuleV1): boolean;
  reconcileDeletedCapsule(capsuleId: string): void;
  reconcileClearedCapsules(): void;
}

export interface ContextCapsulePersistenceLifecycleV1 {
  getState(): Readonly<ContextCapsulePersistenceLifecycleStateV1>;
  subscribe(
    listener: (state: Readonly<ContextCapsulePersistenceLifecycleStateV1>) => void,
  ): () => void;
  start(): void;
  refreshAvailability(): Promise<boolean>;
  selectCapsule(capsuleId: string): Promise<boolean>;
  deleteCapsule(capsuleId: string): Promise<boolean>;
  clearCapsules(): Promise<boolean>;
  dispose(): void;
}

interface CreateLifecycleOptions {
  enabled: boolean;
  client?: ContextCapsulePersistenceClient;
  store: ContextCapsulePersistenceStoreAdapterV1;
  checkpointDebounceMs?: number;
}

type TauriInvokeLike = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

const DISABLED_RECOVERY_STATE: Readonly<ContextCapsuleRecoveryStateV1> = Object.freeze({
  version: 1,
  enabled: false,
  phase: "disabled",
  headers: Object.freeze([]),
  selectedCapsuleId: null,
  activeRequestId: null,
  error: null,
});

const DISABLED_LIFECYCLE_STATE: Readonly<ContextCapsulePersistenceLifecycleStateV1> =
  Object.freeze({
    enabled: false,
    savePhase: "disabled",
    recovery: DISABLED_RECOVERY_STATE,
  });

/**
 * The only production Tauri adapter for Context Capsule persistence. Importing
 * or constructing it performs no I/O; each call forwards one typed `input`
 * object to the matching native command.
 */
export function createTauriContextCapsulePersistenceTransport(
  invoke: TauriInvokeLike,
): ContextCapsulePersistenceTransport {
  return {
    invoke(command: ContextCapsulePersistenceCommand, input: unknown) {
      return invoke(command, { input });
    },
  };
}

export function shouldEnableContextCapsulePersistenceLifecycle(input: {
  tauriRuntime: boolean;
  judgeMode: boolean;
}): boolean {
  return input.tauriRuntime && !input.judgeMode;
}

/**
 * Pure lifecycle controller. Disabled construction and `start()` are inert,
 * which keeps browser and judge surfaces free of persistence I/O.
 */
export function createContextCapsulePersistenceLifecycle(
  options: CreateLifecycleOptions,
): ContextCapsulePersistenceLifecycleV1 {
  const enabled = options.enabled && options.client !== undefined;
  const client = enabled ? options.client! : null;
  const coordinator = client === null
    ? null
    : createContextCapsuleRecoveryCoordinator(client, (capsule, control) => {
        if (!control.isCurrent()) {
          return { ok: false, error: { kind: "unavailable", retryable: true } };
        }
        return options.store.reconstructDurableCapsule(capsule)
          ? { ok: true }
          : { ok: false, error: { kind: "corrupt", retryable: false } };
      }, () => options.store.readPermissionContext());
  const listeners = new Set<(
    state: Readonly<ContextCapsulePersistenceLifecycleStateV1>,
  ) => void>();
  const attemptedVersions = new Map<string, number>();
  const savedVersions = new Map<string, number>();
  const latestObservedVersions = new Map<string, number>();
  const tombstonedVersions = new Map<string, number>();
  const deletesInProgress = new Set<string>();
  const capturedPermissionContexts = new Map<
    string,
    { capturedAt: number; permissionContext: ContextCapsulePermissionContextV1 }
  >();
  const debounceMs = normalizeDebounce(options.checkpointDebounceMs);
  let state = enabled
    ? freezeLifecycleState({
        enabled: true,
        savePhase: "idle",
        recovery: coordinator!.getState(),
      })
    : DISABLED_LIFECYCLE_STATE;
  let started = false;
  let disposed = false;
  let unsubscribeRecovery: (() => void) | null = null;
  let unsubscribeStore: (() => void) | null = null;
  let checkpointTimer: ReturnType<typeof setTimeout> | null = null;
  let checkpointTimerCapsuleId: string | null = null;
  let checkpointFingerprint: string | null = null;
  let operationQueue: Promise<void> = Promise.resolve();
  let needsHeaderRefresh = false;
  let currentPermissionContext: ContextCapsulePermissionContextV1 | null = null;
  let destructiveEpoch = 0;
  let permissionEpoch = 0;
  let permissionContextSuspended = false;
  let clearInProgress = false;

  function publish(nextState: ContextCapsulePersistenceLifecycleStateV1): void {
    if (disposed) return;
    state = freezeLifecycleState(nextState);
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        // Presentation subscribers cannot alter persistence or expose native diagnostics.
      }
    }
  }

  function publishSavePhase(savePhase: ContextCapsuleDurableSavePhaseV1): void {
    publish({ ...state, savePhase });
  }

  function isKnownDurableVersion(capsule: ContextCapsuleV1): boolean {
    if (savedVersions.get(capsule.id) === capsule.capturedAt) return true;
    return state.recovery.headers.some((header) => (
      header.capsuleId === capsule.id && header.capturedAtMs === capsule.capturedAt
    ));
  }

  function isTombstoned(capsule: ContextCapsuleV1): boolean {
    return (tombstonedVersions.get(capsule.id) ?? -1) >= capsule.capturedAt;
  }

  function appendOperation<Value>(operation: () => Promise<Value>): Promise<Value> {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  function refreshHeadersAfterSaveWhenSafe(): void {
    if (!needsHeaderRefresh || coordinator === null || disposed || !started) return;
    if (state.recovery.activeRequestId !== null) return;
    if (!["idle", "empty", "available", "error"].includes(state.recovery.phase)) return;
    needsHeaderRefresh = false;
    void coordinator.refreshAvailability();
  }

  function enqueueSave(
    capsule: ContextCapsuleV1,
    permissionContext: ContextCapsulePermissionContextV1,
    checkpoint = false,
  ): void {
    if (client === null || disposed) return;
    recordLatestVersion(latestObservedVersions, capsule.id, capsule.capturedAt);
    if (clearInProgress || deletesInProgress.has(capsule.id) || isTombstoned(capsule)) {
      return;
    }
    if (
      attemptedVersions.get(capsule.id) === capsule.capturedAt
      || isKnownDurableVersion(capsule)
    ) return;
    recordLatestVersion(attemptedVersions, capsule.id, capsule.capturedAt);
    const saveEpoch = destructiveEpoch;
    const savePermissionEpoch = permissionEpoch;
    void appendOperation(async () => {
      if (disposed) return;
      if (
        savePermissionEpoch !== permissionEpoch
        || !isCurrentPermissionContext(permissionContext)
        || clearInProgress
        || deletesInProgress.has(capsule.id)
        || isTombstoned(capsule)
      ) {
        deleteVersionIfCurrent(attemptedVersions, capsule.id, capsule.capturedAt);
        return;
      }
      if (saveEpoch === destructiveEpoch) publishSavePhase("saving");
      try {
        const result = await client.saveCapsule(capsule, permissionContext);
        if (disposed) return;
        const staleAfterDestructiveRequest = saveEpoch !== destructiveEpoch;
        const staleAfterPermissionChange = savePermissionEpoch !== permissionEpoch
          || !isCurrentPermissionContext(permissionContext);
        if (result.ok) {
          deleteVersionIfCurrent(attemptedVersions, capsule.id, capsule.capturedAt);
          recordLatestVersion(savedVersions, capsule.id, capsule.capturedAt);
          if (staleAfterDestructiveRequest || staleAfterPermissionChange) {
            needsHeaderRefresh = true;
            return;
          }
          needsHeaderRefresh = true;
          publishSavePhase("saved");
          refreshHeadersAfterSaveWhenSafe();
        } else {
          deleteVersionIfCurrent(attemptedVersions, capsule.id, capsule.capturedAt);
          if (staleAfterDestructiveRequest || staleAfterPermissionChange) return;
          if (
            checkpoint
            && checkpointFingerprint === semanticCheckpointFingerprint(capsule, permissionContext)
          ) {
            checkpointFingerprint = null;
          }
          publishSavePhase("error");
        }
      } catch {
        deleteVersionIfCurrent(attemptedVersions, capsule.id, capsule.capturedAt);
        if (
          saveEpoch !== destructiveEpoch
          || savePermissionEpoch !== permissionEpoch
          || !isCurrentPermissionContext(permissionContext)
        ) return;
        if (
          checkpoint
          && checkpointFingerprint === semanticCheckpointFingerprint(capsule, permissionContext)
        ) {
          checkpointFingerprint = null;
        }
        if (!disposed) publishSavePhase("error");
      }
    });
  }

  function scanCapturedCapsules(permissionContext: ContextCapsulePermissionContextV1): void {
    if (disposed || client === null) return;
    let capsules: readonly ContextCapsuleV1[];
    try {
      capsules = options.store.readCapturedCapsules();
    } catch {
      publishSavePhase("error");
      return;
    }
    for (const capsule of capsules) {
      const existing = capturedPermissionContexts.get(capsule.id);
      const capturedPermissionContext = existing?.capturedAt === capsule.capturedAt
        ? existing.permissionContext
        : parseContextCapsulePermissionContextV1(permissionContext);
      if (existing?.capturedAt !== capsule.capturedAt) {
        recordCapturedPermissionContext(
          capturedPermissionContexts,
          capsule.id,
          capsule.capturedAt,
          capturedPermissionContext,
        );
      }
      enqueueSave(capsule, capturedPermissionContext);
    }
  }

  function scheduleActiveCheckpoint(
    permissionContext: ContextCapsulePermissionContextV1,
  ): void {
    if (disposed || client === null) return;
    if (clearInProgress) {
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      return;
    }
    let capsule: ContextCapsuleV1 | null;
    try {
      capsule = options.store.createActiveCheckpoint();
    } catch {
      publishSavePhase("error");
      return;
    }

    if (capsule === null) {
      checkpointFingerprint = null;
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      return;
    }

    const fingerprint = semanticCheckpointFingerprint(capsule, permissionContext);
    recordLatestVersion(latestObservedVersions, capsule.id, capsule.capturedAt);
    if (deletesInProgress.has(capsule.id) || isTombstoned(capsule)) {
      checkpointFingerprint = fingerprint;
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      return;
    }
    if (fingerprint === checkpointFingerprint) return;
    checkpointFingerprint = fingerprint;
    if (checkpointTimer !== null) clearTimeout(checkpointTimer);
    checkpointTimerCapsuleId = capsule.id;
    checkpointTimer = setTimeout(() => {
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      enqueueSave(capsule!, permissionContext, true);
    }, debounceMs);
  }

  function scanStore(): void {
    let permissionContext: ContextCapsulePermissionContextV1;
    try {
      permissionContext = parseContextCapsulePermissionContextV1(
        options.store.readPermissionContext(),
      );
    } catch {
      permissionContextSuspended = true;
      permissionEpoch += 1;
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      checkpointFingerprint = null;
      if (
        coordinator !== null
        && ["loading", "reconstructing"].includes(state.recovery.phase)
      ) {
        void coordinator.refreshAvailability();
      }
      publishSavePhase("error");
      return;
    }
    if (permissionContextSuspended) {
      permissionContextSuspended = false;
      if (state.savePhase === "error") publishSavePhase("idle");
    }
    const permissionContextChanged = currentPermissionContext !== null
      && !areContextCapsulePermissionContextsEqual(
        currentPermissionContext,
        permissionContext,
      );
    if (permissionContextChanged) permissionEpoch += 1;
    currentPermissionContext = permissionContext;
    if (
      permissionContextChanged
      && coordinator !== null
      && ["loading", "reconstructing"].includes(state.recovery.phase)
    ) {
      // A fresh list request invalidates and aborts the coordinator's current
      // load/reconstruction token before any narrowed source can rehydrate.
      void coordinator.refreshAvailability();
    }
    scanCapturedCapsules(permissionContext);
    scheduleActiveCheckpoint(permissionContext);
  }

  function isCurrentPermissionContext(
    expected: ContextCapsulePermissionContextV1,
  ): boolean {
    try {
      return areContextCapsulePermissionContextsEqual(
        parseContextCapsulePermissionContextV1(options.store.readPermissionContext()),
        expected,
      );
    } catch {
      return false;
    }
  }

  const lifecycle: ContextCapsulePersistenceLifecycleV1 = {
    getState() {
      return state;
    },

    subscribe(listener) {
      if (disposed || typeof listener !== "function") return () => undefined;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    start() {
      if (started || disposed || coordinator === null) return;
      started = true;
      unsubscribeRecovery = coordinator.subscribe((recovery) => {
        publish({ ...state, recovery });
        refreshHeadersAfterSaveWhenSafe();
      });
      coordinator.enable();
      unsubscribeStore = options.store.subscribe(scanStore);
      scanStore();
      void coordinator.refreshAvailability();
    },

    async refreshAvailability() {
      if (!started || disposed || coordinator === null) return false;
      return coordinator.refreshAvailability();
    },

    async selectCapsule(capsuleId) {
      if (!started || disposed || coordinator === null) return false;
      return coordinator.selectCapsule(capsuleId);
    },

    async deleteCapsule(capsuleId) {
      if (!started || disposed || coordinator === null) return false;
      if (clearInProgress || deletesInProgress.has(capsuleId)) return false;
      const headerCapturedAt = state.recovery.headers.find((header) => (
        header.capsuleId === capsuleId
      ))?.capturedAtMs;
      const previousTombstone = tombstonedVersions.get(capsuleId);
      const deleteThroughCapturedAt = maximumDefined(
        headerCapturedAt,
        latestObservedVersions.get(capsuleId),
        attemptedVersions.get(capsuleId),
        savedVersions.get(capsuleId),
      );
      if (deleteThroughCapturedAt !== null) {
        recordLatestVersion(tombstonedVersions, capsuleId, deleteThroughCapturedAt);
      }
      deletesInProgress.add(capsuleId);
      if (checkpointTimerCapsuleId === capsuleId && checkpointTimer !== null) {
        clearTimeout(checkpointTimer);
        checkpointTimer = null;
        checkpointTimerCapsuleId = null;
      }
      destructiveEpoch += 1;
      publishSavePhase("idle");

      const deleted = await appendOperation(async () => {
        if (disposed) return false;
        return coordinator.deleteCapsule(capsuleId);
      });
      if (disposed) return false;
      if (deleted) {
        const latestObserved = latestObservedVersions.get(capsuleId);
        if (latestObserved !== undefined) {
          recordLatestVersion(tombstonedVersions, capsuleId, latestObserved);
        }
        attemptedVersions.delete(capsuleId);
        savedVersions.delete(capsuleId);
        options.store.reconcileDeletedCapsule(capsuleId);
      } else if (previousTombstone === undefined) {
        tombstonedVersions.delete(capsuleId);
      } else {
        recordLatestVersion(tombstonedVersions, capsuleId, previousTombstone);
      }
      deletesInProgress.delete(capsuleId);
      publishSavePhase("idle");
      if (deleted) {
        refreshHeadersAfterSaveWhenSafe();
      } else {
        checkpointFingerprint = null;
        scanStore();
      }
      return deleted;
    },

    async clearCapsules() {
      if (!started || disposed || coordinator === null) return false;
      if (clearInProgress || deletesInProgress.size > 0) return false;
      clearInProgress = true;
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      destructiveEpoch += 1;
      publishSavePhase("idle");
      const headersAtRequest = state.recovery.headers;

      const cleared = await appendOperation(async () => {
        if (disposed) return false;
        return coordinator.clearCapsules();
      });
      if (disposed) return false;
      if (cleared) {
        for (const [capsuleId, capturedAt] of latestObservedVersions) {
          recordLatestVersion(tombstonedVersions, capsuleId, capturedAt);
        }
        for (const header of headersAtRequest) {
          const capturedAt = Math.max(
            header.capturedAtMs,
            tombstonedVersions.get(header.capsuleId) ?? -1,
          );
          recordLatestVersion(tombstonedVersions, header.capsuleId, capturedAt);
        }
        attemptedVersions.clear();
        savedVersions.clear();
        needsHeaderRefresh = false;
        options.store.reconcileClearedCapsules();
      }
      clearInProgress = false;
      publishSavePhase("idle");
      if (!cleared) {
        checkpointFingerprint = null;
        scanStore();
      }
      return cleared;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      checkpointTimerCapsuleId = null;
      unsubscribeStore?.();
      unsubscribeRecovery?.();
      coordinator?.dispose();
      listeners.clear();
    },
  };

  return lifecycle;
}

interface ContextCapsulePersistenceContextValueV1
  extends ContextCapsulePersistenceLifecycleStateV1 {
  refreshAvailability(): Promise<boolean>;
  selectCapsule(capsuleId: string): Promise<boolean>;
  deleteCapsule(capsuleId: string): Promise<boolean>;
  clearCapsules(): Promise<boolean>;
}

const ContextCapsulePersistenceContext = createContext<ContextCapsulePersistenceContextValueV1>({
  ...DISABLED_LIFECYCLE_STATE,
  refreshAvailability: async () => false,
  selectCapsule: async () => false,
  deleteCapsule: async () => false,
  clearCapsules: async () => false,
});

export function ContextCapsulePersistenceProvider({
  children,
}: {
  children: ReactNode;
}) {
  const lifecycleRef = useRef<ContextCapsulePersistenceLifecycleV1 | null>(null);
  const [lifecycleState, setLifecycleState] = useState<
    Readonly<ContextCapsulePersistenceLifecycleStateV1>
  >(DISABLED_LIFECYCLE_STATE);
  const runtimeEnabled = shouldEnableContextCapsulePersistenceLifecycle({
    tauriRuntime: isTauriRuntime(),
    judgeMode: isProjectCatchUpJudgeMode(),
  });

  useEffect(() => {
    if (!runtimeEnabled) return;
    const transport = createTauriContextCapsulePersistenceTransport(tauriInvoke);
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client: createContextCapsulePersistenceClient(transport),
      store: createSurfaceStoreAdapter(),
    });
    lifecycleRef.current = lifecycle;
    setLifecycleState(lifecycle.getState());
    const unsubscribe = lifecycle.subscribe(setLifecycleState);
    lifecycle.start();

    return () => {
      unsubscribe();
      lifecycle.dispose();
      if (lifecycleRef.current === lifecycle) lifecycleRef.current = null;
    };
  }, [runtimeEnabled]);

  const value = useMemo<ContextCapsulePersistenceContextValueV1>(() => ({
    ...lifecycleState,
    refreshAvailability: () => lifecycleRef.current?.refreshAvailability()
      ?? Promise.resolve(false),
    selectCapsule: (capsuleId) => lifecycleRef.current?.selectCapsule(capsuleId)
      ?? Promise.resolve(false),
    deleteCapsule: (capsuleId) => lifecycleRef.current?.deleteCapsule(capsuleId)
      ?? Promise.resolve(false),
    clearCapsules: () => lifecycleRef.current?.clearCapsules()
      ?? Promise.resolve(false),
  }), [lifecycleState]);

  return (
    <ContextCapsulePersistenceContext.Provider value={value}>
      {children}
    </ContextCapsulePersistenceContext.Provider>
  );
}

export function useContextCapsulePersistenceLifecycle(): ContextCapsulePersistenceContextValueV1 {
  return useContext(ContextCapsulePersistenceContext);
}

function createSurfaceStoreAdapter(): ContextCapsulePersistenceStoreAdapterV1 {
  return {
    readCapturedCapsules: () => (
      useSurfaceStore.getState().readDurableContextCapsuleCaptures()
    ),
    createActiveCheckpoint: () => (
      useSurfaceStore.getState().createDurableContextCapsuleCheckpoint()
    ),
    readPermissionContext: () => {
      const settings = useSurfaceStore.getState().settings;
      if (!isAppleAppBridgeGateSynchronized(
        settings.appleScriptEnabled,
        getAppleAppBridgeGateStatus(),
      )) {
        throw new Error("The native Apple app bridge gate is not synchronized.");
      }
      return createContextCapsulePermissionContextV1(settings);
    },
    subscribe: (listener) => {
      const unsubscribeStore = useSurfaceStore.subscribe(listener);
      const unsubscribeAppleGate = subscribeAppleAppBridgeGateStatus(() => listener());
      return () => {
        unsubscribeAppleGate();
        unsubscribeStore();
      };
    },
    reconstructDurableCapsule: (capsule) => (
      useSurfaceStore.getState().reconstructDurableContextCapsule(capsule)
    ),
    reconcileDeletedCapsule: (capsuleId) => {
      useSurfaceStore.getState().reconcileDeletedDurableContextCapsule(capsuleId);
    },
    reconcileClearedCapsules: () => {
      useSurfaceStore.getState().reconcileClearedDurableContextCapsules();
    },
  };
}

function semanticCheckpointFingerprint(
  capsule: ContextCapsuleV1,
  permissionContext: ContextCapsulePermissionContextV1,
): string {
  return JSON.stringify({
    ...capsule,
    capturedAt: 0,
    permissionContext,
  });
}

function recordLatestVersion(
  index: Map<string, number>,
  capsuleId: string,
  capturedAt: number,
): void {
  index.delete(capsuleId);
  index.set(capsuleId, capturedAt);
  while (index.size > CONTEXT_CAPSULE_TRACKED_ID_LIMIT) {
    const oldestId = index.keys().next().value;
    if (typeof oldestId !== "string") break;
    index.delete(oldestId);
  }
}

function deleteVersionIfCurrent(
  index: Map<string, number>,
  capsuleId: string,
  capturedAt: number,
): void {
  if (index.get(capsuleId) === capturedAt) index.delete(capsuleId);
}

function maximumDefined(...values: Array<number | undefined>): number | null {
  const defined = values.filter((value): value is number => value !== undefined);
  return defined.length > 0 ? Math.max(...defined) : null;
}

function recordCapturedPermissionContext(
  index: Map<
    string,
    { capturedAt: number; permissionContext: ContextCapsulePermissionContextV1 }
  >,
  capsuleId: string,
  capturedAt: number,
  permissionContext: ContextCapsulePermissionContextV1,
): void {
  index.delete(capsuleId);
  index.set(capsuleId, { capturedAt, permissionContext });
  while (index.size > CONTEXT_CAPSULE_TRACKED_ID_LIMIT) {
    const oldestId = index.keys().next().value;
    if (typeof oldestId !== "string") break;
    index.delete(oldestId);
  }
}

function normalizeDebounce(value: number | undefined): number {
  if (value === undefined) return CONTEXT_CAPSULE_CHECKPOINT_DEBOUNCE_MS;
  return Number.isFinite(value) && value >= 0 ? value : CONTEXT_CAPSULE_CHECKPOINT_DEBOUNCE_MS;
}

function freezeLifecycleState(
  value: ContextCapsulePersistenceLifecycleStateV1,
): Readonly<ContextCapsulePersistenceLifecycleStateV1> {
  return Object.freeze({ ...value });
}
