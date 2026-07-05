/// <reference path="./chrome.d.ts" />

import { canonicalizeWebUrl } from "./normalize";

export const HISTORY_LOOKBACK_DAYS = 30;
export const HISTORY_MAX_ENTRIES = 2_000;

export interface HistoryConnectorEntry {
  canonicalUrl: string;
  title: string;
  lastVisitTime: number | null;
  visitCount: number;
  typedCount: number;
}

export function normalizeHistoryItems(
  items: readonly chrome.history.HistoryItem[],
  maxEntries = HISTORY_MAX_ENTRIES,
): HistoryConnectorEntry[] {
  if (maxEntries <= 0) {
    return [];
  }

  const entries: HistoryConnectorEntry[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (entries.length >= maxEntries) {
      break;
    }

    const canonicalUrl = typeof item.url === "string" ? canonicalizeWebUrl(item.url) : null;
    if (!canonicalUrl || seen.has(canonicalUrl)) {
      continue;
    }

    seen.add(canonicalUrl);
    entries.push({
      canonicalUrl,
      title: normalizeTitle(item.title, canonicalUrl),
      lastVisitTime: normalizeTimestamp(item.lastVisitTime),
      visitCount: normalizeCount(item.visitCount),
      typedCount: normalizeCount(item.typedCount),
    });
  }

  return entries;
}

export async function snapshotHistoryEntries(now = Date.now()): Promise<HistoryConnectorEntry[]> {
  const items = await chrome.history.search({
    text: "",
    startTime: now - HISTORY_LOOKBACK_DAYS * 24 * 60 * 60 * 1_000,
    maxResults: HISTORY_MAX_ENTRIES,
  });
  return normalizeHistoryItems(items, HISTORY_MAX_ENTRIES);
}

function normalizeTitle(value: string | undefined, fallback: string): string {
  const title = value?.replace(/\s+/g, " ").trim();
  return title || fallback;
}

function normalizeTimestamp(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function normalizeCount(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
