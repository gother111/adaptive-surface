import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function source(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("search workspace minimal disclosure", () => {
  it("uses the full results width until a result explicitly opens evidence", () => {
    const workspace = source("src/surfaces/search/SearchWorkspace.tsx");
    const drawer = source("src/surfaces/search/EvidenceDrawer.tsx");

    expect(workspace).toContain(
      'selectedResult ? "xl:grid-cols-[minmax(0,1fr)_380px]" : "grid-cols-1"',
    );
    expect(workspace).toMatch(/\{selectedResult \? \(\s*<EvidenceDrawer/);
    expect(drawer).not.toContain("Select a result to inspect");
    expect(drawer).toContain("result: SearchResultViewModel;");
  });

  it("keeps evidence and zero-result diagnostics collapsed without discarding their data", () => {
    const workspace = source("src/surfaces/search/SearchWorkspace.tsx");
    const drawer = source("src/surfaces/search/EvidenceDrawer.tsx");

    expect(drawer).toContain("useState(false)");
    expect(drawer).toContain('aria-label="Close evidence"');
    expect(drawer).toContain("aria-controls={contentId}");
    expect(workspace).toContain('<details className="mt-4 border-t border-border-subtle pt-3">');
    expect(workspace).toContain("Search details");
    expect(workspace).toContain('<SourceHealthPanel variant="compact" />');
    expect(workspace).toContain("viewModel.emptyState.planMessages.map");
    expect(workspace.match(/Open Context Map/g)).toHaveLength(1);
  });
});
