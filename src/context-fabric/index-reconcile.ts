import {
  contextGetIndexStatus,
  contextIndexSource,
  contextListSources,
} from "@/context-fabric/fabric-api";
import { PermissionLevel, type ContextSourceWithGrantLevel, type IndexRunState } from "@/context-fabric/types";

/**
 * Pure decision: a granted finder source that has never completed an index
 * run should be indexed. Fixes the "granted but empty" state (gap G1) for
 * grants made before auto-indexing existed.
 */
export function shouldReconcileIndex(
  item: Pick<ContextSourceWithGrantLevel, "effectiveLevel"> & {
    source: Pick<ContextSourceWithGrantLevel["source"], "adapter">;
  },
  status: Pick<IndexRunState, "status" | "lastSummary"> | null,
): boolean {
  if (item.source.adapter !== "finder") return false;
  if (item.effectiveLevel < PermissionLevel.Metadata) return false;
  if (!status) return true;
  if (status.status === "queued" || status.status === "running") return false;
  return status.lastSummary == null;
}

/** Launch-time sweep: start metadata indexing for granted-but-never-indexed folders. */
export async function reconcileUnindexedSources(): Promise<string[]> {
  const started: string[] = [];
  try {
    const sources = await contextListSources();
    for (const item of sources) {
      if (item.source.adapter !== "finder") continue;
      let status: IndexRunState | null = null;
      try {
        status = await contextGetIndexStatus(item.source.id);
      } catch {
        continue;
      }
      if (shouldReconcileIndex(item, status)) {
        try {
          await contextIndexSource(item.source.id);
          started.push(item.source.id);
        } catch {
          // Denials (revoked grants) and duplicate runs are fine to skip.
        }
      }
    }
  } catch {
    // Fabric unavailable — nothing to reconcile.
  }
  return started;
}
