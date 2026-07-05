/// <reference path="./chrome.d.ts" />

import type { BrowserContextObject } from "./normalize";

export const CAPTURE_QUEUE_STORAGE_KEY = "adaptiveSurface.browserCaptures";
export const MAX_CAPTURE_QUEUE_ENTRIES = 50;

export type CaptureStorageArea = chrome.storage.StorageArea;

export function appendRingBuffer<T>(current: readonly T[], next: T, maxEntries = MAX_CAPTURE_QUEUE_ENTRIES): T[] {
  if (maxEntries <= 0) {
    return [];
  }

  return [...current, next].slice(-maxEntries);
}

export async function readCaptureQueue(
  storageArea: CaptureStorageArea = chrome.storage.local,
): Promise<BrowserContextObject[]> {
  const existing = await storageArea.get(CAPTURE_QUEUE_STORAGE_KEY);
  return Array.isArray(existing[CAPTURE_QUEUE_STORAGE_KEY])
    ? (existing[CAPTURE_QUEUE_STORAGE_KEY] as BrowserContextObject[])
    : [];
}

export async function writeCaptureQueue(
  queue: readonly BrowserContextObject[],
  storageArea: CaptureStorageArea = chrome.storage.local,
): Promise<void> {
  await storageArea.set({
    [CAPTURE_QUEUE_STORAGE_KEY]: [...queue],
  });
}

export async function enqueueCapturedContext(
  payload: BrowserContextObject,
  storageArea: CaptureStorageArea = chrome.storage.local,
): Promise<void> {
  const queue = await readCaptureQueue(storageArea);
  await writeCaptureQueue(appendRingBuffer(queue, payload), storageArea);
}

export async function replaceCaptureQueueAfterDelivery(
  deliveredCount: number,
  storageArea: CaptureStorageArea = chrome.storage.local,
): Promise<BrowserContextObject[]> {
  const queue = await readCaptureQueue(storageArea);
  const nextQueue = queueAfterDeliveryAttempt(queue, deliveredCount);
  await writeCaptureQueue(nextQueue, storageArea);
  return nextQueue;
}

export function queueAfterDeliveryAttempt<T>(queue: readonly T[], deliveredCount: number): T[] {
  const boundedCount = Math.max(0, Math.min(queue.length, Math.floor(deliveredCount)));
  return queue.slice(boundedCount);
}
