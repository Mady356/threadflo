/**
 * Automatic competitor pipeline (V3).
 *
 * Starts from one merchant product (or a storefront, via `listAnchors`) and
 * produces a full competitor study without an analyst choosing competitors:
 *
 *   1. capture the anchor product page and derive its attributes;
 *   2. read the public catalogue of every registry store in the same category;
 *   3. derive attributes for every catalogue product and score it against the
 *      anchor, rejecting misleading matches (category, audience, price tier);
 *   4. capture the best few candidates in full (one per seller) and re-score
 *      them on what their product page actually shows;
 *   5. build a study spec, run the V2 study, export the External Intelligence
 *      run file, and draft one evidence-backed hypothesis.
 *
 * Everything an analyst would need to correct is listed in `review`: uncertain
 * anchor attributes, stores that failed, and the reason each match was
 * rejected. The pipeline never buys data or signs in: it reads only public
 * storefront endpoints through the supplied `SourceEnv`.
 */
import type { RunFile } from "@/lib/intelligence/external-research/contracts";
import { extractAttributes, deriveDescriptor, packSize, PRICE_BANDS, type AttributeInput, type AttributeSet } from "./attributes";
import type { ComparisonTheme, ListingCapture, ProductDescriptor, StudyCandidate, StudyHypothesis, StudySpec } from "./contracts";
import { STUDY_SCHEMA } from "./contracts";
import { scoreCandidate } from "./discovery";
import { diffObservations, type ListingDiff } from "./diff";
import { studyToRunFile } from "./export-run";
import { normalizeCapture } from "./normalize";
import { captureProduct, catalogue, minPrice, productURL, storeMeta, type ShopifyProduct, type SourceEnv } from "./shopify-source";
import { runStudy, type StudyResult } from "./study";

export const PIPELINE_VERSION = "competitor-pipeline/v4.0";

export type StoreEntry = {
  host: string;
  label: string;
  /** Attribute categories this store sells (same vocabulary as `extractAttributes`). */
  categories: string[];
  /** Who the store sells to, from its catalogue (see `storeProfile`); used when a product does not say. */
  audience?: string;
  /** Where the store's range sits per category (V4), from its median price against the category bands. */
  tiers?: Record<string, "value" | "mid" | "premium">;
  /** How the store was found (V4): the seed list, or another store's catalogue vendors. */
  found_via?: string;
  /** Last check that the store sells to India in INR (from /meta.json). */
  verified?: { country: string | null; currency: string | null; checked_at: string };
};
export type StoreRegistry = { schema: "threadflo.competitor-registry/v1"; updated_at: string; stores: StoreEntry[] };

export type Capture = ListingCapture & { image_colours?: string[]; description?: string };

export type PipelineOptions = {
  anchor: { host: string; handle: string; label?: string };
  registry: StoreRegistry;
  env: SourceEnv;
  /** Competitors to keep in the study (distinct sellers). */
  maxCompetitors?: number;
  /** Candidates captured in full (one per seller), including ones later rejected. */
  deepCaptures?: number;
  /** Catalogue pages per store (250 products a page). */
  cataloguePages?: number;
  decision?: string;
  /** Re-use earlier anchor/catalogue data (monitoring, tests). */
  catalogues?: Map<string, ShopifyProduct[]>;
};

export type PoolEntry = { host: string; label: string; handle: string; title: string; price: number; descriptor: ProductDescriptor; score: number; qualifies: boolean; reasons: string[]; misleading: string[] };

export type PipelineResult = {
  version: string;
  started_at: string;
  anchor: { host: string; handle: string; attributes: AttributeSet; descriptor: ProductDescriptor; review: string[] };
  stores: { host: string; label: string; status: "ok" | "failed" | "skipped"; products: number; same_category: number; note?: string }[];
  pool: PoolEntry[];
  captures: Record<string, Capture>;
  spec: StudySpec;
  study: StudyResult;
  run: RunFile;
  hypothesis: StudyHypothesis | null;
  review: string[];
  metrics: { seconds: number; requests: number; stores_read: number; products_scored: number; deep_captures: number; competitors: number; rejected: number; cost_inr: 0 };
};

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&amp;/g, " ").replace(/\s+/g, " ").trim();

