import type {
  SurfaceDisclosureTier,
  SurfaceNode,
  SurfaceNodeRole,
} from "@/surface-engine/blueprint";

export const SURFACE_DISCLOSURE_TIERS = [
  "essential",
  "supporting",
  "inspection",
  "ambient",
] as const satisfies readonly SurfaceDisclosureTier[];

export const MAX_SURFACE_DISCLOSURE_LABEL_LENGTH = 80;

const SURFACE_DISCLOSURE_TIER_SET = new Set<string>(SURFACE_DISCLOSURE_TIERS);

const LEGACY_ROLE_DISCLOSURE: Record<SurfaceNodeRole, SurfaceDisclosureTier> = {
  primary_work_object: "essential",
  supporting_context: "supporting",
  source_preview: "inspection",
  control: "essential",
  annotation: "inspection",
  approval: "essential",
  ambient_status: "ambient",
};

const ALWAYS_VISIBLE_INSPECTION_ROLES = new Set<SurfaceNodeRole>([
  "primary_work_object",
  "control",
  "approval",
]);

export function isSurfaceDisclosureTier(value: unknown): value is SurfaceDisclosureTier {
  return typeof value === "string" && SURFACE_DISCLOSURE_TIER_SET.has(value);
}

/**
 * Resolves pre-contract nodes without reading visual styling or component props.
 * An unclassified legacy node remains visible as supporting information.
 */
export function resolveSurfaceNodeDisclosureTier(
  node: Pick<SurfaceNode, "disclosure" | "role">,
): SurfaceDisclosureTier {
  if (node.disclosure) {
    return node.disclosure;
  }

  return (node.role ? LEGACY_ROLE_DISCLOSURE[node.role] : undefined) ?? "supporting";
}

export function shouldDiscloseSurfaceNodeInspection(
  node: Pick<SurfaceNode, "disclosure" | "role">,
  tier = resolveSurfaceNodeDisclosureTier(node),
): boolean {
  return tier === "inspection" && (!node.role || !ALWAYS_VISIBLE_INSPECTION_ROLES.has(node.role));
}

export function getSurfaceNodeDisclosureLabel(
  node: Pick<SurfaceNode, "name" | "role">,
): string {
  const normalizedName = normalizeLabel(node.name);
  const label = normalizedName
    ? `Inspect ${normalizedName}`
    : fallbackDisclosureLabel(node.role);

  if (label.length <= MAX_SURFACE_DISCLOSURE_LABEL_LENGTH) {
    return label;
  }

  return `${label.slice(0, MAX_SURFACE_DISCLOSURE_LABEL_LENGTH - 1).trimEnd()}…`;
}

function normalizeLabel(value: string | undefined): string {
  return value?.replace(/\s+/g, " ").trim() ?? "";
}

function fallbackDisclosureLabel(role: SurfaceNodeRole | undefined): string {
  switch (role) {
    case "source_preview":
      return "Inspect source details";
    case "annotation":
      return "Inspect annotation";
    case "supporting_context":
      return "Inspect supporting details";
    case "ambient_status":
      return "Inspect status details";
    default:
      return "Inspect details";
  }
}
