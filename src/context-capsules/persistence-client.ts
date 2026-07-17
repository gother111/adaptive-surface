import {
  CONTEXT_CAPSULE_PERSISTENCE_COMMANDS,
  CONTEXT_CAPSULE_PERSISTENCE_VERSION,
  type ClearContextCapsulesInputV1,
  type ContextCapsulePersistenceClient,
  type ContextCapsulePersistenceCommand,
  type ContextCapsulePersistenceResultV1,
  type ContextCapsulePersistenceTransport,
  type DeleteContextCapsuleInputV1,
  type ListContextCapsuleHeadersInputV1,
  type LoadContextCapsuleInputV1,
  type SaveContextCapsuleInputV1,
} from "./persistence-contracts";
import {
  ContextCapsulePersistenceValidationError,
  parseClearContextCapsulesResultV1,
  parseContextCapsulePersistenceIdentifier,
  parseDeleteContextCapsuleResultV1,
  parseListContextCapsuleHeadersResultV1,
  parseLoadContextCapsuleResultV1,
  parsePersistableContextCapsuleV1,
  parseSaveContextCapsuleResultV1,
} from "./persistence-validation";
import { parseContextCapsulePermissionContextV1 } from "./permission-context";

async function invokeAndParse<Value>(
  transport: ContextCapsulePersistenceTransport,
  command: ContextCapsulePersistenceCommand,
  input: unknown,
  parse: (value: unknown) => ContextCapsulePersistenceResultV1<Value>,
): Promise<ContextCapsulePersistenceResultV1<Value>> {
  let value: unknown;
  try {
    value = await transport.invoke(command, input);
  } catch {
    // Transport diagnostics are outside the safe frontend contract. Collapse
    // them to the closed retryable state without logging or retaining details.
    return {
      persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
      ok: false,
      error: { kind: "unavailable", retryable: true },
    };
  }
  return parse(value);
}

/**
 * Creates an inert client around an explicitly supplied transport. No default
 * Tauri transport exists, so importing or constructing this client cannot read
 * or write durable state by itself.
 */
export function createContextCapsulePersistenceClient(
  transport: ContextCapsulePersistenceTransport,
): ContextCapsulePersistenceClient {
  if (!transport || typeof transport.invoke !== "function") {
    throw new TypeError("A context-capsule persistence transport is required.");
  }

  return {
    async saveCapsule(capsule, permissionContext) {
      const parsedCapsule = parsePersistableContextCapsuleV1(capsule);
      const input: SaveContextCapsuleInputV1 = {
        persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
        capsule: parsedCapsule,
        permissionContext: parseContextCapsulePermissionContextV1(permissionContext),
      };
      const result = await invokeAndParse(
        transport,
        CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.save,
        input,
        parseSaveContextCapsuleResultV1,
      );
      if (result.ok && result.value.header.capsuleId !== parsedCapsule.id) {
        throw new ContextCapsulePersistenceValidationError(
          "saveResult.value.header.capsuleId",
          "must match the saved capsule ID",
        );
      }
      if (result.ok && result.value.header.capturedAtMs !== parsedCapsule.capturedAt) {
        throw new ContextCapsulePersistenceValidationError(
          "saveResult.value.header.capturedAtMs",
          "must match the saved capsule capture time",
        );
      }
      return result;
    },

    async listCapsuleHeaders() {
      const input: ListContextCapsuleHeadersInputV1 = {
        persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
      };
      return invokeAndParse(
        transport,
        CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.listHeaders,
        input,
        parseListContextCapsuleHeadersResultV1,
      );
    },

    async loadCapsule(capsuleId, permissionContext) {
      const parsedCapsuleId = parseContextCapsulePersistenceIdentifier(capsuleId);
      const input: LoadContextCapsuleInputV1 = {
        persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
        capsuleId: parsedCapsuleId,
        permissionContext: parseContextCapsulePermissionContextV1(permissionContext),
      };
      const result = await invokeAndParse(
        transport,
        CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.load,
        input,
        parseLoadContextCapsuleResultV1,
      );
      if (result.ok && result.value.capsule.id !== parsedCapsuleId) {
        throw new ContextCapsulePersistenceValidationError(
          "loadResult.value.capsule.id",
          "must match the requested capsule ID",
        );
      }
      return result;
    },

    async deleteCapsule(capsuleId) {
      const input: DeleteContextCapsuleInputV1 = {
        persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
        capsuleId: parseContextCapsulePersistenceIdentifier(capsuleId),
      };
      return invokeAndParse(
        transport,
        CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.delete,
        input,
        parseDeleteContextCapsuleResultV1,
      );
    },

    async clearCapsules() {
      const input: ClearContextCapsulesInputV1 = {
        persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
      };
      return invokeAndParse(
        transport,
        CONTEXT_CAPSULE_PERSISTENCE_COMMANDS.clear,
        input,
        parseClearContextCapsulesResultV1,
      );
    },
  };
}
