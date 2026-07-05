/// <reference path="./chrome.d.ts" />

import type { BrowserContextObject } from "./normalize";

export const CAPTURE_QUEUE_STORAGE_KEY = "adaptiveSurface.browserCaptures";
export const MAX_CAPTURE_QUEUE_ENTRIES = 50;

export function appendRingBuffer<T>(current: readonly T[], next: T, maxEntries = MAX_CAPTURE_QUEUE_ENTRIES): T[] {
  if (maxEntries <= 0) {
    return [];
  }

  return [...current, next].slice(-maxEntries);
}

export async function enqueueCapturedContext(payload: BrowserContextObject): Promise<void> {
  const existing = await chrome.storage.local.get(CAPTURE_QUEUE_STORAGE_KEY);
  const queue = Array.isArray(existing[CAPTURE_QUEUE_STORAGE_KEY])
    ? (existing[CAPTURE_QUEUE_STORAGE_KEY] as BrowserContextObject[])
    : [];

  // WP4.2 handoff point: native messaging will drain this local queue into the Tauri contextd bridge.
  await chrome.storage.local.set({
    [CAPTURE_QUEUE_STORAGE_KEY]: appendRingBuffer(queue, payload),
  });
}
