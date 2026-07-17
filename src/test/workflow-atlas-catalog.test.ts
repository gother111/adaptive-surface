import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  COGNITIVE_GRAMMARS,
  WORKFLOW_ATLAS_CATALOG,
  WORKFLOW_ATLAS_OBJECT_TYPES,
  getAtlasObjectTypeDefinition,
  getAtlasRepresentativeWorkflow,
  getAtlasSurfaceDefinition,
  getAtlasSurfaceGrammar,
} from "@/surface-compiler";

const repoRoot = process.cwd();
const contractPath = path.join(repoRoot, "scripts/workflow-atlas/atlas-contract.json");
const generatedCatalogPath = path.join(
  repoRoot,
  "src/surface-compiler/generated/workflow-atlas-catalog.json",
);

interface BuildModule {
  renderCatalog: (catalog: unknown) => string;
  validateAtlasBuffer: (buffer: Buffer, contract?: unknown) => unknown;
  validateAtlasText: (
    text: string,
    contract: unknown,
    verifiedChecksum?: string | null,
  ) => unknown;
}

async function loadBuildModule(): Promise<BuildModule> {
  // @ts-ignore Build-only ESM intentionally stays outside the runtime TypeScript graph.
  return import("../../scripts/build-workflow-atlas-catalog.mjs") as Promise<BuildModule>;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((item) => collectKeys(item, keys));
    return keys;
  }
  if (typeof value !== "object" || value === null) return keys;
  for (const [key, child] of Object.entries(value)) {
    keys.add(key);
    collectKeys(child, keys);
  }
  return keys;
}

function listRuntimeSourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    if (entry === "test" || entry === "generated") continue;
    const absolute = path.join(root, entry);
    const stat = statSync(absolute);
    if (stat.isDirectory()) files.push(...listRuntimeSourceFiles(absolute));
    if (stat.isFile() && /\.(ts|tsx)$/.test(entry)) files.push(absolute);
  }
  return files;
}

