import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriMocks.invoke,
}));

vi.mock("@/lib/tauri", () => ({
  isTauriRuntime: () => true,
}));

import {
  __resetAppleAppBridgeGateForTests,
  setAppleAppBridgeEnabled,
} from "@/lib/context-api";

const root = process.cwd();

describe("native Apple app bridge gate", () => {
  beforeEach(() => {
    tauriMocks.invoke.mockReset();
    __resetAppleAppBridgeGateForTests();
    tauriMocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "set_apple_app_bridge_enabled") {
        return {
          requestedRevision: args?.revision,
          effectiveRevision: args?.revision,
          enabled: args?.enabled,
          accepted: true,
        };
      }
      return undefined;
    });
  });

  it("exposes the narrow native synchronization command", async () => {
    await setAppleAppBridgeEnabled(true);
    await setAppleAppBridgeEnabled(false);

    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(
      1,
      "set_apple_app_bridge_enabled",
      { enabled: true, revision: expect.any(Number) },
    );
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(
      2,
      "set_apple_app_bridge_enabled",
      { enabled: false, revision: expect.any(Number) },
    );
  });

  it("keeps every renderer-exposed Apple data read behind the native gate", () => {
    const appleModule = readFileSync(path.join(root, "src-tauri/src/apple/mod.rs"), "utf8");
    const readCommands = [
      "load_calendar_events",
      "load_mail_messages",
      "read_mail_message",
      "load_notes",
      "read_note",
      "load_reminders",
      "search_contacts",
      "load_apple_context_bundle",
    ];

    expect(appleModule).toContain("#[derive(Clone, Debug, Default)]\npub struct AppleAppBridgeGate");
    for (const command of readCommands) {
      expect(rustFunction(appleModule, command)).toContain("with_apple_app_bridge_read");
    }
  });

  it("registers default-off native state and synchronizes all settings changes centrally", () => {
    const nativeEntry = readFileSync(path.join(root, "src-tauri/src/lib.rs"), "utf8");
    const controlPlaneExecutor = readFileSync(
      path.join(root, "src-tauri/src/control_plane/executors.rs"),
      "utf8",
    );
    const app = readFileSync(path.join(root, "src/App.tsx"), "utf8");

    expect(nativeEntry).toContain("let (apple_consent_epoch, apple_consent_enabled) = context_capsule_service");
    expect(nativeEntry).toContain("AppleAppBridgeGate::with_consent_authority(");
    expect(nativeEntry.indexOf("ContextCapsuleService::new_app"))
      .toBeLessThan(nativeEntry.indexOf("AppleAppBridgeGate::with_consent_authority("));
    expect(nativeEntry).toContain("ControlPlaneService::new_app(apple_app_bridge_gate.clone())");
    expect(nativeEntry).toContain(".manage(apple_app_bridge_gate)");
    expect(nativeEntry).toContain("set_apple_app_bridge_enabled,");
    expect(controlPlaneExecutor).toContain("self.apple_app_bridge_gate");
    expect(controlPlaneExecutor).toContain(".with_read_lease(|| mail::load_mail_messages(");
    expect(controlPlaneExecutor).toContain("mail_batch.ensure_still_authorized()?");
    expect(app).toContain("useAppleAppBridgeGateSync();");
    expect(app).toContain("setAppleAppBridgeEnabled(appleAppBridgeEnabled)");
  });
});

function rustFunction(source: string, name: string) {
  const start = source.indexOf(`pub async fn ${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const nextCommand = source.indexOf("#[tauri::command]", start + 1);
  return source.slice(start, nextCommand === -1 ? source.length : nextCommand);
}
