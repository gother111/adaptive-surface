import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const tauriBinary = path.join(repositoryRoot, "node_modules", ".bin", "tauri");

if (!existsSync(tauriBinary)) {
  console.error(
    "The project-local Tauri CLI is unavailable. Install the locked dependencies before building Context Lab.",
  );
  process.exit(1);
}

const result = spawnSync(
  tauriBinary,
  [
    "build",
    "--bundles",
    "app",
    "--config",
    "src-tauri/tauri.context-lab.conf.json",
    "--features",
    "chatgpt-context-import",
  ],
  {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      ADAPTIVE_SURFACE_CONTEXT_LAB_BUILD: "1",
      VITE_CHATGPT_CONTEXT_IMPORT: "1",
    },
    stdio: "inherit",
  },
);

if (result.error) {
  console.error(`Could not start the Context Lab build: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
