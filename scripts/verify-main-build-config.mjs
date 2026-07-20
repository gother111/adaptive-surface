import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const readJson = (relativePath) =>
  JSON.parse(readFileSync(path.join(repositoryRoot, relativePath), "utf8"));
const readText = (relativePath) =>
  readFileSync(path.join(repositoryRoot, relativePath), "utf8");

const tauriConfig = readJson("src-tauri/tauri.conf.json");
const packageJson = readJson("package.json");
const cargoToml = readText("src-tauri/Cargo.toml");
const appFlavor = readText("src-tauri/src/app_flavor.rs");

assert.equal(tauriConfig.productName, "Adaptive Surface");
assert.equal(tauriConfig.identifier, "com.adaptivesurface.desktop");
assert.equal(packageJson.scripts["tauri:app"], "tauri build --bundles app");
assert.equal(packageJson.scripts["tauri:context-lab"], undefined);
assert.equal(packageJson.scripts["build:context-lab"], undefined);
assert.match(cargoToml, /^default = \["chatgpt-context-import"\]$/m);
assert.match(cargoToml, /^chatgpt-context-import = \[\]$/m);
assert.match(appFlavor, /APP_SUPPORT_DIRECTORY_NAME: &str = "Adaptive Surface"/);
assert.match(
  appFlavor,
  /CONTEXT_CAPSULE_KEYCHAIN_SERVICE: &str =\s*\n\s*"com\.adaptivesurface\.desktop\.context-capsules"/,
);
assert.doesNotMatch(appFlavor, /Context Lab|context-lab/);
assert.equal(existsSync(path.join(repositoryRoot, "src-tauri/tauri.context-lab.conf.json")), false);

console.log("Canonical Adaptive Surface build configuration verified.");
