import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_CAPSULE_PERSISTENCE_COMMANDS,
  createContextCapsulePersistenceClient,
  parsePersistableContextCapsuleV1,
  type ContextCapsulePersistenceCommand,
  type ContextCapsulePermissionContextV1,
  type ContextCapsulePersistenceTransport,
  type DeleteContextCapsuleInputV1,
  type LoadContextCapsuleInputV1,
  type SaveContextCapsuleInputV1,
} from "@/context-capsules";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function capsuleFixture() {
  return parsePersistableContextCapsuleV1(JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-minimal.json"),
    "utf8",
  )));
}

function header(capsuleId = "capsule:launch-review") {
  return {
    persistenceVersion: 1,
    capsuleVersion: 1,
    capsuleId,
    capturedAtMs: 1_000,
    expiresAtMs: 605_801_000,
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

interface TransportCall {
  command: ContextCapsulePersistenceCommand;
  input: unknown;
}

function fakeTransport(
  responseFor: (command: ContextCapsulePersistenceCommand) => unknown,
) {
  const calls: TransportCall[] = [];
  const transport: ContextCapsulePersistenceTransport = {
    async invoke(command, input) {
      calls.push({ command, input });
      return responseFor(command);
    },
  };
  return { calls, transport };
}

describe("injected Context Capsule persistence client", () => {
  it("requires an explicit transport and has no native default", () => {
    expect(() => createContextCapsulePersistenceClient(
      null as unknown as ContextCapsulePersistenceTransport,
    )).toThrow(/transport is required/);

    const source = readFileSync(
      resolve(repoRoot, "src/context-capsules/persistence-client.ts"),
      "utf8",
    );
    expect(source).not.toContain("@tauri-apps/api");
    expect(source).not.toContain("isTauriRuntime");
    expect(source).not.toContain("useSurfaceStore");
  });

  it("constructs only the five minimal versioned command inputs", async () => {
    const capsule = capsuleFixture();
    const { calls, transport } = fakeTransport((command) => {
      switch (command) {
        case CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.save:
          return {
            persistenceVersion: 1,
            ok: true,
            value: { header: header() },
          };
        case CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.listHeaders:
          return {
            persistenceVersion: 1,
            ok: true,
            value: { headers: [header()] },
          };
        case CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.load:
          return {
            persistenceVersion: 1,
            ok: true,
            value: { capsule },
          };
        case CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.delete:
          return {
            persistenceVersion: 1,
            ok: true,
            value: { deleted: true },
          };
        case CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.clear:
          return {
            persistenceVersion: 1,
            ok: true,
            value: { deletedCount: 1 },
          };
      }
    });
    const client = createContextCapsulePersistenceClient(transport);

    await client.saveCapsule(capsule, permissionContext());
    await client.listCapsuleHeaders();
    await client.loadCapsule(capsule.id, permissionContext());
    await client.deleteCapsule(capsule.id);
    await client.clearCapsules();

    expect(calls.map((call) => call.command)).toEqual([
      "save_context_capsule",
      "list_context_capsule_headers",
      "load_context_capsule",
      "delete_context_capsule",
      "clear_context_capsules",
    ]);
    expect(calls.map((call) => call.input)).toEqual([
      { persistenceVersion: 1, capsule, permissionContext: permissionContext() },
      { persistenceVersion: 1 },
      { persistenceVersion: 1, capsuleId: capsule.id, permissionContext: permissionContext() },
      { persistenceVersion: 1, capsuleId: capsule.id },
      { persistenceVersion: 1 },
    ]);
    expect((calls[0]?.input as SaveContextCapsuleInputV1).capsule).not.toBe(capsule);

    const serializedInputs = JSON.stringify(calls.map((call) => call.input));
    expect(serializedInputs).not.toMatch(
      /permissionFingerprint|ciphertext|nonce|rawDiagnostic|nowMs|currentTime/i,
    );
  });

  it("does not invoke the transport for malformed capsules or identifiers", async () => {
    const { calls, transport } = fakeTransport(() => {
      throw new Error("transport must remain untouched");
    });
    const client = createContextCapsulePersistenceClient(transport);
    const malformedCapsule = {
      ...capsuleFixture(),
      ciphertext: "must not cross the frontend boundary",
    };

    await expect(client.saveCapsule(
      malformedCapsule as ReturnType<typeof capsuleFixture>,
      permissionContext(),
    ))
      .rejects.toThrow(/unsupported fields/);
    await expect(client.loadCapsule(" padded-id ", permissionContext()))
      .rejects.toThrow(/unpadded identifier/);
    await expect(client.deleteCapsule("😀".repeat(33))).rejects.toThrow(/128 UTF-8 bytes/);
    expect(calls).toEqual([]);
  });

  it("returns only the closed safe error union", async () => {
    const { transport } = fakeTransport(() => ({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "source_access_changed", retryable: false },
    }));
    const result = await createContextCapsulePersistenceClient(transport)
      .loadCapsule("capsule:launch-review", permissionContext());

    expect(result).toEqual({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "source_access_changed", retryable: false },
    });
  });

  it("collapses rejected transport diagnostics to the safe unavailable result", async () => {
    const transport: ContextCapsulePersistenceTransport = {
      async invoke() {
        throw new Error("private native path and diagnostic");
      },
    };
    const client = createContextCapsulePersistenceClient(transport);

    await expect(client.listCapsuleHeaders()).resolves.toEqual({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "unavailable", retryable: true },
    });
    await expect(client.loadCapsule(
      "capsule:launch-review",
      permissionContext(),
    )).resolves.toEqual({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "unavailable", retryable: true },
    });
  });

  it("rejects raw diagnostics and authority-mismatched success responses", async () => {
    const capsule = capsuleFixture();
    const rawDiagnostic = fakeTransport(() => ({
      persistenceVersion: 1,
      ok: false,
      error: {
        kind: "corrupt",
        retryable: false,
        rawDiagnostic: "private native diagnostic",
      },
    }));
    await expect(createContextCapsulePersistenceClient(rawDiagnostic.transport).loadCapsule(
      capsule.id,
      permissionContext(),
    )).rejects.toThrow(/unsupported fields/);

    const mismatchedSave = fakeTransport(() => ({
      persistenceVersion: 1,
      ok: true,
      value: { header: header("capsule:different") },
    }));
    await expect(createContextCapsulePersistenceClient(mismatchedSave.transport).saveCapsule(
      capsule,
      permissionContext(),
    )).rejects.toThrow(/must match the saved capsule ID/);

    const mismatchedSaveTime = fakeTransport(() => ({
      persistenceVersion: 1,
      ok: true,
      value: { header: { ...header(), capturedAtMs: 2_000 } },
    }));
    await expect(createContextCapsulePersistenceClient(
      mismatchedSaveTime.transport,
    ).saveCapsule(capsule, permissionContext()))
      .rejects.toThrow(/must match the saved capsule capture time/);

    const mismatchedLoad = fakeTransport(() => ({
      persistenceVersion: 1,
      ok: true,
      value: { capsule: { ...capsule, id: "capsule:different" } },
    }));
    await expect(createContextCapsulePersistenceClient(mismatchedLoad.transport).loadCapsule(
      capsule.id,
      permissionContext(),
    )).rejects.toThrow(/must match the requested capsule ID/);
  });

  it("keeps forbidden authority and storage fields out of frontend input types", () => {
    const capsule = capsuleFixture();
    const validSave: SaveContextCapsuleInputV1 = {
      persistenceVersion: 1,
      capsule,
      permissionContext: permissionContext(),
    };
    const validLoad: LoadContextCapsuleInputV1 = {
      persistenceVersion: 1,
      capsuleId: capsule.id,
      permissionContext: permissionContext(),
    };
    const validDelete: DeleteContextCapsuleInputV1 = {
      persistenceVersion: 1,
      capsuleId: capsule.id,
    };

    // @ts-expect-error The native permission fingerprint is never frontend input.
    const fingerprintInput: SaveContextCapsuleInputV1 = { persistenceVersion: 1, capsule, permissionContext: permissionContext(), permissionFingerprint: "x" };
    // @ts-expect-error Encrypted storage bytes are never frontend input.
    const ciphertextInput: SaveContextCapsuleInputV1 = { persistenceVersion: 1, capsule, permissionContext: permissionContext(), ciphertext: "x" };
    // @ts-expect-error Encryption nonces are never frontend input.
    const nonceInput: SaveContextCapsuleInputV1 = { persistenceVersion: 1, capsule, permissionContext: permissionContext(), nonce: "x" };
    // @ts-expect-error Native diagnostics are never frontend input.
    const diagnosticInput: SaveContextCapsuleInputV1 = { persistenceVersion: 1, capsule, permissionContext: permissionContext(), rawDiagnostic: "x" };
    // @ts-expect-error Expiry uses the native clock, never caller time.
    const timedLoad: LoadContextCapsuleInputV1 = { persistenceVersion: 1, capsuleId: capsule.id, permissionContext: permissionContext(), nowMs: 0 };

    expect([validSave, validLoad, validDelete]).toHaveLength(3);
    void fingerprintInput;
    void ciphertextInput;
    void nonceInput;
    void diagnosticInput;
    void timedLoad;
  });
});
