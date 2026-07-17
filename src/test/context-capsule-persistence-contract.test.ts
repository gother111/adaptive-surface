import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_CAPSULE_PERSISTENCE_VERSION,
  ContextCapsulePersistenceValidationError,
  DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES,
  parseDurableContextCapsuleHeaderV1,
  parseListContextCapsuleHeadersResultV1,
  parseLoadContextCapsuleResultV1,
  parsePersistableContextCapsuleV1,
  parseSaveContextCapsuleResultV1,
} from "@/context-capsules";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

type MutableRecord = Record<string, any>;

function fixture(): MutableRecord {
  return JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-minimal.json"),
    "utf8",
  )) as MutableRecord;
}

function durableCaptureFixture(): MutableRecord {
  return JSON.parse(readFileSync(
    resolve(repoRoot, "fixtures/context-capsules/v1/valid-durable-capture.json"),
    "utf8",
  )) as MutableRecord;
}

function historyEntry(id = "history:criteria") {
  return {
    id,
    actionId: "action:criteria",
    label: "Changed decision criteria",
    completedAt: 940,
    rollbackId: "rollback:criteria",
    status: "available",
  };
}

function durableHeader(capsuleId = "capsule:launch-review") {
  return {
    persistenceVersion: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
    capsuleVersion: 1,
    capsuleId,
    capturedAtMs: 1_000,
    expiresAtMs: 605_801_000,
  };
}

