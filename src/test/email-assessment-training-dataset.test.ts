import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

interface TrainingRecord {
  exampleId: string;
  groupId: string;
  split: "train" | "valid" | "test";
  privacy: { syntheticOnly: boolean; containsPersonalData: boolean };
  messages: Array<{ role: string; content: string }>;
}

describe("email assessor training dataset", () => {
  it("keeps the required synthetic split sizes, group isolation, and closed target shape", () => {
    const expected = { train: 5_000, valid: 750, test: 1_500 } as const;
    const groups = new Map<string, string>();
    for (const split of Object.keys(expected) as Array<keyof typeof expected>) {
      const records = readJsonl(split);
      expect(records).toHaveLength(expected[split]);
      for (const record of records) {
        expect(record.split).toBe(split);
        expect(record.privacy).toEqual({ syntheticOnly: true, containsPersonalData: false });
        expect(record.messages.map((message) => message.role)).toEqual(["system", "user", "assistant"]);
        const previousSplit = groups.get(record.groupId);
        expect(previousSplit === undefined || previousSplit === split).toBe(true);
        groups.set(record.groupId, split);
        const user = JSON.parse(record.messages[1].content) as { items?: unknown[] };
        const target = JSON.parse(record.messages[2].content) as { assessments?: Array<Record<string, unknown>> };
        expect(user.items).toHaveLength(1);
        expect(target.assessments).toHaveLength(1);
        expect(Object.keys(target.assessments?.[0] ?? {}).sort()).toEqual([
          "attentionReason",
          "evidenceRefs",
          "lane",
          "suggestedAction",
          "threadId",
          "uncertaintyReasons",
        ]);
        expect(record.messages.some((message) => /@(?!example\.test)/.test(message.content))).toBe(false);
      }
    }
  });

  it("builds an isolated four-thread alignment corpus without private mail data", () => {
    const expected = { train: 1_000, valid: 150, test: 300 } as const;
    const groups = new Map<string, string>();
    for (const split of Object.keys(expected) as Array<keyof typeof expected>) {
      const records = readJsonlFrom("seemless-email-assessor-alignment", split);
      expect(records).toHaveLength(expected[split]);
      for (const record of records) {
        const user = JSON.parse(record.messages[1].content) as { items?: Array<{ threadId?: string }> };
        const target = JSON.parse(record.messages[2].content) as { assessments?: Array<{ threadId?: string }> };
        expect(user.items).toHaveLength(4);
        expect(target.assessments).toHaveLength(4);
        expect(new Set(user.items?.map((item) => item.threadId)).size).toBe(4);
        expect(target.assessments?.map((item) => item.threadId).sort()).toEqual(
          user.items?.map((item) => item.threadId).sort(),
        );
        expect(record.privacy).toEqual({ syntheticOnly: true, containsPersonalData: false });
        expect(record.messages.some((message) => /@(?!example\.test)/.test(message.content))).toBe(false);
        const previousSplit = groups.get(record.groupId);
        expect(previousSplit === undefined || previousSplit === split).toBe(true);
        groups.set(record.groupId, split);
      }
    }
  });
});

function readJsonl(split: string): TrainingRecord[] {
  return readJsonlFrom("seemless-email-assessor", split);
}

function readJsonlFrom(dataset: string, split: string): TrainingRecord[] {
  const file = path.join(process.cwd(), "training/data", dataset, `${split}.jsonl`);
  return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as TrainingRecord);
}
