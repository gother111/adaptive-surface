/// <reference path="./chrome.d.ts" />

import { canonicalizeWebUrl } from "./normalize";

export const BOOKMARKS_MAX_ENTRIES = 5_000;
export const BOOKMARK_FOLDER_SEPARATOR = " / ";

export interface BookmarkConnectorEntry {
  canonicalUrl: string;
  title: string;
  folderPath: string;
  dateAdded: number | null;
}

export function normalizeBookmarkTree(
  roots: readonly chrome.bookmarks.BookmarkTreeNode[],
  maxEntries = BOOKMARKS_MAX_ENTRIES,
): BookmarkConnectorEntry[] {
  if (maxEntries <= 0) {
    return [];
  }

  const entries: BookmarkConnectorEntry[] = [];
  walkBookmarkNodes(roots, [], entries, maxEntries);
  return entries;
}

export async function snapshotBookmarkEntries(): Promise<BookmarkConnectorEntry[]> {
  const roots = await chrome.bookmarks.getTree();
  return normalizeBookmarkTree(roots, BOOKMARKS_MAX_ENTRIES);
}

function walkBookmarkNodes(
  nodes: readonly chrome.bookmarks.BookmarkTreeNode[],
  folderPath: readonly string[],
  entries: BookmarkConnectorEntry[],
  maxEntries: number,
): void {
  for (const node of nodes) {
    if (entries.length >= maxEntries) {
      return;
    }

    if (node.type === "separator") {
      continue;
    }

    if (typeof node.url === "string") {
      const canonicalUrl = canonicalizeWebUrl(node.url);
      if (!canonicalUrl) {
        continue;
      }

      entries.push({
        canonicalUrl,
        title: normalizeTitle(node.title, canonicalUrl),
        folderPath: folderPath.join(BOOKMARK_FOLDER_SEPARATOR),
        dateAdded: normalizeTimestamp(node.dateAdded),
      });
      continue;
    }

    if (Array.isArray(node.children)) {
      const folderName = normalizeFolderName(node.title);
      const nextPath = folderName ? [...folderPath, folderName] : folderPath;
      walkBookmarkNodes(node.children, nextPath, entries, maxEntries);
    }
  }
}

function normalizeTitle(value: string | undefined, fallback: string): string {
  const title = value?.replace(/\s+/g, " ").trim();
  return title || fallback;
}

function normalizeFolderName(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeTimestamp(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}
