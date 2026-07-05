/// <reference path="./chrome.d.ts" />

import { captureActivePage, type RawPageCapture } from "./capture";
import { flushCaptureQueue } from "./bridge";
import { normalizeCapture } from "./normalize";
import { enqueueCapturedContext } from "./storage";

const SUCCESS_BADGE = "\u2713";
const ERROR_BADGE = "!";
const BADGE_VISIBLE_MS = 1_200;

chrome.runtime.onInstalled.addListener(() => {
  void chrome.action.setBadgeBackgroundColor({ color: "#1f7a4f" });
});

chrome.action.onClicked.addListener((tab) => {
  void captureFromExplicitInvocation(tab);
});

async function captureFromExplicitInvocation(tab: chrome.tabs.Tab): Promise<void> {
  const tabId = tab.id;
  if (typeof tabId !== "number" || !isCapturableTabUrl(tab.url)) {
    await flashBadge(ERROR_BADGE, tabId);
    return;
  }

  try {
    const [injection] = await chrome.scripting.executeScript<[], RawPageCapture>({
      target: { tabId },
      func: captureActivePage,
    });
    const payload = injection?.result ? normalizeCapture(injection.result) : null;

    if (!payload) {
      await flashBadge(ERROR_BADGE, tabId);
      return;
    }

    await enqueueCapturedContext(payload);
    const flushResult = await flushCaptureQueue();
    await flashBadge(flushResult.failedReason ? ERROR_BADGE : SUCCESS_BADGE, tabId);
  } catch (error) {
    console.warn("Adaptive Surface active-tab capture failed", error);
    await flashBadge(ERROR_BADGE, tabId);
  }
}

function isCapturableTabUrl(url: string | undefined): boolean {
  if (!url) {
    return false;
  }

  return url.startsWith("http://") || url.startsWith("https://");
}

async function flashBadge(text: string, tabId: number | undefined): Promise<void> {
  const details = typeof tabId === "number" ? { text, tabId } : { text };
  await chrome.action.setBadgeText(details);
  await delay(BADGE_VISIBLE_MS);
  await chrome.action.setBadgeText(typeof tabId === "number" ? { text: "", tabId } : { text: "" });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}
