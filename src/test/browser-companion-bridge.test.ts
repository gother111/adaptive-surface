/// <reference path="../../adaptive-surface-browser/src/chrome.d.ts" />

import { describe, expect, it } from "vitest";
import { CAPTURE_QUEUE_STORAGE_KEY } from "../../adaptive-surface-browser/src/storage";
import { flushCaptureQueue, PAIRING_TOKEN_STORAGE_KEY } from "../../adaptive-surface-browser/src/bridge";
import { normalizeCapture } from "../../adaptive-surface-browser/src/normalize";

const TOKEN = "0123456789abcdef".repeat(4);

describe("browser companion native bridge queue flush", () => {
  it("keeps queued captures when native delivery fails", async () => {
    const storage = fakeStorageArea({
      [PAIRING_TOKEN_STORAGE_KEY]: TOKEN,
      [CAPTURE_QUEUE_STORAGE_KEY]: [fixturePayload()],
    });

    const result = await flushCaptureQueue(storage, {
      async sendNativeMessage() {
        throw new Error("bridge offline");
      },
    });

    const stored = await storage.get(CAPTURE_QUEUE_STORAGE_KEY);
    expect(result).toEqual({
      deliveredCount: 0,
      failedReason: "bridge offline",
      remainingCount: 1,
    });
    expect(stored[CAPTURE_QUEUE_STORAGE_KEY]).toHaveLength(1);
  });

  it("removes delivered captures after native receipts", async () => {
    const storage = fakeStorageArea({
      [PAIRING_TOKEN_STORAGE_KEY]: TOKEN,
      [CAPTURE_QUEUE_STORAGE_KEY]: [fixturePayload()],
    });

    const result = await flushCaptureQueue(storage, {
      async sendNativeMessage() {
        return {
          type: "receipt",
          objectId: "ctx-1",
          sourceId: "browser:chrome",
          externalId: "https://example.com/",
          status: "inserted",
          indexedAt: 1,
        };
      },
    });

    const stored = await storage.get(CAPTURE_QUEUE_STORAGE_KEY);
    expect(result).toEqual({
      deliveredCount: 1,
      failedReason: null,
      remainingCount: 0,
    });
    expect(stored[CAPTURE_QUEUE_STORAGE_KEY]).toEqual([]);
  });
});

function fixturePayload() {
  const payload = normalizeCapture(
    {
      title: "Bridge fixture",
      url: "https://example.com/",
      selectedText: null,
      metaDescription: null,
      textSnapshot: "Body",
    },
    1,
  );
  if (!payload) {
    throw new Error("fixture payload should normalize");
  }
  return payload;
}

function fakeStorageArea(initial: Record<string, unknown>): chrome.storage.StorageArea {
  const state = new Map<string, unknown>(Object.entries(initial));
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
