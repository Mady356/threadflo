/**
 * The owner's Shopify variant review, built from what is stored (channel_variant_review_data) and the matching rule in
 * lib/provider-normalizers/variant-mapping.ts. Pure: no database, no network.
 *
 * Sections, in the order the phone shows them:
 *   ready      high-confidence suggestion (design, colour, size and SKU all agree on one colourway): bulk-confirmable
 *   check      a single suggestion from fewer signals (no SKU on one side): confirm one at a time
 *   ambiguous  more than one Threadflo colourway fits; the owner picks one or rejects
 *   mismatch   nothing fits, the signals disagree, or a confirmed colourway was archived
 *   changed    colour, size, SKU or inventory item changed in Shopify after the owner decided: needs a fresh decision
 *   deleted    a mapped variant that Shopify no longer has
 *   confirmed  approved and unchanged: never asked again
 *   rejected   owner said "not a Threadflo variant" and nothing has changed since
 *
 * Shopify stock is only eligible to be believed for `confirmed` items. Whether it is believed then depends on the
 * stock authority policies (authorityPolicies below, resolved by lib/canonical/authority.ts).
 */
import type { AuthorityPolicy } from "../../canonical/authority";
import { currentRecords, type DestinationState } from "../../provider-normalizers/projection-worker";
import { label, suggestVariant, suggestionContext, type ThreadfloVariant, type VariantMapping } from "../../provider-normalizers/variant-mapping";

export type Observation = {
  id: string; productId: string | null; inventoryItemId: string | null; productTitle: string | null;
  options: Record<string, string>; sku: string | null; fingerprint: string; observedAt: string; deletedAt: string | null; changedAt: string;
};
export type StoredMapping = { variant: string; decision: "confirmed" | "rejected"; product: string | null; fingerprint: string; revision: number; decidedAt: string };
export type MappingEvent = { id: number; variant: string; action: string; fromProduct: string | null; toProduct: string | null; detail: Record<string, unknown>; at: string };
export type AuthorityRow = { id: string; location: string | null; role: "primary" | "approved_fallback"; source: "threadflo" | "provider_account"; provider: string | null; account: string | null; maxAgeMs: number | null; from: string };
export type ReviewData = { accounts: string[]; observations: Observation[]; mappings: StoredMapping[]; catalogue: ThreadfloVariant[]; events: MappingEvent[]; authority: AuthorityRow[] };

export type Section = "ready" | "check" | "ambiguous" | "mismatch" | "changed" | "deleted" | "confirmed" | "rejected";
export const SECTIONS: Section[] = ["ready", "check", "ambiguous", "mismatch", "changed", "deleted", "confirmed", "rejected"];
export type CandidateView = { id: string; design: string; colour: string | null; size: string | null; sku: string | null; archived: boolean };
export type ReviewItem = {
  variant: string; productTitle: string | null; options: Record<string, string>; sku: string | null; inventoryItemId: string | null;
  fingerprint: string; revision: number; section: Section; confidence: "high" | "medium" | null;
  suggestion: string | null; current: string | null; candidates: CandidateView[]; reasons: string[];
  change: { before: unknown; after: unknown } | null; renamed: boolean; history: MappingEvent[];
};
export type Review = { account: string; items: ReviewItem[]; counts: Record<Section, number>; removedUnmapped: number };

const view = (t: ThreadfloVariant): CandidateView => ({ id: t.id, design: t.design, colour: t.colour, size: t.size, sku: t.sku, archived: t.archived });

