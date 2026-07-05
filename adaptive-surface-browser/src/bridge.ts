/// <reference path="./chrome.d.ts" />

import type { BrowserContextObject } from "./normalize";
import type { BookmarkConnectorEntry } from "./bookmarks-connector";
import type { HistoryConnectorEntry } from "./history-connector";
import {
  queueAfterDeliveryAttempt,
  readCaptureQueue,
  writeCaptureQueue,
  type CaptureStorageArea,
} from "./storage";

export const NATIVE_BRIDGE_HOST = "com.adaptivesurface.bridge";
export const PAIRING_TOKEN_STORAGE_KEY = "pairingToken";
export const CONNECTOR_SNAPSHOT_CHUNK_SIZE = 500;

export type BrowserConnectorName = "history" | "bookmarks";
export type ConnectorSnapshotEntry = HistoryConnectorEntry | BookmarkConnectorEntry;

export interface CaptureFlushResult {
  deliveredCount: number;
  failedReason: string | null;
  remainingCount: number;
}

export interface ConnectorSnapshotFlushResult {
  entriesSent: number;
  chunksDelivered: number;
  failedReason: string | null;
  remainingCount: number;
}

export interface ConnectorDisabledResult {
  delivered: boolean;
  failedReason: string | null;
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

export async function sendConnectorSnapshot(
  connector: BrowserConnectorName,
  entries: readonly ConnectorSnapshotEntry[],
  storageArea: CaptureStorageArea = chrome.storage.local,
  transport: NativeBridgeTransport = chrome.runtime,
): Promise<ConnectorSnapshotFlushResult> {
  const token = await loadPairingToken(storageArea);
  if (!token) {
    return {
      entriesSent: 0,
      chunksDelivered: 0,
      failedReason: "missingPairingToken",
      remainingCount: entries.length,
    };
  }

  const chunks = entries.length === 0 ? [[]] : chunkConnectorEntries(entries);
  let entriesSent = 0;
  let chunksDelivered = 0;
  let failedReason: string | null = null;

  for (const chunk of chunks) {
    try {
      const response = await transport.sendNativeMessage(
        NATIVE_BRIDGE_HOST,
        createConnectorSnapshotMessage(token, connector, chunk),
      );
      if (!isReceiptResponse(response)) {
        failedReason = nativeResponseError(response, "Connector snapshot delivery failed.");
        break;
      }

      entriesSent += chunk.length;
      chunksDelivered += 1;
    } catch (error) {
      failedReason = error instanceof Error ? error.message : "Connector snapshot delivery failed.";
      break;
    }
  }

  return {
    entriesSent,
    chunksDelivered,
    failedReason,
    remainingCount: entries.length - entriesSent,
  };
}

export async function sendConnectorDisabled(
  connector: BrowserConnectorName,
  storageArea: CaptureStorageArea = chrome.storage.local,
  transport: NativeBridgeTransport = chrome.runtime,
): Promise<ConnectorDisabledResult> {
  const token = await loadPairingToken(storageArea);
  if (!token) {
    return { delivered: false, failedReason: "missingPairingToken" };
  }

  try {
    const response = await transport.sendNativeMessage(
      NATIVE_BRIDGE_HOST,
      createConnectorDisabledMessage(token, connector),
    );
    if (!isReceiptResponse(response)) {
      return {
        delivered: false,
        failedReason: nativeResponseError(response, "Connector disable delivery failed."),
      };
    }
    return { delivered: true, failedReason: null };
  } catch (error) {
    return {
      delivered: false,
      failedReason: error instanceof Error ? error.message : "Connector disable delivery failed.",
    };
  }
}

export function chunkConnectorEntries<T>(
  entries: readonly T[],
  chunkSize = CONNECTOR_SNAPSHOT_CHUNK_SIZE,
): T[][] {
  if (chunkSize <= 0) {
    throw new Error("Connector snapshot chunk size must be greater than zero.");
  }

  const chunks: T[][] = [];
  for (let index = 0; index < entries.length; index += chunkSize) {
    chunks.push(entries.slice(index, index + chunkSize));
  }
  return chunks;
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

export function createConnectorSnapshotMessage(
  token: string,
  connector: BrowserConnectorName,
  entries: readonly ConnectorSnapshotEntry[],
) {
  return {
    type: "connector_snapshot",
    token,
    connector,
    entries: [...entries],
  };
}

export function createConnectorDisabledMessage(token: string, connector: BrowserConnectorName) {
  return {
    type: "connector_disabled",
    token,
    connector,
  };
}
