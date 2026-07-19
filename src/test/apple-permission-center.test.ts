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
  loadApplePermissionSnapshot,
  openMacosPrivacySettings,
  requestApplePermission,
} from "@/lib/context-api";

const root = process.cwd();

describe("Apple permission center", () => {
  beforeEach(() => {
    tauriMocks.invoke.mockReset();
    tauriMocks.invoke.mockResolvedValue(undefined);
  });

  it("uses typed commands for read-only refresh, explicit request, and allowlisted Settings handoff", async () => {
    await loadApplePermissionSnapshot();
    await requestApplePermission("calendar");
    await openMacosPrivacySettings("full-disk-access");

    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(1, "load_apple_permission_snapshot");
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(
      2,
      "request_apple_permission",
      { permission: "calendar" },
    );
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(
      3,
      "open_macos_privacy_settings",
      { target: "full-disk-access" },
    );
  });

  it("keeps permission prompts and Settings launches behind user-click handlers", () => {
    const component = readFileSync(
      path.join(root, "src/components/context/ApplePermissionCenter.tsx"),
      "utf8",
    );
    const mountEffect = component.slice(
      component.indexOf("useEffect(() =>"),
      component.indexOf("async function refreshSnapshot"),
    );

    expect(mountEffect).toContain("refreshSnapshot()");
    expect(mountEffect).not.toContain("requestApplePermission(");
    expect(mountEffect).not.toContain("openMacosPrivacySettings(");
    expect(component).toContain("Refresh only reads status; it never prompts or opens another app.");
    expect(component).toContain("Permission prompts can follow a matching Request/Test button or an explicit source command.");
    expect(component).toContain("onClick={onRequest}");
    expect(component).toContain("onClick={onOpenSettings}");
  });

  it("uses live Apple state instead of the former static permission cards", () => {
    const settings = readFileSync(
      path.join(root, "src/surfaces/settings/SettingsSurface.tsx"),
      "utf8",
    );
    const nativePermissionModule = readFileSync(
      path.join(root, "src-tauri/src/apple_permissions.rs"),
      "utf8",
    );

    expect(settings).toContain("<ApplePermissionCenter desktopRuntime={desktopRuntime} />");
    expect(settings).toContain("!isApplePermissionManagedSource(source.id)");
    expect(nativePermissionModule).toContain("Command::new(\"/usr/bin/open\")");
    expect(nativePermissionModule).toContain(".arg(privacy_settings_url(target))");
    expect(nativePermissionModule).not.toContain("home_path");
    expect(nativePermissionModule).not.toContain("local_db_path");
    expect(nativePermissionModule).not.toContain("executable_path");
  });
});
