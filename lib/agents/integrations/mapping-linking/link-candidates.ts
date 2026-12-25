/**
 * Mapping & Linking agent, part (b): ranks provider-to-native link candidates for a person to resolve.
 *
 * Input is what lib/provider-normalizers/reconciliation.ts produces: EntityLink rows (lib/canonical/links.ts) with
 * status "candidate", built from claims whose semantics are not established (RULES.razorpayNoteShopifyOrder,
 * RULES.shiprocketChannelOrder; docs/architecture/provider-normalizers/10-remaining-work.md C9), plus a small summary
 * of each endpoint. The agent explains the evidence for each candidate: exact key, amount, date window, customer.
 * Amount, date and customer only order and explain candidates for the reviewer; they never make a link (06 says amount
 * and time are never inputs to a rule). A candidate with competing matches stays ambiguous. Only a person, through
 * human.review@1, verifies or rejects a link. This agent never changes a link's status.
 */
import { createHash } from "node:crypto";
import type { EntityLink, Relation } from "../../../canonical/links";
import { RULES } from "../../../provider-normalizers/reconciliation";

/** What the reviewer needs to know about one endpoint. The customer is an opaque token, never a name or phone. */
export type SubjectSummary = {
  identityId: string;
  provider: string;
  account: string;
  objectType: string;
  externalId: string;
  amountMinor: string | null;
  currency: string | null;
  occurredAt: string | null;
  customerToken: string | null;
  /** Payment capture stage when the subject is a payment (captured, authorized, failed). */
  captureStage?: string | null;
  /** The ids this subject claims (Razorpay notes.shopify_order_id, Shiprocket channel_order_id), when known. */
  claimedKeys?: string[] | null;
};
export type LinkReviewInput = {
  businessId: string;
  generatedAt: string;
  asOf: string;
  links: EntityLink[];
  subjects: Record<string, SubjectSummary>;
  staleAfterHours?: number;
};

export type EvidenceResult =
  "match" | "partial" | "mismatch" | "outside" | "unknown";
export type Evidence = {
  kind: "exact_key" | "amount" | "date_window" | "customer";
  result: EvidenceResult;
  explanation: string;
};
export type RankedCandidate = {
  linkId: string;
  to: {
    identityId: string;
    provider: string;
    account: string;
    objectType: string;
    externalId: string;
  } | null;
  ruleConfidence: number | null;
  rank: number;
  strength: "strong" | "supporting" | "weak" | "contradicted";
  evidence: Evidence[];
  explanation: string;
};
export type LinkCase = {
  fingerprint: string;
  revision: string;
  status:
    | "awaiting_human_review"
    | "ambiguous_competing_matches"
    | "contradicted_needs_investigation"
    | "insufficient_evidence";
  relation: Relation;
  rule: string;
  semanticsEstablished: boolean;
  from: {
    identityId: string;
    provider: string;
    account: string;
    objectType: string;
    externalId: string;
  } | null;
  candidates: RankedCandidate[];
  reasons: string[];
  resolveWith: string;
  linkStatus: "candidate";
  authorizedActions: [];
};
export type LinkReviewResult = {
  cases: LinkCase[];
  resolvedByPerson: number;
  caveats: string[];
  authorizedActions: [];
};

const DAY = 86_400_000;
/** How far from the order a payment or shipment usually happens. Explanatory only. */
const WINDOWS: Partial<
  Record<Relation, { beforeDays: number; afterDays: number }>
> = {
  pays_for: { beforeDays: 1, afterDays: 30 },
  fulfils: { beforeDays: 0, afterDays: 30 },
};
const ALL_RULES = Object.values(RULES);
const HUMAN = `${RULES.human.id}@${RULES.human.version}`;
const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 24);
const brief = (s: SubjectSummary) => ({
  identityId: s.identityId,
  provider: s.provider,
  account: s.account,
  objectType: s.objectType,
  externalId: s.externalId,
});

