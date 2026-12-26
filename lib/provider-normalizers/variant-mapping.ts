/**
 * Shopify variants to Threadflo variants (colourway products), and what each side may say about stock.
 *
 * Identity. A Threadflo variant is a colourway product (products.parent_product_id = its design). Its id is the stable
 * variant id carried by receipts, stock units, movements, sales and returns; renaming it changes nothing here.
 * A Shopify variant is identified by its GID within one shop (provider account), never by SKU.
 *
 * Mapping rule (no precedence integer, no fuzzy text):
 *   1. An owner's decision (confirm or reject) is final for that Shopify variant.
 *   2. Otherwise a proposal is made only when every available signal points at exactly one active Threadflo variant:
 *      - design: the Shopify product title equals one Threadflo design name (same label normalisation as the
 *        database's colourway_label: lower case, trimmed, single spaces);
 *      - colour and size: the Shopify Color/Colour and Size options equal the colourway's, or the design has exactly
 *        one active colourway and Shopify has no colour option;
 *      - SKU, when both sides have one: it must agree, and it must be unique in the shop and in Threadflo.
 *        A SKU alone can propose an item for a person to look at. It is never treated as sure.
 *      A proposal is a candidate. Merchant SKUs and names are hints (see provider-normalizers/shopify.ts), so
 *      nothing is attributed until the owner confirms it.
 *   3. More than one possible Threadflo variant (duplicate colour labels, a size missing) is ambiguous, and an
 *      archived or missing colourway is unmatched. Neither is guessed.
 *
 * Stock. Which side is believed for a variant at a location comes from lib/canonical/authority.ts policies
 * (authorityKind "inventory", productRef = Threadflo variant id, locationId = Threadflo location id). Threadflo never
 * writes to Shopify from here and never turns a Shopify quantity into a Threadflo movement.
 */
import { resolveAuthority, type AuthorityPolicy, type AuthorityResolution, type SourceHealth } from "../canonical/authority";
import { currentRecords, type DestinationState } from "./projection-worker";
import { reconcile } from "./reconciliation";
import { salesByVariant } from "./reports";

export type ThreadfloVariant = { id: string; designId: string; design: string; colour: string | null; size: string | null; sku: string | null; archived: boolean };
export type MappingDecision = { shopifyVariant: string; account: string; threadfloVariant: string | null; decision: "confirmed" | "rejected"; actorId: string; at: string };
export type MappingStatus = "confirmed" | "proposed" | "ambiguous" | "unmatched" | "rejected";
export type VariantMapping = {
  account: string; shopifyVariant: string; inventoryItem: string | null; product: string | null; options: Record<string, string>; sku: string | null;
  status: MappingStatus; threadfloVariant: string | null; candidates: string[]; reasons: string[];
};

export const label = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const value = (record: { attributes: Record<string, { state: string; value?: string }> }, key: string) => {
  const a = record.attributes[key];
  return a?.state === "value" ? (a.value as string) : null;
};
const COLOUR = new Set(["color", "colour"]);
const SIZE = new Set(["size"]);

export function mapShopifyVariants(state: DestinationState, catalogue: ThreadfloVariant[], decisions: MappingDecision[] = []): VariantMapping[] {
  const current = currentRecords(state).filter(c => c.record.provider === "shopify");
  const productTitles = new Map(current.filter(c => c.record.kind === "catalogue_product")
    .map(c => [JSON.stringify([c.record.providerAccountId, c.record.identity!.externalId]), value(c.record as never, "title")]));
  const variants = current.filter(c => c.record.kind === "catalogue_variant");
  const ctx = suggestionContext(catalogue, variants.map(v => ({ account: v.record.providerAccountId, sku: value(v.record as never, "sku") })));

  return variants.map(({ record }): VariantMapping => {
    const account = record.providerAccountId, shopifyVariant = record.identity!.externalId;
    const productRef = record.referencedKeys.find(k => k.role === "product")?.externalId ?? null;
    const product = productRef ? productTitles.get(JSON.stringify([account, productRef])) ?? null : null;
    const options: Record<string, string> = {};
    try { for (const o of JSON.parse(value(record as never, "options") ?? "[]")) options[label(o.name)] = o.value; } catch { /* options stay empty */ }
    const sku = value(record as never, "sku");
    const base = { account, shopifyVariant, inventoryItem: record.referencedKeys.find(k => k.role === "inventory_item")?.externalId ?? null, product, options, sku };

    const decision = decisions.filter(d => d.account === account && d.shopifyVariant === shopifyVariant).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    if (decision?.decision === "rejected") return { ...base, status: "rejected", threadfloVariant: null, candidates: [], reasons: ["owner_rejected"] };
    if (decision?.decision === "confirmed") {
      const target = catalogue.find(t => t.id === decision.threadfloVariant);
      if (target && !target.archived) return { ...base, status: "confirmed", threadfloVariant: target.id, candidates: [target.id], reasons: ["owner_confirmed"] };
      // A confirmed variant that was archived later stops receiving attribution until the owner decides again.
      return { ...base, status: "unmatched", threadfloVariant: null, candidates: [], reasons: [target ? "confirmed_variant_archived" : "confirmed_variant_missing"] };
    }

    return { ...base, ...suggestVariant({ account, product, options, sku }, ctx) };
  }).sort((a, b) => a.shopifyVariant.localeCompare(b.shopifyVariant));
}

