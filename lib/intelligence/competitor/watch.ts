/**
 * Competitor monitoring (V4): timestamped store observations and classified changes.
 *
 * A snapshot records what a competitor's public storefront showed at one time:
 * every catalogue product's prices, compare-at prices, variant availability,
 * colourways and image set, the store's refund and shipping policy text, and,
 * for tracked products, the product page's delivery, rating and review lines.
 * Each snapshot keeps its source URLs and a content hash so a change can be
 * traced to evidence.
 *
 * `compareSnapshots` turns two snapshots (plus earlier history) into changes,
 * each with a classification, because most raw differences are not real
 * commercial changes:
 *
 * - commercial_change: a lasting change (price, range, policy), confirmed when
 *   it is still there in the next snapshot;
 * - temporary_promotion: a compare-at price appeared, a store-wide sale moved
 *   many prices at once, a promotion ended (price back to compare-at);
 * - location_or_personalised: delivery dates and offers that depend on PIN,
 *   session or account (snapshots are taken without cookies, so prices are the
 *   public ones; personalised offers are out of reach by design);
 * - possible_extraction_error: a value off by ×10/×100, a field that vanished
 *   because the page failed to read, or a product missing only because the
 *   catalogue read was partial;
 * - needs_confirmation: first sighting of something that needs a second
 *   observation (a product missing from a complete catalogue read).
 */
import { normalizeCapture } from "./normalize";
import { captureProduct, catalogueRead, minPrice, type ShopifyProduct, type SourceEnv } from "./shopify-source";

export const SNAPSHOT_SCHEMA = "threadflo.competitor-snapshot/v1" as const;
export const CHANGES_SCHEMA = "threadflo.competitor-changes/v1" as const;

export type ProductState = {
  handle: string;
  title: string;
  type: string;
  published_at: string | null;
  price_min: number;
  price_max: number;
  compare_at_max: number | null;
  variants_available: number;
  variants_total: number;
  colours: string[];
  images: string[];
};

export type TrackedState = {
  handle: string;
  delivery: string[];
  rating: { value: number | null; count: number | null } | null;
  review_lines: string[];
  returns: string[];
  promo_lines: string[];
};

export type StoreSnapshot = {
  schema: typeof SNAPSHOT_SCHEMA;
  host: string;
  observed_at: string;
  /** True when the catalogue read ended on a short page (every product was seen). */
  catalogue_complete: boolean;
  products: ProductState[];
  policies: Record<"refund" | "shipping", { url: string; text: string | null; sha: string | null }>;
  tracked: TrackedState[];
  sources: string[];
  failures: string[];
  content_sha: string;
};

export type ChangeKind =
  | "price_change"
  | "discount_change"
  | "new_product"
  | "product_disappeared"
  | "colourway_added"
  | "colourway_removed"
  | "availability_change"
  | "return_policy_change"
  | "shipping_policy_change"
  | "delivery_commitment_change"
  | "photography_change"
  | "review_theme_new"
  | "rating_change";

export type ChangeClass = "commercial_change" | "temporary_promotion" | "location_or_personalised" | "possible_extraction_error" | "needs_confirmation";

export type Change = {
  kind: ChangeKind;
  class: ChangeClass;
  host: string;
  handle: string | null;
  title: string | null;
  before: unknown;
  after: unknown;
  detail: string;
  /** True when the same change was already seen in the previous comparison (two observations agree). */
  confirmed: boolean;
  evidence: { before_at: string; after_at: string; sources: string[] };
};

export type ChangeReport = { schema: typeof CHANGES_SCHEMA; host: string; from: string; to: string; changes: Change[]; notes: string[] };

