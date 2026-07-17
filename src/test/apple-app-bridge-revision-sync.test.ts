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
  isAppleAppBridgeGateSynchronized,
  isAppleAppBridgeReadAcknowledged,
  loadMailMessages,
  setAppleAppBridgeEnabled,
  subscribeAppleAppBridgeGateStatus,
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

  it("publishes pending and latest acknowledged states for fail-closed persistence rescans", async () => {
    const observed: Array<ReturnType<typeof getAppleAppBridgeGateStatus>> = [];
    const unsubscribe = subscribeAppleAppBridgeGateStatus((status) => {
      observed.push({ ...status });
    });

    const enabling = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    expect(observed).toHaveLength(1);
    expect(isAppleAppBridgeGateSynchronized(true, observed[0])).toBe(false);

    const enableInvoke = tauriMocks.pendingGateInvokes[0];
    enableInvoke.resolve({
      requestedRevision: enableInvoke.revision,
      effectiveRevision: enableInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await enabling;

    expect(observed).toHaveLength(2);
    expect(isAppleAppBridgeGateSynchronized(true, observed[1])).toBe(true);
    unsubscribe();

    void setAppleAppBridgeEnabled(false);
    expect(observed).toHaveLength(2);
  });

  it("publishes a failed acknowledgement and remains fail closed until a later retry succeeds", async () => {
    const firstAttempt = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    tauriMocks.pendingGateInvokes[0].reject(new Error("native bridge unavailable"));

    await expect(firstAttempt).rejects.toThrow("native bridge unavailable");
    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: false,
      pending: true,
      syncError: true,
    });
    expect(isAppleAppBridgeGateSynchronized(true)).toBe(false);
    await expect(loadMailMessages()).rejects.toThrow("has not been acknowledged");

    const retry = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    const retryInvoke = tauriMocks.pendingGateInvokes[1];
    retryInvoke.resolve({
      requestedRevision: retryInvoke.revision,
      effectiveRevision: retryInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await retry;

    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: true,
      pending: false,
      syncError: false,
    });
    expect(isAppleAppBridgeGateSynchronized(true)).toBe(true);

    const appSource = readFileSync(path.join(process.cwd(), "src/App.tsx"), "utf8");
    expect(appSource).toContain("retryDelaysMs");
    expect(appSource).not.toContain("catch(() => undefined)");
  });

  it("fails closed immediately and serializes off acknowledgement before a later on", async () => {
    const initialEnable = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    const initialInvoke = tauriMocks.pendingGateInvokes[0];
    initialInvoke.resolve({
      requestedRevision: initialInvoke.revision,
      effectiveRevision: initialInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await initialEnable;

    const disabling = setAppleAppBridgeEnabled(false);
    await Promise.resolve();
    const offInvoke = tauriMocks.pendingGateInvokes[1];
    expect(isAppleAppBridgeReadAcknowledged()).toBe(false);
    await expect(
      submitFinalUtterance({ utterance: "Plan the next steps for inbox triage." }),
    ).rejects.toThrow("has not been acknowledged");

    const reEnabling = setAppleAppBridgeEnabled(true);
    expect(tauriMocks.pendingGateInvokes).toHaveLength(2);
    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: true,
      pending: true,
    });

    offInvoke.resolve({
      requestedRevision: offInvoke.revision,
      effectiveRevision: offInvoke.revision,
      enabled: false,
      accepted: true,
    });
    await disabling;
    await Promise.resolve();

    expect(tauriMocks.pendingGateInvokes).toHaveLength(3);
    const onInvoke = tauriMocks.pendingGateInvokes[2];
    onInvoke.resolve({
      requestedRevision: onInvoke.revision,
      effectiveRevision: onInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await reEnabling;
    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);

    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: true,
      acknowledgedRevision: onInvoke.revision,
      pending: false,
    });
    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);
  });

  it("replays a rejected OFF before a queued ON can invoke or acknowledge", async () => {
    const initialEnable = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    const initialInvoke = tauriMocks.pendingGateInvokes[0];
    initialInvoke.resolve({
      requestedRevision: initialInvoke.revision,
      effectiveRevision: initialInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await initialEnable;

    const disabling = setAppleAppBridgeEnabled(false);
    await Promise.resolve();
    const failedOffInvoke = tauriMocks.pendingGateInvokes[1];
    const reEnabling = setAppleAppBridgeEnabled(true);
    expect(tauriMocks.pendingGateInvokes).toHaveLength(2);
    expect(isAppleAppBridgeReadAcknowledged()).toBe(false);

    failedOffInvoke.reject(new Error("revocation transport unavailable"));
    await expect(disabling).rejects.toThrow("revocation transport unavailable");
    await Promise.resolve();

    expect(tauriMocks.pendingGateInvokes).toHaveLength(3);
    const retriedOffInvoke = tauriMocks.pendingGateInvokes[2];
    expect(retriedOffInvoke).toMatchObject({
      enabled: false,
      revision: failedOffInvoke.revision,
    });
    expect(tauriMocks.pendingGateInvokes.slice(1).some((pending) => pending.enabled)).toBe(false);
    expect(getAppleAppBridgeGateStatus()).toMatchObject({
      desiredEnabled: true,
      effectiveEnabled: false,
      pending: true,
      syncError: true,
    });
    await expect(loadMailMessages()).rejects.toThrow("has not been acknowledged");

    retriedOffInvoke.resolve({
      requestedRevision: retriedOffInvoke.revision,
      effectiveRevision: retriedOffInvoke.revision,
      enabled: false,
      accepted: true,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(tauriMocks.pendingGateInvokes).toHaveLength(4);
    const queuedOnInvoke = tauriMocks.pendingGateInvokes[3];
    expect(queuedOnInvoke.enabled).toBe(true);
    expect(isAppleAppBridgeReadAcknowledged()).toBe(false);
    await expect(loadMailMessages()).rejects.toThrow("has not been acknowledged");

    queuedOnInvoke.resolve({
      requestedRevision: queuedOnInvoke.revision,
      effectiveRevision: queuedOnInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await reEnabling;

    expect(isAppleAppBridgeGateSynchronized(true)).toBe(true);
    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);
  });

  it("lets a newer successful OFF retry satisfy an older failed revocation", async () => {
    const initialEnable = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    const initialInvoke = tauriMocks.pendingGateInvokes[0];
    initialInvoke.resolve({
      requestedRevision: initialInvoke.revision,
      effectiveRevision: initialInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await initialEnable;

    const failedOff = setAppleAppBridgeEnabled(false);
    await Promise.resolve();
    tauriMocks.pendingGateInvokes[1].reject(new Error("first OFF transport failed"));
    await expect(failedOff).rejects.toThrow("first OFF transport failed");
    expect(isAppleAppBridgeReadAcknowledged()).toBe(false);

    const retriedOff = setAppleAppBridgeEnabled(false);
    await Promise.resolve();
    const successfulOffInvoke = tauriMocks.pendingGateInvokes[2];
    expect(successfulOffInvoke.enabled).toBe(false);
    successfulOffInvoke.resolve({
      requestedRevision: successfulOffInvoke.revision,
      effectiveRevision: successfulOffInvoke.revision,
      enabled: false,
      accepted: true,
    });
    await retriedOff;

    expect(isAppleAppBridgeGateSynchronized(false)).toBe(true);
    expect(isAppleAppBridgeReadAcknowledged()).toBe(false);

    const reEnabling = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
    expect(tauriMocks.pendingGateInvokes).toHaveLength(4);
    const onInvoke = tauriMocks.pendingGateInvokes[3];
    expect(onInvoke.enabled).toBe(true);
    onInvoke.resolve({
      requestedRevision: onInvoke.revision,
      effectiveRevision: onInvoke.revision,
      enabled: true,
      accepted: true,
    });
    await reEnabling;

    expect(isAppleAppBridgeGateSynchronized(true)).toBe(true);
    expect(isAppleAppBridgeReadAcknowledged()).toBe(true);
  });

  it("guards a normalized migrated route even when the original phrase is not itself migrated", async () => {
    const originalText = "sort my inbox";
    const routingText = "Catch me up on inbox triage.";
    expect(isMigratedControlPlaneUtterance(originalText)).toBe(false);
    expect(isMigratedControlPlaneUtterance(routingText)).toBe(true);

    const enabling = setAppleAppBridgeEnabled(true);
    await Promise.resolve();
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