export type SuggestionContext = {
  /** Active Threadflo variants by normalised design name, and all of them by normalised SKU. */
  byDesign: Map<string, ThreadfloVariant[]>; bySku: Map<string, ThreadfloVariant[]>;
  /** [account, normalised SKU] JSON -> how many Shopify variants in that shop carry it. */
  shopSkuCount: Map<string, number>;
  /** Threadflo variants already confirmed for another Shopify variant of this shop: never proposed again. */
  taken?: Pick<ReadonlySet<string>, "has" | "size">;
};
export type Suggestion = { status: "proposed" | "ambiguous" | "unmatched"; threadfloVariant: string | null; candidates: string[]; reasons: string[] };

/** Everything about the two catalogues that one variant's suggestion looks up, worked out once for all of them. */
export function suggestionContext(catalogue: ThreadfloVariant[], shopVariants: Array<{ account: string; sku: string | null }>, taken?: SuggestionContext["taken"]): SuggestionContext {
  const shopSkuCount = new Map<string, number>(), byDesign = new Map<string, ThreadfloVariant[]>(), bySku = new Map<string, ThreadfloVariant[]>();
  for (const v of shopVariants) {
    const sku = label(v.sku);
    if (sku) shopSkuCount.set(JSON.stringify([v.account, sku]), (shopSkuCount.get(JSON.stringify([v.account, sku])) ?? 0) + 1);
  }
  const add = (index: Map<string, ThreadfloVariant[]>, key: string, t: ThreadfloVariant) => { const list = index.get(key); if (list) list.push(t); else index.set(key, [t]); };
  for (const t of catalogue) {
    if (label(t.sku)) add(bySku, label(t.sku), t);
    if (!t.archived) add(byDesign, label(t.design), t);
  }
  return { byDesign, bySku, shopSkuCount, taken };
}

