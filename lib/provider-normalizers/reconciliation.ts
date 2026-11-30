/**
 * Evidence-backed relationships between projected records, using Agent 2's links contract.
 *
 * Verified only from (a) a provider's own foreign key inside one provider account, whose meaning the
 * provider documents, or (b) an explicit human decision. A cross-provider reference (a Razorpay note
 * naming a Shopify order, a Shiprocket channel order id) is a claim: it yields candidates, one per
 * possible target, and never a verified link on its own. Amount and time are never used to link.
 */
import { duplicateSkuGroups } from "../canonical/identity";
import { addAllocation, proposeLink, type Allocation, type EntityLink, type LinkEndpoint, type MatchRule, type Relation } from "../canonical/links";
import { compareQuantityObservations, type QuantityKind } from "../canonical/measures";
import type { Quantity } from "../canonical/money";
import type { NormalizedRecord } from "../canonical/normalize";
import type { Presence } from "../canonical/presence";
import { allVersions, ambiguousSubjects, currentRecords, type DestinationState, type Subject } from "./projection-worker";

export const RULES = {
  razorpayRefund: { id: "razorpay.refund.payment_id", version: "1", keys: ["razorpay.refund.payment_id"], semanticsEstablished: true },
  razorpaySettlement: { id: "razorpay.settlement_entry.settlement_id+entity_id", version: "1", keys: ["razorpay.settlement_entry.settlement_id", "razorpay.settlement_entry.entity_id"], semanticsEstablished: true },
  shiprocketShipmentOrder: { id: "shiprocket.shipment.order_id", version: "1", keys: ["shiprocket.shipment.order_id"], semanticsEstablished: true },
  shiprocketTracking: { id: "shiprocket.tracking.parent_shipment", version: "1", keys: ["shiprocket.tracking.shipment_id"], semanticsEstablished: true },
  // Claims across providers. Semantics (which shop the id belongs to) are not established. Candidate only.
  razorpayNoteShopifyOrder: { id: "razorpay.notes.shopify_order_id", version: "1", keys: ["razorpay.notes.shopify_order_id"], semanticsEstablished: false },
  shiprocketChannelOrder: { id: "shiprocket.channel_order_id", version: "1", keys: ["shiprocket.channel_order_id"], semanticsEstablished: false },
  human: { id: "human.review", version: "1", keys: ["reviewed_reference"], semanticsEstablished: false },
} satisfies Record<string, MatchRule>;

export type SubjectRef = { provider: string; account: string; objectType: string; id: string };
export type HumanDecision = { relation: Relation; from: SubjectRef; to: SubjectRef; actorId: string; at: string; decision?: "verified" | "rejected" };

export type Current = { subject: Subject; record: NormalizedRecord };

export type ReconciliationResult = {
  links: EntityLink[];
  allocations: Allocation[];
  refusals: Array<{ rule: string; from: string; to: string | null; reason: string }>;
  unresolvedReferences: Array<{ from: string; role: string; externalId: string }>;
  duplicateSkus: Array<{ sku: string; subjectIds: string[] }>;
  sharedNativeIds: Array<{ provider: string; objectType: string; externalId: string; identities: Array<{ account: string; identityId: string }> }>;
  stockConflicts: Array<{ inventoryItem: string; location: string; kind: QuantityKind; quantities: string[] }>;
  ambiguousCurrent: string[];
};

const endpoint = (s: Subject): LinkEndpoint => ({ id: s.identityId, businessId: s.key.businessId, role: "external" });
const refKey = (provider: string, account: string, objectType: string, id: string) => JSON.stringify([provider, account, objectType, id]);

