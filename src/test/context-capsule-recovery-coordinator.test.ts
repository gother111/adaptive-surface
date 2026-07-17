import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS,
  createContextCapsuleRecoveryCoordinator,
  parsePersistableContextCapsuleV1,
  type ClearContextCapsulesValueV1,
  type ContextCapsulePersistenceClient,
  type ContextCapsulePersistenceErrorKindV1,
  type ContextCapsulePersistenceResultV1,
  type ContextCapsulePermissionContextV1,
  type ContextCapsuleSemanticReconstructionCallbackV1,
  type ContextCapsuleSemanticReconstructionControlV1,
  type ContextCapsuleV1,
  type DeleteContextCapsuleValueV1,
  type DurableContextCapsuleHeaderV1,
  type ListContextCapsuleHeadersValueV1,
  type LoadContextCapsuleValueV1,
} from "@/context-capsules";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const CAPSULE_A = "capsule:recovery-a";
const CAPSULE_B = "capsule:recovery-b";

interface Deferred<Value> {
  promise: Promise<Value>;
  resolve(value: Value): void;
  reject(reason?: unknown): void;
}

interface FakeClientCalls {
  save: string[];
  list: number;
  load: string[];
  delete: string[];
  clear: number;
}

interface FakeClientHandlers {
  list?(): Promise<ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1>>;
  load?(capsuleId: string): Promise<ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>>;
  delete?(capsuleId: string): Promise<ContextCapsulePersistenceResultV1<DeleteContextCapsuleValueV1>>;
  clear?(): Promise<ContextCapsulePersistenceResultV1<ClearContextCapsulesValueV1>>;
}

function deferred<Value>(): Deferred<Value> {
  let resolve!: (value: Value) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function success<Value>(
  value: Value,
): ContextCapsulePersistenceResultV1<Value> {
  return { persistenceVersion: 1, ok: true, value };
}

function failure<Value>(
  kind: ContextCapsulePersistenceErrorKindV1,
  retryable = false,
): ContextCapsulePersistenceResultV1<Value> {
  return {
    persistenceVersion: 1,
    ok: false,
    error: { kind, retryable },
  };
}

function header(
  capsuleId: string,
  capturedAtMs = 1_000,
): DurableContextCapsuleHeaderV1 {
  return {
    persistenceVersion: 1,
    capsuleVersion: 1,
    capsuleId,
    capturedAtMs,
    expiresAtMs: capturedAtMs + 604_800_000,
  };
}

function permissionContext(): ContextCapsulePermissionContextV1 {
  return {
    version: 1,
    appleBridgeEnabled: false,
    trustedFileRoots: [],
    personalFileIndexPath: "",
    contextSources: [],
  };
}

function capsule(
  capsuleId = CAPSULE_A,
  goal = "Private launch-plan goal",
): ContextCapsuleV1 {
  const value = JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-minimal.json"),
    "utf8",
  )) as Record<string, any>;
  value.id = capsuleId;
  value.workspace.currentGoal = goal;
  return parsePersistableContextCapsuleV1(value);
}

function fakeClient(handlers: FakeClientHandlers = {}) {
  const calls: FakeClientCalls = {
    save: [],
    list: 0,
    load: [],
    delete: [],
    clear: 0,
  };
  const client: ContextCapsulePersistenceClient = {
    async saveCapsule(value) {
      calls.save.push(value.id);
      return success({ header: header(value.id, value.capturedAt) });
    },
    async listCapsuleHeaders() {
      calls.list += 1;
      return handlers.list?.() ?? success({ headers: [] });
    },
    async loadCapsule(capsuleId) {
      calls.load.push(capsuleId);
      return handlers.load?.(capsuleId) ?? success({ capsule: capsule(capsuleId) });
    },
    async deleteCapsule(capsuleId) {
      calls.delete.push(capsuleId);
      return handlers.delete?.(capsuleId) ?? success({ deleted: true });
    },
    async clearCapsules() {
      calls.clear += 1;
      return handlers.clear?.() ?? success({ deletedCount: 0 });
    },
  };
  return { calls, client };
}

