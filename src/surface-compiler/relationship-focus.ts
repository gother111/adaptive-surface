import type { CompilerRelationV1 } from "./contracts";

/**
 * Resolves one presentation-only relation focus from explicit semantic state.
 * The compiler never treats producer order or lexical ID order as importance.
 */
export function resolveFocusedRelation(
  relations: readonly CompilerRelationV1[],
  selectedObjectIds: readonly string[],
  focalObjectId: string | null,
  enabled: boolean,
): CompilerRelationV1 | null {
  if (!enabled || relations.length === 0) return null;

  const selectedIds = [...new Set(selectedObjectIds)];
  if (selectedIds.length === 2) {
    const selected = new Set(selectedIds);
    return exactlyOne(relations.filter((relation) => (
      selected.has(relation.sourceId) && selected.has(relation.targetId)
    )));
  }

  if (selectedIds.length > 2) return null;

  const anchorId = selectedIds[0] ?? focalObjectId;
  if (anchorId === null) return null;
  return exactlyOne(relations.filter((relation) => (
    relation.sourceId === anchorId || relation.targetId === anchorId
  )));
}

export function relationsEqual(
  left: CompilerRelationV1 | null,
  right: CompilerRelationV1 | null,
) {
  if (left === null || right === null) return left === right;
  return left.id === right.id
    && left.sourceId === right.sourceId
    && left.targetId === right.targetId
    && left.kind === right.kind
    && left.label === right.label
    && left.hidden === right.hidden;
}

function exactlyOne(relations: readonly CompilerRelationV1[]) {
  return relations.length === 1 ? { ...relations[0]! } : null;
}