/** Attribute input from catalogue JSON (no page read yet). */
export function attributesFromProduct(p: ShopifyProduct): AttributeInput {
  return { title: p.title, description: text(p.body_html).slice(0, 1500), tags: p.tags, product_type: p.product_type, options: p.options };
}

/** Attribute input from a full capture (adds structured data and image colour). */
export function attributesFromCapture(c: Capture): AttributeInput {
  return {
    title: c.shopify?.title ?? c.title,
    description: c.description ?? null,
    tags: c.shopify?.tags ?? [],
    product_type: c.shopify?.type ?? null,
    options: c.shopify?.options ?? [],
    jsonld: c.jsonld.map((j) => ({ color: j.color, material: j.material })),
    image_colours: c.image_colours,
  };
}

/** Quality flags that make a listing's numbers unsafe to compare without a person (V4). */
export const SUSPICIOUS = new Set(["price_sources_disagree", "price_unit_suspect", "extreme_discount", "currency_not_inr", "variant_price_spread", "title_template_placeholder", "compare_at_below_price"]);

/** Store tier for a category from the median price of its products there (needs at least 3). */
export function tierOf(category: string, prices: number[]): "value" | "mid" | "premium" | undefined {
  const band = PRICE_BANDS[category];
  const xs = prices.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!band || xs.length < 3) return undefined;
  const med = xs[Math.floor(xs.length / 2)];
  return med < band[0] ? "value" : med > band[1] ? "premium" : "mid";
}

const priceOf = (c: Capture) => c.shopify?.price ?? c.jsonld[0]?.offers.find((o) => o.price)?.price ?? 0;
const bareHost = (host: string) => host.replace(/^www\./, "");
const idOf = (host: string, handle: string) => `${bareHost(host)}/products/${handle}`;
const available = (p: ShopifyProduct) => p.variants.some((v) => v.available !== false);

