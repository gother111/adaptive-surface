/// <reference path="../../adaptive-surface-browser/src/chrome.d.ts" />

import { describe, expect, it } from "vitest";
import {
  loadPairingToken,
  normalizePairingTokenInput,
  savePairingToken,
} from "../../adaptive-surface-browser/src/bridge";
import { tokenSaveViewState } from "../../adaptive-surface-browser/src/options";

describe("browser companion options token helpers", () => {
  it("normalizes pasted pairing tokens before saving", () => {
    const token = "ABCD ".repeat(16);

    expect(normalizePairingTokenInput(token)).toBe("abcd".repeat(16));
    expect(tokenSaveViewState(token)).toEqual({
      token: "abcd".repeat(16),
      valid: true,
      message: "Token is ready to save.",
    });
  });

  it("saves and loads a valid token through an injected storage area", async () => {
    const storage = fakeStorageArea();
    const token = "0123456789abcdef".repeat(4);

    await expect(savePairingToken(token.toUpperCase(), storage)).resolves.toBe(token);
    await expect(loadPairingToken(storage)).resolves.toBe(token);
  });

  it("rejects invalid token values", async () => {
    const storage = fakeStorageArea();

    expect(tokenSaveViewState("not-a-token").valid).toBe(false);
    await expect(savePairingToken("not-a-token", storage)).rejects.toThrow(
      "Pairing token must be 64 hexadecimal characters.",
    );
  });
});

function fakeStorageArea(): chrome.storage.StorageArea {
  const state = new Map<string, unknown>();
  return {
    async get(keys?: string | string[] | Record<string, unknown> | null) {
      if (typeof keys === "string") {
        return { [keys]: state.get(keys) };
      }
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map((key) => [key, state.get(key)]));
      }
      if (keys && typeof keys === "object") {
        return Object.fromEntries(
          Object.entries(keys).map(([key, fallback]) => [key, state.get(key) ?? fallback]),
        );
      }
      return Object.fromEntries(state.entries());
    },
    async set(items: Record<string, unknown>) {
      for (const [key, value] of Object.entries(items)) {
        state.set(key, value);
      }
    },
  };
}
