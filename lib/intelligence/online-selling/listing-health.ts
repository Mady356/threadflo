/**
 * Listing health: what is wrong with a shop's online listings, as a ranked fix list.
 *
 * Stand-alone from a Shopify products export alone (listingsFromShopifyProductCsv). Richer when Threadflo stock and
 * prices are supplied, and then only for Shopify variants with one verified (owner-confirmed) Threadflo variant:
 * one Shopify variant to one Threadflo variant, never pooled, never guessed (INT-CORE-002).
 *
 * Pure: reads a snapshot and proposes. It never writes to Shopify or Threadflo. `authorizedActions` is always [].
 * The variant and stock shapes are a structural subset of what lib/integrations/shopify/commerce-read.ts
 * (PR #189, not imported) produces: variantRow() rows pass as `variants`, its stock levels pass as `stock`.
 */
import {
  csvRecords,
  isoMs,
  label,
  paiseFromText,
  safeSnippet,
  stableHash,
} from "./shared";

export const LISTING_HEALTH_VERSION = "online-selling-listing-health-v1";

export type ListingVariantInput = {
  id: string;
  productId: string | null;
  productTitle?: string | null;
  /** Option name to value. Names are compared after label(): "Size", "size " and "SIZE" are the same option. */
  options: Record<string, string>;
  sku: string | null;
  inventoryItemId?: string | null;
  barcode?: string | null;
  /** Pieces Shopify says it can sell. null: not tracked. undefined: not in the input. Neither is read as zero. */
  available?: number | null;
  /** Rupees as decimal text, as Shopify writes it ("1299.00"). */
  price?: string | null;
  compareAtPrice?: string | null;
};
export type ListingProductInput = {
  id: string;
  title?: string | null;
  /** active, draft or archived in any letter case. Anything else is unknown. */
  status?: string | null;
  /** null or undefined: images were not in the input (unknown, not "no images"). */
  images?: Array<{ alt?: string | null }> | null;
};
/** The stock level rows the Shopify reader stores: available is null when Shopify does not track the variant. */
export type ListingStockLevel = { id: string; available: number | null };
/** A subset of provider-normalizers/variant-mapping VariantMapping. Only status "confirmed" counts as verified. */
export type ListingMapping = {
  shopifyVariant: string;
  status: string;
  threadfloVariant: string | null;
};
export type ThreadfloVariantFacts = {
  variantId: string;
  /** Sellable pieces. null or undefined: unknown. */
  sellable?: number | null;
  pricePaise?: number | null;
  compareAtPaise?: number | null;
};
export type ListingHealthConfig = {
  /** Fewer images than this is a finding. This agent's choice, not calibrated on real data. */
  minImages: number;
  /** An export or Threadflo snapshot older than this many hours is called stale. This agent's choice. */
  staleAfterHours: number;
  /** A product whose title has one of these words is not expected to have a size option. This agent's choice. */
  noSizeWords: string[];
};
export const LISTING_HEALTH_DEFAULTS: ListingHealthConfig = {
  minImages: 3,
  staleAfterHours: 48,
  noSizeWords: [
    "saree",
    "sari",
    "dupatta",
    "stole",
    "shawl",
    "scarf",
    "fabric",
    "potli",
    "clutch",
    "jewellery",
  ],
};
export type ListingHealthInput = {
  asOf: string;
  /** When the Shopify data was exported or read. */
  exportedAt?: string | null;
  products?: ListingProductInput[];
  variants: ListingVariantInput[];
  stock?: ListingStockLevel[];
  mappings?: ListingMapping[];
  threadflo?: ThreadfloVariantFacts[];
  threadfloAsOf?: string | null;
  config?: Partial<ListingHealthConfig>;
};

export type ListingFixKind =
  | "negative_stock"
  | "all_variants_out_still_active"
  | "stock_in_threadflo_listing_not_active"
  | "price_mismatch"
  | "compare_at_below_price"
  | "active_variant_out_of_stock"
  | "compare_at_mismatch"
  | "duplicate_sku"
  | "duplicate_barcode"
  | "duplicate_option_values"
  | "no_images"
  | "few_images"
  | "missing_alt_text"
  | "missing_size_option"
  | "missing_size_value"
  | "option_value_spelling_varies"
  | "variants_without_verified_mapping";
