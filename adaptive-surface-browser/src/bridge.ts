/// <reference path="./chrome.d.ts" />

import type { BrowserContextObject } from "./normalize";
import {
  queueAfterDeliveryAttempt,
  readCaptureQueue,
  writeCaptureQueue,
  type CaptureStorageArea,
} from "./storage";

export const NATIVE_BRIDGE_HOST = "com.adaptivesurface.bridge";
export const PAIRING_TOKEN_STORAGE_KEY = "pairingToken";

export interface CaptureFlushResult {
  deliveredCount: number;
  failedReason: string | null;
  remainingCount: number;
}

export interface NativeBridgeReceipt {
  type: "receipt";
  objectId: string;
  sourceId: string;
  externalId: string;
  status: string;
  indexedAt: number;
}

export interface NativeBridgePong {
  type: "pong";
  version: string;
}

export interface NativeBridgeError {
  type: "error";
  reason: string;
}

export type NativeBridgeResponse = NativeBridgeReceipt | NativeBridgePong | NativeBridgeError;

export interface NativeBridgeTransport {
  sendNativeMessage(hostName: string, message: unknown): Promise<unknown>;
}

export function normalizePairingTokenInput(value: string): string {
  return value.replace(/\s+/g, "").toLowerCase();
}

export function isPairingTokenCandidate(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

export async function loadPairingToken(
  storageArea: CaptureStorageArea = chrome.storage.local,
): Promise<string | null> {
  const existing = await storageArea.get(PAIRING_TOKEN_STORAGE_KEY);
  const token = existing[PAIRING_TOKEN_STORAGE_KEY];
  return typeof token === "string" && isPairingTokenCandidate(token) ? token : null;
}

export async function savePairingToken(
  rawToken: string,
  storageArea: CaptureStorageArea = chrome.storage.local,
): Promise<string> {
  const token = normalizePairingTokenInput(rawToken);
  if (!isPairingTokenCandidate(token)) {
    throw new Error("Pairing token must be 64 hexadecimal characters.");
  }
  await storageArea.set({ [PAIRING_TOKEN_STORAGE_KEY]: token });
  return token;
}

export async function pingNativeBridge(
  transport: NativeBridgeTransport = chrome.runtime,
): Promise<NativeBridgePong> {
  const response = await transport.sendNativeMessage(NATIVE_BRIDGE_HOST, { type: "ping" });
  if (!isPongResponse(response)) {
    throw new Error(nativeResponseError(response, "Bridge ping failed."));
  }
  return response;
}

export async function flushCaptureQueue(
  storageArea: CaptureStorageArea = chrome.storage.local,
  transport: NativeBridgeTransport = chrome.runtime,
): Promise<CaptureFlushResult> {
  const queue = await readCaptureQueue(storageArea);
  if (queue.length === 0) {
    return { deliveredCount: 0, failedReason: null, remainingCount: 0 };
  }

  const token = await loadPairingToken(storageArea);
  if (!token) {
    return {
      deliveredCount: 0,
      failedReason: "missingPairingToken",
      remainingCount: queue.length,
    };
  }

  let deliveredCount = 0;
  let failedReason: string | null = null;

  for (const payload of queue) {
    try {
      const response = await transport.sendNativeMessage(NATIVE_BRIDGE_HOST, createCaptureMessage(token, payload));
      if (!isReceiptResponse(response)) {
        failedReason = nativeResponseError(response, "Capture delivery failed.");
        break;
      }
      deliveredCount += 1;
    } catch (error) {
      failedReason = error instanceof Error ? error.message : "Capture delivery failed.";
      break;
    }
  }

  const nextQueue = queueAfterDeliveryAttempt(queue, deliveredCount);
  if (deliveredCount > 0) {
    await writeCaptureQueue(nextQueue, storageArea);
  }

  return {
    deliveredCount,
    failedReason,
    remainingCount: nextQueue.length,
  };
}

function isReceiptResponse(value: unknown): value is NativeBridgeReceipt {
  return isRecord(value) && value.type === "receipt" && typeof value.objectId === "string";
}

function isPongResponse(value: unknown): value is NativeBridgePong {
  return isRecord(value) && value.type === "pong" && typeof value.version === "string";
}

function nativeResponseError(value: unknown, fallback: string): string {
  if (isRecord(value) && value.type === "error" && typeof value.reason === "string") {
    return value.reason;
  }
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function createCaptureMessage(token: string, payload: BrowserContextObject) {
  return {
    type: "capture",
    token,
    payload,
  };
}
