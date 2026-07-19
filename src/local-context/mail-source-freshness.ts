import type { MailSourceSnapshotV1 } from "@/types/context";

export const MAIL_SOURCE_STALE_AFTER_SECONDS = 6 * 60 * 60;

export function isMailSourceSnapshotStale(snapshot: MailSourceSnapshotV1) {
  const freshnessAtSeconds = Math.max(
    snapshot.storeUpdatedAtSeconds ?? 0,
    snapshot.newestMessageReceivedAtSeconds ?? 0,
  );
  if (freshnessAtSeconds <= 0) return true;
  return snapshot.observedAtSeconds - freshnessAtSeconds > MAIL_SOURCE_STALE_AFTER_SECONDS;
}
