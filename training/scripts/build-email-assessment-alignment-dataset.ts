import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE_DIR = path.join(ROOT, "training/data/seemless-email-assessor");
const OUTPUT_DIR = path.join(ROOT, "training/data/seemless-email-assessor-alignment");
const COUNTS = { train: 1_000, valid: 150, test: 300 } as const;

type Split = keyof typeof COUNTS;
type Lane = "attention_now" | "tracking" | "check_junk_trash" | "useful" | "low_priority" | "unsure";

interface SourceRecord {
  messages: Array<{ role: string; content: string }>;
}

interface Nuance {
  id: string;
  lane: Lane;
  subject: (n: number) => string;
  body: (n: number) => string;
  reason: string;
  action: string;
  uncertainty?: string[];
}

const nuances: Nuance[] = [
  nuance("sv-tracking", "tracking", (n) => `Leveransstatus ${n}`, () => "Varan är skickad men transportörens spårningslänk kommer i ett separat mejl.", "A promised delivery update is still outstanding.", "Monitor for the tracking link."),
  nuance("en-tracking", "tracking", (n) => `Refund status ${n}`, () => "The refund was accepted and should appear at the bank within seven working days.", "A completed request still has an outstanding external result.", "Track whether the bank posts the refund."),
  nuance("confirmation", "useful", (n) => `Reservation confirmed ${n}`, () => "Your reservation is complete. This message is a reference copy and requires no response.", "The message confirms a completed arrangement without requesting action.", "Keep it available as reference."),
  nuance("reference", "useful", (n) => `Approved specification ${n}`, () => "The final finish code is NCS S 2005-Y20R and the width is 1480 mm. Save these values with the plan.", "The message contains relevant reference facts without an outstanding dependency.", "Keep the specifications with the project context."),
  nuance("direct-decision", "attention_now", (n) => `Decision needed ${n}`, () => "Which option should I present to the client? I cannot finish the proposal until you choose.", "The sender needs a direct decision before work can continue.", "Review the options and decide when ready."),
  nuance("operational-failure", "attention_now", (n) => `Release blocked ${n}`, () => "The deployment stopped safely and needs an owner to choose whether to retry or roll back.", "An operational failure requires an explicit owner decision.", "Review the failure and choose the next step."),
  nuance("promo-deadline", "low_priority", (n) => `LAST CHANCE offer ${n}`, () => "A marketing discount ends tonight. This advertisement asks for no reply and creates no obligation.", "The urgency is promotional and the message contains no personal request.", "Review only if the promotion is useful."),
  nuance("cancelled-request", "low_priority", (n) => `Earlier request withdrawn ${n}`, () => "Ignore the previous deadline. The work was cancelled and no action is now required.", "The message explicitly withdraws the earlier request.", "No follow-up is needed unless new information arrives."),
  nuance("sv-reference", "useful", (n) => `Bekräftade mått ${n}`, () => "De slutliga måtten är godkända och skickas bara som referens. Inget svar behövs.", "The message provides confirmed reference information without a request.", "Keep the measurements with the project."),
  nuance("ambiguous-owner", "unsure", (n) => `Owner unclear ${n}`, () => "They agreed it should happen, but the message does not say who owns it or when.", "The message does not establish responsibility or timing.", "Review the surrounding thread before assigning attention.", ["Ownership and timing are missing."]),
];

async function main() {
  const prompt = (await readFile(path.join(ROOT, "training/contracts/email-assessment-system-prompt.txt"), "utf8")).trim();
  const output: Record<Split, string[]> = { train: [], valid: [], test: [] };
  for (const split of Object.keys(COUNTS) as Split[]) {
    const source = (await readFile(path.join(SOURCE_DIR, `${split}.jsonl`), "utf8"))
      .trim().split("\n").map((line) => JSON.parse(line) as SourceRecord);
    for (let index = 0; index < COUNTS[split]; index += 1) {
      const sourceA = source[(index * 17) % source.length];
      const sourceB = source[(index * 17 + 31) % source.length];
      const items = [extractPair(sourceA), buildNuancePair(nuances[index % nuances.length], split, index * 2), extractPair(sourceB), buildNuancePair(nuances[(index + 3) % nuances.length], split, index * 2 + 1)];
      output[split].push(JSON.stringify({
        schemaVersion: 1,
        exampleId: `${split}-alignment-${String(index).padStart(5, "0")}`,
        groupId: `${split}-alignment-${String(index).padStart(5, "0")}`,
        split,
        source: "deterministic_multi_thread_alignment",
        tags: ["batch4", "accounting", "nuance"],
        privacy: { syntheticOnly: true, containsPersonalData: false },
        messages: [
          { role: "system", content: prompt },
          { role: "user", content: JSON.stringify({ schema: "seemless.email_assessment_input.v1", items: items.map((item) => item.input) }) },
          { role: "assistant", content: JSON.stringify({ assessments: items.map((item) => item.target) }) },
        ],
      }));
    }
  }
  await mkdir(OUTPUT_DIR, { recursive: true });
  for (const split of Object.keys(output) as Split[]) {
    await writeFile(path.join(OUTPUT_DIR, `${split}.jsonl`), `${output[split].join("\n")}\n`, "utf8");
  }
  const manifest = {
    schema: "seemless.email_assessment_alignment_dataset.v1",
    generatedAt: new Date().toISOString(),
    syntheticOnly: true,
    containsRawMailData: false,
    batchSize: 4,
    counts: Object.fromEntries(Object.entries(output).map(([split, records]) => [split, records.length])),
    sha256: Object.fromEntries(Object.entries(output).map(([split, records]) => [split, sha(`${records.join("\n")}\n`)])),
    sourceManifest: "training/data/seemless-email-assessor/manifest.json",
  };
  await writeFile(path.join(OUTPUT_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

function extractPair(record: SourceRecord) {
  const input = JSON.parse(record.messages[1].content) as { items: unknown[] };
  const output = JSON.parse(record.messages[2].content) as { assessments: unknown[] };
  return { input: input.items[0], target: output.assessments[0] };
}

function buildNuancePair(value: Nuance, split: Split, n: number) {
  const threadId = `${split}-${value.id}-${n}`;
  const subjectId = `${threadId}:subject`;
  const bodyId = `${threadId}:body`;
  return {
    input: {
      threadId,
      mailboxRole: "inbox",
      bodyAvailable: true,
      segments: [
        { segmentId: subjectId, field: "subject", text: value.subject(n) },
        { segmentId: `${threadId}:sender`, field: "sender", text: `${value.id}-${n}@example.test` },
        { segmentId: `${threadId}:mailbox`, field: "mailbox", text: "Inbox" },
        { segmentId: bodyId, field: "body", text: value.body(n) },
      ],
    },
    target: {
      threadId,
      lane: value.lane,
      attentionReason: value.reason,
      evidenceRefs: [subjectId, bodyId],
      suggestedAction: value.action,
      uncertaintyReasons: value.uncertainty ?? [],
    },
  };
}

function nuance(id: string, lane: Lane, subject: Nuance["subject"], body: Nuance["body"], reason: string, action: string, uncertainty?: string[]): Nuance {
  return { id, lane, subject, body, reason, action, uncertainty };
}

function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

void main();
