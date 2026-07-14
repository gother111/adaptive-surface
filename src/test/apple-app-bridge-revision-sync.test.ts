import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isMigratedControlPlaneUtterance } from "@/control-plane/runtime-event-reducer";

type GateAck = {
  requestedRevision: number;
  effectiveRevision: number;
  enabled: boolean;
  accepted: boolean;
};

type PendingGateInvoke = {
  enabled: boolean;
  revision: number;
  resolve: (ack: GateAck) => void;
  reject: (error: Error) => void;
};

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(async () => () => undefined),
  pendingGateInvokes: [] as PendingGateInvoke[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriMocks.invoke,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: tauriMocks.listen,
}));

vi.mock("@/lib/tauri", () => ({
  isTauriRuntime: () => true,
}));

import {
  __resetAppleAppBridgeGateForTests,
  assertAppleAppBridgeReadAcknowledged,
  getAppleAppBridgeGateStatus,
  isAppleAppBridgeReadAcknowledged,
  loadMailMessages,
  setAppleAppBridgeEnabled,
} from "@/lib/context-api";
import { submitFinalUtterance } from "@/lib/control-plane-api";

describe("Apple app bridge revision synchronization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tauriMocks.pendingGateInvokes.length = 0;
    __resetAppleAppBridgeGateForTests();
    tauriMocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
      if (command === "set_apple_app_bridge_enabled") {
        return new Promise<GateAck>((resolve, reject) => {
          tauriMocks.pendingGateInvokes.push({
            enabled: Boolean(args?.enabled),
            revision: Number(args?.revision),
            resolve,
            reject,
          });
        });
      }
      if (command === "submit_final_utterance") {
        return Promise.resolve({ route: "handled" });
      }
      if (command === "load_mail_messages") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });
  });

  it("blocks Apple reads and migrated inbox triage until the latest native opt-in is acknowledged", async () => {
    const enabling = setAppleAppBridgeEnabled(true);

    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: false,
      pending: true,
    });
    await expect(loadMailMessages()).rejects.toThrow("has not been acknowledged");
    await expect(
      submitFinalUtterance({ utterance: "Catch me up on inbox triage." }),
    ).rejects.toThrow("has not been acknowledged");
    expect(tauriMocks.invoke).not.toHaveBeenCalledWith(
      "submit_final_utterance",
      expect.anything(),
    );

    const enableInvoke = tauriMocks.pendingGateInvokes[0];
    enableInvoke.resolve({
      requestedRevision: enableInvoke.revision,
      effectiveRevision: enableInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await enabling;

    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);
    await submitFinalUtterance({ utterance: "Catch me up on inbox triage." });
    expect(tauriMocks.invoke).toHaveBeenCalledWith(
      "submit_final_utterance",
      expect.anything(),
    );
  });

  it("fails closed immediately on off and ignores a late off acknowledgement after off-on", async () => {
    const initialEnable = setAppleAppBridgeEnabled(true);
    const initialInvoke = tauriMocks.pendingGateInvokes[0];
    initialInvoke.resolve({
      requestedRevision: initialInvoke.revision,
      effectiveRevision: initialInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await initialEnable;

    const disabling = setAppleAppBridgeEnabled(false);
    const offInvoke = tauriMocks.pendingGateInvokes[1];
    expect(isAppleAppBridgeReadAcknowledged()).toBe(false);
    await expect(
      submitFinalUtterance({ utterance: "Plan the next steps for inbox triage." }),
    ).rejects.toThrow("has not been acknowledged");

    const reEnabling = setAppleAppBridgeEnabled(true);
    const onInvoke = tauriMocks.pendingGateInvokes[2];
    onInvoke.resolve({
      requestedRevision: onInvoke.revision,
      effectiveRevision: onInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await reEnabling;
    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);

    offInvoke.resolve({
      requestedRevision: offInvoke.revision,
      effectiveRevision: onInvoke.revision,
      enabled: true,
      accepted: false,
    });
    await disabling;

    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: true,
      acknowledgedRevision: onInvoke.revision,
      pending: false,
    });
    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);
  });

  it("guards a normalized migrated route even when the original phrase is not itself migrated", async () => {
    const originalText = "sort my inbox";
    const routingText = "Catch me up on inbox triage.";
    expect(isMigratedControlPlaneUtterance(originalText)).toBe(false);
    expect(isMigratedControlPlaneUtterance(routingText)).toBe(true);

    const enabling = setAppleAppBridgeEnabled(true);
    expect(() => assertAppleAppBridgeReadAcknowledged()).toThrow("has not been acknowledged");
    expect(tauriMocks.invoke).not.toHaveBeenCalledWith(
      "submit_final_utterance",
      expect.anything(),
    );

    const storeSource = readFileSync(
      path.join(process.cwd(), "src/stores/useSurfaceStore.ts"),
      "utf8",
    );
    const routeBoundary = storeSource.indexOf(
      "const shouldUseControlPlane = isMigratedControlPlaneUtterance(routingText)",
    );
    const acknowledgementGuard = storeSource.indexOf(
      "assertAppleAppBridgeReadAcknowledged();",
      routeBoundary,
    );
    const nativeSubmission = storeSource.indexOf(
      "await submitFinalUtterance({",
      routeBoundary,
    );
    expect(routeBoundary).toBeGreaterThanOrEqual(0);
    expect(acknowledgementGuard).toBeGreaterThan(routeBoundary);
    expect(nativeSubmission).toBeGreaterThan(acknowledgementGuard);

    const enableInvoke = tauriMocks.pendingGateInvokes[0];
    enableInvoke.resolve({
      requestedRevision: enableInvoke.revision,
      effectiveRevision: enableInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await enabling;
  });
});
