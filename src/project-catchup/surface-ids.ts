import type { ProjectCatchUpSurfaceIdsV1 } from "@/project-catchup/contracts";

export function normalizeProjectTopicKey(topic: string): string {
  const canonicalTopic = topic
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const readableSlug = canonicalTopic
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  const identity = Array.from(new TextEncoder().encode(canonicalTopic), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return `${readableSlug || "untitled-project"}--${identity || "empty"}`;
}

export function createProjectCatchUpSurfaceIds(topicLabel: string): ProjectCatchUpSurfaceIdsV1 {
  const topicKey = normalizeProjectTopicKey(topicLabel);
  const prefix = `project:${topicKey}`;

  return {
    sources: `${prefix}:sources`,
    brief: `${prefix}:brief`,
    reply: `${prefix}:reply`,
    approval: `${prefix}:approval`,
    receipt: `${prefix}:receipt`,
  };
}
