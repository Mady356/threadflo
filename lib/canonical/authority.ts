/**
 * Authority resolution. There is no precedence integer.
 * The most specific matching primary policies win. If they disagree, the
 * result is ambiguous and no target is selected. A disconnected target is
 * not replaced by a less-specific primary.
 */
export type AuthorityKind =
  | "record_creation"
  | "identity"
  | "field_value"
  | "state_transition"
  | "mutation"
  | "financial"
  | "inventory"
  | "derived_metric"
  | "conflict_resolution";

export type AuthorityTarget =
  | { type: "provider_account"; provider: string; providerAccountId: string }
  | { type: "threadflo" }
  | { type: "manual" }
  | { type: "unknown" }
  | { type: "competing" };

export type PolicyRole = "primary" | "approved_fallback" | "display_only";

export type AuthorityPolicy = {
  id: string;
  businessId: string;
  authorityKind: AuthorityKind;
  role: PolicyRole;
  target: AuthorityTarget;
  capability: string | null;
  entityKind: string | null;
  field: string | null;
  operation: string | null;
  locationId: string | null;
  productRef: string | null;
  channel: string | null;
  quantityKind: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  revokedAt: string | null;
  permitsConsequentialWrite: boolean;
  maxAgeMs: number | null;
};

export type AuthorityQuery = {
  businessId: string;
  authorityKind: AuthorityKind;
  at: string;
  capability?: string;
  entityKind?: string;
  field?: string;
  operation?: string;
  locationId?: string;
  productRef?: string;
  channel?: string;
  quantityKind?: string;
  consequential: boolean;
};

export type SourceHealth = {
  provider: string;
  providerAccountId: string;
  status: "active" | "disconnected" | "revoked";
  observedAt: string | null;
  valuePresent: boolean;
};

export type AuthorityStatus =
  | "unknown"
  | "resolved"
  | "ambiguous"
  | "competing"
  | "disconnected"
  | "stale"
  | "missing_authoritative_data"
  | "approved_fallback"
  | "display_only";

export type AuthorityResolution = {
  status: AuthorityStatus;
  policyIds: string[];
  target: AuthorityTarget | null;
  writeAllowed: boolean;
  reason: string;
};

const SELECTORS = ["capability", "entityKind", "field", "operation", "locationId", "productRef", "channel", "quantityKind"] as const;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function atMs(value: string): number {
  if (!INSTANT.test(value)) throw new Error("instant_must_be_utc");
  return Date.parse(value);
}

function matches(policy: AuthorityPolicy, query: AuthorityQuery): boolean {
  if (policy.businessId !== query.businessId || policy.authorityKind !== query.authorityKind) return false;
  const at = atMs(query.at);
  if (atMs(policy.effectiveFrom) > at) return false;
  if (policy.effectiveTo && atMs(policy.effectiveTo) <= at) return false;
  if (policy.revokedAt && atMs(policy.revokedAt) <= at) return false;
  for (const selector of SELECTORS) {
    const wanted = policy[selector];
    if (wanted == null) continue;
    if (query[selector] !== wanted) return false;
  }
  return true;
}

function specificity(policy: AuthorityPolicy): number {
  return SELECTORS.reduce((count, selector) => count + (policy[selector] != null ? 1 : 0), 0);
}

function targetKey(target: AuthorityTarget): string {
  if (target.type === "provider_account") return `provider:${target.provider}:${target.providerAccountId}`;
  return target.type;
}

function unavailable(target: AuthorityTarget, health: SourceHealth[]): SourceHealth | null {
  if (target.type !== "provider_account") return null;
  const source = health.find((item) => item.provider === target.provider && item.providerAccountId === target.providerAccountId);
  if (!source || source.status !== "active") {
    return source ?? { ...target, status: "disconnected", observedAt: null, valuePresent: false };
  }
  return null;
}

