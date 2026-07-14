import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modelIntentLiveCases } from "@/evals/model-intent-live-cases";
import { validateParsedOutput } from "@/evals/run-model-intent-live";
import {
  preservesModelRoutingAuthority,
  preservesProtectedRoutingDetails,
} from "@/model-intent/model-intent-routing";

const root = process.cwd();
const dataRoot = path.join(root, "training/data/seemless-router");
const systemPrompt = readFileSync(path.join(root, "training/contracts/refinement-system-prompt.txt"), "utf8").trim();
const refinementSchema = JSON.parse(readFileSync(path.join(root, "training/contracts/refinement-output.schema.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(dataRoot, "manifest.json"), "utf8"));

type DatasetRecord = {
  exampleId: string;
  groupId: string;
  split: "train" | "valid" | "test";
  language: "en" | "sv" | "mixed";
  input: {
    transcript: string;
    localIntentTitle: string | null;
    localIntentKind: string | null;
    activeObjectiveKind: string | null;
    activeSurfaceKind: string | null;
  };
  target: {
    routedUtterance: string;
    objectiveKind: string;
    route: string;
    confidence: number;
    reason: string;
    warnings: string[];
  };
  privacy: { syntheticOnly: boolean; containsPersonalData: boolean };
  messages: Array<{ role: string; content: string }>;
};

const splits = Object.fromEntries(
  (["train", "valid", "test"] as const).map((split) => [split, readSplit(split)]),
) as Record<"train" | "valid" | "test", DatasetRecord[]>;

describe("Seemless routing training corpus", () => {
  it("does not advertise the runtime-unsupported summarize-notes objective", () => {
    expect(refinementSchema.properties.objectiveKind.enum).not.toContain("summarize_notes");
    expect(Object.values(splits).flat().map((record) => record.target.objectiveKind)).not.toContain("summarize_notes");
  });

  it("matches the generated manifest and keeps split groups isolated", () => {
    expect(manifest.systemPromptSha256).toBe(sha256(systemPrompt));
    const seenGroups = new Set<string>();
    for (const [split, records] of Object.entries(splits)) {
      const rawSplit = readFileSync(path.join(dataRoot, `${split}.jsonl`), "utf8");
      expect(records).toHaveLength(manifest.splits[split].examples);
      expect(manifest.splits[split].sha256).toBe(sha256(rawSplit));
      expect(new Set(records.map((record) => record.exampleId)).size).toBe(records.length);
      for (const record of records) {
        expect(record.split).toBe(split);
        expect(seenGroups.has(record.groupId)).toBe(false);
        seenGroups.add(record.groupId);
      }
    }
  });

  it("uses the exact runtime prompt and assistant-only typed completion", () => {
    for (const record of Object.values(splits).flat()) {
      expect(record.messages.map((message) => message.role)).toEqual(["system", "user", "assistant"]);
      expect(record.messages[0].content).toBe(systemPrompt);
      expect(JSON.parse(record.messages[1].content)).toEqual(record.input);
      expect(JSON.parse(record.messages[2].content)).toEqual(record.target);
      expect(record.target.routedUtterance.trim()).not.toBe("");
      expect(record.target.confidence).toBeGreaterThanOrEqual(0);
      expect(record.target.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("accepts every target at the production preservation and authority boundary", () => {
    for (const record of Object.values(splits).flat()) {
      expect(
        preservesProtectedRoutingDetails(record.input.transcript, record.target.routedUtterance),
        `${record.exampleId}: protected details`,
      ).toBe(true);
      expect(
        preservesModelRoutingAuthority(
          record.input.transcript,
          record.target.routedUtterance,
          { activeObjectiveKind: record.input.activeObjectiveKind as never },
        ),
        `${record.exampleId}: model authority`,
      ).toBe(true);
    }
  });

  it("routes every guarded target to its declared deterministic runtime outcome", () => {
    for (const record of Object.values(splits).flat()) {
      const failures = validateParsedOutput(record.target, {
        id: record.exampleId,
        groupId: record.groupId,
        category: "training_contract",
        language: record.language,
        tags: [],
        input: record.input as never,
        expected: {
          objectiveKind: record.target.objectiveKind as never,
          route: record.target.route as never,
        },
      }).filter((failure) => failure.startsWith("runtime:") || failure.startsWith("schema:"));
      expect(failures, record.exampleId).toEqual([]);
    }
  });

  it("keeps every unknown target as an exact conservative identity projection", () => {
    const unknowns = Object.values(splits).flat()
      .filter((record) => record.target.objectiveKind === "unknown");
    expect(unknowns.length).toBeGreaterThan(0);
    for (const record of unknowns) {
      expect(record.target.route, record.exampleId).toBe("unknown");
      expect(record.target.routedUtterance, record.exampleId).toBe(record.input.transcript);
    }
  });

  it("contains only synthetic records and never leaks a frozen live transcript", () => {
    const heldOut = new Set(modelIntentLiveCases.map((testCase) => normalize(testCase.input.transcript)));
    for (const record of Object.values(splits).flat()) {
      expect(record.privacy).toEqual({ syntheticOnly: true, containsPersonalData: false });
      expect(heldOut.has(normalize(record.input.transcript))).toBe(false);
    }
  });

  it("teaches Swedish and mixed inputs to emit canonical English routing commands", () => {
    const multilingual = Object.values(splits).flat().filter((record) => record.language !== "en");
    expect(multilingual.length).toBeGreaterThanOrEqual(20);
    for (const record of multilingual) {
      expect(normalize(record.target.routedUtterance)).not.toMatch(/\b(visa|skriv|påminn|hitta|kalendern|mejl)\b/);
    }
  });
});

function readSplit(split: "train" | "valid" | "test") {
  return readFileSync(path.join(dataRoot, `${split}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as DatasetRecord);
}

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/[^a-zåäö0-9]+/g, " ").trim();
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