describe("durable Context Capsule contract", () => {
  it("parses the shared fixture into a fresh exact copy", () => {
    const input = fixture();
    const parsed = parsePersistableContextCapsuleV1(input);

    expect(parsed).toEqual(input);
    expect(parsed).not.toBe(input);
    expect(parsed.workspace).not.toBe(input.workspace);
    expect(parsed.workspace.surfaces).not.toBe(input.workspace.surfaces);
    expect(parsed.continuity.sourceReferences).not.toBe(input.continuity.sourceReferences);

    input.workspace.currentGoal = "Mutated after parsing";
    input.semantic.selectedSemanticIds.push("plan:c");
    input.continuity.sourceReferences[0].label = "Mutated source";

    expect(parsed.workspace.currentGoal).toBe("Choose a launch plan");
    expect(parsed.semantic.selectedSemanticIds).toEqual(["plan:a", "plan:b"]);
    expect(parsed.continuity.sourceReferences[0]?.label).toBe("Budget record");
  });

  it("shares the UUID-backed durable capture shape with the native scrubber", () => {
    const input = durableCaptureFixture();
    expect(parsePersistableContextCapsuleV1(input)).toEqual(input);
  });

  it("requires a strict closed task identity on every durable projection", () => {
    const missing = durableCaptureFixture();
    delete missing.taskIdentity;
    expect(() => parsePersistableContextCapsuleV1(missing)).toThrow(
      /required for durable Context Capsules/,
    );

    const mutations: Array<(candidate: MutableRecord) => void> = [
      (candidate) => { candidate.taskIdentity.privateGoal = "Project ORBIT"; },
      (candidate) => { candidate.taskIdentity.workflowObjectKind = "private_project"; },
      (candidate) => { candidate.taskIdentity.objectiveKind = "contact_casey"; },
      (candidate) => { candidate.taskIdentity.criterionKinds = ["budget_secret"]; },
      (candidate) => { candidate.taskIdentity.sourceKinds = ["private_path"]; },
      (candidate) => { candidate.taskIdentity.resumeMode = "restore_exact_props"; },
    ];

    for (const mutate of mutations) {
      const candidate = durableCaptureFixture();
      mutate(candidate);
      expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(
        ContextCapsulePersistenceValidationError,
      );
    }
  });

  it("bounds task identity counts and rejects duplicate semantic categories", () => {
    const tooManyItems = durableCaptureFixture();
    tooManyItems.taskIdentity.itemCount = 9;
    expect(() => parsePersistableContextCapsuleV1(tooManyItems)).toThrow(/at most 8/);

    const inconsistentMore = durableCaptureFixture();
    inconsistentMore.taskIdentity.itemCount = 3;
    inconsistentMore.taskIdentity.hasMore = true;
    expect(() => parsePersistableContextCapsuleV1(inconsistentMore)).toThrow(
      /only when itemCount is 8/,
    );

    const tooManyCriteria = durableCaptureFixture();
    tooManyCriteria.taskIdentity.criterionKinds = [
      "cost",
      "time",
      "risk",
      "quality",
      "status",
    ];
    expect(() => parsePersistableContextCapsuleV1(tooManyCriteria)).toThrow(/at most 4/);

    const duplicateCriteria = durableCaptureFixture();
    duplicateCriteria.taskIdentity.criterionKinds = ["risk", "risk"];
    expect(() => parsePersistableContextCapsuleV1(duplicateCriteria)).toThrow(/must be unique/);

    const duplicateSources = durableCaptureFixture();
    duplicateSources.taskIdentity.sourceKinds = ["mail", "mail"];
    expect(() => parsePersistableContextCapsuleV1(duplicateSources)).toThrow(/must be unique/);
  });

  it("rejects unknown or missing fields at every persistence layer", () => {
    const mutations: Array<(candidate: MutableRecord) => void> = [
      (candidate) => { candidate.permissionFingerprint = "not-frontend-authority"; },
      (candidate) => { candidate.workspace.surfaces[0].props = { body: "private" }; },
      (candidate) => { candidate.semantic.modelReasoning = "private"; },
      (candidate) => { candidate.continuity.sourceReferences[0].path = "/private/file"; },
      (candidate) => { delete candidate.continuity.nextIntendedAction; },
    ];

    for (const mutate of mutations) {
      const candidate = fixture();
      mutate(candidate);
      expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(
        ContextCapsulePersistenceValidationError,
      );
    }
  });

  it("enforces every closed enum at runtime", () => {
    const mutations: Array<(candidate: MutableRecord) => void> = [
      (candidate) => { candidate.workspace.surfaces[0].kind = "model_generated_surface"; },
      (candidate) => { candidate.workspace.surfaces[0].role = "sidebar"; },
      (candidate) => { candidate.workspace.surfaces[0].zone = "somewhere"; },
      (candidate) => { candidate.workspace.surfaces[0].status = "unknown"; },
      (candidate) => { candidate.workspace.mode = "multitasking"; },
      (candidate) => { candidate.semantic.operation = "remember"; },
      (candidate) => {
        candidate.continuity.reversibleHistory = [{
          ...historyEntry(),
          status: "restored",
        }];
      },
    ];

    for (const mutate of mutations) {
      const candidate = fixture();
      mutate(candidate);
      expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(
        /closed contract vocabulary/,
      );
    }
  });

  it("enforces a maximum of eight items for every bounded collection", () => {
    const mutations: Array<(candidate: MutableRecord) => void> = [
      (candidate) => {
        candidate.workspace.surfaces = Array.from({ length: 9 }, (_, index) => ({
          ...candidate.workspace.surfaces[0],
          id: `surface:${index}`,
        }));
        candidate.workspace.primarySurfaceId = "surface:0";
      },
      (candidate) => {
        candidate.semantic.selectedSemanticIds = Array.from(
          { length: 9 },
          (_, index) => `selection:${index}`,
        );
      },
      (candidate) => {
        candidate.continuity.scopeLabels = Array.from(
          { length: 9 },
          (_, index) => `Scope ${index}`,
        );
      },
      (candidate) => {
        candidate.continuity.sourceReferences = Array.from(
          { length: 9 },
          (_, index) => ({ id: `source:${index}`, label: `Source ${index}` }),
        );
      },
      (candidate) => {
        candidate.continuity.pendingApprovalIds = Array.from(
          { length: 9 },
          (_, index) => `approval:${index}`,
        );
      },
      (candidate) => {
        candidate.continuity.reversibleHistory = Array.from(
          { length: 9 },
          (_, index) => historyEntry(`history:${index}`),
        );
      },
    ];

    for (const mutate of mutations) {
      const candidate = fixture();
      mutate(candidate);
      expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(/at most 8 items/);
    }
  });

  it("rejects duplicate collection identities instead of silently normalizing them", () => {
    const mutations: Array<(candidate: MutableRecord) => void> = [
      (candidate) => {
        candidate.workspace.surfaces.push({ ...candidate.workspace.surfaces[0] });
      },
      (candidate) => {
        candidate.semantic.selectedSemanticIds = ["plan:a", "plan:a"];
      },
      (candidate) => {
        candidate.continuity.scopeLabels = ["September", "September"];
      },
      (candidate) => {
        candidate.continuity.sourceReferences.push({
          ...candidate.continuity.sourceReferences[0],
        });
      },
      (candidate) => {
        candidate.continuity.pendingApprovalIds = ["approval:send", "approval:send"];
      },
      (candidate) => {
        candidate.continuity.reversibleHistory = [historyEntry(), historyEntry()];
      },
    ];

    for (const mutate of mutations) {
      const candidate = fixture();
      mutate(candidate);
      expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(/must be unique/);
    }
  });

  it("counts visible labels by Unicode scalar and identifiers by UTF-8 bytes", () => {
    const exactly160Scalars = fixture();
    exactly160Scalars.workspace.currentGoal = "😀".repeat(160);
    expect(parsePersistableContextCapsuleV1(exactly160Scalars).workspace.currentGoal)
      .toBe(exactly160Scalars.workspace.currentGoal);

    const tooManyScalars = fixture();
    tooManyScalars.workspace.currentGoal = "😀".repeat(161);
    expect(() => parsePersistableContextCapsuleV1(tooManyScalars)).toThrow(
      /at most 160 Unicode scalars/,
    );

    const exactly128Bytes = fixture();
    exactly128Bytes.id = "😀".repeat(32);
    expect(parsePersistableContextCapsuleV1(exactly128Bytes).id).toBe(exactly128Bytes.id);

    const tooManyBytes = fixture();
    tooManyBytes.id = "😀".repeat(33);
    expect(() => parsePersistableContextCapsuleV1(tooManyBytes)).toThrow(
      /at most 128 UTF-8 bytes/,
    );

    const invalidUnicode = fixture();
    invalidUnicode.workspace.currentGoal = "Broken \ud800 label";
    expect(() => parsePersistableContextCapsuleV1(invalidUnicode)).toThrow(
      /valid Unicode scalar values/,
    );
  });

  it("requires every timestamp to be a non-negative safe integer", () => {
    for (const timestamp of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) {
      const candidate = fixture();
      candidate.capturedAt = timestamp;
      expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(
        /non-negative safe integer/,
      );
    }
  });

  it("rejects an otherwise bounded capsule above 32 KiB of serialized UTF-8", () => {
    const candidate = fixture();
    const maximumLabels = Array.from(
      { length: 8 },
      (_, index) => `${String.fromCharCode(65 + index)}${"😀".repeat(159)}`,
    );
    candidate.workspace.currentGoal = maximumLabels[0];
    candidate.continuity.scopeLabels = [...maximumLabels];
    candidate.continuity.filterLabels = [...maximumLabels];
    candidate.continuity.assumptionLabels = [...maximumLabels];
    candidate.continuity.unresolvedLabels = [...maximumLabels];
    candidate.continuity.lastCompletedAction.label = maximumLabels[1];
    candidate.continuity.nextIntendedAction.label = maximumLabels[2];
    candidate.continuity.sourceReferences = maximumLabels.map((label, index) => ({
      id: `source:${index}`,
      label,
    }));
    candidate.continuity.reversibleHistory = maximumLabels.map((label, index) => ({
      ...historyEntry(`history:${index}`),
      actionId: `action:${index}`,
      rollbackId: `rollback:${index}`,
      label,
    }));

    expect(new TextEncoder().encode(JSON.stringify(candidate)).byteLength)
      .toBeGreaterThan(DURABLE_CONTEXT_CAPSULE_MAX_PLAINTEXT_BYTES);
    expect(() => parsePersistableContextCapsuleV1(candidate)).toThrow(
      /at most 32768 UTF-8 bytes/,
    );
  });

  it("keeps durable headers privacy-minimized and exact", () => {
    const header = durableHeader();
    const parsed = parseDurableContextCapsuleHeaderV1(header);
    expect(parsed).toEqual(header);
    expect(parsed).not.toBe(header);
    expect(Object.keys(parsed).sort()).toEqual([
      "capsuleId",
      "capsuleVersion",
      "capturedAtMs",
      "expiresAtMs",
      "persistenceVersion",
    ].sort());

    for (const forbiddenField of [
      "goal",
      "label",
      "permissionFingerprint",
      "ciphertext",
      "nonce",
      "rawDiagnostic",
    ]) {
      expect(() => parseDurableContextCapsuleHeaderV1({
        ...header,
        [forbiddenField]: "forbidden",
      })).toThrow(/unsupported fields/);
    }
  });

  it("parses only closed safe result envelopes", () => {
    expect(parseSaveContextCapsuleResultV1({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "corrupt", retryable: false },
    })).toEqual({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "corrupt", retryable: false },
    });

    expect(() => parseSaveContextCapsuleResultV1({
      persistenceVersion: 1,
      ok: false,
      error: {
        kind: "corrupt",
        retryable: false,
        rawDiagnostic: "sqlite details",
      },
    })).toThrow(/unsupported fields/);

    expect(() => parseSaveContextCapsuleResultV1({
      persistenceVersion: 1,
      ok: false,
      error: { kind: "database_error", retryable: false },
    })).toThrow(/closed contract vocabulary/);
  });

  it("validates loaded capsules and bounded unique header lists", () => {
    const loaded = parseLoadContextCapsuleResultV1({
      persistenceVersion: 1,
      ok: true,
      value: { capsule: fixture() },
    });
    expect(loaded.ok && loaded.value.capsule.id).toBe("capsule:launch-review");

    const duplicateHeader = durableHeader();
    expect(() => parseListContextCapsuleHeadersResultV1({
      persistenceVersion: 1,
      ok: true,
      value: { headers: [duplicateHeader, { ...duplicateHeader }] },
    })).toThrow(/capsule IDs must be unique/);

    expect(() => parseListContextCapsuleHeadersResultV1({
      persistenceVersion: 1,
      ok: true,
      value: {
        headers: Array.from(
          { length: 9 },
          (_, index) => durableHeader(`capsule:${index}`),
        ),
      },
    })).toThrow(/at most 8 items/);
  });
});
