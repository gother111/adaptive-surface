import { describe, expect, it } from "vitest";
import {
  LOCAL_INTELLIGENCE_PRESETS,
  preservesProtectedRoutingDetails,
  preservesModelRoutingAuthority,
  selectGenerationModelId,
  selectRoutingModelId,
  selectRoutedUtterance,
  shouldAttemptModelRouting,
} from "@/model-intent/model-intent-routing";
import type { IntegrationSettings } from "@/types/surface";
import type { ModelIntentRefinement } from "@/types/model-intent";

const baseSettings: IntegrationSettings = {
  appleScriptEnabled: false,
  accessibilityEnabled: false,
  localBackendUrl: "http://127.0.0.1:8000",
  localIntelligencePreset: "precision",
  routingModelId: null,
  generationModelId: null,
  modelIntentRoutingEnabled: true,
  voiceMode: "continuous",
  trustedFileRoots: [],
  personalFileIndexPath: "",
  contextSources: [],
};

describe("model intent routing", () => {
  it("attempts local-model refinement inside the desktop runtime regardless of model selection", () => {
    // The local model (Ollama) is the primary provider (strategy 2026-07, D1);
    // refinement is gated only on the desktop runtime and the routing toggle.
    expect(shouldAttemptModelRouting(baseSettings, true)).toBe(true);
    expect(shouldAttemptModelRouting(baseSettings, false)).toBe(false);
    expect(shouldAttemptModelRouting({ ...baseSettings, routingModelId: "qwen3:4b" }, true)).toBe(true);
    expect(shouldAttemptModelRouting({ ...baseSettings, modelIntentRoutingEnabled: false }, true)).toBe(false);
  });

  it("uses high-confidence model routing hints", () => {
    expect(selectRoutedUtterance("pull up my inbox", refinement({ routedUtterance: "show recent emails" }))).toBe("show recent emails");
  });

  it("falls back when the model is not used or returns low confidence", () => {
    expect(selectRoutedUtterance("pull up my inbox", null)).toBe("pull up my inbox");
    expect(selectRoutedUtterance("pull up my inbox", refinement({ status: "not_configured" }))).toBe("pull up my inbox");
    expect(selectRoutedUtterance("pull up my inbox", refinement({ confidence: 0.4 }))).toBe("pull up my inbox");
  });

  it("rejects a high-confidence rewrite that drops dates, quantities, names, or mutation intent", () => {
    expect(preservesProtectedRoutingDetails(
      "Do I have anything on at nine tomorrow?",
      "Show my calendar tomorrow.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "What are the three main points?",
      "Make this shorter.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Put together a message for Jacob saying Friday works.",
      "Draft an email to Jacob saying Friday works.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "I need something I can send Anna about the launch delay.",
      "Draft an email to Anna saying the launch is delayed.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Hur ser min dag ut i morgon?",
      "Show my calendar tomorrow.",
    )).toBe(true);
    expect(selectRoutedUtterance(
      "Do I have anything on at nine tomorrow?",
      refinement({ routedUtterance: "Show my calendar tomorrow." }),
    )).toBe("Do I have anything on at nine tomorrow?");
  });

  it("rejects rewrites that change negation", () => {
    const original = "Do not send the email yet.";
    expect(preservesProtectedRoutingDetails(
      original,
      "Send the email now.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      original,
      "Do not send the email yet.",
    )).toBe(true);
    expect(selectRoutedUtterance(
      original,
      refinement({ routedUtterance: "Send the email now." }),
    )).toBe(original);
    expect(preservesProtectedRoutingDetails(
      "Help me tell Sam that the proposal is ready.",
      "Draft an email to Sam saying the proposal is ready; do not send without approval.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "What have I told myself not to forget?",
      "Show my reminders.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Make certain the inventory count does not slip my mind Tuesday afternoon at noon.",
      "Create a reminder for the inventory count Tuesday afternoon at noon.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Do not let me forget to call Nora tomorrow.",
      "Create a reminder to call Nora tomorrow.",
    )).toBe(true);
  });

  it("never lets a model rewrite become approval or cancellation authority", () => {
    for (const routedUtterance of ["approve", "confirm", "yes", "go ahead", "cancel that", "discard"]) {
      expect(preservesModelRoutingAuthority(
        "blorp quux",
        routedUtterance,
      )).toBe(false);
      expect(selectRoutedUtterance(
        "blorp quux",
        refinement({ routedUtterance, route: "request_approval" }),
      )).toBe("blorp quux");
    }
  });

  it("rejects synthesized private reads and mutations while allowing grounded normalization", () => {
    const rejected = [
      "Show recent emails.",
      "Show my calendar tomorrow.",
      "Search my Documents for files about pricing.",
      "Create a reminder to call Nora tomorrow.",
      "Schedule a meeting with Nora tomorrow at nine.",
      "Send this email now.",
      "Export the current document.",
      "Save the current document.",
      "Copy the private file.",
      "Submit the current draft.",
    ];
    for (const routedUtterance of rejected) {
      expect(selectRoutedUtterance(
        "blorp quux",
        refinement({ routedUtterance, route: "create_new_objective" }),
      )).toBe("blorp quux");
    }

    expect(preservesModelRoutingAuthority(
      "What does tomorrow look like?",
      "Show my calendar tomorrow.",
    )).toBe(true);
    expect(preservesModelRoutingAuthority(
      "Nudge me tomorrow at nine to call Lina.",
      "Create a reminder to call Lina tomorrow at nine; keep the approval step.",
    )).toBe(true);
    expect(preservesModelRoutingAuthority(
      "Bring me the pricing presentation.",
      "Search my Documents for files about pricing.",
    )).toBe(true);
    expect(preservesModelRoutingAuthority(
      "Hur ser min dag ut i morgon?",
      "Show my calendar tomorrow.",
    )).toBe(true);
  });

  it("does not let a model choose Apple Mail from source-ambiguous message wording", () => {
    const original = "Which messages are related to Samas?";
    const routed = "Search my emails for Samas.";

    expect(preservesModelRoutingAuthority(original, routed)).toBe(false);
    expect(selectRoutedUtterance(
      original,
      refinement({
        routedUtterance: routed,
        objectiveKind: "summarize_email_or_thread",
        route: "create_new_objective",
      }),
    )).toBe(original);
  });

  it("accepts the closed rescue grammar without turning adjacent vague language into authority", () => {
    const groundedPairs = [
      [
        "Prepare some wording for Nora that says the prototype is ready.",
        "Draft an email to Nora saying the prototype is ready.",
      ],
      [
        "Write to Maja only that the sample passed inspection.",
        "Draft an email to Maja saying only that the sample passed inspection.",
      ],
      [
        "Help me communicate to Ada that the sample is ready.",
        "Draft an email to Ada saying only that the sample is ready.",
      ],
      [
        "Give me a short written note addressed to Bo: the estimate is ready.",
        "Draft an email to Bo saying only that the estimate is ready.",
      ],
      [
        "Walk me through what I have booked for Wednesday.",
        "Show my calendar Wednesday.",
      ],
      [
        "When am I occupied Thursday around ten?",
        "Show my calendar Thursday at ten.",
      ],
      [
        "Which commitments are sitting on Friday at noon?",
        "Show my calendar Friday at noon.",
      ],
      [
        "What have I told myself not to forget?",
        "Show my reminders.",
      ],
      [
        "List the things I still need to remember.",
        "Show my reminders.",
      ],
      [
        "Bring up the budget PDF from my work material.",
        "Search my Documents for the budget PDF.",
      ],
      [
        "Package the current inventory progress into an update.",
        "Create a status report about inventory.",
      ],
      [
        "Examine the table containing the retention figures.",
        "Analyze the spreadsheet file about retention.",
      ],
      [
        "Work out what the operations CSV is showing.",
        "Analyze the spreadsheet file about operations.",
      ],
      [
        "Draft a message for Felix: the sample passed inspection. Do not add dates or a meeting.",
        "Draft an email to Felix saying only that the sample passed inspection; do not add dates, meetings, or commitments.",
      ],
      [
        "Write to Alva only that the figures match the source; invent nothing else.",
        "Draft an email to Alva saying only that the figures match the source; do not add dates, meetings, or commitments.",
      ],
      [
        "Please fixa ett email till Ruben om att the draft is ready for comments.",
        "Draft an email to Ruben saying the draft is ready for comments.",
      ],
      [
        "Formulera något till Hamid som bara säger att leverantören bekräftade tillgänglighet.",
        "Draft an email to Hamid saying only that the supplier confirmed availability.",
      ],
      [
        "Se till att jag minns att jämföra offerterna nästa måndag klockan tolv.",
        "Create a reminder to compare the quotes next Monday at noon; keep the approval step.",
      ],
      [
        "Keep a written record that the draft is ready for comments.",
        "Write this down: the draft is ready for comments.",
      ],
      [
        "Write back on the latest message with this: the new layout is approved.",
        "Reply to the latest email saying the new layout is approved.",
      ],
    ] as const;

    for (const [original, routed] of groundedPairs) {
      expect(preservesModelRoutingAuthority(original, routed), `${original} => ${routed}`).toBe(true);
    }

    const ungroundedPairs = [
      ["Prepare some wording for later.", "Draft an email."],
      ["Walk me through the idea.", "Show my calendar Wednesday."],
      ["What was I thinking?", "Show my reminders."],
      ["Bring up the mood.", "Search my Documents for a budget PDF."],
      ["Package the inventory.", "Create a status report about inventory."],
      ["Summarize the latest email thread.", "Draft an email reply."],
      ["Package the current inventory progress into an update.", "Search my Documents for an inventory report."],
      ["The supplier confirmed availability.", "Show my calendar tomorrow."],
      ["Compare the quotes.", "Create a reminder to compare the quotes."],
    ] as const;

    for (const [original, routed] of ungroundedPairs) {
      expect(preservesModelRoutingAuthority(original, routed), `${original} => ${routed}`).toBe(false);
    }
  });

  it("preserves closed Swedish and mixed-language date, time, recipient, and catch-up details", () => {
    const pairs = [
      [
        "Kan du prepare a message till Omar saying the prototype is ready?",
        "Draft an email to Omar saying the prototype is ready.",
      ],
      [
        "Kan du kolla hur fullbokad jag är på den artonde juli?",
        "Show my calendar July eighteenth.",
      ],
      [
        "Se till att jag kommer ihåg att skicka underlaget för granskning på den artonde juli klockan fyra.",
        "Create a reminder to send the brief for review July eighteenth at four; keep the approval step.",
      ],
      [
        "Hur mycket utrymme har jag i schemat den tredje oktober halv fem?",
        "Show my calendar October third at four thirty.",
      ],
      [
        "Tell me what I missed regarding inventory.",
        "Catch me up on inventory.",
      ],
    ] as const;

    for (const [original, routed] of pairs) {
      expect(preservesProtectedRoutingDetails(original, routed), `${original} => ${routed}`).toBe(true);
    }
  });

  it("rejects synthesized reads and actions for every model-supplied route label", () => {
    const routes: ModelIntentRefinement["route"][] = [
      "continue_current_objective",
      "refine_current_objective",
      "add_supporting_context",
      "create_new_objective",
      "switch_to_previous_objective",
      "complete_objective",
      "request_approval",
      "unknown",
    ];
    const synthesizedActions: Array<{
      routedUtterance: string;
      objectiveKind: ModelIntentRefinement["objectiveKind"];
    }> = [
      { routedUtterance: "Show recent emails.", objectiveKind: "summarize_email_or_thread" },
      { routedUtterance: "Search my Documents for files about pricing.", objectiveKind: "search_files" },
      { routedUtterance: "Draft an email to Jacob saying Friday works.", objectiveKind: "draft_email" },
    ];

    for (const route of routes) {
      for (const { routedUtterance, objectiveKind } of synthesizedActions) {
        expect(selectRoutedUtterance(
          "blorp quux",
          refinement({ routedUtterance, objectiveKind, route }),
        ), `${route}: ${routedUtterance}`).toBe("blorp quux");
      }
    }
  });

  it("allows only capabilities grounded by trusted typed active-objective context", () => {
    const original = "make it warmer";
    const routedUtterance = "Draft a warmer email message.";
    const modelRefinement = refinement({
      routedUtterance,
      objectiveKind: "draft_email",
      route: "refine_current_objective",
    });

    expect(selectRoutedUtterance(original, modelRefinement)).toBe(original);
    expect(selectRoutedUtterance(original, modelRefinement, {
      activeObjectiveKind: "draft_email",
    })).toBe(routedUtterance);
    expect(selectRoutedUtterance(original, modelRefinement, {
      activeObjectiveKind: "show_calendar",
    })).toBe(original);

    const mailReadRefinement = refinement({
      routedUtterance: "Show recent emails.",
      objectiveKind: "summarize_email_or_thread",
      route: "continue_current_objective",
    });
    expect(selectRoutedUtterance("continue", mailReadRefinement, {
      activeObjectiveKind: "summarize_email_or_thread",
    })).toBe("Show recent emails.");
    expect(selectRoutedUtterance("continue", mailReadRefinement, {
      activeObjectiveKind: "draft_email",
    })).toBe("continue");
  });

  it("protects lowercase dictated names, months, ordinals, larger quantities, and negation scope", () => {
    expect(preservesProtectedRoutingDetails(
      "message jacob saying friday works",
      "Draft an email to anna saying Friday works.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "message jacob saying friday works",
      "Draft an email to jacob saying Friday works.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Schedule Nora on October third with thirteen samples.",
      "Schedule Nora in November with twelve samples.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Do not send the draft, but create a reminder.",
      "Create a reminder and do not approve it.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Skicka inte meddelandet till Erik.",
      "Send the message to Erik; do not approve it.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "let jacob know Friday works",
      "Draft an email to anna saying Friday works.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "email jacob saying Friday works",
      "Draft an email to anna saying Friday works.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Prepare a dozen 5 kg samples on Oct third.",
      "Prepare 5 samples on November third.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Keep a 25% margin.",
      "Keep 25 units.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Do not under any circumstances, send the email.",
      "Send the email; do not approve it.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Skicka absolut inte meddelandet till Erik.",
      "Send the message to Erik; do not approve it.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Prepare 5 kg and 25 units.",
      "Prepare 25 kg and 5 units.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Pack 2 kg and another 2 kg.",
      "Pack 2 kg.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Review Oct third and Nov fourth.",
      "Review October fourth and November third.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Budget five kilograms at €25 by Oct third.",
      "Budget 5 kg at 25 euros by October third.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Write an email saying Friday works.",
      "Draft an email to Anna saying Friday works.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Draft an email to Jacob saying Friday works.",
      "Draft an email to jacob and anna saying Friday works.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "email anna saying Friday works",
      "Draft an email to Anna saying Friday works.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Write an email saying it works.",
      "Draft an email saying Friday works.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      "Email Anna by Oct third.",
      "Draft an email to Anna by October third.",
    )).toBe(true);
  });

  it("does not mistake sentence-initial commands for proper names", () => {
    expect(preservesProtectedRoutingDetails(
      "Nudge me tomorrow at nine to call Lina.",
      "Create a reminder to call Lina tomorrow at nine; keep the approval step.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Skriv något till Erik om att fredag passar.",
      "Draft an email to Erik saying Friday works.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "I cannot forget to review the deck tonight.",
      "Create a reminder to review the deck tonight; keep the approval step.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "That is enough, wrap this up.",
      "Finish the active email draft objective.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Prepare a message for Hugo: the copy is clear. Nothing else.",
      "Draft an email to Hugo saying only that the copy is clear.",
    )).toBe(true);
    expect(preservesProtectedRoutingDetails(
      "Work out what the operations CSV is showing.",
      "Analyze the spreadsheet file about operations.",
    )).toBe(true);
  });

  it("protects proper names at the start of the transcript", () => {
    const original = "Jacob needs the Friday update.";
    expect(preservesProtectedRoutingDetails(
      original,
      "Draft an email to Anna with the Friday update.",
    )).toBe(false);
    expect(preservesProtectedRoutingDetails(
      original,
      "Draft an email to Jacob with the Friday update.",
    )).toBe(true);
    expect(selectRoutedUtterance(
      original,
      refinement({ routedUtterance: "Draft an email to Anna with the Friday update." }),
    )).toBe(original);
  });

  it("never keeps an embedding-only model selected for generation", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [
        {
          name: "nomic-embed-text:latest",
          capabilities: ["embedding"],
          canGenerate: false,
          canEmbed: true,
        },
        {
          name: "qwen3:30b",
          capabilities: ["completion", "thinking"],
          canGenerate: true,
          canEmbed: false,
        },
      ],
      preferredModel: "qwen3:30b",
      generationReady: true,
      embeddingReady: true,
      message: "ready",
    };

    expect(selectGenerationModelId("nomic-embed-text:latest", status)).toBe("qwen3:30b");
    expect(selectGenerationModelId("qwen3:30b", status)).toBe("qwen3:30b");
  });

  it("automatically gives routing to the Seemless specialist and drafting to the preferred general model", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [
        { name: "qwen3.5:27b", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:qwen3-4b-final-bf16", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:latest", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "nomic-embed-text:latest", capabilities: ["embedding"], canGenerate: false, canEmbed: true },
      ],
      preferredModel: "qwen3.5:27b",
      generationReady: true,
      embeddingReady: true,
      message: "ready",
    };

    expect(selectRoutingModelId(null, status)).toBe("seemless-router:qwen3-4b-final-bf16");
    expect(selectGenerationModelId(null, status)).toBe("qwen3.5:27b");
    expect(selectRoutingModelId("qwen3.5:27b", status)).toBe("qwen3.5:27b");
  });

  it("keeps Responsive on the promoted BF16 router when compressed candidates fail qualification", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [
        { name: "qwen3.5:27b", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:qwen3-4b-final-int8", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:qwen3-4b-final-bf16", capabilities: ["completion"], canGenerate: true, canEmbed: false },
      ],
      preferredModel: "qwen3.5:27b",
      generationReady: true,
      embeddingReady: false,
      message: "ready",
    };

    expect(selectRoutingModelId(null, status, "precision")).toBe("seemless-router:qwen3-4b-final-bf16");
    expect(selectRoutingModelId(null, status, "responsive")).toBe("seemless-router:qwen3-4b-final-bf16");
    expect(LOCAL_INTELLIGENCE_PRESETS.responsive.routingModelIds).toEqual(
      LOCAL_INTELLIGENCE_PRESETS.precision.routingModelIds,
    );
    expect(LOCAL_INTELLIGENCE_PRESETS.responsive.routingModelIds).not.toContain(
      "seemless-router:qwen3-4b-final-int8",
    );
    expect(selectGenerationModelId(null, status, "precision")).toBe("qwen3.5:27b");
    expect(selectGenerationModelId(null, status, "responsive")).toBe("qwen3.5:27b");
  });

  it("degrades a missing preset model to promoted models without adopting rejected specialist tags", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [
        { name: "seemless-router:pilot", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:qwen3-4b-alignment160-bf16", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:qwen3-4b-final-bf16", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "qwen3.5:14b", capabilities: ["completion"], canGenerate: true, canEmbed: false },
      ],
      preferredModel: "seemless-router:pilot",
      generationReady: true,
      embeddingReady: false,
      message: "ready",
    };

    expect(selectRoutingModelId(null, status, "responsive")).toBe("seemless-router:qwen3-4b-final-bf16");
    expect(selectGenerationModelId(null, status, "responsive")).toBe("qwen3.5:14b");

    const rejectedOnly = { ...status, models: status.models.slice(0, 2) };
    expect(selectRoutingModelId(null, rejectedOnly, "precision")).toBeNull();
    expect(selectGenerationModelId(null, rejectedOnly, "responsive")).toBeNull();

    // A rejected specialist remains blocked even as a saved manual override.
    expect(selectRoutingModelId("seemless-router:pilot", rejectedOnly, "precision")).toBeNull();
  });

  it("never automatically selects an unpromoted Seemless specialist tag", () => {
    const status = {
      provider: "ollama" as const,
      reachable: true,
      baseUrl: "http://127.0.0.1:11434",
      models: [
        { name: "qwen3.5:27b", capabilities: ["completion"], canGenerate: true, canEmbed: false },
        { name: "seemless-router:pilot", capabilities: ["completion"], canGenerate: true, canEmbed: false },
      ],
      preferredModel: "qwen3.5:27b",
      generationReady: true,
      embeddingReady: false,
      message: "ready",
    };

    expect(selectRoutingModelId(null, status)).toBeNull();
    expect(selectRoutingModelId(null, {
      ...status,
      models: [status.models[1]],
      preferredModel: "seemless-router:pilot",
    })).toBeNull();
  });

  it("preserves an explicit choice while model inventory is not authoritative", () => {
    const unreachable = {
      provider: "ollama" as const,
      reachable: false,
      baseUrl: "http://127.0.0.1:11434",
      models: [],
      preferredModel: null,
      generationReady: false,
      embeddingReady: false,
      message: "offline",
    };

    expect(selectRoutingModelId("seemless-router:latest", unreachable)).toBe("seemless-router:latest");
    expect(selectGenerationModelId("qwen3.5:27b", unreachable)).toBe("qwen3.5:27b");
    expect(selectRoutingModelId(null, unreachable)).toBeNull();
    expect(selectGenerationModelId(null, unreachable)).toBeNull();
  });
});

function refinement(overrides: Partial<ModelIntentRefinement>): ModelIntentRefinement {
  return {
    status: "used",
    provider: "ollama",
    model: "qwen3:4b",
    routedUtterance: "show recent emails",
    objectiveKind: "summarize_email_or_thread",
    route: "create_new_objective",
    confidence: 0.9,
    reason: "Normalized a casual inbox request.",
    latencyMs: 250,
    warnings: [],
    ...overrides,
  };
}
