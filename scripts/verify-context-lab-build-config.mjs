import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const readJson = (relativePath) =>
  JSON.parse(readFileSync(path.join(repositoryRoot, relativePath), "utf8"));

const baseConfig = readJson("src-tauri/tauri.conf.json");
const labConfig = readJson("src-tauri/tauri.context-lab.conf.json");
const packageJson = readJson("package.json");
const cargoToml = readFileSync(
  path.join(repositoryRoot, "src-tauri", "Cargo.toml"),
  "utf8",
);
const buildWrapper = readFileSync(
  path.join(repositoryRoot, "scripts", "build-context-lab.mjs"),
  "utf8",
);
const appFlavor = readFileSync(
  path.join(repositoryRoot, "src-tauri", "src", "app_flavor.rs"),
  "utf8",
);
const contextdSource = readFileSync(
  path.join(repositoryRoot, "src-tauri", "src", "contextd", "mod.rs"),
  "utf8",
);
const controlPlaneSource = readFileSync(
  path.join(repositoryRoot, "src-tauri", "src", "control_plane", "service.rs"),
  "utf8",
);
const capsuleCryptoSource = readFileSync(
  path.join(repositoryRoot, "src-tauri", "src", "context_capsules", "crypto.rs"),
  "utf8",
);
const guardPath = path.join(
  repositoryRoot,
  "scripts",
  "assert-context-lab-build.mjs",
);

assert.equal(baseConfig.productName, "Adaptive Surface");
assert.equal(baseConfig.identifier, "com.adaptivesurface.desktop");
assert.equal(labConfig.productName, "Adaptive Surface Context Lab");
assert.equal(
  labConfig.identifier,
  "com.adaptivesurface.desktop.context-lab",
);
assert.notEqual(labConfig.identifier, baseConfig.identifier);
assert.match(
  labConfig.build.beforeBuildCommand,
  /VITE_CHATGPT_CONTEXT_IMPORT=1 npm run build:context-lab/,
);

assert.equal(
  packageJson.scripts["tauri:context-lab"],
  "node scripts/build-context-lab.mjs",
);
assert.match(
  packageJson.scripts["build:context-lab"],
  /assert-context-lab-build\.mjs/,
);
assert.match(cargoToml, /^chatgpt-context-import = \[\]$/m);
assert.match(buildWrapper, /VITE_CHATGPT_CONTEXT_IMPORT: "1"/);
assert.match(buildWrapper, /"--features",\s*\n\s*"chatgpt-context-import"/);
assert.match(
  buildWrapper,
  /"--config",\s*\n\s*"src-tauri\/tauri\.context-lab\.conf\.json"/,
);
assert.match(
  appFlavor,
  /APP_SUPPORT_DIRECTORY_NAME: &str = "Adaptive Surface Context Lab"/,
);
assert.match(
  appFlavor,
  /CONTEXT_CAPSULE_KEYCHAIN_SERVICE: &str =\s*\n\s*"com\.adaptivesurface\.desktop\.context-lab\.context-capsules"/,
);
assert.match(
  contextdSource,
  /crate::app_flavor::application_support_path\("context\.db"\)/,
);
assert.match(
  controlPlaneSource,
  /crate::app_flavor::application_support_path\("control-plane\.sqlite3"\)/,
);
assert.match(
  capsuleCryptoSource,
  /crate::app_flavor::CONTEXT_CAPSULE_KEYCHAIN_SERVICE/,
);

const environmentWithoutLabFlags = { ...process.env };
delete environmentWithoutLabFlags.ADAPTIVE_SURFACE_CONTEXT_LAB_BUILD;
delete environmentWithoutLabFlags.VITE_CHATGPT_CONTEXT_IMPORT;

const rejectedGuard = spawnSync(process.execPath, [guardPath], {
  cwd: repositoryRoot,
  env: environmentWithoutLabFlags,
  encoding: "utf8",
});
assert.notEqual(
  rejectedGuard.status,
  0,
  "the Context Lab frontend build must fail closed without both flags",
);

const acceptedGuard = spawnSync(process.execPath, [guardPath], {
  cwd: repositoryRoot,
  env: {
    ...environmentWithoutLabFlags,
    ADAPTIVE_SURFACE_CONTEXT_LAB_BUILD: "1",
    VITE_CHATGPT_CONTEXT_IMPORT: "1",
  },
  encoding: "utf8",
});
assert.equal(
  acceptedGuard.status,
  0,
  acceptedGuard.stderr || "the guarded Context Lab frontend build was rejected",
);

console.log("Context Lab build configuration verified.");
