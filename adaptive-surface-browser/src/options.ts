/// <reference path="./chrome.d.ts" />

import {
  type BrowserConnectorName,
  isPairingTokenCandidate,
  loadPairingToken,
  normalizePairingTokenInput,
  pingNativeBridge,
  savePairingToken,
  sendConnectorDisabled,
  sendConnectorSnapshot,
} from "./bridge";
import { snapshotBookmarkEntries } from "./bookmarks-connector";
import { snapshotHistoryEntries } from "./history-connector";

const CONNECTOR_STATUS_STORAGE_KEY = "adaptiveSurface.connectorStatus";

interface ConnectorStatusRecord {
  entriesSent: number;
  lastSync: number | null;
  failedReason: string | null;
}

type ConnectorStatusMap = Partial<Record<BrowserConnectorName, ConnectorStatusRecord>>;

export interface TokenSaveViewState {
  token: string;
  valid: boolean;
  message: string;
}

export function tokenSaveViewState(rawToken: string): TokenSaveViewState {
  const token = normalizePairingTokenInput(rawToken);
  const valid = isPairingTokenCandidate(token);
  return {
    token,
    valid,
    message: valid
      ? "Token is ready to save."
      : "Paste the 64-character token from Adaptive Surface Settings.",
  };
}

async function initOptionsPage() {
  const tokenInput = document.querySelector<HTMLInputElement>("#pairing-token");
  const saveButton = document.querySelector<HTMLButtonElement>("#save-token");
  const testButton = document.querySelector<HTMLButtonElement>("#test-bridge");
  const status = document.querySelector<HTMLParagraphElement>("#bridge-status");
  if (!tokenInput || !saveButton || !testButton || !status) {
    return;
  }

  const existingToken = await loadPairingToken();
  if (existingToken) {
    tokenInput.value = existingToken;
    status.textContent = "Token loaded from this Chrome profile.";
  }

  tokenInput.addEventListener("input", () => {
    const viewState = tokenSaveViewState(tokenInput.value);
    saveButton.disabled = !viewState.valid;
    status.textContent = viewState.message;
  });

  saveButton.addEventListener("click", async () => {
    try {
      const token = await savePairingToken(tokenInput.value);
      tokenInput.value = token;
      status.textContent = "Token saved.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Token could not be saved.";
    }
  });

  testButton.addEventListener("click", async () => {
    try {
      const pong = await pingNativeBridge();
      status.textContent = `Bridge reachable. Host version ${pong.version}.`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Bridge ping failed.";
    }
  });

  const initialState = tokenSaveViewState(tokenInput.value);
  saveButton.disabled = !initialState.valid;

  await initConnectorToggle("history", "#history-connector", "#history-status");
  await initConnectorToggle("bookmarks", "#bookmarks-connector", "#bookmarks-status");
}

async function initConnectorToggle(
  connector: BrowserConnectorName,
  toggleSelector: string,
  statusSelector: string,
): Promise<void> {
  const toggle = document.querySelector<HTMLInputElement>(toggleSelector);
  const status = document.querySelector<HTMLParagraphElement>(statusSelector);
  if (!toggle || !status) {
    return;
  }

  const enabled = await chrome.permissions.contains({ permissions: [connector] });
  const saved = (await readConnectorStatuses())[connector] ?? null;
  toggle.checked = enabled;
  status.textContent = initialConnectorStatusText(connector, enabled, saved);

  toggle.addEventListener("change", () => {
    void handleConnectorToggle(connector, toggle, status);
  });
}

async function handleConnectorToggle(
  connector: BrowserConnectorName,
  toggle: HTMLInputElement,
  status: HTMLParagraphElement,
): Promise<void> {
  toggle.disabled = true;
  try {
    if (toggle.checked) {
      await enableConnector(connector, toggle, status);
    } else {
      await disableConnector(connector, status);
    }
  } catch (error) {
    toggle.checked = await chrome.permissions.contains({ permissions: [connector] });
    status.textContent = error instanceof Error ? error.message : `${connectorLabel(connector)} sync failed.`;
  } finally {
    toggle.disabled = false;
  }
}

async function enableConnector(
  connector: BrowserConnectorName,
  toggle: HTMLInputElement,
  status: HTMLParagraphElement,
): Promise<void> {
  const granted = await chrome.permissions.request({ permissions: [connector] });
  if (!granted) {
    toggle.checked = false;
    status.textContent = `${connectorLabel(connector)} permission was not granted.`;
    return;
  }

  status.textContent = `${connectorLabel(connector)} sync started.`;
  const entries = connector === "history" ? await snapshotHistoryEntries() : await snapshotBookmarkEntries();
  const result = await sendConnectorSnapshot(connector, entries);
  const record: ConnectorStatusRecord = {
    entriesSent: result.entriesSent,
    lastSync: Date.now(),
    failedReason: result.failedReason,
  };
  await writeConnectorStatus(connector, record);
  status.textContent = connectorStatusText(connector, record, entries.length);
}

async function disableConnector(
  connector: BrowserConnectorName,
  status: HTMLParagraphElement,
): Promise<void> {
  await chrome.permissions.remove({ permissions: [connector] });
  const result = await sendConnectorDisabled(connector);
  const notice = result.delivered
    ? `${connectorLabel(connector)} connector disabled.`
    : `${connectorLabel(connector)} connector disabled. Adaptive Surface was not notified: ${result.failedReason}.`;
  status.textContent = notice;
}

async function readConnectorStatuses(
  storageArea: chrome.storage.StorageArea = chrome.storage.local,
): Promise<ConnectorStatusMap> {
  const existing = await storageArea.get(CONNECTOR_STATUS_STORAGE_KEY);
  const value = existing[CONNECTOR_STATUS_STORAGE_KEY];
  return isRecord(value) ? (value as ConnectorStatusMap) : {};
}

async function writeConnectorStatus(
  connector: BrowserConnectorName,
  record: ConnectorStatusRecord,
  storageArea: chrome.storage.StorageArea = chrome.storage.local,
): Promise<void> {
  const statuses = await readConnectorStatuses(storageArea);
  await storageArea.set({
    [CONNECTOR_STATUS_STORAGE_KEY]: {
      ...statuses,
      [connector]: record,
    },
  });
}

function initialConnectorStatusText(
  connector: BrowserConnectorName,
  enabled: boolean,
  saved: ConnectorStatusRecord | null,
): string {
  if (!enabled) {
    return `${connectorLabel(connector)} connector is off.`;
  }
  if (!saved) {
    return `${connectorLabel(connector)} connector is on. No snapshot synced yet.`;
  }
  return connectorStatusText(connector, saved);
}

function connectorStatusText(
  connector: BrowserConnectorName,
  record: ConnectorStatusRecord,
  totalEntries?: number,
): string {
  const total = typeof totalEntries === "number" ? ` of ${totalEntries}` : "";
  const base = `${connectorLabel(connector)} sent ${record.entriesSent}${total} entries. Last sync ${formatTimestamp(record.lastSync)}.`;
  return record.failedReason ? `${base} Delivery issue: ${record.failedReason}.` : base;
}

function connectorLabel(connector: BrowserConnectorName): string {
  return connector === "history" ? "History" : "Bookmarks";
}

function formatTimestamp(value: number | null): string {
  return value ? new Date(value).toLocaleString() : "not completed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

if (typeof document !== "undefined") {
  void initOptionsPage();
}