export async function runPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const t0 = Date.now();
  const started_at = opts.env.now?.() ?? new Date().toISOString();
  let requests = 0;
  const env: SourceEnv = { ...opts.env, onRequest: (u) => (requests++, opts.env.onRequest?.(u)) };
  const maxCompetitors = opts.maxCompetitors ?? 4;
  const deep = opts.deepCaptures ?? 7;
  const review: string[] = [];
  const captures: Record<string, Capture> = {};
  const log: StudySpec["collection_log"] = [];

  // 1. Anchor.
  const { host, handle } = opts.anchor;
  const a0 = Date.now();
  const anchorCap = (await captureProduct(env, host, handle)) as Capture;
  const anchorId = idOf(host, handle);
  captures[anchorId] = anchorCap;
  log.push({ listing_id: anchorId, provider: "shopify-public", status: "ok", seconds: (Date.now() - a0) / 1000 });
  const attributes = extractAttributes(attributesFromCapture(anchorCap));
  const anchorEntry = opts.registry.stores.find((s) => bareHost(s.host) === bareHost(host));
  const { descriptor, review: anchorReview } = deriveDescriptor(attributes, { price: priceOf(anchorCap), default_audience: anchorEntry?.audience });
  descriptor.pack = packSize(anchorCap.shopify?.title ?? anchorCap.title);
  if (anchorEntry?.tiers?.[descriptor.category]) descriptor.store_tier = anchorEntry.tiers[descriptor.category];
  const anchorFlags = normalizeCapture(anchorCap, { provider: "shopify-public", category: descriptor.category }).flags;
  for (const f of anchorFlags.filter((f) => SUSPICIOUS.has(f.code))) review.push(`Anchor data to check: ${f.detail}`);
  review.push(...anchorReview.map((r) => `Anchor attribute to confirm: ${r}`));
  const category = descriptor.category;

  // 2–3. Catalogue discovery across registry stores in the category.
  const stores: PipelineResult["stores"] = [];
  const pool: PoolEntry[] = [];
  const productsByKey = new Map<string, { store: StoreEntry; product: ShopifyProduct }>();
  for (const store of opts.registry.stores) {
    if (bareHost(store.host) === bareHost(host)) continue; // the anchor's own store, however the registry spells it
    if (!store.categories.includes(category)) {
      stores.push({ host: store.host, label: store.label, status: "skipped", products: 0, same_category: 0, note: `Not registered for ${category}.` });
      continue;
    }
    let products: ShopifyProduct[];
    try {
      products = opts.catalogues?.get(store.host) ?? (await catalogue(env, store.host, opts.cataloguePages ?? 1));
    } catch (e) {
      stores.push({ host: store.host, label: store.label, status: "failed", products: 0, same_category: 0, note: String((e as Error)?.message ?? e).slice(0, 200) });
      review.push(`Store ${store.label} could not be read; its products were not considered.`);
      continue;
    }
    let same = 0;
    const scored: PoolEntry[] = [];
    const storeTier = store.tiers?.[category] ?? tierOf(category, products.filter((p) => deriveDescriptor(extractAttributes(attributesFromProduct(p)), { price: minPrice(p) }).descriptor.category === category).map(minPrice));
    for (const p of products) {
      const price = minPrice(p);
      if (!Number.isFinite(price) || !available(p)) continue;
      const d = deriveDescriptor(extractAttributes(attributesFromProduct(p)), { price, default_audience: store.audience }).descriptor;
      if (d.category !== category) continue;
      d.pack = packSize(p.title);
      if (storeTier) d.store_tier = storeTier;
      same++;
      const r = scoreCandidate(idOf(store.host, p.handle), descriptor, d);
      scored.push({ host: store.host, label: store.label, handle: p.handle, title: p.title, price, descriptor: d, score: r.score, qualifies: r.qualifies, reasons: r.reasons, misleading: r.misleading });
      productsByKey.set(idOf(store.host, p.handle), { store, product: p });
    }
    scored.sort((x, y) => Number(y.qualifies) - Number(x.qualifies) || y.score - x.score);
    pool.push(...scored.slice(0, 3));
    // Keep the most convincing look-alike that was rejected, so the reviewer sees what was thrown away.
    const lookalike = scored.find((s) => !s.qualifies && s.misleading.some((m) => !/below/.test(m)));
    if (lookalike && !pool.includes(lookalike)) pool.push(lookalike);
    stores.push({ host: store.host, label: store.label, status: "ok", products: products.length, same_category: same });
  }

  // 4. Deep capture: best qualifying candidate per seller, by score.
  const bestPerStore = new Map<string, PoolEntry>();
  for (const p of [...pool].sort((x, y) => Number(y.qualifies) - Number(x.qualifies) || y.score - x.score)) if (p.qualifies && !bestPerStore.has(p.host)) bestPerStore.set(p.host, p);
  const shortlist = [...bestPerStore.values()].sort((x, y) => y.score - x.score).slice(0, deep);
  const candidates: StudyCandidate[] = [];
  for (const s of shortlist) {
    const id = idOf(s.host, s.handle);
    const c0 = Date.now();
    try {
      const cap = (await captureProduct(env, s.host, s.handle)) as Capture;
      captures[id] = cap;
      const store = opts.registry.stores.find((x) => x.host === s.host);
      const d = deriveDescriptor(extractAttributes(attributesFromCapture(cap)), { price: priceOf(cap), default_audience: store?.audience }).descriptor;
      d.pack = packSize(cap.shopify?.title ?? cap.title);
      if (s.descriptor.store_tier) d.store_tier = s.descriptor.store_tier;
      const flags = normalizeCapture(cap, { provider: "shopify-public", category }).flags.filter((f) => SUSPICIOUS.has(f.code));
      for (const f of flags) review.push(`${s.label} data to check: ${f.detail}`);
      candidates.push({ listing_id: id, label: s.label, capture: id, descriptor: d, why: `Catalogue match (score ${s.score}); re-scored on the product page.${flags.length ? ` Data flags: ${flags.map((f) => f.code).join(", ")}.` : ""}` });
      log.push({ listing_id: id, provider: "shopify-public", status: "ok", seconds: (Date.now() - c0) / 1000 });
    } catch (e) {
      candidates.push({ listing_id: id, label: s.label, capture: null, capture_failure: String((e as Error)?.message ?? e).slice(0, 200), descriptor: s.descriptor, why: "Catalogue match; the product page could not be read." });
      log.push({ listing_id: id, provider: "shopify-public", status: "failed", seconds: (Date.now() - c0) / 1000 });
    }
  }
  // Keep the best `maxCompetitors` that still qualify on the page. Those that fail on the page stay as rejected
  // study candidates (exported as false positives); qualifiers beyond the cap are left out.
  const rescored = candidates.map((c) => ({ c, r: scoreCandidate(c.listing_id, descriptor, c.descriptor) }));
  const keep = new Set(rescored.filter((x) => x.r.qualifies && x.c.capture).sort((x, y) => y.r.score - x.r.score).slice(0, maxCompetitors).map((x) => x.c.listing_id));
  const selected = candidates.filter((c) => keep.has(c.listing_id) || !rescored.find((x) => x.c === c)!.r.qualifies);

  const rejected_matches = pool
    .filter((p) => !p.qualifies)
    .sort((x, y) => y.score - x.score)
    .slice(0, 8)
    .map((p) => ({ label: `${p.label}: ${p.title} (₹${p.price})`, url: productURL(p.host, p.handle), reason: p.misleading.join(" ") || "Below similarity threshold." }));

  // 5. Study, run file and hypothesis.
  const anchorTitle = anchorCap.shopify?.title ?? anchorCap.title;
  const spec: StudySpec = {
    schema: STUDY_SCHEMA,
    id: `auto-${host.replace(/^www\./, "").replace(/\W+/g, "-")}-${handle}`.slice(0, 120),
    category,
    merchant: { label: opts.anchor.label ?? anchorEntry?.label ?? host, real_business: true, note: `Automatic study by ${PIPELINE_VERSION}; competitors chosen from ${stores.filter((s) => s.status === "ok").length} store catalogues.` },
    decision: opts.decision ?? `What should the "${anchorTitle}" page change so a shopper comparing ${category}s around ₹${descriptor.price} chooses it?`,
    reference_pin: null,
    collected_by: PIPELINE_VERSION,
    anchor: { listing_id: anchorId, label: opts.anchor.label ?? anchorEntry?.label ?? host, capture: anchorId, descriptor, why: "Merchant product under study." },
    candidates: selected,
    rejected_matches,
    analyst_checks: [],
    collection_log: log,
  };
  const study = runStudy(spec, (key) => captures[key]);
  const hypothesis = generateHypothesis(study);
  if (hypothesis) spec.hypothesis = hypothesis;
  const run = studyToRunFile(study, { collected_at: started_at, researcher: PIPELINE_VERSION });

  if (study.competitors.length < 2) review.push(`Only ${study.competitors.length} competitor(s) qualified: comparisons need at least two. Add stores to the ${category} registry or review the rejected matches.`);
  for (const n of study.coverage.needs_person) review.push(`${n.listing_id}: ${n.field} is ${n.status}${n.note ? ` (${n.note})` : ""}.`);
  review.push("Delivery promise at a PIN, photo quality and review samples need the interactive analyst checks (not automatic).");

  return {
    version: PIPELINE_VERSION,
    started_at,
    anchor: { host, handle, attributes, descriptor, review: anchorReview },
    stores,
    pool,
    captures,
    spec,
    study,
    run,
    hypothesis,
    review,
    metrics: {
      seconds: Math.round((Date.now() - t0) / 100) / 10,
      requests,
      stores_read: stores.filter((s) => s.status === "ok").length,
      products_scored: productsByKey.size,
      deep_captures: shortlist.length,
      competitors: study.competitors.length,
      rejected: study.rejected.length + rejected_matches.length,
      cost_inr: 0,
    },
  };
}

