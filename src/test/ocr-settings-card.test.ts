import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tauriMocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke }));
vi.mock("@/lib/tauri", () => ({ isTauriRuntime: () => true }));

import {
  contextGetOcrRunStatus,
  contextGetOcrStatus,
  contextOcrSource,
  contextSetOcrProvider,
} from "@/context-fabric/fabric-api";

describe("local OCR settings boundary", () => {
  beforeEach(() => {
    tauriMocks.invoke.mockReset();
    tauriMocks.invoke.mockResolvedValue(undefined);
  });

  it("uses only the typed OCR commands", async () => {
    await contextGetOcrStatus();
    await contextSetOcrProvider("unlimited-ocr");
    await contextOcrSource("finder:fixture", 10);
    await contextGetOcrRunStatus("finder:fixture");

    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(1, "context_get_ocr_status");
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(2, "context_set_ocr_provider", {
      provider: "unlimited-ocr",
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(3, "context_ocr_source", {
      sourceId: "finder:fixture",
      budget: 10,
    });
    expect(tauriMocks.invoke).toHaveBeenNthCalledWith(4, "context_get_ocr_run_status", {
      sourceId: "finder:fixture",
    });
  });

  it("keeps OCR output search-only and discloses the loopback trust boundary", () => {
    const component = readFileSync(
      path.join(process.cwd(), "src/components/context/OcrSettingsCard.tsx"),
      "utf8",
    );
    expect(component).toContain("OCR output is untrusted searchable text only");
    expect(component).toContain("can never");
    expect(component).toContain("invoke an action");
    expect(component).toContain("unauthenticated loopback-only listener");
    expect(component).toContain("one-shot multi-page mode stays disabled");
    expect(component).toContain("Refresh only reads provider and source state");
  });
});
