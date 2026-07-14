import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const policyPath = resolve(repoRoot, "privacy/build-week-release-policy.json");
const policy = JSON.parse(readFileSync(policyPath, "utf8"));
const protectedTokenHashes = new Set(policy.protectedTokenSha256);
const reviewedScreenshots = new Map(Object.entries(policy.reviewedScreenshots));
const textExtensions = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".jsx",
  ".md",
  ".mjs",
  ".ts",
  ".tsx",
  ".txt",
  ".yaml",
  ".yml",
]);
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const failures = [];
const scannedFiles = new Set();
const seenScreenshots = new Set();

for (const releasePath of policy.releasePaths) {
  const absolutePath = resolve(repoRoot, releasePath);
  if (!existsSync(absolutePath)) {
    failures.push({ file: releasePath, rule: "required release path is missing", count: 1 });
    continue;
  }

  for (const filePath of listFiles(absolutePath)) {
    const relativePath = normalizePath(relative(repoRoot, filePath));
    if (scannedFiles.has(relativePath)) continue;
    scannedFiles.add(relativePath);
    inspectFile(filePath, relativePath);
  }
}

for (const candidatePath of listCandidateFiles(policy.candidateBaseline)) {
  const absolutePath = resolve(repoRoot, candidatePath);
  if (!existsSync(absolutePath) || scannedFiles.has(candidatePath)) continue;
  scannedFiles.add(candidatePath);
  inspectFile(absolutePath, candidatePath);
}

for (const screenshotPath of reviewedScreenshots.keys()) {
  if (!seenScreenshots.has(screenshotPath)) {
    failures.push({ file: screenshotPath, rule: "reviewed screenshot is missing", count: 1 });
  }
}

if (failures.length > 0) {
  console.error("Build Week release privacy verification failed:");
  for (const failure of failures) {
    console.error(`- ${failure.file}: ${failure.rule} (${failure.count})`);
  }
  console.error("Matched values are intentionally redacted.");
  process.exitCode = 1;
} else {
  console.log(
    `Verified ${scannedFiles.size} Build Week release files and ${seenScreenshots.size} reviewed screenshots.`,
  );
  console.log(
    "The complete Build Week candidate delta passed. Unchanged historical baseline screenshots and the QA workbook remain outside this scope and require the private-repository boundary or explicit owner-approved remediation.",
  );
}

function listCandidateFiles(baseline) {
  const commands = [
    ["diff", "--name-only", "--diff-filter=ACMRTUXB", `${baseline}..HEAD`],
    ["diff", "--name-only", "--diff-filter=ACMRTUXB"],
    ["diff", "--cached", "--name-only", "--diff-filter=ACMRTUXB"],
    ["ls-files", "--others", "--exclude-standard"],
  ];
  const paths = new Set();

  for (const args of commands) {
    try {
      const output = execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" });
      for (const path of output.split("\n").filter(Boolean)) {
        paths.add(normalizePath(path));
      }
    } catch {
      failures.push({
        file: ".git",
        rule: `candidate privacy scope could not be resolved from ${args.join(" ")}`,
        count: 1,
      });
    }
  }

  return paths;
}

function inspectFile(absolutePath, relativePath) {
  const extension = extname(relativePath).toLowerCase();
  if (imageExtensions.has(extension)) {
    inspectImage(absolutePath, relativePath, extension);
    return;
  }
  if (extension === ".xlsx") {
    inspectWorkbook(absolutePath, relativePath);
    return;
  }
  if (!textExtensions.has(extension)) return;

  inspectText(readFileSync(absolutePath, "utf8"), relativePath);
}

function inspectImage(absolutePath, relativePath, extension) {
  const bytes = readFileSync(absolutePath);
  const expectedHash = reviewedScreenshots.get(relativePath);
  seenScreenshots.add(relativePath);

  if (!expectedHash) {
    failures.push({ file: relativePath, rule: "manual screenshot privacy review required", count: 1 });
    return;
  }

  const actualHash = sha256(bytes);
  if (actualHash !== expectedHash) {
    failures.push({ file: relativePath, rule: "reviewed screenshot hash changed", count: 1 });
  }

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.subarray(0, 8).equals(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  if ((extension === ".jpg" || extension === ".jpeg") && !isJpeg) {
    failures.push({ file: relativePath, rule: "file extension does not match JPEG bytes", count: 1 });
  }
  if (extension === ".png" && !isPng) {
    failures.push({ file: relativePath, rule: "file extension does not match PNG bytes", count: 1 });
  }

  inspectText(bytes.toString("latin1"), relativePath, "printable image metadata");
}

function inspectWorkbook(absolutePath, relativePath) {
  let entries;
  try {
    entries = execFileSync("unzip", ["-Z1", absolutePath], { encoding: "utf8" })
      .split("\n")
      .filter((entry) => /\.(xml|rels)$/i.test(entry));
  } catch {
    failures.push({ file: relativePath, rule: "workbook could not be listed", count: 1 });
    return;
  }

  for (const entry of entries) {
    try {
      const xml = execFileSync("unzip", ["-p", absolutePath, entry], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      });
      inspectText(xml, `${relativePath}:${entry}`);
    } catch {
      failures.push({ file: `${relativePath}:${entry}`, rule: "workbook entry could not be read", count: 1 });
    }
  }
}

function inspectText(text, relativePath, source = "text") {
  const pathMatches = [
    ...text.matchAll(/(?:file:\/\/\/)?\/Users\/[^/\s<>'\"]+(?:\/|$)/gi),
    ...text.matchAll(/[A-Za-z]:\\Users\\[^\\\s<>'\"]+(?:\\|$)/gi),
    ...text.matchAll(/\/home\/[^/\s<>'\"]+(?:\/|$)/gi),
  ].length;
  if (pathMatches > 0) {
    failures.push({ file: relativePath, rule: `absolute user path in ${source}`, count: pathMatches });
  }

  let protectedCount = 0;
  for (const token of text.toLowerCase().match(/[a-z0-9._-]{3,}/g) ?? []) {
    if (protectedTokenHashes.has(sha256(token))) protectedCount += 1;
  }
  if (protectedCount > 0) {
    failures.push({ file: relativePath, rule: `protected identifier in ${source}`, count: protectedCount });
  }
}

function listFiles(rootPath) {
  if (statSync(rootPath).isFile()) return [rootPath];
  return readdirSync(rootPath, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = resolve(rootPath, entry.name);
    return entry.isDirectory() ? listFiles(entryPath) : [entryPath];
  });
}

function normalizePath(path) {
  return path.split("\\").join("/");
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