/** Small stable hash (FNV-1a, hex) for content fingerprints; not for security. */
export function sha(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const file = (src: string) => String(src).split("?")[0].split("/").pop() ?? "";
const colourOption = (p: ShopifyProduct) => p.options.find((o) => /colou?r|shade/i.test(o.name))?.values ?? [];

export function productState(p: ShopifyProduct): ProductState {
  const prices = p.variants.map((v) => v.price).filter((x) => x > 0);
  const cmp = p.variants.map((v) => v.compare_at_price ?? 0).filter((x) => x > 0);
  return {
    handle: p.handle,
    title: p.title,
    type: p.product_type,
    published_at: p.published_at,
    price_min: prices.length ? minPrice(p) : 0,
    price_max: prices.length ? Math.max(...prices) : 0,
    compare_at_max: cmp.length ? Math.max(...cmp) : null,
    variants_available: p.variants.filter((v) => v.available !== false).length,
    variants_total: p.variants.length,
    colours: [...colourOption(p)].sort(),
    images: p.images.map(file),
  };
}

const policyText = (doc: Document) => {
  const root = doc.querySelector(".shopify-policy__body, .rte, main") ?? doc.body;
  return (root?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 6000) || null;
};

/** Read one store's public catalogue, policies and tracked product pages. */
export async function takeSnapshot(env: SourceEnv, host: string, opts: { pages?: number; track?: string[] } = {}): Promise<StoreSnapshot> {
  const observed_at = env.now?.() ?? new Date().toISOString();
  const sources: string[] = [];
  const failures: string[] = [];
  const pages = opts.pages ?? 4;
  const e2: SourceEnv = { ...env, onRequest: (u) => (sources.push(u), env.onRequest?.(u)) };
  let products: ShopifyProduct[] = [];
  let readComplete = false;
  try {
    const read = await catalogueRead(e2, host, pages);
    products = read.products;
    readComplete = read.complete;
    if (read.stopped) failures.push(`robots: later catalogue pages not read (${read.stopped.slice(0, 140)})`);
  } catch (e) {
    failures.push(`catalogue: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
  }
  const policies = {} as StoreSnapshot["policies"];
  for (const [k, path] of [["refund", "refund-policy"], ["shipping", "shipping-policy"]] as const) {
    const url = `https://${host}/policies/${path}`;
    try {
      e2.onRequest?.(url);
      const text = policyText(env.parseHTML(await env.fetchText(url)));
      policies[k] = { url, text, sha: text ? sha(text) : null };
    } catch (e) {
      policies[k] = { url, text: null, sha: null };
      failures.push(`${k} policy: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    }
  }
  const tracked: TrackedState[] = [];
  for (const handle of opts.track ?? []) {
    try {
      const cap = await captureProduct(e2, host, handle);
      const o = normalizeCapture(cap, { provider: "shopify-public" });
      tracked.push({
        handle,
        delivery: [...(cap.text.delivery ?? []), ...(cap.collapsed_text?.delivery ?? [])].slice(0, 6),
        rating: o.fields.rating.value ? { value: o.fields.rating.value.value ?? null, count: o.fields.rating.value.count ?? null } : null,
        review_lines: [...(cap.text.rating ?? [])].slice(0, 10),
        returns: [...(cap.text.returns ?? []), ...(cap.collapsed_text?.returns ?? [])].slice(0, 6),
        promo_lines: [...(cap.text.price ?? [])].filter((l) => /off|code|offer|sale/i.test(l)).slice(0, 6),
      });
    } catch (e) {
      failures.push(`track ${handle}: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    }
  }
  const states = products.map(productState).sort((a, b) => a.handle.localeCompare(b.handle));
  const catalogue_complete = readComplete && !failures.some((f) => f.startsWith("catalogue"));
  const body = JSON.stringify({ states, p: Object.values(policies).map((p) => p.sha), tracked });
  return { schema: SNAPSHOT_SCHEMA, host, observed_at, catalogue_complete, products: states, policies, tracked, sources: [...new Set(sources)], failures, content_sha: sha(body) };
}

const UNIT = [10, 100, 1000, 0.1, 0.01, 0.001];
const unitError = (a: number, b: number) => a > 0 && b > 0 && UNIT.some((f) => Math.abs(b / a / f - 1) < 0.02);
const DATEISH = /\b(\d{1,2}(st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|tomorrow|today|by (mon|tue|wed|thu|fri|sat|sun)|pin ?code|pincode|your location)\b/i;
const THEMES: [string, RegExp][] = [
  ["fit and size", /\b(fit|size|sizing|tight|loose|small|large)\b/i],
  ["quality and fabric", /\b(quality|fabric|material|stitch|thin|thick|soft)\b/i],
  ["colour accuracy", /\b(colou?r|shade|faded|different from (the )?(photo|picture))\b/i],
  ["delivery", /\b(deliver(y|ed)|late|courier|shipping)\b/i],
  ["returns and refunds", /\b(return|refund|exchange)\b/i],
  ["price and value", /\b(price|worth|value|expensive|cheap)\b/i],
];
const themesOf = (lines: string[]) => new Set(THEMES.filter(([, re]) => lines.some((l) => re.test(l))).map(([t]) => t));

/**
 * Compare two snapshots of the same store. `previous` is the change report
 * from the comparison before this one, used to confirm repeated changes.
 */
export function compareSnapshots(before: StoreSnapshot, after: StoreSnapshot, previous?: ChangeReport): ChangeReport {
  const notes: string[] = [];
  const changes: Change[] = [];
  const ev = { before_at: before.observed_at, after_at: after.observed_at, sources: after.sources.slice(0, 6) };
  const seenBefore = (kind: ChangeKind, handle: string | null) => !!previous?.changes.some((c) => c.kind === kind && c.handle === handle);
  const push = (c: Omit<Change, "host" | "confirmed" | "evidence">) => changes.push({ ...c, host: after.host, confirmed: seenBefore(c.kind, c.handle), evidence: ev });

  if (after.failures.some((f) => f.startsWith("catalogue")) || before.failures.some((f) => f.startsWith("catalogue"))) {
    notes.push("A catalogue read failed: product additions and removals are not compared.");
  }
  const catalogueOk = !after.failures.some((f) => f.startsWith("catalogue")) && !before.failures.some((f) => f.startsWith("catalogue"));
  const A = new Map(before.products.map((p) => [p.handle, p]));
  const B = new Map(after.products.map((p) => [p.handle, p]));

  // Store-wide sale: a large share of products moved price in the same direction at once.
  const common = [...B.values()].filter((p) => A.has(p.handle));
  const down = common.filter((p) => p.price_min < A.get(p.handle)!.price_min).length;
  const up = common.filter((p) => p.price_min > A.get(p.handle)!.price_min).length;
  const storeWideSale = common.length >= 10 && down / common.length >= 0.3;
  const storeWideEnd = common.length >= 10 && up / common.length >= 0.3;
  if (storeWideSale) notes.push(`${down} of ${common.length} products dropped in price at once: read as a store-wide sale.`);
  if (storeWideEnd) notes.push(`${up} of ${common.length} products rose in price at once: read as a sale ending.`);

  if (catalogueOk) {
    for (const p of B.values()) {
      if (A.has(p.handle)) continue;
      const launched = p.published_at && p.published_at > before.observed_at;
      push({
        kind: "new_product",
        class: launched ? "commercial_change" : before.catalogue_complete ? "needs_confirmation" : "possible_extraction_error",
        handle: p.handle,
        title: p.title,
        before: null,
        after: { price: p.price_min, published_at: p.published_at },
        detail: launched
          ? `New product published ${p.published_at} at ₹${p.price_min}.`
          : before.catalogue_complete
            ? `Newly listed (published ${p.published_at ?? "date unknown"}, before the last snapshot): possibly re-published or unhidden.`
            : "Not seen before, but the earlier catalogue read was partial: probably just outside the pages read.",
      });
    }
    for (const p of A.values()) {
      if (B.has(p.handle)) continue;
      push({
        kind: "product_disappeared",
        class: after.catalogue_complete ? "needs_confirmation" : "possible_extraction_error",
        handle: p.handle,
        title: p.title,
        before: { price: p.price_min },
        after: null,
        detail: after.catalogue_complete
          ? "No longer in the full public catalogue. Confirm on the next snapshot (it may be hidden temporarily)."
          : "Missing from the pages read; the catalogue read was partial, so it may only have moved pages.",
      });
    }
  }

  for (const b of B.values()) {
    const a = A.get(b.handle);
    if (!a) continue;
    if (a.price_min !== b.price_min && a.price_min > 0 && b.price_min > 0) {
      const err = unitError(a.price_min, b.price_min);
      const promoStart = b.price_min < a.price_min && (b.compare_at_max ?? 0) > b.price_min && (a.compare_at_max ?? 0) <= a.price_min;
      const promoEnd = b.price_min > a.price_min && a.compare_at_max != null && Math.abs(b.price_min - a.compare_at_max) <= 1;
      const cls: ChangeClass = err
        ? "possible_extraction_error"
        : promoStart || promoEnd || (storeWideSale && b.price_min < a.price_min) || (storeWideEnd && b.price_min > a.price_min)
          ? "temporary_promotion"
          : "commercial_change";
      push({
        kind: "price_change",
        class: cls,
        handle: b.handle,
        title: b.title,
        before: a.price_min,
        after: b.price_min,
        detail: err
          ? `Price ₹${a.price_min} → ₹${b.price_min} is a ×${Math.round((b.price_min / a.price_min) * 1000) / 1000} jump: probably a unit or digit error.`
          : promoStart
            ? `Marked down ₹${a.price_min} → ₹${b.price_min} with a struck-through ₹${b.compare_at_max}: a promotion.`
            : promoEnd
              ? `Back to the former compare-at price ₹${b.price_min}: a promotion ended.`
              : `Price ₹${a.price_min} → ₹${b.price_min} with no compare-at signal${cls === "temporary_promotion" ? " during a store-wide move" : ""}.`,
      });
    }
    const disc = (p: ProductState) => (p.compare_at_max && p.compare_at_max > p.price_min ? Math.round((1 - p.price_min / p.compare_at_max) * 100) : 0);
    if (disc(a) !== disc(b) && a.price_min === b.price_min)
      push({ kind: "discount_change", class: "temporary_promotion", handle: b.handle, title: b.title, before: disc(a), after: disc(b), detail: `Shown discount ${disc(a)}% → ${disc(b)}% at the same selling price (compare-at price changed).` });
    const added = b.colours.filter((c) => !a.colours.includes(c));
    const removed = a.colours.filter((c) => !b.colours.includes(c));
    if (added.length) push({ kind: "colourway_added", class: "commercial_change", handle: b.handle, title: b.title, before: a.colours, after: b.colours, detail: `New colourway(s): ${added.join(", ")}.` });
    if (removed.length) push({ kind: "colourway_removed", class: "needs_confirmation", handle: b.handle, title: b.title, before: a.colours, after: b.colours, detail: `Colourway(s) no longer offered: ${removed.join(", ")}.` });
    const wasIn = a.variants_available > 0;
    const isIn = b.variants_available > 0;
    if (wasIn !== isIn || Math.abs(a.variants_available - b.variants_available) >= Math.max(2, a.variants_total / 2))
      push({
        kind: "availability_change",
        class: "commercial_change",
        handle: b.handle,
        title: b.title,
        before: `${a.variants_available}/${a.variants_total}`,
        after: `${b.variants_available}/${b.variants_total}`,
        detail: wasIn && !isIn ? "Sold out." : !wasIn && isIn ? "Back in stock." : `Buyable variants ${a.variants_available} → ${b.variants_available}.`,
      });
    if (a.images.join("|") !== b.images.join("|")) {
      const newImgs = b.images.filter((i) => !a.images.includes(i));
      // Shopify renames files when the same image is re-uploaded; a count change or new files is a photography change.
      push({
        kind: "photography_change",
        class: newImgs.length || a.images.length !== b.images.length ? "commercial_change" : "possible_extraction_error",
        handle: b.handle,
        title: b.title,
        before: a.images.length,
        after: b.images.length,
        detail: newImgs.length ? `${newImgs.length} new image file(s); ${a.images.length} → ${b.images.length} images.` : "Same images in a different order.",
      });
    }
  }

  for (const [k, kind] of [["refund", "return_policy_change"], ["shipping", "shipping_policy_change"]] as const) {
    const pa = before.policies[k];
    const pb = after.policies[k];
    if (pa?.sha && pb?.sha && pa.sha !== pb.sha)
      push({ kind, class: "commercial_change", handle: null, title: null, before: pa.text?.slice(0, 300), after: pb.text?.slice(0, 300), detail: `The ${k} policy text changed (${pa.sha} → ${pb.sha}).` });
    else if (pa?.sha && !pb?.sha) push({ kind, class: "possible_extraction_error", handle: null, title: null, before: pa.sha, after: null, detail: `The ${k} policy could not be read this time.` });
  }

  const TA = new Map(before.tracked.map((t) => [t.handle, t]));
  for (const t of after.tracked) {
    const a = TA.get(t.handle);
    if (!a) continue;
    if (a.delivery.join("|") !== t.delivery.join("|")) {
      const located = [...a.delivery, ...t.delivery].some((l) => DATEISH.test(l));
      push({ kind: "delivery_commitment_change", class: located ? "location_or_personalised" : "commercial_change", handle: t.handle, title: null, before: a.delivery, after: t.delivery, detail: located ? "Delivery text changed, but it names dates or a PIN: it moves with the calendar and the shopper's location." : "Delivery promise text changed." });
    }
    if (a.rating && t.rating && a.rating.count != null && t.rating.count != null && (t.rating.count < a.rating.count || unitError(a.rating.count, t.rating.count)))
      push({ kind: "rating_change", class: "possible_extraction_error", handle: t.handle, title: null, before: a.rating, after: t.rating, detail: "Review count went down or jumped by a factor of 10: likely a different widget or read error." });
    else if (a.rating && t.rating && a.rating.value !== t.rating.value)
      push({ kind: "rating_change", class: "commercial_change", handle: t.handle, title: null, before: a.rating, after: t.rating, detail: `Rating ${a.rating.value} (${a.rating.count}) → ${t.rating.value} (${t.rating.count}).` });
    const newThemes = [...themesOf(t.review_lines)].filter((x) => !themesOf(a.review_lines).has(x));
    if (newThemes.length) push({ kind: "review_theme_new", class: "needs_confirmation", handle: t.handle, title: null, before: [...themesOf(a.review_lines)], after: [...themesOf(t.review_lines)], detail: `Review text now mentions ${newThemes.join(", ")}. Visible review lines only; read the reviews before treating this as a trend.` });
    const promoLine = t.promo_lines.find((l) => /\b(use code|coupon|extra \d+% off|flat \d+% off|bank offer|first order)\b/i.test(l));
    if (promoLine && !a.promo_lines.includes(promoLine)) push({ kind: "discount_change", class: /first order|bank offer|for you|member/i.test(promoLine) ? "location_or_personalised" : "temporary_promotion", handle: t.handle, title: null, before: null, after: promoLine, detail: `Offer text: "${promoLine.slice(0, 140)}".` });
  }
  if (!after.tracked.length) notes.push("No product pages were tracked: delivery, rating and review themes were not compared.");
  if (before.observed_at >= after.observed_at) notes.push("Snapshots are out of order.");
  return { schema: CHANGES_SCHEMA, host: after.host, from: before.observed_at, to: after.observed_at, changes, notes };
}

/** Count changes by class, for a monitoring summary. */
export function summariseChanges(reports: ChangeReport[]) {
  const by: Record<string, Record<string, number>> = {};
  for (const r of reports) for (const c of r.changes) ((by[c.kind] ??= {})[c.class] = (by[c.kind][c.class] ?? 0) + 1);
  return by;
}
