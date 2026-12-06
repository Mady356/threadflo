import type { Snapshot } from "./control-room-model";

export type ReleaseEvidenceState = "unavailable" | "different_revision" | "unverified" | "passed" | "failed";

function isRevisionSha(value: unknown): value is string {
  return typeof value === "string" && value.length === 40 && /^[a-f0-9]{40}$/.test(value);
}

export function releaseEvidenceState(repository: Snapshot["repository"]): ReleaseEvidenceState {
  const { release, revision } = repository;
  if (!isRevisionSha(revision) || !isRevisionSha(release.sourceRevision)) return "unavailable";
  if (release.sourceRevision !== revision) return "different_revision";
  if (release.alignment !== "exact_revision") return "unverified";
  return release.result === "pass" ? "passed" : "failed";
}
