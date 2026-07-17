import { getCapabilityDefinition } from "@/capabilities/capability-registry";
import type {
  CapabilityId,
  CapabilityRiskLevel,
} from "@/capabilities/capability-types";
import type { CompilerRiskV1 } from "./contracts";

export interface CapabilityPresentationImpactV1 extends CompilerRiskV1 {
  capabilityId: CapabilityId;
  consequenceSummary: string;
}

type CapabilitySpecificPresentationPolicy = Pick<
  CapabilityPresentationImpactV1,
  | "consequenceSummary"
  | "reversibility"
  | "affectsOtherPeople"
  | "affectsMoney"
  | "affectsAccess"
  | "affectsPublishing"
  | "affectsDeletion"
>;

const compilerRiskLevelByCapabilityRisk = {
  safe_read: "low",
  local_write: "medium",
  external_write: "high",
  destructive: "critical",
} satisfies Record<CapabilityRiskLevel, CompilerRiskV1["level"]>;

const NO_EXTERNAL_IMPACT = {
  affectsOtherPeople: false,
  affectsMoney: false,
  affectsAccess: false,
  affectsPublishing: false,
  affectsDeletion: false,
} as const;

/**
 * App-owned presentation semantics for every executable capability identity.
 * The capability registry remains authoritative for risk class; this table
 * makes reversibility, affected parties, and user-facing copy explicit so a
 * newly added capability cannot inherit behavior from its spelling.
 */
const capabilityPresentationPolicies = {
  "mail.read": readOnly("Read Mail content without changing Mail."),
  "mail.draft": reversibleLocalWrite(
    "Create or update a draft for review without sending it.",
  ),
  "mail.send": {
    consequenceSummary: "Send the message to its recipients; delivery cannot be reliably undone.",
    reversibility: "irreversible",
    ...NO_EXTERNAL_IMPACT,
    affectsOtherPeople: true,
  },
  "calendar.read": readOnly("Read Calendar events without changing Calendar."),
  "calendar.create_event": {
    consequenceSummary: "Create the calendar event; invitees may see it and notifications cannot be recalled.",
    reversibility: "partially_reversible",
    ...NO_EXTERNAL_IMPACT,
    affectsOtherPeople: true,
  },
  "notes.read": readOnly("Read Notes content without changing Notes."),
  "notes.search": readOnly("Search Notes without changing Notes."),
  "reminders.read": readOnly("Read Reminders without changing Reminders."),
  "reminders.create": reversibleLocalWrite(
    "Create a reminder that can be edited or removed later.",
  ),
  "files.search": readOnly("Search trusted files without changing them."),
  "files.read": readOnly("Read a trusted file without changing it."),
  "files.summarize": readOnly("Summarize a trusted file without changing it."),
  "surface.create": reversibleLocalWrite(
    "Create a local workspace surface that can be removed.",
  ),
  "surface.update": {
    consequenceSummary: "Update the local workspace surface; later revisions may not restore every prior value.",
    reversibility: "partially_reversible",
    ...NO_EXTERNAL_IMPACT,
  },
  "artifact.copy": reversibleLocalWrite(
    "Copy the artifact locally without changing the source.",
  ),
  "artifact.export": {
    consequenceSummary: "Export a local copy of the artifact; exported copies require separate cleanup.",
    reversibility: "partially_reversible",
    ...NO_EXTERNAL_IMPACT,
  },
} satisfies Record<CapabilityId, CapabilitySpecificPresentationPolicy>;

/**
 * Runtime reader for objective state that may have crossed a persistence or
 * model boundary. Unknown IDs fail closed instead of receiving a heuristic
 * summary or risk profile.
 */
export function readCapabilityPresentationImpact(
  value: unknown,
): CapabilityPresentationImpactV1 | null {
  if (!isCapabilityId(value)) return null;
  const definition = getCapabilityDefinition(value);
  if (!definition || definition.id !== value) return null;
  const policy = capabilityPresentationPolicies[value];
  return {
    capabilityId: value,
    consequenceSummary: policy.consequenceSummary,
    level: compilerRiskLevelByCapabilityRisk[definition.riskLevel],
    reversibility: policy.reversibility,
    affectsOtherPeople: policy.affectsOtherPeople,
    affectsMoney: policy.affectsMoney,
    affectsAccess: policy.affectsAccess,
    affectsPublishing: policy.affectsPublishing,
    affectsDeletion: policy.affectsDeletion,
  };
}

export function combineCapabilityPresentationRisk(
  impacts: readonly CompilerRiskV1[],
  options: { unknownCapability: boolean } = { unknownCapability: false },
): CompilerRiskV1 {
  if (options.unknownCapability) {
    // The action itself is omitted by the adapter. Keep severity conservative,
    // but do not invent specific affected domains that the registry cannot
    // substantiate.
    return {
      level: "critical",
      reversibility: "unknown",
      ...NO_EXTERNAL_IMPACT,
    };
  }
  if (impacts.length === 0) {
    return {
      level: "low",
      reversibility: "reversible",
      ...NO_EXTERNAL_IMPACT,
    };
  }
  return {
    level: maximumRiskLevel(impacts.map((impact) => impact.level)),
    reversibility: leastReversible(impacts.map((impact) => impact.reversibility)),
    affectsOtherPeople: impacts.some((impact) => impact.affectsOtherPeople),
    affectsMoney: impacts.some((impact) => impact.affectsMoney),
    affectsAccess: impacts.some((impact) => impact.affectsAccess),
    affectsPublishing: impacts.some((impact) => impact.affectsPublishing),
    affectsDeletion: impacts.some((impact) => impact.affectsDeletion),
  };
}

function readOnly(consequenceSummary: string): CapabilitySpecificPresentationPolicy {
  return {
    consequenceSummary,
    reversibility: "reversible",
    ...NO_EXTERNAL_IMPACT,
  };
}

function reversibleLocalWrite(
  consequenceSummary: string,
): CapabilitySpecificPresentationPolicy {
  return {
    consequenceSummary,
    reversibility: "reversible",
    ...NO_EXTERNAL_IMPACT,
  };
}

function isCapabilityId(value: unknown): value is CapabilityId {
  return typeof value === "string"
    && Object.prototype.hasOwnProperty.call(capabilityPresentationPolicies, value);
}

function maximumRiskLevel(levels: CompilerRiskV1["level"][]) {
  const order: Record<CompilerRiskV1["level"], number> = {
    low: 0,
    medium: 1,
    high: 2,
    critical: 3,
  };
  return levels.reduce<CompilerRiskV1["level"]>((highest, level) => (
    order[level] > order[highest] ? level : highest
  ), "low");
}

function leastReversible(values: CompilerRiskV1["reversibility"][]) {
  if (values.includes("irreversible")) return "irreversible";
  if (values.includes("unknown")) return "unknown";
  if (values.includes("partially_reversible")) return "partially_reversible";
  return "reversible";
}
