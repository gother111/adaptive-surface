export const MAX_TEXT_SNAPSHOT_CHARS = 20_000;

export const SNAPSHOT_STRIPPED_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "nav",
  "footer",
]);

export interface RawPageCapture {
  title: string;
  url: string;
  selectedText: string | null;
  metaDescription: string | null;
  textSnapshot: string;
}

export function normalizeSnapshotWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function shouldStripElementTag(tagName: string): boolean {
  return SNAPSHOT_STRIPPED_TAGS.has(tagName.toLowerCase());
}

export function createBoundedTextSnapshot(
  chunks: Iterable<string | null | undefined>,
  maxChars = MAX_TEXT_SNAPSHOT_CHARS,
): string {
  let snapshot = "";

  for (const chunk of chunks) {
    if (snapshot.length >= maxChars) {
      break;
    }

    const normalized = normalizeSnapshotWhitespace(chunk ?? "");
    if (!normalized) {
      continue;
    }

    const separator = snapshot ? "\n" : "";
    const remaining = maxChars - snapshot.length - separator.length;
    if (remaining <= 0) {
      break;
    }

    snapshot += `${separator}${normalized.slice(0, remaining)}`;
  }

  return snapshot;
}

export function captureActivePage(): RawPageCapture {
  const strippedTags = new Set(["script", "style", "noscript", "template", "nav", "footer"]);

  function normalize(value: string): string {
    return value.replace(/\s+/g, " ").trim();
  }

  function isVisibleTextNode(node: Node): boolean {
    const element = node.parentElement;
    if (!element) {
      return false;
    }

    if (element.closest("script,style,noscript,template,nav,footer")) {
      return false;
    }

    const tag = element.tagName.toLowerCase();
    if (strippedTags.has(tag)) {
      return false;
    }

    if (element.hidden || element.getAttribute("aria-hidden") === "true") {
      return false;
    }

    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function collectVisibleText(maxChars: number): string {
    const root = document.body ?? document.documentElement;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return isVisibleTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });

    let text = "";
    while (walker.nextNode() && text.length < maxChars) {
      const normalized = normalize(walker.currentNode.nodeValue ?? "");
      if (!normalized) {
        continue;
      }

      const separator = text ? "\n" : "";
      const remaining = maxChars - text.length - separator.length;
      if (remaining <= 0) {
        break;
      }

      text += `${separator}${normalized.slice(0, remaining)}`;
    }

    return text;
  }

  const selectedText = normalize(window.getSelection()?.toString() ?? "");
  const metaDescription = normalize(
    document.querySelector('meta[name="description"], meta[property="og:description"]')?.getAttribute("content") ?? "",
  );

  return {
    title: normalize(document.title),
    url: window.location.href,
    selectedText: selectedText || null,
    metaDescription: metaDescription || null,
    textSnapshot: collectVisibleText(MAX_TEXT_SNAPSHOT_CHARS),
  };
}