export function buildReview(account: string, data: Pick<ReviewData, "observations" | "mappings" | "catalogue" | "events">): Review {
  const byId = new Map(data.catalogue.map(t => [t.id, t]));
  const mappings = new Map(data.mappings.map(m => [m.variant, m]));
  const confirmedBy = new Map(data.mappings.filter(m => m.decision === "confirmed").map(m => [m.product!, m.variant]));
  const live = data.observations.filter(o => !o.deletedAt);
  const shared = suggestionContext(data.catalogue, live.map(o => ({ account, sku: o.sku })));
  // What the other variants of this shop hold. Its own item stays open to it.
  const ctxFor = (variant: string) => ({ ...shared, taken: { size: confirmedBy.size - (mappings.get(variant)?.decision === "confirmed" ? 1 : 0), has: (id: string) => confirmedBy.has(id) && confirmedBy.get(id) !== variant } });
  const past = new Map<string, MappingEvent[]>();
  for (const e of [...data.events].sort((a, b) => b.id - a.id)) past.set(e.variant, [...(past.get(e.variant) ?? []), e]);
  const history = (variant: string) => past.get(variant) ?? [];
  const items: ReviewItem[] = [];
  let removedUnmapped = 0;

  for (const o of data.observations) {
    const m = mappings.get(o.id);
    if (o.deletedAt && !m) { removedUnmapped++; continue; }
    const events = history(o.id);
    const suggestion = suggestVariant({ account, product: o.productTitle, options: o.options, sku: o.sku }, ctxFor(o.id));
    const candidateIds = suggestion.status === "proposed" ? [suggestion.threadfloVariant!] : suggestion.candidates;
    const base = {
      variant: o.id, productTitle: o.productTitle, options: o.options, sku: o.sku, inventoryItemId: o.inventoryItemId, fingerprint: o.fingerprint,
      revision: m?.revision ?? 0, current: m?.decision === "confirmed" ? m.product : null,
      suggestion: suggestion.status === "proposed" ? suggestion.threadfloVariant : null,
      candidates: candidateIds.map(id => byId.get(id)).filter((t): t is ThreadfloVariant => Boolean(t)).map(view),
      reasons: suggestion.reasons, change: null, history: events,
      renamed: Boolean(m && events.some(e => e.action === "shopify_renamed" && e.at > m.decidedAt)), confidence: null,
    } satisfies Omit<ReviewItem, "section">;
    const lastChange = events.find(e => e.action === "shopify_changed");
    const change = lastChange ? { before: lastChange.detail.before, after: lastChange.detail.after } : null;

    if (o.deletedAt) { items.push({ ...base, section: "deleted", reasons: ["deleted_in_shopify"] }); continue; }
    if (m?.decision === "confirmed") {
      const target = byId.get(m.product!);
      if (!target || target.archived) {
        items.push({ ...base, section: "mismatch", reasons: [target ? "confirmed_variant_archived" : "confirmed_variant_missing", ...suggestion.reasons] });
      } else if (m.fingerprint !== o.fingerprint) {
        items.push({ ...base, section: "changed", change, candidates: uniq([view(target), ...base.candidates]), reasons: ["changed_in_shopify_after_confirmation", ...suggestion.reasons] });
      } else {
        items.push({ ...base, section: "confirmed", suggestion: null, candidates: [view(target)], reasons: ["owner_confirmed"] });
      }
      continue;
    }
    if (m?.decision === "rejected") {
      items.push(m.fingerprint === o.fingerprint
        ? { ...base, section: "rejected", suggestion: null, reasons: ["owner_rejected"] }
        : { ...base, section: "changed", change, reasons: ["changed_in_shopify_after_rejection", ...suggestion.reasons] });
      continue;
    }
    if (suggestion.status === "proposed") {
      const high = suggestion.reasons.length === 1 && suggestion.reasons[0] === "options_and_sku_agree";
      items.push({ ...base, section: high ? "ready" : "check", confidence: high ? "high" : "medium" });
    } else items.push({ ...base, section: suggestion.status === "ambiguous" ? "ambiguous" : "mismatch" });
  }
  items.sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || (a.productTitle ?? "").localeCompare(b.productTitle ?? "") || a.variant.localeCompare(b.variant));
  const counts = Object.fromEntries(SECTIONS.map(s => [s, items.filter(i => i.section === s).length])) as Record<Section, number>;
  return { account, items, counts, removedUnmapped };
}

const uniq = (list: CandidateView[]) => [...new Map(list.map(c => [c.id, c])).values()];

/** Only confirmed, unchanged, live mappings feed stock and sales attribution (stockView / shopifySalesByThreadfloVariant). */
export function authoritativeMappings(review: Review): VariantMapping[] {
  return review.items.filter(i => i.section === "confirmed").map(i => ({
    account: review.account, shopifyVariant: i.variant, inventoryItem: i.inventoryItemId, product: i.productTitle, options: i.options, sku: i.sku,
    status: "confirmed", threadfloVariant: i.current, candidates: [i.current!], reasons: ["owner_confirmed"],
  }));
}

/** Stored stock authority rows as lib/canonical/authority.ts policies. */
export function authorityPolicies(businessId: string, rows: AuthorityRow[]): AuthorityPolicy[] {
  return rows.map(r => ({
    id: r.id, businessId, authorityKind: "inventory", role: r.role,
    target: r.source === "threadflo" ? { type: "threadflo" } : { type: "provider_account", provider: r.provider!, providerAccountId: r.account! },
    capability: null, entityKind: null, field: null, operation: null, locationId: r.location, productRef: null, channel: null, quantityKind: null,
    effectiveFrom: new Date(r.from).toISOString(), effectiveTo: null, revokedAt: null, permitsConsequentialWrite: false, maxAgeMs: r.maxAgeMs,
  }));
}

/** The bulk action: every high-confidence item, with the fingerprint and revision the owner is looking at. */
export function bulkConfirmItems(review: Review) {
  return review.items.filter(i => i.section === "ready").map(i => ({ variant: i.variant, action: "confirm" as const, product: i.suggestion!, fingerprint: i.fingerprint, revision: i.revision }));
}

export type ObservationInput = { id: string; productId: string | null; inventoryItemId: string | null; productTitle: string | null; options: Record<string, string>; sku: string | null; observedAt?: string };

/**
 * What the projection (lib/provider-normalizers) currently holds about one shop's variants, in the shape
 * record_channel_variant_observations takes. This is the hand-off from the Shopify sync to the confirmation tables.
 */
export function observationsFromState(state: DestinationState, account: string): ObservationInput[] {
  const value = (record: { attributes: Record<string, { state: string; value?: string }> }, key: string) => {
    const a = record.attributes[key];
    return a?.state === "value" ? (a.value as string) : null;
  };
  const current = currentRecords(state).filter(c => c.record.provider === "shopify" && c.record.providerAccountId === account);
  const titles = new Map(current.filter(c => c.record.kind === "catalogue_product").map(c => [c.record.identity!.externalId, value(c.record as never, "title")]));
  return current.filter(c => c.record.kind === "catalogue_variant").map(({ record }) => {
    const options: Record<string, string> = {};
    try { for (const o of JSON.parse(value(record as never, "options") ?? "[]")) options[label(o.name)] = o.value; } catch { /* no options */ }
    const productId = record.referencedKeys.find(k => k.role === "product")?.externalId ?? null;
    return {
      id: record.identity!.externalId, productId, inventoryItemId: record.referencedKeys.find(k => k.role === "inventory_item")?.externalId ?? null,
      productTitle: productId ? titles.get(productId) ?? null : null, options, sku: value(record as never, "sku"),
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

export { REASON_TEXT, reasonText } from "./reason-text";
