import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parsePersistableContextCapsuleV1,
  type ContextCapsulePersistenceClient,
  type ContextCapsulePersistenceResultV1,
  type ContextCapsulePermissionContextV1,
  type ContextCapsuleV1,
  type DurableContextCapsuleHeaderV1,
} from "@/context-capsules";
import {
  createContextCapsulePersistenceLifecycle,
  createTauriContextCapsulePersistenceTransport,
  shouldEnableContextCapsulePersistenceLifecycle,
  type ContextCapsulePersistenceStoreAdapterV1,
} from "@/context-capsules/tauri-lifecycle";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function permissionContext(
  appleBridgeEnabled = false,
): ContextCapsulePermissionContextV1 {
  return {
    version: 1,
    appleBridgeEnabled,
    trustedFileRoots: appleBridgeEnabled ? ["/Approved"] : [],
    personalFileIndexPath: "",
    contextSources: [],
  };
}

function capsuleFixture(overrides: Partial<ContextCapsuleV1> = {}): ContextCapsuleV1 {
  const capsule = parsePersistableContextCapsuleV1(JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-minimal.json"),
    "utf8",
  )));
  const candidate = { ...capsule, ...overrides };
  if (
    candidate.id.startsWith("context-capsule:checkpoint:")
    && candidate.taskIdentity === undefined
  ) {
    candidate.taskIdentity = {
      workflowObjectKind: "decision",
      objectiveKind: "compare_options",
      itemCount: 2,
      hasMore: false,
      criterionKinds: [],
      sourceKinds: [],
      resumeMode: "orientation_requires_refresh",
    };
  }
  return parsePersistableContextCapsuleV1(candidate);
}

function header(capsule: ContextCapsuleV1): DurableContextCapsuleHeaderV1 {
  return {
    persistenceVersion: 1,
    capsuleVersion: 1,
    capsuleId: capsule.id,
    capturedAtMs: capsule.capturedAt,
    expiresAtMs: capsule.capturedAt + 604_800_000,
  };
}

function success<Value>(value: Value): ContextCapsulePersistenceResultV1<Value> {
  return { persistenceVersion: 1, ok: true, value };
}

