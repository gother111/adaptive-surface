#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(moduleDir, "..");
const contractPath = path.join(moduleDir, "workflow-atlas", "atlas-contract.json");
const defaultOutputPath = path.join(
  repoRoot,
  "src",
  "surface-compiler",
  "generated",
  "workflow-atlas-catalog.json",
);

const CANONICAL_GRAMMARS = [
  "orient",
  "investigate",
  "compare",
  "compose",
  "sequence",
  "spatialize",
  "monitor",
  "commit",
];
const MAX_CATALOG_BYTES = 128 * 1024;

export class AtlasValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "AtlasValidationError";
  }
}

export const ATLAS_CONTRACT = Object.freeze(readJson(contractPath));

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function validateAtlasBuffer(buffer, contract = ATLAS_CONTRACT) {
  assert(Buffer.isBuffer(buffer), "Atlas source must be read as bytes.");
  validateContract(contract);

  const actualChecksum = sha256(buffer);
  assertEqual(actualChecksum, contract.source.sha256, "source SHA-256");

  const text = buffer.toString("utf8");
  assert(!text.includes("\uFFFD"), "Atlas source is not valid UTF-8.");
  return validateAtlasText(text, contract, actualChecksum);
}

export function validateAtlasText(text, contract, verifiedChecksum = null) {
  validateContract(contract);
  assert(typeof text === "string" && text.length > 0, "Atlas source is empty.");
  const actualChecksum = sha256(Buffer.from(text, "utf8"));
  assertEqual(actualChecksum, contract.source.sha256, "source SHA-256");
  if (verifiedChecksum !== null) {
    assertEqual(actualChecksum, verifiedChecksum, "verified source SHA-256");
  }

  const lines = text.split(/\r?\n/);
  const frontmatter = parseFrontmatter(lines);
  validateFrontmatter(frontmatter, contract.source);

  const domainIndex = [];
  const domainIndexById = new Map();
  const domainStats = new Map();
  const subdomainStats = new Map();
  const subdomainRecords = new Map();
  const recordIds = new Set();
  const recordLines = new Set();
  const derivedSurfaceCounts = new Map();
  const representatives = new Map();
  const objectTable = new Map();
  const surfaceTable = new Map();
  const validationSummary = new Map();

  let currentDomainId = null;
  let currentSubdomainId = null;
  let distributionSection = null;
  let recordCount = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;

    const domainIndexMatch = line.match(
      /^\| (\d{2}) \| \[(.+?)\]\(#domain-(\d{2})\) \| `([a-z]+)` \| ([\d,]+) \| ([\d,]+) \|$/,
    );
    if (domainIndexMatch) {
      const [, id, name, anchorId, mode, subdomainCountRaw, workflowCountRaw] = domainIndexMatch;
      assertEqual(anchorId, id, `domain ${id} index anchor at line ${lineNumber}`);
      assert(!domainIndexById.has(id), `Duplicate domain index row ${id} at line ${lineNumber}.`);
      const entry = {
        id,
        name,
        mode,
        subdomainCount: parseCount(subdomainCountRaw, `domain ${id} subdomain count`),
        workflowCount: parseCount(workflowCountRaw, `domain ${id} workflow count`),
      };
      domainIndex.push(entry);
      domainIndexById.set(id, entry);
      continue;
    }

    const domainHeadingMatch = line.match(/^## (\d{2})\. (.+)$/);
    if (domainHeadingMatch) {
      const [, id, name] = domainHeadingMatch;
      assert(!domainStats.has(id), `Duplicate domain heading ${id} at line ${lineNumber}.`);
      domainStats.set(id, { id, name, subdomainIds: new Set(), workflowCount: 0 });
      currentDomainId = id;
      currentSubdomainId = null;
      distributionSection = null;
      continue;
    }

    const subdomainHeadingMatch = line.match(/^### (\d{2})\.(\d{2}) (.+)$/);
    if (subdomainHeadingMatch) {
      const [, domainId, localId, name] = subdomainHeadingMatch;
      assertEqual(currentDomainId, domainId, `subdomain ${domainId}.${localId} parent at line ${lineNumber}`);
      const id = `${domainId}.${localId}`;
      assert(!subdomainStats.has(id), `Duplicate subdomain heading ${id} at line ${lineNumber}.`);
      subdomainStats.set(id, { id, domainId, localId, name, workflowCount: 0 });
      subdomainRecords.set(id, []);
      domainStats.get(domainId).subdomainIds.add(id);
      currentSubdomainId = id;
      continue;
    }

    if (line === "### Workflow-object distribution") {
      distributionSection = "object";
      continue;
    }
    if (line === "### Adaptive-surface distribution") {
      distributionSection = "surface";
      continue;
    }
    if (line.startsWith("## ") && distributionSection !== null) {
      distributionSection = null;
    }

    if (distributionSection === "object") {
      const objectMatch = line.match(/^\| `([^`]+)` \| ([\d,]+) \|$/);
      if (objectMatch) {
        const [, name, countRaw] = objectMatch;
        addUniqueCount(objectTable, name, countRaw, `object distribution at line ${lineNumber}`);
      }
    }
    if (distributionSection === "surface") {
      const surfaceMatch = line.match(/^\| (.+?) \| ([\d,]+) \|$/);
      if (surfaceMatch) {
        const [, name, countRaw] = surfaceMatch;
        addUniqueCount(surfaceTable, name, countRaw, `surface distribution at line ${lineNumber}`);
      }
    }

    const summaryMatch = line.match(
      /^- (Workflow records|Domains|Subdomains|Unique full-record fingerprints|Workflow-object types|Adaptive surface types): \*\*([\d,]+)\*\*$/,
    );
    if (summaryMatch) {
      const [, label, countRaw] = summaryMatch;
      addUniqueCount(validationSummary, label, countRaw, `validation summary at line ${lineNumber}`);
      continue;
    }

    if (!line.startsWith("- `WF-")) continue;

    const recordMatch = line.match(
      /^- `(WF-\d{6})` \*\*(.+?)\*\* — \*\*Trigger:\*\* (.+?) \*\*Flow:\*\* (.+?) \*\*Output:\*\* (.+?) \*\*Surface:\*\* ([^.]+)\.$/,
    );
    assert(recordMatch, `Malformed workflow record at line ${lineNumber}.`);
    assert(currentDomainId !== null, `Workflow record at line ${lineNumber} has no domain.`);
    assert(currentSubdomainId !== null, `Workflow record at line ${lineNumber} has no subdomain.`);

    const [, workflowId, title, trigger, flow, output, surface] = recordMatch;
    assertNonBlank(title, `workflow title at line ${lineNumber}`);
    assertNonBlank(trigger, `workflow trigger at line ${lineNumber}`);
    assertNonBlank(flow, `workflow flow at line ${lineNumber}`);
    assertNonBlank(output, `workflow output at line ${lineNumber}`);
    assertNonBlank(surface, `workflow surface at line ${lineNumber}`);

    recordCount += 1;
    const expectedId = `WF-${String(recordCount).padStart(6, "0")}`;
    assertEqual(workflowId, expectedId, `workflow ID at line ${lineNumber}`);
    assert(!recordIds.has(workflowId), `Duplicate workflow ID ${workflowId} at line ${lineNumber}.`);
    assert(!recordLines.has(line), `Duplicate full workflow record at line ${lineNumber}.`);
    recordIds.add(workflowId);
    recordLines.add(line);

    domainStats.get(currentDomainId).workflowCount += 1;
    subdomainStats.get(currentSubdomainId).workflowCount += 1;
    subdomainRecords.get(currentSubdomainId).push({
      workflowId,
      title,
      surface,
      lineNumber,
    });
    derivedSurfaceCounts.set(surface, (derivedSurfaceCounts.get(surface) ?? 0) + 1);
    if (!representatives.has(surface)) {
      representatives.set(surface, { workflowId, title, surface });
    }
  }

  const objectClassification = classifyWorkflowObjectBlocks({
    contract,
    subdomainRecords,
  });

  validateCountsAndCoverage({
    contract,
    domainIndex,
    domainIndexById,
    domainStats,
    subdomainStats,
    recordCount,
    recordIds,
    recordLines,
    derivedSurfaceCounts,
    representatives,
    objectClassification,
    objectTable,
    surfaceTable,
    validationSummary,
  });

  return buildCatalog({
    contract,
    checksum: actualChecksum,
    domainIndex,
    representatives,
    objectClassification,
  });
}

export function renderCatalog(catalog) {
  const rendered = `${JSON.stringify(catalog, null, 2)}\n`;
  assert(
    Buffer.byteLength(rendered, "utf8") <= MAX_CATALOG_BYTES,
    `Generated catalog exceeds ${MAX_CATALOG_BYTES} bytes.`,
  );
  return rendered;
}

function buildCatalog({
  contract,
  checksum,
  domainIndex,
  representatives,
  objectClassification,
}) {
  const objectTypes = contract.objectTypes
    .map((item) => ({
      ...item,
      representativeWorkflow: objectClassification.objectRepresentatives.get(item.name),
    }))
    .sort((left, right) => compareText(left.name, right.name));
  const surfaces = contract.surfaceMappings
    .map((item) => {
      const representative = representatives.get(item.name);
      assert(representative, `Missing representative workflow for ${item.name}.`);
      const objectType = objectClassification.workflowObjectTypes.get(
        representative.workflowId,
      );
      assert(
        objectType,
        `Representative workflow ${representative.workflowId} has no proven object type.`,
      );
      return {
        name: item.name,
        workflowCount: item.workflowCount,
        grammar: item.grammar,
        representativeWorkflow: {
          ...representative,
          objectType,
        },
      };
    })
    .sort((left, right) => compareText(left.name, right.name));

  const grammarCoverage = contract.cognitiveGrammars.map((grammar) => {
    const mapped = surfaces.filter((surface) => surface.grammar === grammar);
    return {
      grammar,
      surfaceCount: mapped.length,
      workflowCount: sum(mapped.map((surface) => surface.workflowCount)),
    };
  });

  return {
    schemaVersion: 1,
    source: {
      fileName: contract.source.fileName,
      title: contract.source.title,
      version: contract.source.version,
      generated: contract.source.generated,
      sha256: checksum,
      workflowCount: contract.source.workflowCount,
      domainCount: contract.source.domainCount,
      subdomainCount: contract.source.subdomainCount,
      workflowsPerSubdomain: contract.source.workflowsPerSubdomain,
      workflowsPerObject: contract.source.workflowsPerObject,
      objectTypeCount: contract.source.objectTypeCount,
      surfaceTypeCount: contract.source.surfaceTypeCount,
      rawAtlasIncluded: false,
      retainedWorkflowFields: ["id", "title", "surface", "objectType"],
    },
    cognitiveGrammars: [...contract.cognitiveGrammars],
    grammarCoverage,
    domains: domainIndex.map((domain) => ({ ...domain })),
    objectTypes,
    surfaces,
  };
}

function classifyWorkflowObjectBlocks({ contract, subdomainRecords }) {
  const blockSize = contract.source.workflowsPerObject;
  const blocksPerSubdomain = contract.source.workflowsPerSubdomain / blockSize;
  const workflowObjectTypes = new Map();
  const objectRepresentatives = new Map();
  const derivedObjectCounts = new Map();

  for (const [subdomainId, records] of subdomainRecords) {
    assertEqual(
      records.length,
      contract.source.workflowsPerSubdomain,
      `subdomain ${subdomainId} object-block workflow count`,
    );
    const seenObjectTypes = new Set();

    for (let offset = 0; offset < records.length; offset += blockSize) {
      const block = records.slice(offset, offset + blockSize);
      const matches = contract.objectTypeSignatures.filter((signature) =>
        matchesObjectTypeSignature(block, signature),
      );
      const firstWorkflowId = block[0]?.workflowId ?? `offset ${offset}`;
      assertEqual(
        matches.length,
        1,
        `object signature matches for ${firstWorkflowId} in subdomain ${subdomainId}`,
      );
      const objectType = matches[0].name;
      assert(
        !seenObjectTypes.has(objectType),
        `Subdomain ${subdomainId} repeats object type ${objectType}.`,
      );
      seenObjectTypes.add(objectType);

      for (const record of block) {
        assert(
          !workflowObjectTypes.has(record.workflowId),
          `Workflow ${record.workflowId} was classified more than once.`,
        );
        workflowObjectTypes.set(record.workflowId, objectType);
        derivedObjectCounts.set(
          objectType,
          (derivedObjectCounts.get(objectType) ?? 0) + 1,
        );
      }

      if (!objectRepresentatives.has(objectType)) {
        const representative = block[0];
        assert(representative, `Object block ${firstWorkflowId} is empty.`);
        objectRepresentatives.set(objectType, {
          workflowId: representative.workflowId,
          title: representative.title,
          surface: representative.surface,
          objectType,
        });
      }
    }

    assertEqual(
      seenObjectTypes.size,
      blocksPerSubdomain,
      `distinct object types in subdomain ${subdomainId}`,
    );
  }

  const expectedObjects = new Map(
    contract.objectTypes.map((item) => [item.name, item.workflowCount]),
  );
  assertCountMapsEqual(
    derivedObjectCounts,
    expectedObjects,
    "derived workflow-object distribution",
  );
  assertEqual(
    workflowObjectTypes.size,
    contract.source.workflowCount,
    "classified workflow-object count",
  );
  assertEqual(
    objectRepresentatives.size,
    contract.source.objectTypeCount,
    "object representative count",
  );

  return {
    workflowObjectTypes,
    objectRepresentatives,
    derivedObjectCounts,
  };
}

function matchesObjectTypeSignature(block, signature) {
  if (block.length !== signature.surfaces.length) return false;
  let workObjectLabel = null;

  for (let index = 0; index < block.length; index += 1) {
    const record = block[index];
    const prefix = signature.titlePrefixes[index];
    if (record.surface !== signature.surfaces[index]) return false;
    if (!record.title.startsWith(prefix)) return false;
    const label = record.title.slice(prefix.length);
    if (label.trim().length === 0) return false;
    if (workObjectLabel === null) {
      workObjectLabel = label;
    } else if (label !== workObjectLabel) {
      return false;
    }
  }

  return true;
}

function validateCountsAndCoverage({
  contract,
  domainIndex,
  domainIndexById,
  domainStats,
  subdomainStats,
  recordCount,
  recordIds,
  recordLines,
  derivedSurfaceCounts,
  representatives,
  objectClassification,
  objectTable,
  surfaceTable,
  validationSummary,
}) {
  const source = contract.source;
  const subdomainsPerDomain = source.subdomainCount / source.domainCount;
  const workflowsPerDomain = subdomainsPerDomain * source.workflowsPerSubdomain;
  assert(Number.isInteger(subdomainsPerDomain), "Contract subdomains are not evenly distributed across domains.");

  assertEqual(recordCount, source.workflowCount, "workflow record count");
  assertEqual(recordIds.size, source.workflowCount, "unique workflow ID count");
  assertEqual(recordLines.size, source.workflowCount, "unique full-record count");
  assertEqual(domainIndex.length, source.domainCount, "domain index row count");
  assertEqual(domainStats.size, source.domainCount, "domain heading count");
  assertEqual(subdomainStats.size, source.subdomainCount, "subdomain heading count");

  const expectedDomainOrder = Array.from({ length: source.domainCount }, (_, index) =>
    String(index + 1).padStart(2, "0"),
  );
  const expectedSubdomainOrder = expectedDomainOrder.flatMap((domainId) =>
    Array.from(
      { length: subdomainsPerDomain },
      (_, index) => `${domainId}.${String(index + 1).padStart(2, "0")}`,
    ),
  );
  assertArrayEqual(domainIndex.map((domain) => domain.id), expectedDomainOrder, "domain index order");
  assertArrayEqual([...domainStats.keys()], expectedDomainOrder, "domain heading order");
  assertArrayEqual([...subdomainStats.keys()], expectedSubdomainOrder, "subdomain heading order");

  for (let domainNumber = 1; domainNumber <= source.domainCount; domainNumber += 1) {
    const id = String(domainNumber).padStart(2, "0");
    const indexEntry = domainIndexById.get(id);
    const stats = domainStats.get(id);
    assert(indexEntry, `Missing domain index row ${id}.`);
    assert(stats, `Missing domain heading ${id}.`);
    assertEqual(indexEntry.name, stats.name, `domain ${id} name`);
    assertEqual(indexEntry.subdomainCount, subdomainsPerDomain, `domain ${id} index subdomain count`);
    assertEqual(indexEntry.workflowCount, workflowsPerDomain, `domain ${id} index workflow count`);
    assertEqual(stats.subdomainIds.size, subdomainsPerDomain, `domain ${id} subdomain coverage`);
    assertEqual(stats.workflowCount, workflowsPerDomain, `domain ${id} workflow coverage`);

    for (let localNumber = 1; localNumber <= subdomainsPerDomain; localNumber += 1) {
      const subdomainId = `${id}.${String(localNumber).padStart(2, "0")}`;
      const subdomain = subdomainStats.get(subdomainId);
      assert(subdomain, `Missing subdomain ${subdomainId}.`);
      assertEqual(
        subdomain.workflowCount,
        source.workflowsPerSubdomain,
        `subdomain ${subdomainId} workflow coverage`,
      );
    }
  }

  const expectedObjects = new Map(contract.objectTypes.map((item) => [item.name, item.workflowCount]));
  const expectedSurfaces = new Map(contract.surfaceMappings.map((item) => [item.name, item.workflowCount]));
  assertCountMapsEqual(objectTable, expectedObjects, "workflow-object distribution");
  assertCountMapsEqual(surfaceTable, expectedSurfaces, "declared adaptive-surface distribution");
  assertCountMapsEqual(derivedSurfaceCounts, expectedSurfaces, "derived adaptive-surface distribution");
  assertEqual(representatives.size, source.surfaceTypeCount, "surface representative count");
  assertEqual(
    objectClassification.objectRepresentatives.size,
    source.objectTypeCount,
    "object representative count",
  );

  const expectedSummary = new Map([
    ["Workflow records", source.workflowCount],
    ["Domains", source.domainCount],
    ["Subdomains", source.subdomainCount],
    ["Unique full-record fingerprints", source.workflowCount],
    ["Workflow-object types", source.objectTypeCount],
    ["Adaptive surface types", source.surfaceTypeCount],
  ]);
  assertCountMapsEqual(validationSummary, expectedSummary, "validation summary");
}

function validateContract(contract) {
  assert(contract && typeof contract === "object", "Atlas contract must be an object.");
  assertEqual(contract.schemaVersion, 1, "contract schemaVersion");
  assert(contract.source && typeof contract.source === "object", "Contract source metadata is missing.");
  assert(
    /^[a-f0-9]{64}$/.test(contract.source.sha256),
    "Contract source SHA-256 must be a lowercase 64-character digest.",
  );

  assertArrayEqual(contract.cognitiveGrammars, CANONICAL_GRAMMARS, "cognitive grammar contract");
  assertEqual(contract.objectTypes.length, contract.source.objectTypeCount, "contract object type count");
  assertEqual(
    contract.objectTypeSignatures.length,
    contract.source.objectTypeCount,
    "contract object signature count",
  );
  assertEqual(contract.surfaceMappings.length, contract.source.surfaceTypeCount, "contract surface type count");
  assert(
    contract.source.workflowsPerSubdomain % contract.source.workflowsPerObject === 0,
    "Contract workflows per subdomain must divide into complete object blocks.",
  );

  const objectNames = new Set();
  for (const objectType of contract.objectTypes) {
    assertNonBlank(objectType.name, "contract object type name");
    assertPositiveInteger(objectType.workflowCount, `contract object ${objectType.name} count`);
    assert(!objectNames.has(objectType.name), `Duplicate contract object type ${objectType.name}.`);
    objectNames.add(objectType.name);
    assert(
      objectType.workflowCount % contract.source.workflowsPerObject === 0,
      `Contract object ${objectType.name} count does not divide into complete object blocks.`,
    );
  }
  assertEqual(
    sum(contract.objectTypes.map((item) => item.workflowCount)),
    contract.source.workflowCount,
    "contract object distribution total",
  );

  const signatureNames = new Set();
  const signatureKeys = new Set();
  for (const signature of contract.objectTypeSignatures) {
    assertNonBlank(signature.name, "contract object signature name");
    assert(
      objectNames.has(signature.name),
      `Object signature ${signature.name} has no declared object type.`,
    );
    assert(
      !signatureNames.has(signature.name),
      `Duplicate object signature ${signature.name}.`,
    );
    signatureNames.add(signature.name);
    assert(
      Array.isArray(signature.titlePrefixes),
      `Object signature ${signature.name} titlePrefixes must be an array.`,
    );
    assert(
      Array.isArray(signature.surfaces),
      `Object signature ${signature.name} surfaces must be an array.`,
    );
    assertEqual(
      signature.titlePrefixes.length,
      contract.source.workflowsPerObject,
      `object signature ${signature.name} title-prefix count`,
    );
    assertEqual(
      signature.surfaces.length,
      contract.source.workflowsPerObject,
      `object signature ${signature.name} surface count`,
    );
    for (const prefix of signature.titlePrefixes) {
      assertNonBlank(prefix, `object signature ${signature.name} title prefix`);
    }
    for (const surface of signature.surfaces) {
      assertNonBlank(surface, `object signature ${signature.name} surface`);
    }
    const signatureKey = JSON.stringify({
      titlePrefixes: signature.titlePrefixes,
      surfaces: signature.surfaces,
    });
    assert(
      !signatureKeys.has(signatureKey),
      `Object signature ${signature.name} duplicates another lifecycle signature.`,
    );
    signatureKeys.add(signatureKey);
  }
  assertArrayEqual(
    [...signatureNames].sort(compareText),
    [...objectNames].sort(compareText),
    "object signature names",
  );

  const surfaceNames = new Set();
  const usedGrammars = new Set();
  for (const surface of contract.surfaceMappings) {
    assertNonBlank(surface.name, "contract surface name");
    assertPositiveInteger(surface.workflowCount, `contract surface ${surface.name} count`);
    assert(
      contract.cognitiveGrammars.includes(surface.grammar),
      `Unknown cognitive grammar ${surface.grammar} for ${surface.name}.`,
    );
    assert(!surfaceNames.has(surface.name), `Duplicate contract surface mapping ${surface.name}.`);
    surfaceNames.add(surface.name);
    usedGrammars.add(surface.grammar);
  }
  assertEqual(
    sum(contract.surfaceMappings.map((item) => item.workflowCount)),
    contract.source.workflowCount,
    "contract surface distribution total",
  );
  for (const signature of contract.objectTypeSignatures) {
    for (const surface of signature.surfaces) {
      assert(
        surfaceNames.has(surface),
        `Object signature ${signature.name} references unknown surface ${surface}.`,
      );
    }
  }
  assertArrayEqual([...usedGrammars].sort(compareText), [...CANONICAL_GRAMMARS].sort(compareText), "used grammars");

  for (const field of [
    "workflowCount",
    "domainCount",
    "subdomainCount",
    "workflowsPerSubdomain",
    "workflowsPerObject",
    "objectTypeCount",
    "surfaceTypeCount",
  ]) {
    assertPositiveInteger(contract.source[field], `contract source ${field}`);
  }
}

function parseFrontmatter(lines) {
  assertEqual(lines[0], "---", "frontmatter opening delimiter");
  const closingIndex = lines.indexOf("---", 1);
  assert(closingIndex > 1, "Frontmatter closing delimiter is missing.");
  const result = {};
  for (const line of lines.slice(1, closingIndex)) {
    const separator = line.indexOf(":");
    assert(separator > 0, `Malformed frontmatter line: ${line}`);
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    assert(!(key in result), `Duplicate frontmatter key ${key}.`);
    result[key] = value;
  }
  return result;
}

function validateFrontmatter(frontmatter, source) {
  assertEqual(frontmatter.title, source.title, "frontmatter title");
  assertEqual(frontmatter.version, source.version, "frontmatter version");
  assertEqual(frontmatter.generated, source.generated, "frontmatter generated date");
  assertEqual(parseCount(frontmatter.workflow_count, "frontmatter workflow_count"), source.workflowCount, "frontmatter workflow_count");
  assertEqual(parseCount(frontmatter.domain_count, "frontmatter domain_count"), source.domainCount, "frontmatter domain_count");
  assertEqual(parseCount(frontmatter.subdomain_count, "frontmatter subdomain_count"), source.subdomainCount, "frontmatter subdomain_count");
  assertEqual(frontmatter.format, "Markdown; one normalized workflow per bullet", "frontmatter format");
}

function parseCount(value, label) {
  assert(typeof value === "string" && /^[\d,]+$/.test(value), `${label} is not a count.`);
  const parsed = Number(value.replaceAll(",", ""));
  assertPositiveInteger(parsed, label);
  return parsed;
}

function addUniqueCount(map, name, countRaw, label) {
  assert(!map.has(name), `Duplicate ${label}: ${name}.`);
  map.set(name, parseCount(countRaw, `${label} ${name}`));
}

function assertCountMapsEqual(actual, expected, label) {
  assertEqual(actual.size, expected.size, `${label} row count`);
  const actualKeys = [...actual.keys()].sort(compareText);
  const expectedKeys = [...expected.keys()].sort(compareText);
  assertArrayEqual(actualKeys, expectedKeys, `${label} names`);
  for (const key of expectedKeys) {
    assertEqual(actual.get(key), expected.get(key), `${label} count for ${key}`);
  }
  assertEqual(sum([...actual.values()]), sum([...expected.values()]), `${label} total`);
}

function assertPositiveInteger(value, label) {
  assert(Number.isInteger(value) && value > 0, `${label} must be a positive integer.`);
}

function assertNonBlank(value, label) {
  assert(typeof value === "string" && value.trim().length > 0, `${label} must be non-blank.`);
}

function assertArrayEqual(actual, expected, label) {
  assertEqual(JSON.stringify(actual), JSON.stringify(expected), label);
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new AtlasValidationError(`${label}: expected ${String(expected)}, got ${String(actual)}.`);
  }
}

function assert(condition, message) {
  if (!condition) throw new AtlasValidationError(message);
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function parseCliArgs(argv) {
  const parsed = { source: null, output: defaultOutputPath, check: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") {
      parsed.check = true;
      continue;
    }
    if (arg === "--help") {
      parsed.help = true;
      continue;
    }
    if (arg === "--source" || arg === "--output") {
      const value = argv[index + 1];
      assert(value && !value.startsWith("--"), `${arg} requires a path.`);
      parsed[arg.slice(2)] = path.resolve(value);
      index += 1;
      continue;
    }
    throw new AtlasValidationError(`Unknown argument: ${arg}`);
  }
  return parsed;
}

function validateOutputPath(outputPath) {
  const relative = path.relative(repoRoot, outputPath);
  assert(relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative), "Output must remain inside the repository.");
  assert(path.extname(outputPath) === ".json", "Output must be a JSON file.");
}