function evaluate(
  link: EntityLink,
  from: SubjectSummary,
  to: SubjectSummary,
): Evidence[] {
  const ev: Evidence[] = [];
  // Exact key: the claim names this target's own id. It is why the candidate exists, but the key's meaning is unproven.
  if (!from.claimedKeys)
    ev.push({
      kind: "exact_key",
      result: "unknown",
      explanation: "The claimed id was not supplied with the snapshot",
    });
  else if (from.claimedKeys.includes(to.externalId))
    ev.push({
      kind: "exact_key",
      result: "match",
      explanation: `The ${from.provider} record names ${to.externalId} exactly; which shop that id belongs to is not established`,
    });
  else
    ev.push({
      kind: "exact_key",
      result: "mismatch",
      explanation: `The ${from.provider} record does not name ${to.externalId}`,
    });

  if (from.amountMinor === null || to.amountMinor === null)
    ev.push({
      kind: "amount",
      result: "unknown",
      explanation: "One side has no amount",
    });
  else if (from.currency !== to.currency)
    ev.push({
      kind: "amount",
      result: "unknown",
      explanation: `Currencies differ (${from.currency ?? "none"} and ${to.currency ?? "none"}); amounts not compared`,
    });
  else {
    const a = BigInt(from.amountMinor),
      b = BigInt(to.amountMinor);
    if (a === b)
      ev.push({
        kind: "amount",
        result: "match",
        explanation: "Amounts are equal",
      });
    else if (link.relation === "pays_for" && a < b)
      ev.push({
        kind: "amount",
        result: "partial",
        explanation:
          "Payment is less than the order total; could be one of several payments",
      });
    else if (link.relation === "pays_for")
      ev.push({
        kind: "amount",
        result: "mismatch",
        explanation: "Payment is more than the order total",
      });
    else
      ev.push({
        kind: "amount",
        result: "partial",
        explanation: "Amounts differ; a shipment may carry part of an order",
      });
  }

  const w = WINDOWS[link.relation];
  const t1 = from.occurredAt ? Date.parse(from.occurredAt) : NaN,
    t0 = to.occurredAt ? Date.parse(to.occurredAt) : NaN;
  if (!w || !Number.isFinite(t1) || !Number.isFinite(t0))
    ev.push({
      kind: "date_window",
      result: "unknown",
      explanation: "A date is missing or no window applies to this relation",
    });
  else {
    const days = (t1 - t0) / DAY;
    const inside = days >= -w.beforeDays && days <= w.afterDays;
    ev.push({
      kind: "date_window",
      result: inside ? "match" : "outside",
      explanation: `${from.objectType} is ${Math.abs(days).toFixed(1)} days ${days >= 0 ? "after" : "before"} the ${to.objectType} (window: ${w.beforeDays} before to ${w.afterDays} after)`,
    });
  }

  if (!from.customerToken || !to.customerToken)
    ev.push({
      kind: "customer",
      result: "unknown",
      explanation: "One side has no customer reference",
    });
  else
    ev.push(
      from.customerToken === to.customerToken
        ? {
            kind: "customer",
            result: "match",
            explanation: "Same customer reference on both sides",
          }
        : {
            kind: "customer",
            result: "mismatch",
            explanation: "Different customer references",
          },
    );
  return ev;
}

function strengthOf(ev: Evidence[]): {
  strength: RankedCandidate["strength"];
  score: number;
} {
  const r = Object.fromEntries(ev.map((e) => [e.kind, e.result])) as Record<
    Evidence["kind"],
    EvidenceResult
  >;
  if (
    r.exact_key === "mismatch" ||
    r.amount === "mismatch" ||
    r.customer === "mismatch"
  )
    return { strength: "contradicted", score: -1 };
  const score =
    (r.exact_key === "match" ? 4 : 0) +
    (r.amount === "match" ? 2 : 0) +
    (r.date_window === "match" ? 1 : r.date_window === "outside" ? -1 : 0) +
    (r.customer === "match" ? 1 : 0);
  if (
    r.exact_key === "match" &&
    r.amount === "match" &&
    r.date_window === "match" &&
    r.customer === "match"
  )
    return { strength: "strong", score };
  if (
    r.exact_key === "match" &&
    r.date_window !== "outside" &&
    (r.amount === "match" ||
      r.date_window === "match" ||
      r.customer === "match")
  )
    return { strength: "supporting", score };
  return { strength: "weak", score };
}