function storeHarness(initialCheckpoint: ContextCapsuleV1 | null = null) {
  const listeners = new Set<() => void>();
  let checkpoint = initialCheckpoint;
  let captured: ContextCapsuleV1[] = [];
  let checkpointReadCount = 0;
  let currentPermissionContext = permissionContext();
  let permissionContextAvailable = true;
  const reconstructed: string[] = [];
  const deleted: string[] = [];
  let cleared = 0;
  const adapter: ContextCapsulePersistenceStoreAdapterV1 = {
    readCapturedCapsules: () => captured,
    createActiveCheckpoint: () => checkpoint === null
      ? null
      : { ...checkpoint, capturedAt: checkpoint.capturedAt + checkpointReadCount++ },
    readPermissionContext: () => {
      if (!permissionContextAvailable) {
        throw new Error("native gate acknowledgement pending");
      }
      return currentPermissionContext;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reconstructDurableCapsule(capsule) {
      reconstructed.push(capsule.id);
      return true;
    },
    reconcileDeletedCapsule(capsuleId) {
      deleted.push(capsuleId);
    },
    reconcileClearedCapsules() {
      cleared += 1;
    },
  };
  return {
    adapter,
    reconstructed,
    deleted,
    get cleared() {
      return cleared;
    },
    setCheckpoint(value: ContextCapsuleV1 | null) {
      checkpoint = value;
    },
    setPermissionContext(value: ContextCapsulePermissionContextV1) {
      currentPermissionContext = value;
    },
    setPermissionContextAvailable(value: boolean) {
      permissionContextAvailable = value;
    },
    setCaptured(value: ContextCapsuleV1[]) {
      captured = value;
    },
    notify() {
      for (const listener of listeners) listener();
    },
  };
}

function fakeClient(options: { failFirstSave?: boolean } = {}) {
  const savedHeaders = new Map<string, DurableContextCapsuleHeaderV1>();
  const calls = {
    save: [] as ContextCapsuleV1[],
    savePermissionContexts: [] as ContextCapsulePermissionContextV1[],
    list: 0,
    load: [] as string[],
    loadPermissionContexts: [] as ContextCapsulePermissionContextV1[],
    delete: [] as string[],
    clear: 0,
  };
  let shouldFailSave = options.failFirstSave === true;
  const client: ContextCapsulePersistenceClient = {
    async saveCapsule(capsule, permissionContext) {
      calls.save.push(capsule);
      calls.savePermissionContexts.push(structuredClone(permissionContext));
      if (shouldFailSave) {
        shouldFailSave = false;
        return {
          persistenceVersion: 1,
          ok: false,
          error: { kind: "unavailable", retryable: true },
        };
      }
      const savedHeader = header(capsule);
      savedHeaders.set(capsule.id, savedHeader);
      return success({ header: savedHeader });
    },
    async listCapsuleHeaders() {
      calls.list += 1;
      return success({ headers: [...savedHeaders.values()] });
    },
    async loadCapsule(capsuleId, permissionContext) {
      calls.load.push(capsuleId);
      calls.loadPermissionContexts.push(structuredClone(permissionContext));
      return success({ capsule: capsuleFixture({ id: capsuleId }) });
    },
    async deleteCapsule(capsuleId) {
      calls.delete.push(capsuleId);
      return success({ deleted: savedHeaders.delete(capsuleId) });
    },
    async clearCapsules() {
      calls.clear += 1;
      const deletedCount = savedHeaders.size;
      savedHeaders.clear();
      return success({ deletedCount });
    },
  };
  return { calls, client };
}

async function flushLifecycleTimers() {
  await vi.runOnlyPendingTimersAsync();
  await Promise.resolve();
  await Promise.resolve();
}

async function flushMicrotasks(turns = 8) {
  for (let index = 0; index < turns; index += 1) await Promise.resolve();
}

describe("Tauri Context Capsule persistence lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("forwards exactly one input object through the explicit Tauri transport", async () => {
    const invoke = vi.fn(async () => ({ ok: true }));
    const transport = createTauriContextCapsulePersistenceTransport(invoke);
    const input = { persistenceVersion: 1, capsuleId: "capsule:a" };

    await transport.invoke("load_context_capsule", input);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("load_context_capsule", { input });
  });

  it("keeps browser and judge modes inert with zero persistence I/O", async () => {
    const { calls, client } = fakeClient();
    const store = storeHarness(capsuleFixture());
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: false,
      client,
      store: store.adapter,
      checkpointDebounceMs: 0,
    });

    lifecycle.start();
    await lifecycle.refreshAvailability();
    await lifecycle.selectCapsule("capsule:launch-review");
    await lifecycle.deleteCapsule("capsule:launch-review");
    await lifecycle.clearCapsules();
    store.notify();

    expect(shouldEnableContextCapsulePersistenceLifecycle({
      tauriRuntime: false,
      judgeMode: false,
    })).toBe(false);
    expect(shouldEnableContextCapsulePersistenceLifecycle({
      tauriRuntime: true,
      judgeMode: true,
    })).toBe(false);
    expect(calls).toEqual({
      save: [],
      savePermissionContexts: [],
      list: 0,
      load: [],
      loadPermissionContexts: [],
      delete: [],
      clear: 0,
    });
    expect(lifecycle.getState().savePhase).toBe("disabled");
  });

  it("makes an active semantic workspace durably eligible on a stable debounced ID", async () => {
    vi.useFakeTimers();
    const checkpoint = capsuleFixture({
      id: "context-capsule:checkpoint:stable",
      capturedAt: 10_000,
    });
    const store = storeHarness(checkpoint);
    const { calls, client } = fakeClient();
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 10,
    });

    lifecycle.start();
    expect(calls.save).toEqual([]);
    await vi.advanceTimersByTimeAsync(10);
    await flushLifecycleTimers();

    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]?.id).toBe(checkpoint.id);
    expect(lifecycle.getState().savePhase).toBe("saved");
    expect(lifecycle.getState().recovery.headers).toMatchObject([
      { capsuleId: checkpoint.id },
    ]);
    expect(calls.list).toBeGreaterThanOrEqual(2);

    for (let index = 0; index < 50; index += 1) store.notify();
    await vi.advanceTimersByTimeAsync(20);
    await flushLifecycleTimers();
    expect(calls.save).toHaveLength(1);
    lifecycle.dispose();
  });

  it("retries a transient checkpoint failure on the next meaningful store signal", async () => {
    vi.useFakeTimers();
    const checkpoint = capsuleFixture({
      id: "context-capsule:checkpoint:retry",
      capturedAt: 20_000,
    });
    const store = storeHarness(checkpoint);
    const { calls, client } = fakeClient({ failFirstSave: true });
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 5,
    });

    lifecycle.start();
    await vi.advanceTimersByTimeAsync(5);
    await flushLifecycleTimers();
    expect(calls.save).toHaveLength(1);
    expect(lifecycle.getState().savePhase).toBe("error");

    store.notify();
    await vi.advanceTimersByTimeAsync(5);
    await flushLifecycleTimers();
    expect(calls.save).toHaveLength(2);
    expect(calls.save[1]?.id).toBe(checkpoint.id);
    expect(lifecycle.getState().savePhase).toBe("saved");
    lifecycle.dispose();
  });

  it("saves a newly captured same-launch capsule without waiting for checkpoint debounce", async () => {
    vi.useFakeTimers();
    const store = storeHarness(null);
    const { calls, client } = fakeClient();
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 5_000,
    });
    lifecycle.start();
    await Promise.resolve();

    const captured = capsuleFixture({ id: "capsule:newly-captured", capturedAt: 30_000 });
    store.setCaptured([captured]);
    store.notify();
    await Promise.resolve();
    await Promise.resolve();

    expect(calls.save.map((capsule) => capsule.id)).toEqual([captured.id]);
    lifecycle.dispose();
  });

  it("waits for a synchronized native permission gate before saving and retries on acknowledgement", async () => {
    const captured = capsuleFixture({
      id: "capsule:native-gate-pending",
      capturedAt: 35_000,
    });
    const store = storeHarness(null);
    store.setCaptured([captured]);
    store.setPermissionContext(permissionContext(true));
    store.setPermissionContextAvailable(false);
    const { calls, client } = fakeClient();
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 0,
    });

    lifecycle.start();
    await flushMicrotasks();
    expect(calls.save).toEqual([]);
    expect(lifecycle.getState().savePhase).toBe("error");

    store.notify();
    await flushMicrotasks();
    expect(calls.save).toEqual([]);

    store.setPermissionContextAvailable(true);
    store.notify();
    await flushMicrotasks();
    expect(calls.save.map((capsule) => capsule.id)).toEqual([captured.id]);
    expect(calls.savePermissionContexts[0]?.appleBridgeEnabled).toBe(true);
    lifecycle.dispose();
  });

  it("returns to idle after startup gate acknowledgement when there is nothing to save", async () => {
    const store = storeHarness(null);
    store.setPermissionContextAvailable(false);
    const { calls, client } = fakeClient();
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 0,
    });

    lifecycle.start();
    await flushMicrotasks();
    expect(lifecycle.getState().savePhase).toBe("error");

    store.setPermissionContextAvailable(true);
    store.notify();
    await flushMicrotasks();

    expect(calls.save).toEqual([]);
    expect(lifecycle.getState().savePhase).toBe("idle");
    lifecycle.dispose();
  });

  it("drops a queued save when the native permission gate becomes unsettled", async () => {
    const first = capsuleFixture({ id: "capsule:gate-first", capturedAt: 36_000 });
    const queued = capsuleFixture({ id: "capsule:gate-queued", capturedAt: 36_001 });
    const firstSaveGate = deferred<void>();
    const savedIds: string[] = [];
    const { client: baseClient } = fakeClient();
    const client: ContextCapsulePersistenceClient = {
      ...baseClient,
      async saveCapsule(capsule) {
        savedIds.push(capsule.id);
        if (capsule.id === first.id) await firstSaveGate.promise;
        return success({ header: header(capsule) });
      },
    };
    const store = storeHarness(null);
    store.setCaptured([first]);
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
    });
    lifecycle.start();
    await flushMicrotasks();
    expect(savedIds).toEqual([first.id]);

    store.setCaptured([first, queued]);
    store.notify();
    store.setPermissionContextAvailable(false);
    store.notify();
    firstSaveGate.resolve(undefined);
    await flushMicrotasks(16);
    expect(savedIds).toEqual([first.id]);

    store.setPermissionContextAvailable(true);
    store.notify();
    await flushMicrotasks(16);
    expect(savedIds).toEqual([first.id, queued.id]);
    lifecycle.dispose();
  });

  it("does not decrypt a selected capsule while the native permission gate is unsettled", async () => {
    const durable = capsuleFixture({ id: "capsule:selection-gate-pending" });
    const calls = { load: 0 };
    const client: ContextCapsulePersistenceClient = {
      async saveCapsule(capsule) {
        return success({ header: header(capsule) });
      },
      async listCapsuleHeaders() {
        return success({ headers: [header(durable)] });
      },
      async loadCapsule() {
        calls.load += 1;
        return success({ capsule: durable });
      },
      async deleteCapsule() {
        return success({ deleted: true });
      },
      async clearCapsules() {
        return success({ deletedCount: 1 });
      },
    };
    const store = storeHarness(null);
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
    });
    lifecycle.start();
    await flushMicrotasks();
    expect(lifecycle.getState().recovery.phase).toBe("available");

    store.setPermissionContextAvailable(false);
    store.notify();
    await flushMicrotasks();
    await expect(lifecycle.selectCapsule(durable.id)).resolves.toBe(false);
    expect(calls.load).toBe(0);
    expect(store.reconstructed).toEqual([]);
    lifecycle.dispose();
  });

  it("keeps the capture-time permission snapshot with a queued save across narrowing", async () => {
    vi.useFakeTimers();
    const checkpoint = capsuleFixture({
      id: "context-capsule:checkpoint:permission-race",
      capturedAt: 40_000,
    });
    const store = storeHarness(checkpoint);
    store.setPermissionContext(permissionContext(true));
    const firstSaveGate = deferred<void>();
    const savePermissionContexts: ContextCapsulePermissionContextV1[] = [];
    let saveCount = 0;
    const { client: baseClient } = fakeClient();
    const client: ContextCapsulePersistenceClient = {
      ...baseClient,
      async saveCapsule(capsule, context) {
        savePermissionContexts.push(structuredClone(context));
        saveCount += 1;
        if (saveCount === 1) await firstSaveGate.promise;
        return success({ header: header(capsule) });
      },
    };
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 0,
    });

    lifecycle.start();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    expect(savePermissionContexts).toHaveLength(1);
    expect(savePermissionContexts[0]?.appleBridgeEnabled).toBe(true);

    store.setPermissionContext(permissionContext(false));
    store.notify();
    await vi.advanceTimersByTimeAsync(0);
    expect(savePermissionContexts).toHaveLength(1);

    firstSaveGate.resolve(undefined);
    await flushLifecycleTimers();
    await Promise.resolve();
    expect(savePermissionContexts).toHaveLength(2);
    expect(savePermissionContexts.map((context) => context.appleBridgeEnabled))
      .toEqual([true, false]);
    expect(savePermissionContexts[0]?.trustedFileRoots).toEqual(["/Approved"]);
    expect(savePermissionContexts[1]?.trustedFileRoots).toEqual([]);
    lifecycle.dispose();
  });

  it("suppresses an in-flight durable load when renderer permission context narrows", async () => {
    const loadedCapsule = capsuleFixture({ id: "capsule:in-flight-load" });
    const loadResult = deferred<ContextCapsulePersistenceResultV1<{
      capsule: ContextCapsuleV1;
    }>>();
    const loadPermissionContexts: ContextCapsulePermissionContextV1[] = [];
    const client: ContextCapsulePersistenceClient = {
      async saveCapsule(capsule) {
        return success({ header: header(capsule) });
      },
      async listCapsuleHeaders() {
        return success({ headers: [header(loadedCapsule)] });
      },
      async loadCapsule(_capsuleId, context) {
        loadPermissionContexts.push(structuredClone(context));
        return loadResult.promise;
      },
      async deleteCapsule() {
        return success({ deleted: true });
      },
      async clearCapsules() {
        return success({ deletedCount: 1 });
      },
    };
    const store = storeHarness(null);
    store.setPermissionContext(permissionContext(true));
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
    });
    lifecycle.start();
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(lifecycle.getState().recovery.phase).toBe("available");

    const selection = lifecycle.selectCapsule(loadedCapsule.id);
    await Promise.resolve();
    expect(loadPermissionContexts).toHaveLength(1);
    expect(loadPermissionContexts[0]?.appleBridgeEnabled).toBe(true);

    store.setPermissionContext(permissionContext(false));
    store.notify();
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(lifecycle.getState().recovery.phase).toBe("available");

    loadResult.resolve(success({ capsule: loadedCapsule }));
    await expect(selection).resolves.toBe(false);
    expect(store.reconstructed).toEqual([]);
    expect(lifecycle.getState().recovery.error).toBeNull();
    lifecycle.dispose();
  });

  it("orders delete after an in-flight save and tombstones a queued save of the same capsule", async () => {
    const first = capsuleFixture({ id: "capsule:delete-race", capturedAt: 50_000 });
    const queued = capsuleFixture({ id: first.id, capturedAt: 50_001 });
    const saveGate = deferred<void>();
    const order: string[] = [];
    let saveCalls = 0;
    let deleted = false;
    const client: ContextCapsulePersistenceClient = {
      async saveCapsule(capsule) {
        saveCalls += 1;
        order.push(`save:start:${String(capsule.capturedAt)}`);
        await saveGate.promise;
        order.push(`save:finish:${String(capsule.capturedAt)}`);
        return success({ header: header(capsule) });
      },
      async listCapsuleHeaders() {
        return success({ headers: deleted ? [] : [header(first)] });
      },
      async loadCapsule() {
        return success({ capsule: first });
      },
      async deleteCapsule(capsuleId) {
        order.push(`delete:${capsuleId}`);
        deleted = true;
        return success({ deleted: true });
      },
      async clearCapsules() {
        return success({ deletedCount: 1 });
      },
    };
    const store = storeHarness(null);
    store.setCaptured([first]);
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
    });
    lifecycle.start();
    await flushMicrotasks();
    expect(lifecycle.getState().recovery.phase).toBe("available");
    expect(saveCalls).toBe(1);

    store.setCaptured([queued]);
    store.notify();
    await flushMicrotasks(2);
    const deletion = lifecycle.deleteCapsule(first.id);
    await flushMicrotasks(2);
    expect(order).toEqual(["save:start:50000"]);
    expect(lifecycle.getState().savePhase).toBe("idle");

    saveGate.resolve(undefined);
    await expect(deletion).resolves.toBe(true);
    await flushMicrotasks();

    expect(saveCalls).toBe(1);
    expect(order).toEqual([
      "save:start:50000",
      "save:finish:50000",
      `delete:${first.id}`,
    ]);
    expect(store.deleted).toEqual([first.id]);
    expect(lifecycle.getState().savePhase).toBe("idle");

    store.notify();
    await flushMicrotasks();
    expect(saveCalls).toBe(1);
    lifecycle.dispose();
  });

  it("orders clear after an in-flight save and suppresses queued and new saves through completion", async () => {
    const first = capsuleFixture({ id: "capsule:clear-race-a", capturedAt: 60_000 });
    const queued = capsuleFixture({ id: "capsule:clear-race-b", capturedAt: 60_001 });
    const duringClear = capsuleFixture({ id: "capsule:clear-race-c", capturedAt: 60_002 });
    const saveGate = deferred<void>();
    const order: string[] = [];
    let saveCalls = 0;
    let cleared = false;
    const client: ContextCapsulePersistenceClient = {
      async saveCapsule(capsule) {
        saveCalls += 1;
        order.push(`save:start:${capsule.id}`);
        await saveGate.promise;
        order.push(`save:finish:${capsule.id}`);
        return success({ header: header(capsule) });
      },
      async listCapsuleHeaders() {
        return success({ headers: cleared ? [] : [header(first), header(queued)] });
      },
      async loadCapsule() {
        return success({ capsule: first });
      },
      async deleteCapsule() {
        return success({ deleted: true });
      },
      async clearCapsules() {
        order.push("clear");
        cleared = true;
        return success({ deletedCount: 2 });
      },
    };
    const store = storeHarness(null);
    store.setCaptured([first]);
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
    });
    lifecycle.start();
    await flushMicrotasks();
    expect(lifecycle.getState().recovery.phase).toBe("available");
    expect(saveCalls).toBe(1);

    store.setCaptured([first, queued]);
    store.notify();
    await flushMicrotasks(2);
    const clearing = lifecycle.clearCapsules();
    store.setCaptured([first, queued, duringClear]);
    store.notify();
    await flushMicrotasks(2);
    expect(order).toEqual([`save:start:${first.id}`]);
    expect(lifecycle.getState().savePhase).toBe("idle");

    saveGate.resolve(undefined);
    await expect(clearing).resolves.toBe(true);
    await flushMicrotasks();

    expect(saveCalls).toBe(1);
    expect(order).toEqual([
      `save:start:${first.id}`,
      `save:finish:${first.id}`,
      "clear",
    ]);
    expect(store.cleared).toBe(1);
    expect(lifecycle.getState().savePhase).toBe("idle");
    expect(lifecycle.getState().recovery.headers).toEqual([]);

    store.notify();
    await flushMicrotasks();
    expect(saveCalls).toBe(1);
    lifecycle.dispose();
  });

  it("cancels an armed active-checkpoint timer before clear and does not rearm during reconciliation", async () => {
    vi.useFakeTimers();
    const checkpoint = capsuleFixture({
      id: "context-capsule:checkpoint:clear-timer",
      capturedAt: 70_000,
    });
    const { calls, client } = fakeClient();
    const store = storeHarness(checkpoint);
    const lifecycle = createContextCapsulePersistenceLifecycle({
      enabled: true,
      client,
      store: store.adapter,
      checkpointDebounceMs: 5_000,
    });
    lifecycle.start();
    await flushMicrotasks();

    await expect(lifecycle.clearCapsules()).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    await flushLifecycleTimers();

    expect(calls.clear).toBe(1);
    expect(calls.save).toEqual([]);
    expect(store.cleared).toBe(1);
    expect(lifecycle.getState().savePhase).toBe("idle");
    lifecycle.dispose();
  });
});
