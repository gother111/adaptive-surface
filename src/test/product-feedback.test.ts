import { beforeEach, describe, expect, it } from "vitest";
import { friendlyProductError, productErrorMessage } from "@/lib/product-feedback";
import { useUiDiagnosticsStore } from "@/stores/useUiDiagnosticsStore";

describe("product feedback", () => {
  beforeEach(() => {
    useUiDiagnosticsStore.getState().clearErrors();
  });

  it("translates raw provider failures into calm product language", () => {
    expect(friendlyProductError(new Error("operation not permitted"), "Fallback")).toContain("macOS permission");
    expect(friendlyProductError(new Error("request timeout"), "Fallback")).toContain("longer than expected");
    expect(friendlyProductError(new Error("connection refused"), "Fallback")).toContain("could not be reached");
    expect(friendlyProductError(new Error("opaque provider failure"), "Try again later.")).toBe("Try again later.");
  });

  it("keeps the raw detail in the debug-only diagnostics store", () => {
    const message = productErrorMessage("source scan", new Error("private provider detail"), "Source scan could not finish.");

    expect(message).toBe("Source scan could not finish.");
    expect(useUiDiagnosticsStore.getState().errors[0]).toMatchObject({
      area: "source scan",
      detail: "private provider detail",
    });
  });
});