function sha256(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function makeSyntheticAtlas() {
  const grammars = [...COGNITIVE_GRAMMARS];
  const surfaceNames = Array.from(
    { length: 12 },
    (_, index) => `Surface ${(index % grammars.length) + 1}`,
  );
  const surfaceMappings = grammars.map((grammar, index) => ({
    name: `Surface ${index + 1}`,
    workflowCount: surfaceNames.filter((name) => name === `Surface ${index + 1}`).length,
    grammar,
  }));
  const titlePrefixes = Array.from({ length: 12 }, (_, index) => `Step ${index + 1} `);
  const records = surfaceNames.map(
    (surface, index) =>
      `- \`WF-${String(index + 1).padStart(6, "0")}\` **${titlePrefixes[index]}synthetic work object** — **Trigger:** Trigger ${index + 1}. **Flow:** Step one → step two. **Output:** Output ${index + 1}. **Surface:** ${surface}.`,
  );
  const surfaceRows = surfaceMappings.map(
    (surface) => `| ${surface.name} | ${surface.workflowCount} |`,
  );
  const text = [
    "---",
    'title: "Synthetic Atlas"',
    'version: "1.0"',
    'generated: "2026-01-01"',
    "workflow_count: 12",
    "domain_count: 1",
    "subdomain_count: 1",
    'format: "Markdown; one normalized workflow per bullet"',
    "---",
    "",
    "## Domain index",
    "",
    "| # | Domain | Mode | Subdomains | Workflows |",
    "|---:|---|---|---:|---:|",
    "| 01 | [Synthetic Domain](#domain-01) | `technical` | 1 | 12 |",
    "",
    "## Workflow corpus",
    "",
    "## 01. Synthetic Domain",
    "",
    "### 01.01 synthetic work",
    "",
    ...records,
    "",
    "## Validation summary",
    "",
    "- Workflow records: **12**",
    "- Domains: **1**",
    "- Subdomains: **1**",
    "- Unique full-record fingerprints: **12**",
    "- Workflow-object types: **1**",
    "- Adaptive surface types: **8**",
    "",
    "### Workflow-object distribution",
    "",
    "| Object type | Workflows |",
    "|---|---:|",
    "| `sample` | 12 |",
    "",
    "### Adaptive-surface distribution",
    "",
    "| Surface | Workflows |",
    "|---|---:|",
    ...surfaceRows,
    "",
    "## Extension grammar",
    "",
  ].join("\n");
  const contract = {
    schemaVersion: 1,
    source: {
      fileName: "synthetic-atlas.md",
      title: "Synthetic Atlas",
      version: "1.0",
      generated: "2026-01-01",
      sha256: sha256(text),
      workflowCount: 12,
      domainCount: 1,
      subdomainCount: 1,
      workflowsPerSubdomain: 12,
      workflowsPerObject: 12,
      objectTypeCount: 1,
      surfaceTypeCount: 8,
    },
    cognitiveGrammars: grammars,
    objectTypes: [{ name: "sample", workflowCount: 12 }],
    objectTypeSignatures: [{
      name: "sample",
      titlePrefixes,
      surfaces: surfaceNames,
    }],
    surfaceMappings,
  };
  return { text, contract };
}

function withChecksum<T extends { source: { sha256: string } }>(contract: T, text: string): T {
  return {
    ...contract,
    source: { ...contract.source, sha256: sha256(text) },
  };
}

describe("Workflow Atlas build-time catalog", () => {
  it("covers all 64,800 workflows, 14 object types, 90 domains, and 94 surfaces exactly once", () => {
    expect(WORKFLOW_ATLAS_CATALOG.source).toMatchObject({
      sha256: "36f4e467f81881c016a9b4df4a5b94548d2be0da35296edc4dd3ad0d77f8a4ca",
      workflowCount: 64_800,
      domainCount: 90,
      subdomainCount: 900,
      workflowsPerSubdomain: 72,
      workflowsPerObject: 12,
      objectTypeCount: 14,
      surfaceTypeCount: 94,
      rawAtlasIncluded: false,
      retainedWorkflowFields: ["id", "title", "surface", "objectType"],
    });
    expect(WORKFLOW_ATLAS_CATALOG.domains).toHaveLength(90);
    expect(WORKFLOW_ATLAS_CATALOG.domains.every((domain) => domain.subdomainCount === 10)).toBe(true);
    expect(WORKFLOW_ATLAS_CATALOG.domains.every((domain) => domain.workflowCount === 720)).toBe(true);
    expect(WORKFLOW_ATLAS_CATALOG.objectTypes).toHaveLength(14);
    expect(sum(WORKFLOW_ATLAS_CATALOG.objectTypes.map((item) => item.workflowCount))).toBe(64_800);
    expect(
      new Set(
        WORKFLOW_ATLAS_CATALOG.objectTypes.map(
          (item) => item.representativeWorkflow.workflowId,
        ),
      ).size,
    ).toBe(14);
    for (const objectType of WORKFLOW_ATLAS_CATALOG.objectTypes) {
      expect(objectType.representativeWorkflow.objectType).toBe(objectType.name);
      expect(getAtlasObjectTypeDefinition(objectType.name)).toEqual(objectType);
      expect(
        getAtlasRepresentativeWorkflow(objectType.representativeWorkflow.workflowId),
      ).toEqual(objectType.representativeWorkflow);
    }
    expect(WORKFLOW_ATLAS_CATALOG.surfaces).toHaveLength(94);
    expect(new Set(WORKFLOW_ATLAS_CATALOG.surfaces.map((surface) => surface.name)).size).toBe(94);
    expect(
      new Set(
        WORKFLOW_ATLAS_CATALOG.surfaces.map(
          (surface) => surface.representativeWorkflow.workflowId,
        ),
      ).size,
    ).toBe(94);
    expect(sum(WORKFLOW_ATLAS_CATALOG.surfaces.map((surface) => surface.workflowCount))).toBe(64_800);
    expect(WORKFLOW_ATLAS_CATALOG.cognitiveGrammars).toEqual(COGNITIVE_GRAMMARS);
    expect(WORKFLOW_ATLAS_CATALOG.grammarCoverage.map((item) => item.grammar)).toEqual(COGNITIVE_GRAMMARS);
    expect(sum(WORKFLOW_ATLAS_CATALOG.grammarCoverage.map((item) => item.surfaceCount))).toBe(94);
    expect(sum(WORKFLOW_ATLAS_CATALOG.grammarCoverage.map((item) => item.workflowCount))).toBe(64_800);
    for (const coverage of WORKFLOW_ATLAS_CATALOG.grammarCoverage) {
      const mapped = WORKFLOW_ATLAS_CATALOG.surfaces.filter((surface) => surface.grammar === coverage.grammar);
      expect(coverage.surfaceCount).toBe(mapped.length);
      expect(coverage.workflowCount).toBe(sum(mapped.map((surface) => surface.workflowCount)));
    }
  });

  it("maps the research anchor surfaces to the intended eight stable grammars", () => {
    expect(getAtlasSurfaceGrammar("Catch-up Summary")).toBe("orient");
    expect(getAtlasSurfaceGrammar("Research Workspace")).toBe("investigate");
    expect(getAtlasSurfaceGrammar("Comparison Table")).toBe("compare");
    expect(getAtlasSurfaceGrammar("Message Composer")).toBe("compose");
    expect(getAtlasSurfaceGrammar("Plan Builder")).toBe("sequence");
    expect(getAtlasSurfaceGrammar("Infinite Canvas")).toBe("spatialize");
    expect(getAtlasSurfaceGrammar("Project Cockpit")).toBe("monitor");
    expect(getAtlasSurfaceGrammar("Approval Flow")).toBe("commit");
    expect(getAtlasSurfaceGrammar("Unknown Surface")).toBeNull();
    expect(
      getAtlasSurfaceDefinition("Research Workspace")?.representativeWorkflow,
    ).toMatchObject({
      workflowId: "WF-000003",
      objectType: "decision",
    });
    expect(
      getAtlasObjectTypeDefinition("research").representativeWorkflow,
    ).toMatchObject({
      workflowId: "WF-000013",
      objectType: "research",
    });

    for (const surface of WORKFLOW_ATLAS_CATALOG.surfaces) {
      expect(getAtlasSurfaceDefinition(surface.name)).toEqual(surface);
      expect(surface.representativeWorkflow.workflowId).toMatch(/^WF-\d{6}$/);
      expect(surface.representativeWorkflow.title.length).toBeGreaterThan(0);
      expect(surface.representativeWorkflow.surface).toBe(surface.name);
      expect(
        WORKFLOW_ATLAS_CATALOG.objectTypes.map((item) => item.name),
      ).toContain(surface.representativeWorkflow.objectType);
      expect(
        getAtlasRepresentativeWorkflow(surface.representativeWorkflow.workflowId),
      ).toEqual(surface.representativeWorkflow);
    }
  });

  it("proves one deterministic representative workflow for every Atlas object type", () => {
    const expected = {
      case: ["WF-000061", "Case File"],
      communication: ["WF-000781", "Audience Map"],
      creative: ["WF-021649", "Creative Studio"],
      data: ["WF-000049", "Metric Studio"],
      decision: ["WF-000001", "Decision Brief"],
      learning: ["WF-014449", "Assessment Panel"],
      plan: ["WF-000025", "Plan Builder"],
      policy: ["WF-050425", "Policy Workspace"],
      project: ["WF-000769", "Project Intake"],
      record: ["WF-000757", "Record Inbox"],
      research: ["WF-000013", "Research Workspace"],
      schedule: ["WF-001489", "Scheduler"],
      system: ["WF-000037", "Decision Brief"],
      transaction: ["WF-005809", "Transaction Form"],
    } as const;

    for (const [objectType, [workflowId, surface]] of Object.entries(expected)) {
      expect(getAtlasObjectTypeDefinition(
        objectType as keyof typeof expected,
      ).representativeWorkflow).toMatchObject({
        workflowId,
        surface,
        objectType,
      });
    }
  });

  it("retains no raw Trigger, Flow, or Output prose and never loads the raw Atlas from runtime source", () => {
    const catalogKeys = collectKeys(WORKFLOW_ATLAS_CATALOG);
    expect(catalogKeys.has("trigger")).toBe(false);
    expect(catalogKeys.has("flow")).toBe(false);
    expect(catalogKeys.has("output")).toBe(false);
    expect(JSON.stringify(WORKFLOW_ATLAS_CATALOG)).not.toContain("/Users/");
    expect(statSync(generatedCatalogPath).size).toBeLessThanOrEqual(128 * 1024);
    expect(existsSync(path.join(repoRoot, "master_computer_workflow_atlas.md"))).toBe(false);

    for (const sourceFile of listRuntimeSourceFiles(path.join(repoRoot, "src"))) {
      const source = readFileSync(sourceFile, "utf8");
      expect(source).not.toMatch(/master_computer_workflow_atlas\.md/);
      expect(source).not.toMatch(/readFileSync\([^)]*atlas/i);
    }
  });

  it("keeps the generated catalog aligned with the pinned build-time contract", () => {
    const contract = JSON.parse(readFileSync(contractPath, "utf8"));
    expect(contract.source.sha256).toBe(WORKFLOW_ATLAS_CATALOG.source.sha256);
    expect(contract.objectTypes).toEqual(
      WORKFLOW_ATLAS_CATALOG.objectTypes.map(({ name, workflowCount }) => ({
        name,
        workflowCount,
      })),
    );
    expect(
      contract.surfaceMappings
        .map(({ name, workflowCount, grammar }: { name: string; workflowCount: number; grammar: string }) => ({
          name,
          workflowCount,
          grammar,
        }))
        .sort((left: { name: string }, right: { name: string }) =>
          left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
        ),
    ).toEqual(
      WORKFLOW_ATLAS_CATALOG.surfaces.map(({ name, workflowCount, grammar }) => ({ name, workflowCount, grammar })),
    );
  });

  it("deep-freezes the validated runtime catalog and lookup results", () => {
    const surface = getAtlasSurfaceDefinition("Comparison Table");
    const objectType = getAtlasObjectTypeDefinition("decision");

    expect(Object.isFrozen(WORKFLOW_ATLAS_CATALOG)).toBe(true);
    expect(Object.isFrozen(WORKFLOW_ATLAS_OBJECT_TYPES)).toBe(true);
    expect(Object.isFrozen(WORKFLOW_ATLAS_CATALOG.source)).toBe(true);
    expect(Object.isFrozen(WORKFLOW_ATLAS_CATALOG.surfaces)).toBe(true);
    expect(Object.isFrozen(surface)).toBe(true);
    expect(Object.isFrozen(surface?.representativeWorkflow)).toBe(true);
    expect(Object.isFrozen(objectType)).toBe(true);
    expect(() => {
      (surface as unknown as { grammar: string }).grammar = "orient";
    }).toThrow(TypeError);
    expect(getAtlasSurfaceGrammar("Comparison Table")).toBe("compare");
    expect(getAtlasObjectTypeDefinition("unknown-object-type")).toBeNull();
  });

  it("validates deterministically and fails closed on checksum, schema, ID, and distribution mutations", async () => {
    const { validateAtlasBuffer, validateAtlasText, renderCatalog } = await loadBuildModule();
    const fixture = makeSyntheticAtlas();
    const first = validateAtlasBuffer(Buffer.from(fixture.text, "utf8"), fixture.contract);
    const second = validateAtlasBuffer(Buffer.from(fixture.text, "utf8"), fixture.contract);
    expect(renderCatalog(first)).toBe(renderCatalog(second));

    expect(() =>
      validateAtlasBuffer(Buffer.from(`${fixture.text}\n`, "utf8"), fixture.contract),
    ).toThrow(/source SHA-256/);
    expect(() =>
      validateAtlasText(`${fixture.text}\n`, fixture.contract, fixture.contract.source.sha256),
    ).toThrow(/source SHA-256/);

    const malformed = fixture.text.replace("**Flow:** Step one", "**Steps:** Step one");
    expect(() =>
      validateAtlasBuffer(Buffer.from(malformed, "utf8"), withChecksum(fixture.contract, malformed)),
    ).toThrow(/Malformed workflow record/);

    const duplicateId = fixture.text.replace("WF-000008", "WF-000007");
    expect(() =>
      validateAtlasBuffer(Buffer.from(duplicateId, "utf8"), withChecksum(fixture.contract, duplicateId)),
    ).toThrow(/workflow ID/);

    const wrongDistribution = fixture.text.replace("| Surface 8 | 1 |", "| Surface 8 | 2 |");
    expect(() =>
      validateAtlasBuffer(
        Buffer.from(wrongDistribution, "utf8"),
        withChecksum(fixture.contract, wrongDistribution),
      ),
    ).toThrow(/declared adaptive-surface distribution/);

    const wrongObjectPrefix = fixture.text.replace(
      "**Step 6 synthetic work object**",
      "**Unexpected synthetic work object**",
    );
    expect(() =>
      validateAtlasBuffer(
        Buffer.from(wrongObjectPrefix, "utf8"),
        withChecksum(fixture.contract, wrongObjectPrefix),
      ),
    ).toThrow(/object signature matches/);

    const wrongSurfaceSequence = fixture.text
      .replace("**Surface:** Surface 1.", "**Surface:** Temporary Surface.")
      .replace("**Surface:** Surface 2.", "**Surface:** Surface 1.")
      .replace("**Surface:** Temporary Surface.", "**Surface:** Surface 2.");
    expect(() =>
      validateAtlasBuffer(
        Buffer.from(wrongSurfaceSequence, "utf8"),
        withChecksum(fixture.contract, wrongSurfaceSequence),
      ),
    ).toThrow(/object signature matches/);

    const mismatchedWorkObject = fixture.text.replace(
      "**Step 6 synthetic work object**",
      "**Step 6 different work object**",
    );
    expect(() =>
      validateAtlasBuffer(
        Buffer.from(mismatchedWorkObject, "utf8"),
        withChecksum(fixture.contract, mismatchedWorkObject),
      ),
    ).toThrow(/object signature matches/);
  });
});
