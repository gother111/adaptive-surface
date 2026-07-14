import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

const expectedAssets = {
  "public/vendor/mediapipe-tasks-vision/wasm/vision_wasm_internal.js":
    "11fdcbe35b15e222bd60f02c1be7e5f8dd8a73721a0a55cf8adcf38b88977b9e",
  "public/vendor/mediapipe-tasks-vision/wasm/vision_wasm_internal.wasm":
    "6a5c64584c2ab61c763b6e204afbdbc7ce1caf7f5216187322bca8df94f646bc",
  "public/vendor/mediapipe-tasks-vision/wasm/vision_wasm_module_internal.js":
    "e23be0c990685926cc0a13a46936015527f36e95adf965250ea08d3b9fd28ef2",
  "public/vendor/mediapipe-tasks-vision/wasm/vision_wasm_module_internal.wasm":
    "617b8e0248dbd27e9d7ece4218004eae4cefb499196d1bb4fa0e3fef21708756",
  "public/vendor/mediapipe-tasks-vision/wasm/vision_wasm_nosimd_internal.js":
    "df375e4da93bbc1078481da6e2e519fd55ea125a14a00379a9b7bb395fb56c80",
  "public/vendor/mediapipe-tasks-vision/wasm/vision_wasm_nosimd_internal.wasm":
    "8a3092d34c79d3f57e6ba8592105e8a90f6b07c27891ffecd14cca428bfd3e31",
  "public/models/hand-landmarker/hand_landmarker.task":
    "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
};

const failures = [];

for (const [relativePath, expectedHash] of Object.entries(expectedAssets)) {
  const absolutePath = resolve(repoRoot, relativePath);
  if (!existsSync(absolutePath)) {
    failures.push(`${relativePath}: missing`);
    continue;
  }

  const actualHash = createHash("sha256")
    .update(readFileSync(absolutePath))
    .digest("hex");
  if (actualHash !== expectedHash) {
    failures.push(`${relativePath}: expected ${expectedHash}, received ${actualHash}`);
  }
}

if (failures.length > 0) {
  console.error("MediaPipe vendor verification failed:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exitCode = 1;
} else {
  console.log(
    `Verified ${Object.keys(expectedAssets).length} pinned MediaPipe assets by SHA-256.`,
  );
}