/** Templates for a low-risk, reversible test per theme. */
const TESTS: Partial<Record<ComparisonTheme, { test: string; measure: string }>> = {
  sizing: { test: "Add a measured size chart (cm) and the model's size near the size selector for two weeks.", measure: "size-related returns and product-page add-to-cart rate" },
  returns: { test: "State the return and exchange window next to the price for two weeks.", measure: "add-to-cart rate and pre-purchase questions about returns" },
  delivery: { test: "Show the dispatch time and COD availability near the buy button for two weeks.", measure: "add-to-cart and checkout-start rate" },
  material: { test: "Add the fabric, weight or care line to the first screen of the description for two weeks.", measure: "add-to-cart rate and fabric questions" },
  photos: { test: "Add a worn photo and a close-up of the fabric for two weeks.", measure: "add-to-cart rate and image interactions" },
  rating: { test: "Show existing ratings and a review count on the page for two weeks.", measure: "add-to-cart rate" },
  availability: { test: "Show per-size stock on the page for two weeks.", measure: "size-selector drop-off and add-to-cart rate" },
  price: { test: "Name what justifies the price in the first line of the description for two weeks (do not change the price).", measure: "add-to-cart rate and bounce from the product page" },
};

/**
 * Draft one hypothesis from the study's opportunities: competitive gaps first,
 * then price position. Counter-evidence is generated, not optional.
 */
