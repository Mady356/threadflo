export type Relation =
  | "same_as"
  | "fulfils"
  | "pays_for"
  | "settles"
  | "tracks"
  | "returns"
  | "invoices"
  | "summarizes"
  | "represents";

export type LinkStatus = "candidate" | "verified" | "conflicting" | "rejected" | "superseded";
export type LinkMethod = "deterministic_key" | "human_review" | "probabilistic" | "imported_legacy";

export type MatchRule = {
  id: string;
  version: string;
  keys: string[];
  semanticsEstablished: boolean;
};

const WEAK_KEYS = new Set(["amount", "amount_minor", "timestamp", "occurred_at", "currency"]);

export function ruleRejection(rule: MatchRule): string | null {
  if (rule.keys.length === 0) return "rule_has_no_keys";
  if (rule.keys.every((key) => WEAK_KEYS.has(key))) return "insufficient_proof";
  if (rule.keys.includes("sku") && rule.semanticsEstablished) return "sku_is_not_identity";
  if (rule.semanticsEstablished === false && rule.keys.every((key) => key === "sku")) return null;
  return null;
}

export type LinkEndpoint = { id: string; businessId: string; role: "external" | "canonical" | "observed" };

export type EntityLink = {
  id: string;
  businessId: string;
  left: LinkEndpoint;
  right: LinkEndpoint;
  relation: Relation;
  status: LinkStatus;
  method: LinkMethod;
  ruleId: string;
  ruleVersion: string;
  confidence: number | null;
  evidenceRef: string;
  actorId: string | null;
  decidedAt: string | null;
  supersededBy: string | null;
};

export function proposeLink(input: {
  businessId: string;
  left: LinkEndpoint;
  right: LinkEndpoint;
  relation: Relation;
  method: LinkMethod;
  requestedStatus: Exclude<LinkStatus, "superseded" | "conflicting">;
  rule: MatchRule;
  confidence: number | null;
  evidenceRef: string;
  actorId: string | null;
  at: string;
}): { ok: true; link: EntityLink } | { ok: false; reason: string } {
  if (input.left.businessId !== input.businessId || input.right.businessId !== input.businessId) {
    return { ok: false, reason: "tenant_boundary" };
  }
  if (input.left.id === input.right.id && input.left.role === input.right.role) return { ok: false, reason: "self_link" };
  const rejected = ruleRejection(input.rule);
  if (rejected && input.method === "deterministic_key") return { ok: false, reason: rejected };
  if (input.method === "deterministic_key" && !input.rule.semanticsEstablished) return { ok: false, reason: "semantics_not_established" };
  if (input.method === "probabilistic" && input.requestedStatus === "verified") return { ok: false, reason: "probabilistic_not_verified" };
  if (input.requestedStatus === "verified" && input.method === "human_review" && !input.actorId) return { ok: false, reason: "actor_required" };
  if (input.method === "probabilistic" && (input.confidence == null || input.confidence < 0 || input.confidence >= 1)) {
    return { ok: false, reason: "confidence_required" };
  }
  if (input.relation === "same_as" && input.rule.keys.includes("sku") && input.requestedStatus === "verified") {
    return { ok: false, reason: "sku_is_not_identity" };
  }
  return {
    ok: true,
    link: {
      id: `lnk_${input.left.id}_${input.right.id}_${input.relation}`,
      businessId: input.businessId,
      left: input.left,
      right: input.right,
      relation: input.relation,
      status: input.requestedStatus,
      method: input.method,
      ruleId: input.rule.id,
      ruleVersion: input.rule.version,
      confidence: input.method === "probabilistic" ? input.confidence : null,
      evidenceRef: input.evidenceRef,
      actorId: input.actorId,
      decidedAt: input.requestedStatus === "candidate" ? null : input.at,
      supersededBy: null,
    },
  };
}

/** Direct verified same_as only. A two-step path is not equality. */
export function identitiesEqual(links: EntityLink[], leftId: string, rightId: string): boolean {
  return links.some((link) => link.relation === "same_as"
    && link.status === "verified"
    && link.supersededBy == null
    && ((link.left.id === leftId && link.right.id === rightId) || (link.left.id === rightId && link.right.id === leftId)));
}

export function externalSameAsConflicts(links: EntityLink[]): Array<{ externalId: string; canonicalIds: string[] }> {
  const targets = new Map<string, Set<string>>();
  for (const link of links) {
    if (link.relation !== "same_as" || link.status !== "verified" || link.supersededBy) continue;
    const pairs: Array<[LinkEndpoint, LinkEndpoint]> = [[link.left, link.right], [link.right, link.left]];
    for (const [external, canonical] of pairs) {
      if (external.role !== "external" || canonical.role !== "canonical") continue;
      const set = targets.get(external.id) ?? new Set<string>();
      set.add(canonical.id);
      targets.set(external.id, set);
    }
  }
  return [...targets.entries()]
    .filter(([, canonicalIds]) => canonicalIds.size > 1)
    .map(([externalId, canonicalIds]) => ({ externalId, canonicalIds: [...canonicalIds] }));
}

export type Allocation = {
  id: string;
  businessId: string;
  linkId: string;
  sourceId: string;
  dimension: "money" | "quantity";
  amount: bigint;
  status: "active" | "reversed";
};

export function addAllocation(input: {
  link: EntityLink;
  sourceBusinessId: string;
  sourceId: string;
  cap: bigint;
  dimension: "money" | "quantity";
  amount: bigint;
  allocationKey: string;
  existing: Allocation[];
}): { ok: true; allocation: Allocation } | { ok: false; reason: string } {
  if (input.link.businessId !== input.sourceBusinessId) return { ok: false, reason: "tenant_boundary" };
  if (input.link.status !== "verified") return { ok: false, reason: "unverified_link" };
  if (input.amount <= 0n) return { ok: false, reason: "allocation_not_positive" };
  const active = input.existing.filter((row) => row.status === "active" && row.sourceId === input.sourceId && row.dimension === input.dimension && row.businessId === input.sourceBusinessId);
  if (active.some((row) => row.id === input.allocationKey)) return { ok: false, reason: "duplicate_allocation" };
  const used = active.reduce((sum, row) => sum + row.amount, 0n);
  if (used + input.amount > input.cap) return { ok: false, reason: "allocation_exceeds_source" };
  return {
    ok: true,
    allocation: {
      id: input.allocationKey,
      businessId: input.sourceBusinessId,
      linkId: input.link.id,
      sourceId: input.sourceId,
      dimension: input.dimension,
      amount: input.amount,
      status: "active",
    },
  };
}