describe("durable Context Capsule recovery coordinator", () => {
  it("stays dormant, lists headers without decrypting, and passes one validated semantic capsule only after selection", async () => {
    const loadedCapsule = capsule(CAPSULE_A, "Secret decision goal");
    const { calls, client } = fakeClient({
      async list() {
        return success({ headers: [header(CAPSULE_A)] });
      },
      async load() {
        return success({ capsule: loadedCapsule });
      },
    });
    const controls: ContextCapsuleSemanticReconstructionControlV1[] = [];
    const received: ContextCapsuleV1[] = [];
    const reconstruct: ContextCapsuleSemanticReconstructionCallbackV1 = (
      semanticCapsule,
      control,
    ) => {
      received.push(semanticCapsule);
      controls.push(control);
      expect(control.isCurrent()).toBe(true);
      return { ok: true };
    };
    const coordinator = createContextCapsuleRecoveryCoordinator(
      client,
      reconstruct,
      permissionContext,
    );

    expect(calls).toEqual({ save: [], list: 0, load: [], delete: [], clear: 0 });
    expect(coordinator.getState().phase).toBe("disabled");
    expect(coordinator.enable()).toBe(true);
    expect(coordinator.getState().phase).toBe("idle");
    expect(calls.list).toBe(0);
    expect(calls.load).toEqual([]);

    await expect(coordinator.refreshAvailability()).resolves.toBe(true);
    expect(calls.list).toBe(1);
    expect(calls.load).toEqual([]);
    expect(coordinator.getState()).toMatchObject({
      phase: "available",
      headers: [header(CAPSULE_A)],
      selectedCapsuleId: null,
      error: null,
    });
    expect(Object.keys(coordinator.getState()).sort()).toEqual([
      "activeRequestId",
      "enabled",
      "error",
      "headers",
      "phase",
      "selectedCapsuleId",
      "version",
    ]);
    expect(JSON.stringify(coordinator.getState())).not.toContain("Secret decision goal");
    expect(JSON.stringify(coordinator.getState())).not.toContain("Budget record");
    expect(coordinator.getState()).not.toHaveProperty("capsule");

    await expect(coordinator.selectCapsule(CAPSULE_A)).resolves.toBe(true);
    expect(calls.load).toEqual([CAPSULE_A]);
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(loadedCapsule);
    expect(received[0]).not.toBe(loadedCapsule);
    expect(received[0]?.workspace.surfaces[0]).not.toHaveProperty("props");
    expect(controls[0]).toMatchObject({ requestId: 2 });
    expect(controls[0]?.signal.aborted).toBe(false);
    expect(controls[0]?.isCurrent()).toBe(false);
    expect(coordinator.getState()).toMatchObject({
      phase: "reconstructed",
      selectedCapsuleId: CAPSULE_A,
      activeRequestId: null,
      error: null,
    });
    expect(JSON.stringify(coordinator.getState())).not.toContain("Secret decision goal");
  });

  it("rejects a loaded render snapshot before reconstruction", async () => {
    const unsafe = structuredClone(capsule(CAPSULE_A)) as ContextCapsuleV1 & {
      workspace: ContextCapsuleV1["workspace"] & {
        surfaces: Array<ContextCapsuleV1["workspace"]["surfaces"][number] & {
          props?: unknown;
        }>;
      };
    };
    unsafe.workspace.surfaces[0]!.props = { body: "private render content" };
    const { client } = fakeClient({
      async list() {
        return success({ headers: [header(CAPSULE_A)] });
      },
      async load() {
        return success({ capsule: unsafe });
      },
    });
    const reconstruct = vi.fn<ContextCapsuleSemanticReconstructionCallbackV1>(() => ({
      ok: true,
    }));
    const coordinator = createContextCapsuleRecoveryCoordinator(
      client,
      reconstruct,
      permissionContext,
    );
    coordinator.enable();
    await coordinator.refreshAvailability();

    await expect(coordinator.selectCapsule(CAPSULE_A)).resolves.toBe(false);
    expect(reconstruct).not.toHaveBeenCalled();
    expect(coordinator.getState()).toMatchObject({
      phase: "error",
      error: { operation: "load", kind: "corrupt", retryable: false },
    });
    expect(JSON.stringify(coordinator.getState())).not.toContain("private render content");
  });

  it("uses latest-request identity across stale list, load, and reconstruction responses", async () => {
    const listFirst = deferred<ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1>>();
    const listSecond = deferred<ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1>>();
    const loadA = deferred<ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>>();
    const loadB = deferred<ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>>();
    const reconstructA = deferred<{ ok: true }>();
    const reconstructB = deferred<{ ok: true }>();
    const reconstructStartedA = deferred<void>();
    const reconstructStartedB = deferred<void>();
    const listQueue = [listFirst.promise, listSecond.promise];
    const controls = new Map<string, ContextCapsuleSemanticReconstructionControlV1>();
    const { client } = fakeClient({
      async list() {
        return listQueue.shift()!;
      },
      async load(capsuleId) {
        return capsuleId === CAPSULE_A ? loadA.promise : loadB.promise;
      },
    });
    const reconstruct: ContextCapsuleSemanticReconstructionCallbackV1 = (
      semanticCapsule,
      control,
    ) => {
      controls.set(semanticCapsule.id, control);
      if (semanticCapsule.id === CAPSULE_A) {
        reconstructStartedA.resolve(undefined);
      } else {
        reconstructStartedB.resolve(undefined);
      }
      return semanticCapsule.id === CAPSULE_A ? reconstructA.promise : reconstructB.promise;
    };
    const coordinator = createContextCapsuleRecoveryCoordinator(
      client,
      reconstruct,
      permissionContext,
    );
    coordinator.enable();

    const staleList = coordinator.refreshAvailability();
    const currentList = coordinator.refreshAvailability();
    listSecond.resolve(success({
      headers: [header(CAPSULE_A, 1_000), header(CAPSULE_B, 2_000)],
    }));
    await expect(currentList).resolves.toBe(true);
    listFirst.resolve(success({ headers: [header("capsule:stale")] }));
    await expect(staleList).resolves.toBe(false);
    expect(coordinator.getState().headers.map((item) => item.capsuleId)).toEqual([
      CAPSULE_B,
      CAPSULE_A,
    ]);

    const staleSelection = coordinator.selectCapsule(CAPSULE_A);
    loadA.resolve(success({ capsule: capsule(CAPSULE_A) }));
    await reconstructStartedA.promise;
    expect(controls.get(CAPSULE_A)?.isCurrent()).toBe(true);

    const currentSelection = coordinator.selectCapsule(CAPSULE_B);
    expect(controls.get(CAPSULE_A)?.signal.aborted).toBe(true);
    expect(controls.get(CAPSULE_A)?.isCurrent()).toBe(false);
    loadB.resolve(success({ capsule: capsule(CAPSULE_B) }));
    await reconstructStartedB.promise;
    expect(controls.get(CAPSULE_B)?.isCurrent()).toBe(true);
    reconstructB.resolve({ ok: true });
    await expect(currentSelection).resolves.toBe(true);

    reconstructA.resolve({ ok: true });
    await expect(staleSelection).resolves.toBe(false);
    expect(coordinator.getState()).toMatchObject({
      phase: "reconstructed",
      selectedCapsuleId: CAPSULE_B,
      activeRequestId: null,
    });
  });

  it("invalidates pending work on disable and dispose", async () => {
    const loadFirst = deferred<ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>>();
    const loadSecond = deferred<ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>>();
    const reconstruction = deferred<{ ok: true }>();
    const reconstructionStarted = deferred<void>();
    const loadQueue = [loadFirst.promise, loadSecond.promise];
    const controls: ContextCapsuleSemanticReconstructionControlV1[] = [];
    const { calls, client } = fakeClient({
      async list() {
        return success({ headers: [header(CAPSULE_A)] });
      },
      async load() {
        return loadQueue.shift()!;
      },
    });
    const coordinator = createContextCapsuleRecoveryCoordinator(
      client,
      (_capsule, control) => {
        controls.push(control);
        reconstructionStarted.resolve(undefined);
        return reconstruction.promise;
      },
      permissionContext,
    );
    coordinator.enable();
    await coordinator.refreshAvailability();

    const disabledSelection = coordinator.selectCapsule(CAPSULE_A);
    loadFirst.resolve(success({ capsule: capsule(CAPSULE_A) }));
    await reconstructionStarted.promise;
    expect(controls).toHaveLength(1);
    coordinator.disable();
    expect(controls[0]?.signal.aborted).toBe(true);
    reconstruction.resolve({ ok: true });
    await expect(disabledSelection).resolves.toBe(false);
    expect(coordinator.getState()).toMatchObject({
      enabled: false,
      phase: "disabled",
      headers: [],
      activeRequestId: null,
    });

    coordinator.enable();
    await coordinator.refreshAvailability();
    const disposedSelection = coordinator.selectCapsule(CAPSULE_A);
    coordinator.dispose();
    loadSecond.resolve(success({ capsule: capsule(CAPSULE_A) }));
    await expect(disposedSelection).resolves.toBe(false);
    expect(controls).toHaveLength(1);
    expect(coordinator.enable()).toBe(false);
    expect(coordinator.getState()).toMatchObject({ enabled: false, phase: "disabled" });
    expect(calls.load).toEqual([CAPSULE_A, CAPSULE_A]);
  });

  it("uses distinct delete-one and clear-all operations and reconciles only headers", async () => {
    const { calls, client } = fakeClient({
      async list() {
        return success({
          headers: [header(CAPSULE_A, 1_000), header(CAPSULE_B, 2_000)],
        });
      },
      async delete() {
        return success({ deleted: false });
      },
      async clear() {
        return success({ deletedCount: 1 });
      },
    });
    const coordinator = createContextCapsuleRecoveryCoordinator(
      client,
      () => ({ ok: true }),
      permissionContext,
    );
    coordinator.enable();
    await coordinator.refreshAvailability();

    await expect(coordinator.deleteCapsule("capsule:unknown")).resolves.toBe(false);
    expect(calls.delete).toEqual([]);
    await expect(coordinator.deleteCapsule(CAPSULE_A)).resolves.toBe(true);
    expect(calls.delete).toEqual([CAPSULE_A]);
    expect(calls.clear).toBe(0);
    expect(coordinator.getState().headers.map((item) => item.capsuleId)).toEqual([
      CAPSULE_B,
    ]);

    await expect(coordinator.clearCapsules()).resolves.toBe(true);
    expect(calls.delete).toEqual([CAPSULE_A]);
    expect(calls.clear).toBe(1);
    expect(coordinator.getState()).toMatchObject({ phase: "empty", headers: [] });
  });

  it("exposes only the six bounded safe failure kinds", async () => {
    for (const kind of CONTEXT_CAPSULE_PERSISTENCE_ERROR_KINDS) {
      const retryable = kind === "unavailable";
      const { client } = fakeClient({
        async list() {
          return success({ headers: [header(CAPSULE_A)] });
        },
        async load() {
          return failure(kind, retryable);
        },
      });
      const coordinator = createContextCapsuleRecoveryCoordinator(
        client,
        () => ({ ok: true }),
        permissionContext,
      );
      coordinator.enable();
      await coordinator.refreshAvailability();

      await expect(coordinator.selectCapsule(CAPSULE_A)).resolves.toBe(false);
      expect(coordinator.getState().error).toEqual({
        operation: "load",
        kind,
        retryable,
      });
      expect(Object.keys(coordinator.getState().error ?? {}).sort()).toEqual([
        "kind",
        "operation",
        "retryable",
      ]);
    }

    const { client } = fakeClient({
      async list() {
        return success({ headers: [header(CAPSULE_A)] });
      },
    });
    const coordinator = createContextCapsuleRecoveryCoordinator(
      client,
      async () => {
        throw new Error("private source and transport diagnostic");
      },
      permissionContext,
    );
    coordinator.enable();
    await coordinator.refreshAvailability();
    await expect(coordinator.selectCapsule(CAPSULE_A)).resolves.toBe(false);
    expect(coordinator.getState().error).toEqual({
      operation: "reconstruct",
      kind: "unavailable",
      retryable: true,
    });
    expect(JSON.stringify(coordinator.getState())).not.toContain("private source");
  });

  it("has no default storage, network, native, store, or same-launch resume dependency", () => {
    const source = readFileSync(
      resolve(repoRoot, "src/context-capsules/recovery-coordinator.ts"),
      "utf8",
    );
    for (const forbidden of [
      "@tauri-apps/",
      "@/stores/",
      "useSurfaceStore",
      "restoreWorkspaceSession(",
      "resumeContextCapsule(",
      "SurfaceInstance",
      "fetch(",
      "XMLHttpRequest",
      "WebSocket",
      "EventSource",
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "navigator.",
      "window.",
      "document.",
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });
});