export function generateHypothesis(study: StudyResult): StudyHypothesis | null {
  const gaps = study.opportunities.filter((o) => o.kind === "peer_gap");
  const price = study.opportunities.find((o) => o.kind === "price_premium" || o.kind === "price_discount");
  const pick = gaps.sort((a, b) => b.basis.length - a.basis.length)[0] ?? price;
  if (!pick) return null;
  const t = TESTS[pick.theme] ?? TESTS.price!;
  const pos = study.themes.find((x) => x.theme === pick.theme);
  const counter: string[] = [
    "Competitive observation only: no buyer has been shown to ask for this, and competitors may be wrong.",
    `Based on ${study.competitors.length} competitor page(s) from public catalogues; a larger set may disagree.`,
  ];
  if (pos && pos.peers_known > pos.peers_answering) counter.push(`${pos.peers_known - pos.peers_answering} of ${pos.peers_known} competitors also leave ${pick.theme} unanswered.`);
  if (study.anchor.answers[pick.theme].answer === "partial") counter.push(`The anchor already partly answers ${pick.theme}: ${study.anchor.answers[pick.theme].summary}`);
  return {
    theme: pick.theme,
    statement: `${pick.statement} Answering ${pick.theme} on the page may lift conversion for shoppers comparing these products.`,
    basis: pick.basis,
    counter_evidence: counter,
    test: t.test,
    measure: t.measure,
    comparison: "the same product page in the two weeks before the change (same season, no price change)",
  };
}

/**
 * What a store sells and to whom, from its public catalogue: the categories it
 * stocks (at least `minPerCategory` products) and a default audience. Stores
 * usually label only their minority audience ("... For Men" on a women's
 * jewellery store), so a gender becomes the default only when at least half of
 * the whole catalogue names it and almost none names the other.
 */
export function storeProfile(products: ShopifyProduct[], minPerCategory = 2): { categories: string[]; audience: string | undefined; products: number; tiers: Record<string, "value" | "mid" | "premium"> } {
  const cats = new Map<string, number>();
  const prices = new Map<string, number[]>();
  const aud = { men: 0, women: 0, kids: 0, unisex: 0 };
  for (const p of products) {
    const a = extractAttributes(attributesFromProduct(p));
    if (a.category.value) cats.set(a.category.value, (cats.get(a.category.value) ?? 0) + 1);
    if (a.category.value) prices.set(a.category.value, [...(prices.get(a.category.value) ?? []), minPrice(p)]);
    if (a.audience.value && a.audience.value in aud) aud[a.audience.value as keyof typeof aud]++;
  }
  const n = products.length;
  const dominant = (g: number, other: number) => n >= 10 && g / n >= 0.5 && other / n <= 0.05;
  // A children's store: most products are sized by age or say kids; adult women/men lines are rare.
  const kidsStore = n >= 10 && aud.kids / n >= 0.5;
  const audience = kidsStore ? "kids-unisex" : dominant(aud.women, aud.men) ? "adult-women" : dominant(aud.men, aud.women) ? "adult-men" : undefined;
  const categories = [...cats].filter(([c, k]) => k >= minPerCategory && c !== "non-product").map(([c]) => c).sort();
  const tiers: Record<string, "value" | "mid" | "premium"> = {};
  for (const c of categories) {
    const t = tierOf(c, prices.get(c) ?? []);
    if (t) tiers[c] = t;
  }
  return { categories, audience, products: n, tiers };
}