export function resolveAuthority(query: AuthorityQuery, policies: AuthorityPolicy[], health: SourceHealth[] = []): AuthorityResolution {
  const primaries = policies.filter((policy) => policy.role === "primary" && matches(policy, query));
  if (!primaries.length) {
    return finish(query, { status: "unknown", policyIds: [], target: null, reason: "no_matching_policy" }, policies, health);
  }
  const best = Math.max(...primaries.map(specificity));
  const winners = primaries.filter((policy) => specificity(policy) === best);
  const keys = new Set(winners.map((policy) => targetKey(policy.target)));
  if (keys.size !== 1) {
    return finish(query, {
      status: "ambiguous",
      policyIds: winners.map((policy) => policy.id),
      target: null,
      reason: "equal_specificity_disagreement",
    }, policies, health);
  }
  const target = winners[0].target;
  if (target.type === "unknown") {
    return finish(query, { status: "unknown", policyIds: winners.map((policy) => policy.id), target, reason: "explicit_unknown" }, policies, health);
  }
  if (target.type === "competing") {
    return finish(query, { status: "competing", policyIds: winners.map((policy) => policy.id), target, reason: "explicit_competing" }, policies, health);
  }
  const down = unavailable(target, health);
  if (down) {
    return finish(query, {
      status: "disconnected",
      policyIds: winners.map((policy) => policy.id),
      target,
      reason: down.status === "revoked" ? "authority_revoked" : "authority_disconnected",
    }, policies, health);
  }
  const source = target.type === "provider_account"
    ? health.find((item) => item.provider === target.provider && item.providerAccountId === target.providerAccountId)
    : undefined;
  if (source && !source.valuePresent) {
    return finish(query, {
      status: "missing_authoritative_data",
      policyIds: winners.map((policy) => policy.id),
      target,
      reason: "authoritative_value_absent",
    }, policies, health);
  }
  const maxAge = winners.every((policy) => policy.maxAgeMs == null)
    ? null
    : Math.min(...winners.map((policy) => policy.maxAgeMs ?? Number.POSITIVE_INFINITY));
  if (source?.observedAt && maxAge != null && maxAge !== Number.POSITIVE_INFINITY) {
    if (atMs(query.at) - atMs(source.observedAt) > maxAge) {
      return finish(query, { status: "stale", policyIds: winners.map((policy) => policy.id), target, reason: "authoritative_value_stale" }, policies, health);
    }
  }
  return finish(query, { status: "resolved", policyIds: winners.map((policy) => policy.id), target, reason: "specific_agreement" }, policies, health);
}

function finish(
  query: AuthorityQuery,
  resolution: Omit<AuthorityResolution, "writeAllowed">,
  policies: AuthorityPolicy[],
  health: SourceHealth[],
): AuthorityResolution {
  if (resolution.status === "disconnected" || resolution.status === "missing_authoritative_data" || resolution.status === "stale") {
    const fallbacks = policies.filter((policy) => policy.role === "approved_fallback" && matches(policy, query));
    const best = fallbacks.length ? Math.max(...fallbacks.map(specificity)) : -1;
    const winners = fallbacks.filter((policy) => specificity(policy) === best);
    const keys = new Set(winners.map((policy) => targetKey(policy.target)));
    if (winners.length && keys.size === 1 && winners[0].target.type !== "unknown" && winners[0].target.type !== "competing" && !unavailable(winners[0].target, health)) {
      const fallback = {
        status: "approved_fallback" as const,
        policyIds: winners.map((policy) => policy.id),
        target: winners[0].target,
        reason: `fallback_after_${resolution.status}`,
      };
      return { ...fallback, writeAllowed: query.consequential && winners.every((policy) => policy.permitsConsequentialWrite) };
    }
  }
  const writeAllowed = query.consequential && (resolution.status === "resolved") && policies
    .filter((policy) => resolution.policyIds.includes(policy.id))
    .every((policy) => policy.permitsConsequentialWrite)
    && resolution.target != null
    && resolution.target.type !== "unknown"
    && resolution.target.type !== "competing";
  return { ...resolution, writeAllowed };
}

export function displayCandidates(query: AuthorityQuery, policies: AuthorityPolicy[]): AuthorityPolicy[] {
  return policies.filter((policy) => policy.role === "display_only" && matches(policy, query));
}