/** The matching rule from the header, for one Shopify variant. Options keys must already be normalised with label(). */
export function suggestVariant(input: { account: string; product: string | null; options: Record<string, string>; sku: string | null },
  ctx: SuggestionContext): Suggestion {
  const { account, product, options, sku } = input;
  const reasons: string[] = [];
  const colourOption = Object.entries(options).find(([k]) => COLOUR.has(k))?.[1] ?? null;
  const sizeOption = Object.entries(options).find(([k]) => SIZE.has(k))?.[1] ?? null;
  const named = (ctx.byDesign.get(label(product)) ?? []).filter(t => !ctx.taken?.has(t.id));
  const designs = new Set(named.map(t => t.designId));
  if (designs.size > 1) reasons.push("design_name_not_unique");
  let byName = designs.size === 1 ? named : [];
  if (byName.length) {
    if (colourOption) byName = byName.filter(t => label(t.colour) === label(colourOption));
    else if (byName.length > 1) reasons.push("no_colour_option");
    if (sizeOption) byName = byName.filter(t => label(t.size) === label(sizeOption));
    else if (byName.some(t => label(t.size))) byName = byName.filter(t => !label(t.size)).length ? byName.filter(t => !label(t.size)) : byName;
  } else if (!designs.size) reasons.push("no_threadflo_design_named_like_this_product");

  const skuKey = label(sku);
  let bySku: ThreadfloVariant[] | null = null;
  if (skuKey) {
    const hit = ctx.bySku.get(skuKey) ?? [];
    if ((ctx.shopSkuCount.get(JSON.stringify([account, skuKey])) ?? 0) > 1) reasons.push("sku_repeated_in_shop");
    else if (hit.length > 1) reasons.push("sku_repeated_in_threadflo");
    else if (hit.length === 1) {
      bySku = hit[0].archived ? [] : hit;
      if (hit[0].archived) reasons.push("sku_names_an_archived_variant");
    }
  }

  // Both signals present: they must agree. One signal present: it must be unique.
  let candidates = byName.map(t => t.id), reason = "design_and_options_match";
  const own = bySku?.[0], differ = (a: string | null, b: string | null) => Boolean(label(a) && label(b) && label(a) !== label(b));
  if (own && candidates.length === 1 && candidates[0] === own.id) reason = "options_and_sku_agree";
  else if (own && candidates.length && !candidates.includes(own.id)) { reasons.push("sku_and_options_disagree"); candidates = [...candidates, own.id]; }
  else if (own && !ctx.taken?.has(own.id)) {
    // Only the SKU picks this item. A SKU typed on the wrong product is common, so it is never enough by itself: where both sides
    // name a colour or a size and they differ, nothing is proposed, and otherwise a person looks at it.
    if (differ(colourOption, own.colour) || differ(sizeOption, own.size)) reasons.unshift("sku_and_options_disagree");
    else { candidates = [own.id]; reason = "only_the_sku_matches"; }
  }
  if (candidates.length === 1 && !reasons.includes("sku_and_options_disagree")) {
    return { status: "proposed", threadfloVariant: candidates[0], candidates, reasons: [reason, ...reasons] };
  }
  if (candidates.length > 1) return { status: "ambiguous", threadfloVariant: null, candidates, reasons: reasons.length ? reasons : ["more_than_one_threadflo_variant"] };
  if (ctx.taken?.size) {
    // Would it have matched a colourway that another Shopify variant of this shop already holds? Say so instead of "no match".
    const without = suggestVariant(input, { ...ctx, taken: undefined });
    const held = without.candidates.filter(id => ctx.taken!.has(id));
    if (held.length) return { status: "unmatched", threadfloVariant: null, candidates: held, reasons: ["colourway_already_mapped", ...reasons] };
  }
  return { status: "unmatched", threadfloVariant: null, candidates: [], reasons: reasons.length ? reasons : ["no_active_threadflo_variant"] };
}

/** Shopify sales attributed to confirmed Threadflo variants and summed per design. Everything else stays visible as unattributed. */
export function shopifySalesByThreadfloVariant(state: DestinationState, mappings: VariantMapping[], catalogue: ThreadfloVariant[], window: { from: string; to: string; days: number }, asOf: string, account?: string) {
  const report = salesByVariant(state, window, asOf, account ? { providerAccountId: account } : undefined);
  const confirmed = new Map(mappings.filter(m => m.status === "confirmed").map(m => [m.shopifyVariant, m.threadfloVariant!]));
  const byVariant: Record<string, { ordered: number; current: number }> = {};
  const byDesign: Record<string, { ordered: number; current: number }> = {};
  const unattributed: Array<{ shopifyVariant: string | null; ordered: number; current: number; reason: string }> = [];
  for (const row of report.rows) {
    const target = row.variantRef ? confirmed.get(row.variantRef) : undefined;
    const ordered = Number(row.unitsOrdered), current = Number(row.unitsCurrent);
    if (!target) { unattributed.push({ shopifyVariant: row.variantRef, ordered, current, reason: row.variantRef ? (mappings.find(m => m.shopifyVariant === row.variantRef)?.status ?? "not_in_catalogue") : "line_without_variant" }); continue; }
    const design = catalogue.find(t => t.id === target)!.designId;
    for (const [bucket, key] of [[byVariant, target], [byDesign, design]] as const) {
      bucket[key] ??= { ordered: 0, current: 0 };
      bucket[key].ordered += ordered; bucket[key].current += current;
    }
  }
  return { status: report.status, byVariant, byDesign, unattributed };
}

export type StockLine = {
  threadfloVariant: string; location: string; threadflo: number | null; shopify: number | null;
  shown: number | null; source: "threadflo" | "shopify" | "none"; status: AuthorityResolution["status"] | "threadflo_only" | "conflicting_source";
  difference: number | null; reason: string;
};