export function reconcile(state: DestinationState, decisions: HumanDecision[] = [], at = "2026-11-30T00:00:00Z"): ReconciliationResult {
  const current = currentRecords(state);
  const exact = new Map<string, Current>();
  const byNative = new Map<string, Current[]>();
  for (const c of current) {
    const k = c.record.identity!;
    exact.set(refKey(k.provider, k.providerAccountId, k.objectType, k.externalId), c);
    const nk = JSON.stringify([k.provider, k.objectType, k.externalId]);
    byNative.set(nk, [...(byNative.get(nk) ?? []), c]);
  }
  const result: ReconciliationResult = { links: [], allocations: [], refusals: [], unresolvedReferences: [], duplicateSkus: [], sharedNativeIds: [], stockConflicts: [], ambiguousCurrent: [] };

  const link = (left: Current, right: Current, relation: Relation, rule: MatchRule, method: "deterministic_key" | "probabilistic" | "human_review", status: "candidate" | "verified" | "rejected", confidence: number | null, actorId: string | null, when = at) => {
    const proposed = proposeLink({
      businessId: state.businessId, left: endpoint(left.subject), right: endpoint(right.subject), relation, method, requestedStatus: status,
      rule, confidence, evidenceRef: `${left.record.sourceVersionId}|${right.record.sourceVersionId}`, actorId, at: when,
    });
    if (!proposed.ok) { result.refusals.push({ rule: rule.id, from: left.subject.identityId, to: right.subject.identityId, reason: proposed.reason }); return null; }
    const l = method === "human_review" ? { ...proposed.link, id: `${proposed.link.id}:review` } : proposed.link;
    result.links.push(l);
    return l;
  };

  const sameAccount = (c: Current, role: string, objectType: string, relation: Relation, rule: MatchRule, reverse = false) => {
    for (const r of c.record.referencedKeys.filter((x) => x.role === role && x.semanticsEstablished)) {
      const target = exact.get(refKey(c.record.provider, c.record.providerAccountId, objectType, r.externalId));
      if (!target) { result.unresolvedReferences.push({ from: c.subject.identityId, role, externalId: r.externalId }); continue; }
      if (reverse) link(target, c, relation, rule, "deterministic_key", "verified", null, null);
      else link(c, target, relation, rule, "deterministic_key", "verified", null, null);
    }
  };

  const claims = (c: Current, role: string, relation: Relation, rule: MatchRule) => {
    for (const r of c.record.referencedKeys.filter((x) => x.role === role)) {
      // The claimed id may exist in several accounts. Every possible target is a candidate.
      const targets = (byNative.get(JSON.stringify(["shopify", "order", r.externalId])) ?? []);
      if (!targets.length) { result.unresolvedReferences.push({ from: c.subject.identityId, role, externalId: r.externalId }); continue; }
      for (const t of targets) link(c, t, relation, rule, "probabilistic", "candidate", targets.length === 1 ? 0.9 : 0.5, null);
    }
  };

  for (const c of current) {
    const { kind, provider, objectType } = c.record;
    if (provider === "razorpay" && kind === "refund") sameAccount(c, "razorpay_payment", "payment", "returns", RULES.razorpayRefund);
    if (provider === "razorpay" && kind === "settlement_allocation") {
      // The settlement settles the payment or refund named on the entry.
      const settlementRef = c.record.referencedKeys.find((x) => x.role === "razorpay_settlement");
      const settlement = settlementRef && exact.get(refKey("razorpay", c.record.providerAccountId, "settlement", settlementRef.externalId));
      const entityRole = c.record.attributes.entry_type?.state === "value" && c.record.attributes.entry_type.value === "refund" ? "razorpay_refund" : "razorpay_payment";
      const entityRef = c.record.referencedKeys.find((x) => x.role === entityRole);
      const entity = entityRef && exact.get(refKey("razorpay", c.record.providerAccountId, entityRole === "razorpay_refund" ? "refund" : "payment", entityRef.externalId));
      if (!settlement || !entity) result.unresolvedReferences.push({ from: c.subject.identityId, role: "settlement_entry", externalId: c.record.identity!.externalId });
      else link(settlement, entity, "settles", RULES.razorpaySettlement, "deterministic_key", "verified", null, null);
    }
    if (provider === "razorpay" && kind === "payment") claims(c, "shopify_order", "pays_for", RULES.razorpayNoteShopifyOrder);
    if (provider === "shiprocket" && kind === "shipment") {
      sameAccount(c, "shiprocket_order", "order", "fulfils", RULES.shiprocketShipmentOrder);
      claims(c, "channel_order", "fulfils", RULES.shiprocketChannelOrder);
    }
    if (provider === "shiprocket" && (objectType === "tracking_scan" || objectType === "rto_observation")) {
      const shipment = exact.get(refKey("shiprocket", c.record.providerAccountId, "shipment", c.record.identity!.parentKey ?? ""));
      if (shipment) link(c, shipment, "tracks", RULES.shiprocketTracking, "deterministic_key", "verified", null, null);
    }
  }

  for (const d of decisions) {
    const from = exact.get(refKey(d.from.provider, d.from.account, d.from.objectType, d.from.id));
    const to = exact.get(refKey(d.to.provider, d.to.account, d.to.objectType, d.to.id));
    if (!from || !to) { result.refusals.push({ rule: RULES.human.id, from: JSON.stringify(d.from), to: JSON.stringify(d.to), reason: "decision_subject_not_projected" }); continue; }
    const decided = link(from, to, d.relation, RULES.human, "human_review", d.decision ?? "verified", null, d.actorId, d.at);
    if (!decided) continue;
    // The reviewed candidate is superseded by the decision. Other candidates stay open for review.
    for (const l of result.links) {
      if (l !== decided && l.status === "candidate" && l.relation === d.relation && l.left.id === from.subject.identityId && l.right.id === to.subject.identityId) {
        l.status = "superseded"; l.supersededBy = decided.id;
      }
    }
  }

  // Money allocations: captured payments against the order they verifiably pay, payments against their settlement.
  const byId = new Map(current.map((c) => [c.subject.identityId, c]));
  for (const l of result.links.filter((x) => x.status === "verified")) {
    const left = byId.get(l.left.id)!, right = byId.get(l.right.id)!;
    if (l.relation === "pays_for" && left.record.attributes.capture_stage?.state === "value" && left.record.attributes.capture_stage.value === "captured") {
      const amount = left.record.money.amount, cap = right.record.money.total;
      if (amount?.state !== "value" || cap?.state !== "value") { result.refusals.push({ rule: "allocation.pays_for", from: l.left.id, to: l.right.id, reason: "amount_not_present" }); continue; }
      const added = addAllocation({ link: l, sourceBusinessId: state.businessId, sourceId: right.subject.identityId, cap: cap.value.minor, dimension: "money", amount: amount.value.minor, allocationKey: `${l.id}:money`, existing: result.allocations });
      if (added.ok) result.allocations.push(added.allocation); else result.refusals.push({ rule: "allocation.pays_for", from: l.left.id, to: l.right.id, reason: added.reason });
    }
  }

  result.duplicateSkus = duplicateSkuGroups(current.filter((c) => c.record.kind === "catalogue_variant" && c.record.attributes.sku?.state === "value")
    .map((c) => ({ businessId: state.businessId, kind: "sku" as const, value: (c.record.attributes.sku as { value: string }).value, subjectId: c.subject.identityId })))
    .map((g) => ({ sku: g.sku, subjectIds: g.subjectIds }));

  for (const [nk, group] of byNative) {
    const accounts = new Set(group.map((c) => c.record.providerAccountId));
    if (accounts.size < 2) continue;
    const [provider, objectType, externalId] = JSON.parse(nk);
    result.sharedNativeIds.push({ provider, objectType, externalId, identities: group.map((c) => ({ account: c.record.providerAccountId, identityId: c.subject.identityId })) });
  }

  const snapshots = allVersions(state).filter(({ record }) => record.kind === "inventory_snapshot" && record.quantity.amount?.state === "value" && record.occurredAt);
  for (const row of compareQuantityObservations(snapshots.map(({ record }) => ({
    businessId: state.businessId,
    variantRef: (record.attributes.inventory_item_ref as { value: string }).value,
    locationRef: (record.attributes.location_ref as { value: string }).value,
    kind: record.quantityKind!, quantity: (record.quantity.amount as Extract<Presence<Quantity>, { state: "value" }>).value,
    source: record.sourceVersionId, observedAt: record.occurredAt!,
  })))) {
    if (row.status === "conflict") result.stockConflicts.push({ inventoryItem: row.variantRef, location: row.locationRef, kind: row.kind, quantities: row.quantities.sort() });
  }
  result.ambiguousCurrent = ambiguousSubjects(state).map((s) => s.identityId);
  return result;
}
