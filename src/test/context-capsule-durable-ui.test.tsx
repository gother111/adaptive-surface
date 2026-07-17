import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  DurableContextCapsuleRecoveryCard,
  durableRecoveryErrorCopy,
} from "@/components/workspace/DurableContextCapsuleRecoveryCard";
import { contextCapsulePersistenceCopy } from "@/components/workspace/ContextCapsuleResumeCard";
import type {
  ContextCapsuleRecoveryStateV1,
  DurableContextCapsuleHeaderV1,
} from "@/context-capsules";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function header(capsuleId: string, capturedAtMs: number): DurableContextCapsuleHeaderV1 {
  return {
    persistenceVersion: 1,
    capsuleVersion: 1,
    capsuleId,
    capturedAtMs,
    expiresAtMs: capturedAtMs + 604_800_000,
  };
}

function recovery(
  overrides: Partial<ContextCapsuleRecoveryStateV1> = {},
): ContextCapsuleRecoveryStateV1 {
  return {
    version: 1,
    enabled: true,
    phase: "available",
    headers: [
      header("capsule:latest", 2_000),
      header("capsule:older", 1_000),
    ],
    selectedCapsuleId: null,
    activeRequestId: null,
    error: null,
    ...overrides,
  };
}

function renderCard(state: ContextCapsuleRecoveryStateV1): string {
  return renderToStaticMarkup(createElement(DurableContextCapsuleRecoveryCard, {
    recovery: state,
    onSelect: vi.fn(),
    onDelete: vi.fn(),
    onClear: vi.fn(),
    onRetry: vi.fn(),
  }));
}

describe("durable Context Capsule recovery presentation", () => {
  it("renders only generic header-derived availability before explicit selection", () => {
    const html = renderCard(recovery());

    expect(html).toContain("Saved context is available");
    expect(html).toContain("Only a private availability header was checked");
    expect(html).toContain("Review saved context");
    expect(html).toContain("1 older saved context");
    expect(html).not.toContain("Choose a launch plan");
    expect(html).not.toContain("Budget record");
    expect(html).not.toContain("Budget remains fixed");
  });

  it("explains source-access invalidation without restoring stale context", () => {
    const html = renderCard(recovery({
      phase: "error",
      selectedCapsuleId: "capsule:latest",
      error: {
        operation: "load",
        kind: "source_access_changed",
        retryable: false,
      },
    }));

    expect(html).toContain(
      "Source access changed, so this saved context cannot be reopened safely.",
    );
    expect(html).toContain("Nothing from the saved context was restored.");
    expect(html).toContain("Delete this saved context");
    expect(html).not.toContain("Try again");
    expect(durableRecoveryErrorCopy("source_access_changed"))
      .not.toMatch(/permission|path|connector|diagnostic/i);
  });

  it("gates irreversible clear-all behind an in-card consequence confirmation", () => {
    const html = renderCard(recovery());
    const source = readFileSync(
      resolve(repoRoot, "src/components/workspace/DurableContextCapsuleRecoveryCard.tsx"),
      "utf8",
    );

    expect(html).toContain("Clear all saved context");
    expect(html).not.toContain("Confirm clear");
    expect(html).not.toContain("This cannot be undone");
    expect(source).toContain("setClearConfirmationOpen(true)");
    expect(source).toContain("Confirm clear");
    expect(source).toContain("Cancel");
    expect(source).toContain("This cannot be undone in this installation. Your active workspace is not deleted.");
    expect(source).not.toContain("onClick={onClear}");
  });

  it("reports durable save truthfully without weakening same-launch recovery", () => {
    expect(contextCapsulePersistenceCopy("saving"))
      .toBe("Saving an encrypted recovery copy…");
    expect(contextCapsulePersistenceCopy("saved"))
      .toBe("Encrypted for recovery after you close the app.");
    expect(contextCapsulePersistenceCopy("error"))
      .toContain("cross-launch save is temporarily unavailable");
    expect(contextCapsulePersistenceCopy("disabled"))
      .toBe("Preserved for this app session only.");
  });
});