/**
 * What a merchant sees for each Threadflo variant and location, under their authority policies.
 * threadfloOnHand: sellable quantity per [variantId, locationId] from Threadflo's own ledger.
 * locations: Shopify location GID -> Threadflo location id, as the owner set it up. Unmapped Shopify locations are ignored.
 */
export function stockView(input: {
  state: DestinationState | null; businessId: string; mappings: VariantMapping[]; threadfloOnHand: Record<string, Record<string, number>>;
  locations: Record<string, string>; policies: AuthorityPolicy[]; health: SourceHealth[]; at: string;
}): StockLine[] {
  const shopify: Record<string, Record<string, number>> = {};
  const conflicted = new Set<string>();
  if (input.state) {
    const byItem = new Map(input.mappings.filter(m => m.status === "confirmed" && m.inventoryItem).map(m => [m.inventoryItem!, m.threadfloVariant!]));
    for (const { record } of currentRecords(input.state)) {
      if (record.kind !== "inventory_snapshot" || record.quantityKind !== "available_to_sell" || record.quantity.amount?.state !== "value") continue;
      const item = value(record as never, "inventory_item_ref"), loc = value(record as never, "location_ref");
      const variant = item ? byItem.get(item) : undefined, location = loc ? input.locations[loc] : undefined;
      if (!variant || !location) continue;
      (shopify[variant] ??= {})[location] = (shopify[variant][location] ?? 0) + Number((record.quantity.amount as { value: { amount: bigint } }).value.amount);
    }
    for (const c of reconcile(input.state).stockConflicts) {
      const variant = byItem.get(c.inventoryItem), location = input.locations[c.location];
      if (variant && location && c.kind === "available_to_sell") conflicted.add(`${variant}|${location}`);
    }
  }
  const keys = new Set<string>();
  for (const [v, locs] of Object.entries(input.threadfloOnHand)) for (const l of Object.keys(locs)) keys.add(`${v}|${l}`);
  for (const [v, locs] of Object.entries(shopify)) for (const l of Object.keys(locs)) keys.add(`${v}|${l}`);
  return [...keys].sort().map((key): StockLine => {
    const [variant, location] = key.split("|");
    const tf = input.threadfloOnHand[variant]?.[location] ?? null;
    const sh = conflicted.has(key) ? null : shopify[variant]?.[location] ?? null;
    const base = { threadfloVariant: variant, location, threadflo: tf, shopify: sh, difference: tf != null && sh != null ? sh - tf : null };
    if (conflicted.has(key)) {
      // Shopify reported two different quantities for the same moment. Neither is used; Threadflo's own count is shown if it owns the stock.
      const own = resolveAuthority({ businessId: input.businessId, authorityKind: "inventory", at: input.at, productRef: variant, locationId: location, consequential: false }, input.policies, input.health);
      const threadfloOwns = own.target?.type === "threadflo";
      return { ...base, shown: threadfloOwns ? tf : null, source: threadfloOwns ? "threadflo" : "none", status: "conflicting_source", reason: "shopify_reported_conflicting_quantities" };
    }
    if (!input.policies.length && !input.state) return { ...base, shown: tf, source: "threadflo", status: "threadflo_only", reason: "no_connected_systems" };
    const resolved = resolveAuthority({ businessId: input.businessId, authorityKind: "inventory", at: input.at, productRef: variant, locationId: location, consequential: false }, input.policies, input.health);
    const target = resolved.target;
    if ((resolved.status === "resolved" || resolved.status === "approved_fallback") && target?.type === "threadflo") return { ...base, shown: tf, source: "threadflo", status: resolved.status, reason: resolved.reason };
    if ((resolved.status === "resolved" || resolved.status === "approved_fallback") && target?.type === "provider_account" && target.provider === "shopify") {
      return { ...base, shown: sh, source: sh == null ? "none" : "shopify", status: sh == null ? "missing_authoritative_data" : resolved.status, reason: sh == null ? "no_shopify_quantity_for_this_variant" : resolved.reason };
    }
    // Unknown, ambiguous, competing, stale or disconnected with no approved fallback: show nothing as authoritative.
    return { ...base, shown: null, source: "none", status: resolved.status, reason: resolved.reason };
  });
}