export function reviewLinkCandidates(input: LinkReviewInput): LinkReviewResult {
  const caveats: string[] = [];
  const age =
    (Date.parse(input.asOf) - Date.parse(input.generatedAt)) / 3_600_000;
  if (!Number.isFinite(age)) caveats.push("snapshot_time_unknown");
  else if (age > (input.staleAfterHours ?? 24))
    caveats.push("snapshot_stale_reread_before_deciding");

  const links = input.links.filter((l) => l.businessId === input.businessId);
  if (links.length !== input.links.length)
    caveats.push("links_from_another_business_ignored");
  const resolvedByPerson = links.filter(
    (l) =>
      l.method === "human_review" &&
      (l.status === "verified" || l.status === "rejected"),
  ).length;
  const open = links.filter((l) => l.status === "candidate");
  // A person already verified one target for this subject and relation: the remaining candidates conflict with it.
  const decided = new Set(
    links
      .filter((l) => l.method === "human_review" && l.status === "verified")
      .map((l) => JSON.stringify([l.left.id, l.relation])),
  );

  const groups = new Map<string, EntityLink[]>();
  for (const l of open) {
    const key = JSON.stringify([
      l.left.id,
      l.relation,
      l.ruleId,
      l.ruleVersion,
    ]);
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }

  const cases: LinkCase[] = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, group]) => {
      const first = group[0];
      const rule = ALL_RULES.find(
        (r) => r.id === first.ruleId && r.version === first.ruleVersion,
      );
      const from = input.subjects[first.left.id] ?? null;
      const reasons: string[] = [];
      if (!rule) reasons.push("rule_not_known_to_this_agent");
      else if (!rule.semanticsEstablished)
        reasons.push("claimed_key_semantics_not_established");
      if (
        from?.objectType === "payment" &&
        from.captureStage &&
        from.captureStage !== "captured"
      )
        reasons.push(`payment_${from.captureStage}_not_cash`);
      if (decided.has(JSON.stringify([first.left.id, first.relation])))
        reasons.push("person_already_verified_another_target");

      const ranked = group
        .map((link) => {
          const to = input.subjects[link.right.id] ?? null;
          if (!from || !to) {
            return {
              linkId: link.id,
              to: to ? brief(to) : null,
              ruleConfidence: link.confidence,
              rank: 0,
              strength: "weak" as const,
              score: -2,
              evidence: [] as Evidence[],
              explanation:
                "Endpoint summary missing from the snapshot; evidence cannot be checked",
            };
          }
          const evidence = evaluate(link, from, to);
          const { strength, score } = strengthOf(evidence);
          const lead = {
            strong: "Every signal agrees",
            supporting: "Key matches and some signals agree",
            weak: "Little beyond the claimed key supports it",
            contradicted: "A signal contradicts this link",
          }[strength];
          return {
            linkId: link.id,
            to: brief(to),
            ruleConfidence: link.confidence,
            rank: 0,
            strength,
            score,
            evidence,
            explanation: `${lead}: ${evidence.map((e) => `${e.kind.replace("_", " ")} ${e.result}`).join(", ")}`,
          };
        })
        .sort((a, b) => b.score - a.score || a.linkId.localeCompare(b.linkId))
        .map(({ score: _score, ...c }, i) => ({ ...c, rank: i + 1 }));

      const missing = !from || ranked.some((c) => !c.to);
      if (missing) reasons.push("endpoint_summary_missing");
      if (group.length > 1)
        reasons.push(
          `${group.length}_competing_targets`,
          "ranking_explains_only_it_does_not_pick",
        );
      const status: LinkCase["status"] = missing
        ? "insufficient_evidence"
        : group.length > 1 ||
            reasons.includes("person_already_verified_another_target")
          ? "ambiguous_competing_matches"
          : ranked[0].strength === "contradicted"
            ? "contradicted_needs_investigation"
            : "awaiting_human_review";

      const body = {
        status,
        relation: first.relation,
        rule: `${first.ruleId}@${first.ruleVersion}`,
        semanticsEstablished: rule?.semanticsEstablished ?? false,
        from: from ? brief(from) : null,
        candidates: ranked,
        reasons,
        resolveWith: HUMAN,
        linkStatus: "candidate" as const,
      };
      return {
        fingerprint: hash([
          input.businessId,
          first.left.id,
          first.relation,
          first.ruleId,
          group.map((l) => l.id).sort(),
        ]),
        revision: hash(body),
        ...body,
        authorizedActions: [] as [],
      };
    });
  return { cases, resolvedByPerson, caveats, authorizedActions: [] };
}
