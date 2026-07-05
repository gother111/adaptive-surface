/// <reference path="./chrome.d.ts" />

import {
  isPairingTokenCandidate,
  loadPairingToken,
  normalizePairingTokenInput,
  pingNativeBridge,
  savePairingToken,
} from "./bridge";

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
}

if (typeof document !== "undefined") {
  void initOptionsPage();
}
