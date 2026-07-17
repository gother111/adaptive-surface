import { describe, expect, it } from "vitest";
import {
  ContextCapsulePersistenceValidationError,
  areContextCapsulePermissionContextsEqual,
  createContextCapsulePermissionContextV1,
  parseContextCapsulePermissionContextV1,
  type ContextCapsulePermissionContextV1,
} from "@/context-capsules";
import { defaultContextSources } from "@/lib/context-sources";
import type { IntegrationSettings } from "@/types/surface";

function settings(): IntegrationSettings {
  return {
    appleScriptEnabled: true,
    accessibilityEnabled: false,
    localBackendUrl: "http://127.0.0.1:11434",
    localIntelligencePreset: "precision",
    routingModelId: null,
    generationModelId: null,
    modelIntentRoutingEnabled: true,
    voiceMode: "push-to-talk",
    trustedFileRoots: ["/Zulu", "/Alpha", "/Zulu"],
    personalFileIndexPath: "/Index/files.json",
    contextSources: [...defaultContextSources]
      .reverse()
      .map((source) => ({
        ...source,
        label: `PRIVATE LABEL ${source.id}`,
        detail: `PRIVATE DETAIL ${source.id}`,
        userValue: `PRIVATE TOKEN ${source.id}`,
      })),
  };
}

function minimalContext(): ContextCapsulePermissionContextV1 {
  return {
    version: 1,
    appleBridgeEnabled: false,
    trustedFileRoots: [],
    personalFileIndexPath: "",
    contextSources: [],
  };
}

describe("Context Capsule permission context", () => {
  it("creates only the canonical closed renderer facts required by native fingerprinting", () => {
    const context = createContextCapsulePermissionContextV1(settings());
    const serialized = JSON.stringify(context);

    expect(context).toMatchObject({
      version: 1,
      appleBridgeEnabled: true,
      trustedFileRoots: ["/Alpha", "/Zulu"],
      personalFileIndexPath: "/Index/files.json",
    });
    expect(context.contextSources.map((source) => source.id)).toEqual(
      [...context.contextSources.map((source) => source.id)].sort(),
    );
    expect(Object.keys(context.contextSources[0] ?? {}).sort()).toEqual([
      "accessMode",
      "id",
      "status",
    ]);
    expect(serialized).not.toContain("PRIVATE LABEL");
    expect(serialized).not.toContain("PRIVATE DETAIL");
    expect(serialized).not.toContain("PRIVATE TOKEN");
    expect(serialized).not.toContain("localBackendUrl");
    expect(serialized).not.toContain("accessibilityEnabled");
  });

  it("changes deterministically when access narrows", () => {
    const beforeSettings = settings();
    const before = createContextCapsulePermissionContextV1(beforeSettings);
    const after = createContextCapsulePermissionContextV1({
      ...beforeSettings,
      appleScriptEnabled: false,
      trustedFileRoots: ["/Alpha"],
      contextSources: beforeSettings.contextSources.map((source) => (
        source.id === "apple-mail"
          ? { ...source, accessMode: "disabled", status: "needs-permission" }
          : source
      )),
    });

    expect(areContextCapsulePermissionContextsEqual(after, before)).toBe(false);
    expect(after.appleBridgeEnabled).toBe(false);
    expect(after.trustedFileRoots).toEqual(["/Alpha"]);
    expect(after.contextSources.find((source) => source.id === "apple-mail"))
      .toMatchObject({ accessMode: "disabled", status: "needs-permission" });
  });

  it("strictly rejects unknown, noncanonical, and open-vocabulary facts", () => {
    const candidates: unknown[] = [
      { ...minimalContext(), rawPermissionDiagnostic: "private" },
      { ...minimalContext(), trustedFileRoots: ["/Zulu", "/Alpha"] },
      { ...minimalContext(), trustedFileRoots: [" /Padded"] },
      {
        ...minimalContext(),
        contextSources: [{ id: "apple-mail", accessMode: "admin", status: "ready" }],
      },
      {
        ...minimalContext(),
        contextSources: [{
          id: "apple-mail",
          accessMode: "read",
          status: "ready",
          label: "must not cross IPC",
        }],
      },
    ];

    for (const candidate of candidates) {
      expect(() => parseContextCapsulePermissionContextV1(candidate))
        .toThrow(ContextCapsulePersistenceValidationError);
    }
  });
});
