/// <reference path="../../adaptive-surface-browser/src/chrome.d.ts" />

import { describe, expect, it } from "vitest";
import { normalizeBookmarkTree } from "../../adaptive-surface-browser/src/bookmarks-connector";
import { chunkConnectorEntries } from "../../adaptive-surface-browser/src/bridge";
import { normalizeHistoryItems } from "../../adaptive-surface-browser/src/history-connector";

describe("browser companion history connector", () => {
  it("normalizes history metadata with canonical URLs and caps entries", () => {
    const entries = normalizeHistoryItems(
      [
        {
          id: "1",
          url: "https://example.com/a?utm_source=x&ref=planner#top",
          title: "  Example   A  ",
          lastVisitTime: 1_789_000_000_000.8,
          visitCount: 7.2,
          typedCount: 2.9,
        },
        {
          id: "2",
          url: "chrome://extensions",
          title: "Internal",
        },
        {
          id: "3",
          url: "https://example.com/b",
          title: "",
          visitCount: -1,
        },
      ],
      2,
    );

    expect(entries).toEqual([
      {
        canonicalUrl: "https://example.com/a?ref=planner",
        title: "Example A",
        lastVisitTime: 1_789_000_000_000,
        visitCount: 7,
        typedCount: 2,
      },
      {
        canonicalUrl: "https://example.com/b",
        title: "https://example.com/b",
        lastVisitTime: null,
        visitCount: 0,
        typedCount: 0,
      },
    ]);
  });
});

describe("browser companion bookmarks connector", () => {
  it("walks bookmark folders, skips folders and separators, and caps entries", () => {
    const roots: chrome.bookmarks.BookmarkTreeNode[] = [
      {
        id: "root",
        title: "",
        children: [
          {
            id: "bar",
            title: "Bookmarks Bar",
            children: [
              {
                id: "work",
                title: " Work ",
                children: [
                  {
                    id: "1",
                    title: "Planner",
                    url: "https://example.com/planner?utm_campaign=x",
                    dateAdded: 1_788_000_000_000.4,
                  },
                  {
                    id: "separator",
                    title: "",
                    type: "separator",
                  },
                  {
                    id: "2",
                    title: "Internal",
                    url: "chrome://settings",
                  },
                ],
              },
            ],
          },
          {
            id: "other",
            title: "Other Bookmarks",
            children: [
              {
                id: "3",
                title: "",
                url: "https://example.org/read#section",
              },
            ],
          },
        ],
      },
    ];

    expect(normalizeBookmarkTree(roots, 1)).toEqual([
      {
        canonicalUrl: "https://example.com/planner",
        title: "Planner",
        folderPath: "Bookmarks Bar / Work",
        dateAdded: 1_788_000_000_000,
      },
    ]);
    expect(normalizeBookmarkTree(roots, 5)).toEqual([
      {
        canonicalUrl: "https://example.com/planner",
        title: "Planner",
        folderPath: "Bookmarks Bar / Work",
        dateAdded: 1_788_000_000_000,
      },
      {
        canonicalUrl: "https://example.org/read",
        title: "https://example.org/read",
        folderPath: "Other Bookmarks",
        dateAdded: null,
      },
    ]);
  });
});

describe("browser companion connector chunking", () => {
  it("chunks snapshots at 500 entries", () => {
    expect(chunkConnectorEntries([])).toEqual([]);
    expect(chunkConnectorEntries(Array.from({ length: 499 }, (_, index) => index))).toHaveLength(1);
    expect(chunkConnectorEntries(Array.from({ length: 500 }, (_, index) => index))).toHaveLength(1);

    const chunks = chunkConnectorEntries(Array.from({ length: 501 }, (_, index) => index));
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(500);
    expect(chunks[1]).toHaveLength(1);
  });
});