export type Severity = "high" | "medium" | "low";
/** Order within the list is the rank: severity first, then this order. */
const KINDS: Record<ListingFixKind, Severity> = {
  negative_stock: "high",
  all_variants_out_still_active: "high",
  stock_in_threadflo_listing_not_active: "high",
  price_mismatch: "high",
  compare_at_below_price: "medium",
  active_variant_out_of_stock: "medium",
  compare_at_mismatch: "medium",
  duplicate_sku: "medium",
  duplicate_barcode: "medium",
  duplicate_option_values: "medium",
  no_images: "medium",
  few_images: "low",
  missing_alt_text: "low",
  missing_size_option: "low",
  missing_size_value: "low",
  option_value_spelling_varies: "low",
  variants_without_verified_mapping: "low",
};
const KIND_ORDER = Object.keys(KINDS) as ListingFixKind[];
const SEVERITY_ORDER: Severity[] = ["high", "medium", "low"];
const SUGGESTION: Record<ListingFixKind, string> = {
  negative_stock: "Count this variant and correct the stock in Shopify.",
  all_variants_out_still_active:
    "Every variant is out. Restock it, or move the listing to draft.",
  stock_in_threadflo_listing_not_active:
    "Threadflo has pieces to sell. Consider making the listing active.",
  price_mismatch:
    "Shopify and Threadflo show different prices. Decide which is right and correct the other.",
  compare_at_below_price:
    "The compare-at price is below the selling price. Raise it or clear it.",
  active_variant_out_of_stock:
    "This variant is out. Restock it or check that Shopify stops selling it.",
  compare_at_mismatch:
    "Shopify and Threadflo show different compare-at prices. Decide which is right.",
  duplicate_sku:
    "More than one variant carries this SKU. Give each variant its own.",
  duplicate_barcode:
    "More than one variant carries this barcode. Give each variant its own.",
  duplicate_option_values:
    "Two variants of this product have the same options. Remove or correct one.",
  no_images: "Add photos to this listing.",
  few_images: "Add more photos to this listing.",
  missing_alt_text: "Add alt text to the photos that have none.",
  missing_size_option:
    "This product has no size option. Add one if it is sold in sizes.",
  missing_size_value:
    "Some variants have no size while others do. Fill the size in.",
  option_value_spelling_varies:
    "The same option value is spelt in more than one way. Use one spelling.",
  variants_without_verified_mapping:
    "These variants have no confirmed Threadflo variant. Confirm them in the variant review.",
};

export type ListingFix = {
  rank: number;
  kind: ListingFixKind;
  severity: Severity;
  productId: string | null;
  productTitle: string | null;
  variantIds: string[];
  evidence: Record<string, string | number | boolean | null | string[]>;
  suggestion: string;
  caveats: string[];
  fingerprint: string;
  revision: string;
  authorizedActions: [];
};
export type UnverifiedVariant = {
  variantId: string;
  productId: string | null;
  sku: string | null;
  reason: "no_mapping" | "not_confirmed" | "mapping_conflict";
};
export type ListingHealthReport = {
  agent: "online_selling.listing_health";
  version: string;
  asOf: string;
  mode: "shopify_only" | "with_threadflo";
  summary: {
    products: number;
    variants: number;
    fixes: number;
    bySeverity: Record<Severity, number>;
    byKind: Partial<Record<ListingFixKind, number>>;
  };
  fixes: ListingFix[];
  /** Listed, never guessed: no Threadflo comparison was made for these. Empty when no mappings were supplied. */
  unverifiedVariants: UnverifiedVariant[];
  caveats: string[];
  authorizedActions: [];
};

const STATUS = new Set(["active", "draft", "archived"]);
const text = (value: string | null | undefined) =>
  value == null ? null : safeSnippet(value, 120) || null;

