export type ProcessingGrant = {
  businessId: string;
  entityId: string;
  profileId: string;
  provider: string;
  purpose: string;
  sourceSha256: string;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  revokedAt: string | null;
};
export function grantMatches(
  grant: ProcessingGrant,
  input: {
    businessId: string;
    entityId: string;
    profileId: string;
    provider: string;
    sourceSha256: string;
    at: string;
  },
) {
  const at = Date.parse(input.at);
  return (
    Number.isFinite(at) &&
    !grant.revokedAt &&
    Boolean(grant.approvedBy) &&
    Date.parse(grant.approvedAt) <= at &&
    at < Date.parse(grant.expiresAt) &&
    grant.purpose === "product_visual_classification" &&
    (
      [
        "businessId",
        "entityId",
        "profileId",
        "provider",
        "sourceSha256",
      ] as const
    ).every((k) => grant[k] === input[k])
  );
}
/** Preparing consent storage does not activate merchant processing. Exact public hash allowlist remains mandatory. */
export function classificationDispatchAuthorized(
  sourceSha256: string,
  publicHashes: readonly string[],
) {
  return (
    /^[a-f0-9]{64}$/.test(sourceSha256) && publicHashes.includes(sourceSha256)
  );
}