/** Build a registry from store hosts: checks /meta.json (India, INR) and profiles the first catalogue page. */
export async function buildRegistry(env: SourceEnv, stores: { host: string; label: string; found_via?: string }[], checkedAt: string, pages = 1): Promise<{ registry: StoreRegistry; excluded: { host: string; reason: string }[] }> {
  const out: StoreEntry[] = [];
  const excluded: { host: string; reason: string }[] = [];
  for (const s of stores) {
    try {
      const m = await storeMeta(env, s.host);
      if (m.country !== "IN" || m.currency !== "INR") {
        excluded.push({ host: s.host, reason: `Store reports ${m.country ?? "?"}/${m.currency ?? "?"}, not India/INR.` });
        continue;
      }
      const prof = storeProfile(await catalogue(env, s.host, pages));
      if (!prof.categories.length) {
        excluded.push({ host: s.host, reason: `No recognised product category in ${prof.products} catalogue products.` });
        continue;
      }
      out.push({ host: s.host, label: s.label, categories: prof.categories, ...(prof.audience ? { audience: prof.audience } : {}), tiers: prof.tiers, ...(s.found_via ? { found_via: s.found_via } : {}), verified: { country: m.country, currency: m.currency, checked_at: checkedAt } });
    } catch (e) {
      excluded.push({ host: s.host, reason: `Not readable as a public Shopify store (${String((e as Error)?.message ?? e).slice(0, 80)}).` });
    }
  }
  return { registry: { schema: "threadflo.competitor-registry/v1", updated_at: checkedAt.slice(0, 10), stores: out }, excluded };
}

/** Storefront start: candidate anchor products grouped by derived category. */
export async function listAnchors(env: SourceEnv, host: string, opts: { pages?: number; perCategory?: number; exclude?: string[] } = {}) {
  const products = await catalogue(env, host, opts.pages ?? 1);
  const byCat = new Map<string, { handle: string; title: string; price: number; review: string[] }[]>();
  for (const p of products) {
    if (!available(p) || opts.exclude?.includes(idOf(host, p.handle))) continue;
    const price = minPrice(p);
    if (!Number.isFinite(price)) continue;
    const d = deriveDescriptor(extractAttributes(attributesFromProduct(p)), { price });
    if (d.descriptor.category === "unknown") continue;
    const list = byCat.get(d.descriptor.category) ?? [];
    if (list.length < (opts.perCategory ?? 3)) list.push({ handle: p.handle, title: p.title, price, review: d.review });
    byCat.set(d.descriptor.category, list);
  }
  return Object.fromEntries(byCat);
}

/** Monitoring: re-capture every listing of an earlier run and diff what changed. */
export async function monitor(previous: Pick<PipelineResult, "captures" | "spec">, env: SourceEnv): Promise<{ checked_at: string; diffs: ListingDiff[]; failures: string[] }> {
  const diffs: ListingDiff[] = [];
  const failures: string[] = [];
  const ids = [previous.spec.anchor.listing_id, ...previous.spec.candidates.filter((c) => c.capture).map((c) => c.listing_id)];
  for (const id of ids) {
    const before = previous.captures[id];
    if (!before) continue;
    const [h, , handle] = id.split("/");
    try {
      const after = await captureProduct(env, h, handle);
      const o = (c: ListingCapture) => normalizeCapture(c, { provider: "shopify-public", category: previous.spec.category });
      diffs.push(diffObservations(o(before), o(after)));
    } catch (e) {
      failures.push(`${id}: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
    }
  }
  return { checked_at: env.now?.() ?? new Date().toISOString(), diffs, failures };
}