function writeAtomically(outputPath, content) {
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const temporaryPath = `${outputPath}.tmp`;
  try {
    writeFileSync(temporaryPath, content, { encoding: "utf8", mode: 0o644 });
    renameSync(temporaryPath, outputPath);
  } finally {
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
  }
}

function usage() {
  return [
    "Usage:",
    "  node scripts/build-workflow-atlas-catalog.mjs --source <atlas.md> [--output <catalog.json>] [--check]",
    "",
    "The source path is always explicit. --check validates the source and proves the committed catalog is current without writing.",
  ].join("\n");
}

export function runCli(argv) {
  const args = parseCliArgs(argv);
  if (args.help) {
    console.log(usage());
    return;
  }
  assert(args.source, "--source is required; the raw Atlas path is never inferred at runtime.");
  validateOutputPath(args.output);
  assert(existsSync(args.source), `Atlas source does not exist: ${args.source}`);
  assert(statSync(args.source).isFile(), `Atlas source is not a file: ${args.source}`);

  const catalog = validateAtlasBuffer(readFileSync(args.source));
  const rendered = renderCatalog(catalog);
  const relativeOutput = path.relative(repoRoot, args.output);

  if (args.check) {
    assert(existsSync(args.output), `Generated catalog is missing: ${relativeOutput}`);
    assertEqual(readFileSync(args.output, "utf8"), rendered, "generated catalog content");
    console.log(`Verified ${catalog.source.workflowCount.toLocaleString("en-US")} Atlas workflows.`);
    console.log(`Verified ${catalog.surfaces.length} surfaces across ${catalog.cognitiveGrammars.length} cognitive grammars.`);
    console.log(`Catalog is current: ${relativeOutput}`);
    return;
  }

  writeAtomically(args.output, rendered);
  console.log(`Validated ${catalog.source.workflowCount.toLocaleString("en-US")} Atlas workflows.`);
  console.log(`Wrote ${catalog.surfaces.length} mapped surfaces to ${relativeOutput}.`);
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`atlas:build failed: ${message}`);
    process.exitCode = 1;
  }
}
