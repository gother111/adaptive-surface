import { toast } from "sonner";
import { useUiDiagnosticsStore } from "@/stores/useUiDiagnosticsStore";

export function notifyInfo(message: string) {
  toast.info(message);
}

export function notifySuccess(message: string) {
  toast.success(message);
}

export function notifyWarning(message: string) {
  toast.warning(message);
}

export function notifyProductError(area: string, error: unknown, fallback: string) {
  const message = productErrorMessage(area, error, fallback);
  toast.error(message);
  return message;
}

export function productErrorMessage(area: string, error: unknown, fallback: string) {
  const detail = rawErrorMessage(error);
  useUiDiagnosticsStore.getState().recordError(area, detail);
  return friendlyProductError(error, fallback);
}

export function friendlyProductError(error: unknown, fallback: string) {
  const detail = rawErrorMessage(error).toLowerCase();

  if (/permission|not permitted|access denied|full disk access|denied/.test(detail)) {
    return "Adaptive Surface needs the relevant macOS permission. Review this source in Settings and try again.";
  }
  if (/not implemented|unsupported|unavailable|not available/.test(detail)) {
    return "This source is not available in the current setup.";
  }
  if (/timed out|timeout/.test(detail)) {
    return "This took longer than expected. Nothing was changed; try again.";
  }
  if (/offline|not reachable|network|connection/.test(detail)) {
    return "The local service could not be reached. Check that it is running, then try again.";
  }
  if (/cancelled|canceled/.test(detail)) {
    return "The operation was cancelled. Nothing was changed.";
  }

  return fallback;
}

function rawErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  return "Unknown UI error";
}