export function listingHealth(input: ListingHealthInput): ListingHealthReport {
  const config = { ...LISTING_HEALTH_DEFAULTS, ...input.config };
  const caveats = new Set<string>();
  const asOfMs = isoMs(input.asOf);
  if (asOfMs === null) caveats.add("as_of_unreadable");
  const stale = (at: string | null | undefined, name: string) => {
    const ms = isoMs(at);
    if (ms === null) caveats.add(`source_missing:${name}_date`);
    else if (
      asOfMs !== null &&
      asOfMs - ms > config.staleAfterHours * 3_600_000
    )
      caveats.add(`source_stale:${name}`);
  };
  stale(input.exportedAt, "shopify");

  // Variants: one row per id. A repeated id with different content is a conflict and is left out.
  const variants = new Map<string, ListingVariantInput>();
  const conflicted = new Set<string>();
  for (const v of input.variants) {
    if (!v?.id) {
      caveats.add("variant_without_id_skipped");
      continue;
    }
    const seen = variants.get(v.id);
    if (seen && stableHash(seen) !== stableHash(v)) conflicted.add(v.id);
    variants.set(v.id, v);
  }
  for (const id of conflicted) variants.delete(id);
  if (conflicted.size)
    caveats.add(`source_conflict:variant_repeated:${conflicted.size}`);

  const levels = new Map<string, number | null>();
  const levelConflict = new Set<string>();
  for (const s of input.stock ?? []) {
    if (levels.has(s.id) && levels.get(s.id) !== s.available)
      levelConflict.add(s.id);
    levels.set(s.id, s.available);
  }
  if (levelConflict.size)
    caveats.add(`source_conflict:stock_repeated:${levelConflict.size}`);
  /** undefined: unknown. null: Shopify does not track it. */
  const available = (v: ListingVariantInput): number | null | undefined => {
    if (levelConflict.has(v.id)) return undefined;
    const value = levels.has(v.id) ? levels.get(v.id) : v.available;
    if (value === null) return null;
    return typeof value === "number" && Number.isFinite(value)
      ? value
      : undefined;
  };

  const products = new Map<string, ListingProductInput>();
  for (const p of input.products ?? []) if (p?.id) products.set(p.id, p);
  const byProduct = new Map<string, ListingVariantInput[]>();
  for (const v of variants.values()) {
    const key = v.productId ?? `variant:${v.id}`;
    byProduct.set(key, [...(byProduct.get(key) ?? []), v]);
    if (v.productId && !products.has(v.productId))
      products.set(v.productId, { id: v.productId });
  }

  // Verified mapping: exactly one confirmed row for the Shopify variant, and that Threadflo variant claimed once.
  const withThreadflo = input.mappings !== undefined;
  const verified = new Map<string, string>();
  const unverifiedVariants: UnverifiedVariant[] = [];
  if (withThreadflo) {
    const confirmed = new Map<string, Set<string>>();
    const claims = new Map<string, Set<string>>();
    const mentioned = new Set<string>();
    for (const m of input.mappings ?? []) {
      mentioned.add(m.shopifyVariant);
      if (m.status !== "confirmed" || !m.threadfloVariant) continue;
      confirmed.set(
        m.shopifyVariant,
        (confirmed.get(m.shopifyVariant) ?? new Set()).add(m.threadfloVariant),
      );
      claims.set(
        m.threadfloVariant,
        (claims.get(m.threadfloVariant) ?? new Set()).add(m.shopifyVariant),
      );
    }
    for (const v of [...variants.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    )) {
      const targets = [...(confirmed.get(v.id) ?? [])];
      const base = {
        variantId: v.id,
        productId: v.productId,
        sku: text(v.sku),
      };
      if (!targets.length)
        unverifiedVariants.push({
          ...base,
          reason: mentioned.has(v.id) ? "not_confirmed" : "no_mapping",
        });
      else if (targets.length > 1 || claims.get(targets[0])!.size > 1)
        unverifiedVariants.push({ ...base, reason: "mapping_conflict" });
      else verified.set(v.id, targets[0]);
    }
    if (unverifiedVariants.some((u) => u.reason === "mapping_conflict"))
      caveats.add("source_conflict:mapping");
    if (input.threadflo === undefined)
      caveats.add("source_missing:threadflo_stock_and_prices");
    else stale(input.threadfloAsOf, "threadflo");
  } else caveats.add("mapping_not_supplied:threadflo_checks_skipped");
  const facts = new Map<string, ThreadfloVariantFacts | null>();
  for (const f of input.threadflo ?? [])
    facts.set(f.variantId, facts.has(f.variantId) ? null : f);
  if ([...facts.values()].some((f) => f === null))
    caveats.add("source_conflict:threadflo_variant_repeated");

  type Draft = Omit<
    ListingFix,
    | "rank"
    | "severity"
    | "suggestion"
    | "fingerprint"
    | "revision"
    | "authorizedActions"
  >;
  const drafts: Draft[] = [];
  const titleOf = (id: string | null, group: ListingVariantInput[]) =>
    text(
      (id ? products.get(id)?.title : null) ??
        group.find((v) => v.productTitle)?.productTitle ??
        null,
    );
  const add = (
    kind: ListingFixKind,
    productId: string | null,
    productTitle: string | null,
    variantIds: string[],
    evidence: ListingFix["evidence"],
    fixCaveats: string[] = [],
  ) =>
    drafts.push({
      kind,
      productId,
      productTitle,
      variantIds: [...variantIds].sort(),
      evidence,
      caveats: fixCaveats,
    });

  let statusUnknown = 0,
    stockUnknown = 0,
    imagesUnknown = 0,
    priceUnreadable = 0;
  const sizeKey = (v: ListingVariantInput) =>
    Object.keys(v.options ?? {}).find((k) => label(k) === "size");

  for (const [key, group] of [...byProduct].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const productId = group[0].productId;
    const product = productId ? products.get(productId) : undefined;
    const title = titleOf(productId, group);
    const status = STATUS.has(label(product?.status))
      ? label(product?.status)
      : null;
    if (!status) statusUnknown++;
    group.sort((a, b) => a.id.localeCompare(b.id));

    // Stock in Shopify.
    const stock = group.map((v) => ({ v, n: available(v) }));
    if (stock.some((s) => s.n === undefined)) stockUnknown++;
    for (const s of stock)
      if (typeof s.n === "number" && s.n < 0)
        add("negative_stock", productId, title, [s.v.id], {
          sku: text(s.v.sku),
          available: s.n,
          status,
        });
    if (status === "active") {
      const known = stock.filter((s) => typeof s.n === "number") as Array<{
        v: ListingVariantInput;
        n: number;
      }>;
      const out = known.filter((s) => s.n <= 0);
      if (out.length && out.length === group.length)
        add(
          "all_variants_out_still_active",
          productId,
          title,
          out.map((s) => s.v.id),
          { variants: group.length, status },
        );
      else
        for (const s of out)
          if (s.n === 0)
            add("active_variant_out_of_stock", productId, title, [s.v.id], {
              sku: text(s.v.sku),
              options: optionText(s.v),
              available: 0,
            });
    }

    // Prices in Shopify, and against Threadflo for verified variants.
    for (const v of group) {
      const price = v.price == null ? null : paiseFromText(v.price);
      const compareAt =
        v.compareAtPrice == null || v.compareAtPrice === ""
          ? null
          : paiseFromText(v.compareAtPrice);
      if (
        (v.price != null && price === null) ||
        (v.compareAtPrice && compareAt === null)
      )
        priceUnreadable++;
      if (price !== null && compareAt !== null && compareAt < price)
        add("compare_at_below_price", productId, title, [v.id], {
          sku: text(v.sku),
          pricePaise: price,
          compareAtPaise: compareAt,
        });
      const target = verified.get(v.id);
      const fact = target ? facts.get(target) : undefined;
      if (!target || !fact) continue;
      if (
        price !== null &&
        typeof fact.pricePaise === "number" &&
        fact.pricePaise !== price
      )
        add("price_mismatch", productId, title, [v.id], {
          sku: text(v.sku),
          threadfloVariant: target,
          shopifyPricePaise: price,
          threadfloPricePaise: fact.pricePaise,
        });
      if (
        compareAt !== null &&
        typeof fact.compareAtPaise === "number" &&
        fact.compareAtPaise !== compareAt
      )
        add("compare_at_mismatch", productId, title, [v.id], {
          sku: text(v.sku),
          threadfloVariant: target,
          shopifyCompareAtPaise: compareAt,
          threadfloCompareAtPaise: fact.compareAtPaise,
        });
      if (
        (status === "draft" || status === "archived") &&
        typeof fact.sellable === "number" &&
        fact.sellable > 0
      )
        add("stock_in_threadflo_listing_not_active", productId, title, [v.id], {
          sku: text(v.sku),
          threadfloVariant: target,
          threadfloSellable: fact.sellable,
          status,
        });
    }

    // Photos.
    const images = product?.images;
    if (!Array.isArray(images)) imagesUnknown++;
    else if (!images.length)
      add("no_images", productId, title, [], { images: 0 });
    else {
      if (images.length < config.minImages)
        add("few_images", productId, title, [], {
          images: images.length,
          wanted: config.minImages,
        });
      const noAlt = images.filter((image) => !label(image?.alt)).length;
      if (noAlt)
        add("missing_alt_text", productId, title, [], {
          images: images.length,
          withoutAltText: noAlt,
        });
    }

    // Options.
    const sized = group.filter((v) => sizeKey(v) !== undefined);
    const noSize = config.noSizeWords.some((word) =>
      new RegExp(`\\b${escape(label(word))}s?\\b`).test(label(title)),
    );
    if (!sized.length) {
      if (!noSize)
        add("missing_size_option", productId, title, [], {
          variants: group.length,
        });
    } else {
      const blank = group.filter((v) => !label(v.options[sizeKey(v) ?? ""]));
      if (blank.length)
        add(
          "missing_size_value",
          productId,
          title,
          blank.map((v) => v.id),
          { variants: group.length },
        );
    }
    const combos = new Map<string, string[]>();
    const spellings = new Map<string, Set<string>>();
    for (const v of group) {
      const entries = Object.entries(v.options ?? {}).map(
        ([k, value]) => [label(k), label(value)] as const,
      );
      const combo = JSON.stringify(
        entries.sort(([a], [b]) => a.localeCompare(b)),
      );
      combos.set(combo, [...(combos.get(combo) ?? []), v.id]);
      for (const [k, raw] of Object.entries(v.options ?? {})) {
        const spot = JSON.stringify([label(k), label(raw)]);
        spellings.set(spot, (spellings.get(spot) ?? new Set()).add(raw.trim()));
      }
    }
    for (const ids of combos.values())
      if (ids.length > 1)
        add("duplicate_option_values", productId, title, ids, {
          options: optionText(group.find((v) => v.id === ids[0])!),
        });
    for (const [spot, seen] of spellings)
      if (seen.size > 1)
        add("option_value_spelling_varies", productId, title, [], {
          option: (JSON.parse(spot) as string[])[0],
          spellings: [...seen].sort().map((s) => safeSnippet(s, 40)),
        });

    const unverified = unverifiedVariants.filter((u) =>
      group.some((v) => v.id === u.variantId),
    );
    if (unverified.length)
      add(
        "variants_without_verified_mapping",
        productId,
        title,
        unverified.map((u) => u.variantId),
        { reasons: [...new Set(unverified.map((u) => u.reason))].sort() },
        ["unverified"],
      );
    void key;
  }

  // SKUs and barcodes are compared across the whole shop.
  for (const [kind, field] of [
    ["duplicate_sku", "sku"],
    ["duplicate_barcode", "barcode"],
  ] as const) {
    const holders = new Map<string, ListingVariantInput[]>();
    for (const v of variants.values()) {
      const value = label(v[field]);
      if (value) holders.set(value, [...(holders.get(value) ?? []), v]);
    }
    for (const [value, group] of holders)
      if (group.length > 1) {
        const productIds = [...new Set(group.map((v) => v.productId))];
        add(
          kind,
          productIds.length === 1 ? productIds[0] : null,
          productIds.length === 1 ? titleOf(productIds[0], group) : null,
          group.map((v) => v.id),
          {
            [field]: safeSnippet(value, 60),
            variants: group.length,
            products: productIds.length,
          },
        );
      }
  }

  if (statusUnknown)
    caveats.add(`source_missing:status:${statusUnknown}_products`);
  if (stockUnknown)
    caveats.add(`source_missing:stock:${stockUnknown}_products`);
  if (imagesUnknown)
    caveats.add(`source_missing:images:${imagesUnknown}_products`);
  if (priceUnreadable)
    caveats.add(`price_unreadable:${priceUnreadable}_variants`);

  const fixes = drafts
    .map((d) => ({
      ...d,
      severity: KINDS[d.kind],
      suggestion: SUGGESTION[d.kind],
      fingerprint: stableHash([
        "listing",
        d.kind,
        d.productId,
        d.variantIds,
        d.evidence.sku ?? d.evidence.barcode,
      ]),
      revision: stableHash([
        d.kind,
        d.productId,
        d.variantIds,
        d.evidence,
        d.caveats,
      ]),
      authorizedActions: [] as [],
    }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER.indexOf(a.severity) -
          SEVERITY_ORDER.indexOf(b.severity) ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        (a.productTitle ?? "").localeCompare(b.productTitle ?? "") ||
        a.fingerprint.localeCompare(b.fingerprint),
    )
    .map((fix, index) => ({ rank: index + 1, ...fix }));

  const byKind: Partial<Record<ListingFixKind, number>> = {};
  const bySeverity: Record<Severity, number> = { high: 0, medium: 0, low: 0 };
  for (const fix of fixes) {
    byKind[fix.kind] = (byKind[fix.kind] ?? 0) + 1;
    bySeverity[fix.severity]++;
  }
  return {
    agent: "online_selling.listing_health",
    version: LISTING_HEALTH_VERSION,
    asOf: input.asOf,
    mode: withThreadflo ? "with_threadflo" : "shopify_only",
    summary: {
      products: byProduct.size,
      variants: variants.size,
      fixes: fixes.length,
      bySeverity,
      byKind,
    },
    fixes,
    unverifiedVariants,
    caveats: [...caveats].sort(),
    authorizedActions: [],
  };
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const optionText = (v: ListingVariantInput) =>
  safeSnippet(
    Object.entries(v.options ?? {})
      .map(([k, value]) => `${k}: ${value}`)
      .join(", "),
    80,
  );

/**
 * A Shopify products export (CSV) to listing input. One row per variant or extra image, grouped by Handle.
 * The export has no variant ids, so ids are made from the handle and the row order ("csv:<handle>:<n>"). They cannot
 * be joined to a Threadflo mapping, which is keyed by Shopify's own variant id: the export path is the stand-alone one.
 * A column that is absent stays unknown; it is never read as zero, "no images" or "active".
 */
export function listingsFromShopifyProductCsv(csv: string): {
  products: ListingProductInput[];
  variants: ListingVariantInput[];
  caveats: string[];
} {
  const { headers, rows } = csvRecords(csv);
  const column = new Map(headers.map((h) => [label(h), h]));
  const has = (name: string) => column.has(name);
  const cell = (row: Record<string, string>, name: string) =>
    has(name) ? row[column.get(name)!] : "";
  const caveats: string[] = [];
  if (!has("handle"))
    return {
      products: [],
      variants: [],
      caveats: ["source_missing:handle_column"],
    };
  for (const name of [
    "status",
    "variant inventory qty",
    "variant price",
    "image src",
  ])
    if (!has(name))
      caveats.push(`source_missing:column:${name.replace(/ /g, "_")}`);

  const products = new Map<
    string,
    {
      product: ListingProductInput;
      names: string[];
      images: Map<string, string>;
      count: number;
    }
  >();
  const variants: ListingVariantInput[] = [];
  for (const row of rows) {
    const handle = cell(row, "handle");
    if (!handle) continue;
    let entry = products.get(handle);
    if (!entry) {
      entry = {
        product: {
          id: `csv:${handle}`,
          title: null,
          status: null,
          images: has("image src") ? [] : null,
        },
        names: ["", "", ""],
        images: new Map(),
        count: 0,
      };
      products.set(handle, entry);
    }
    if (cell(row, "title")) entry.product.title ??= cell(row, "title");
    if (cell(row, "status")) entry.product.status ??= cell(row, "status");
    [1, 2, 3].forEach((n, i) => {
      if (cell(row, `option${n} name`))
        entry!.names[i] ||= cell(row, `option${n} name`);
    });
    const src = cell(row, "image src");
    if (src && !entry.images.has(src))
      entry.images.set(src, cell(row, "image alt text"));
    const values = [1, 2, 3].map((n) => cell(row, `option${n} value`));
    if (
      !values.some(Boolean) &&
      !cell(row, "variant price") &&
      !cell(row, "variant sku")
    )
      continue; // an image-only row
    const options: Record<string, string> = {};
    values.forEach((value, i) => {
      const name = entry!.names[i];
      if (
        name &&
        !(label(name) === "title" && label(value) === "default title")
      )
        options[name] = value;
    });
    const qty = cell(row, "variant inventory qty");
    const tracked =
      !has("variant inventory tracker") ||
      cell(row, "variant inventory tracker") !== "";
    const variant: ListingVariantInput = {
      id: `csv:${handle}:${++entry.count}`,
      productId: entry.product.id,
      productTitle: entry.product.title ?? null,
      options,
      sku: cell(row, "variant sku") || null,
      barcode: cell(row, "variant barcode") || null,
      price: cell(row, "variant price") || null,
      compareAtPrice: cell(row, "variant compare at price") || null,
    };
    if (has("variant inventory qty")) {
      if (!tracked) variant.available = null;
      else if (/^-?\d+$/.test(qty)) variant.available = Number(qty);
    }
    variants.push(variant);
  }
  for (const entry of products.values())
    if (entry.product.images)
      entry.product.images = [...entry.images.values()].map((alt) => ({
        alt: alt || null,
      }));
  return {
    products: [...products.values()].map((e) => e.product),
    variants,
    caveats,
  };
}
