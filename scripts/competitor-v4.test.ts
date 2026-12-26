/**
 * Competitor intelligence V4 unit tests: wider categories, construction and
 * pack matching, store tiers, suspicious listing data, store discovery and
 * monitoring change classification. No network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractAttributes, deriveDescriptor, packSize } from "@/lib/intelligence/competitor/attributes";
import { scoreCandidate } from "@/lib/intelligence/competitor/discovery";
import { priceConsistency } from "@/lib/intelligence/competitor/normalize";
import { storeProfile, tierOf } from "@/lib/intelligence/competitor/pipeline";
import { hostsForBrand, discoverStores } from "@/lib/intelligence/competitor/store-discovery";
import { compareSnapshots, productState, sha, SNAPSHOT_SCHEMA, type StoreSnapshot } from "@/lib/intelligence/competitor/watch";
import { changeHistory, saveSnapshot } from "@/lib/intelligence/competitor/watch-store";
import type { ListingCapture } from "@/lib/intelligence/competitor/contracts";
import type { ShopifyProduct, SourceEnv } from "@/lib/intelligence/competitor/shopify-source";

const cat = (title: string, product_type?: string, tags: string[] = []) => extractAttributes({ title, product_type, tags }).category.value;

test("categories: footwear, home, kids, accessories and jewellery", () => {
  const cases: [string, string | null][] = [
    ["Tan Suede Penny Loafers", "loafers"],
    ["Chelsea Boots in Black Leather", "boots"],
    ["Embroidered Mojari Juttis", "ethnic-footwear"],
    ["Block Print Cotton Double Bedsheet with 2 Pillow Covers", "bedsheet"],
    ["Ikat Cushion Cover 16x16", "cushion-cover"],
    ["Hand Block Printed Mulmul Dohar", "quilt"],
    ["Indigo Table Runner", "table-linen"],
    ["Handwoven Cotton Dhurrie", "rug"],
    ["Reversible Leather Belt", "belt"],
    ["Slim Bifold Wallet", "wallet"],
    ["Polarised Aviator Sunglasses", "sunglasses"],
    ["Pack of 3 Ankle Socks", "socks"],
    ["Silver Oxidised Bangles", "bracelet"],
    ["Adjustable Gold Plated Ring", "ring"],
    ["Pearl Drop Anklet", "anklet"],
    ["E-Gift Card", "non-product"],
    ["Shipping Protection", "non-product"],
    ["Midi Dress with Belt", "dress"],
    ["Kurta with Dupatta", "kurta-set"],
    ["Key Rings Set", "accessory"],
  ];
  for (const [t, want] of cases) assert.equal(cat(t), want, t);
});

test("children's clothing is recognised from age sizes, not only the title", () => {
  const a = extractAttributes({ title: "Dino Print Cotton T-Shirt", options: [{ name: "Size", values: ["2-3Y", "3-4Y", "4-5Y", "5-6Y"] }] });
  assert.equal(a.audience.value, "kids");
  assert.equal(a.audience.status, "confident");
  assert.equal(extractAttributes({ title: "Organic Cotton Romper" }).audience.value, "kids");
  assert.notEqual(extractAttributes({ title: "Tee", options: [{ name: "Size", values: ["S", "M", "L"] }] }).audience.value, "kids");
});

test("pack size and per-unit price comparison", () => {
  assert.equal(packSize("Pack of 3 Ankle Socks"), 3);
  assert.equal(packSize("Cotton Boxers (2 pcs)"), 2);
  assert.equal(packSize("Plain Tee"), 1);
  const base = { category: "socks", attributes: [], use_cases: ["everyday"], positioning: "mid" as const, channels: ["own_store"], ships_in_india: true, audience: "adult-unisex", evidence_source: "listing" as const };
  const r = scoreCandidate("x", { ...base, price: 300, pack: 1 }, { ...base, price: 900, pack: 3 });
  assert.match(r.reasons.join(" "), /pack of 3.*per unit/);
  assert.equal(r.dimensions.price, 1, "₹300 a pair against ₹900 for three is the same unit price");
  assert.equal(r.role, "adjacent", "a pack is not a direct substitute for a single");
});

test("construction mismatch keeps a candidate adjacent, not direct", () => {
  const anchor = deriveDescriptor(extractAttributes({ title: "Gold Plated Pearl Stud Earrings" }), { price: 1200 }).descriptor;
  const cuff = deriveDescriptor(extractAttributes({ title: "Gold Plated Pearl Ear Cuff" }), { price: 1100 }).descriptor;
  const stud = deriveDescriptor(extractAttributes({ title: "Gold Plated Pearl Stud Earrings Mini" }), { price: 1100 }).descriptor;
  assert.ok(anchor.attributes.includes("construction:stud"));
  assert.ok(cuff.attributes.includes("construction:ear-cuff"));
  assert.equal(scoreCandidate("c", anchor, cuff).role, "adjacent");
  assert.equal(scoreCandidate("s", anchor, stud).role, "direct");
});

test("material family earns partial credit", () => {
  const base = { category: "kurta", use_cases: ["everyday"], positioning: "mid" as const, channels: ["own_store"], ships_in_india: true, audience: "adult-women", evidence_source: "listing" as const, price: 1500 };
  const linen = scoreCandidate("l", { ...base, attributes: ["fabric:cotton"] }, { ...base, attributes: ["fabric:linen"] });
  const poly = scoreCandidate("p", { ...base, attributes: ["fabric:cotton"] }, { ...base, attributes: ["fabric:polyester"] });
  assert.ok(linen.dimensions.attributes > poly.dimensions.attributes);
  assert.match(linen.reasons.join(" "), /Related material/);
});

test("brand tier: a premium seller's product is not a direct match for a value seller's", () => {
  assert.equal(tierOf("t-shirt", [499, 599, 699, 549]), "value");
  assert.equal(tierOf("t-shirt", [2999, 3499, 3999]), "premium");
  assert.equal(tierOf("t-shirt", [999]), undefined, "too few products to judge");
  const base = { category: "t-shirt", attributes: [], use_cases: ["everyday"], positioning: "mid" as const, channels: ["own_store"], ships_in_india: true, audience: "adult-men", evidence_source: "listing" as const, price: 1200 };
  const r = scoreCandidate("x", { ...base, store_tier: "value" }, { ...base, store_tier: "premium" });
  assert.notEqual(r.role, "direct");
  assert.match(r.reasons.join(" "), /Seller's range is premium/);
});

const cap = (shopify: Partial<NonNullable<ListingCapture["shopify"]>>, offers: { price: number; currency?: string }[] = []): ListingCapture =>
  ({
    schema: "threadflo.listing-capture/v1",
    url: "https://x.test/products/a",
    host: "x.test",
    captured_at: "2026-12-12T00:00:00Z",
    sections_opened: 0,
    title: "A",
    jsonld: offers.length ? [{ name: "A", brand: null, sku: null, color: null, material: null, image_count: 1, offers: offers.map((o) => ({ price: o.price, currency: o.currency ?? "INR", availability: "InStock", sku: null, name: null })), rating: null }] : [],
    shopify: { handle: "a", title: "A", vendor: "", type: null, tags: [], price: 1678, mrp: 2999, options: [], variants: [{ id: "1", title: "M", price: 1678, mrp: 2999, available: true }], images: [], created_at: null, published_at: null, ...shopify },
    text: {},
    collapsed_text: {},
  }) as unknown as ListingCapture;

test("suspicious listing data: the ₹167 case and other inconsistencies", () => {
  // Rare Rabbit Nor-3 as re-read on 12 Dec 2026: every source agrees on ₹1,678, so nothing is flagged.
  assert.deepEqual(priceConsistency(cap({}, [{ price: 1678 }])), []);
  // A dropped digit (₹167 against ₹1,678) is caught as a unit error.
  assert.equal(priceConsistency(cap({}, [{ price: 167.8 }]))[0].code, "price_unit_suspect");
  assert.equal(priceConsistency(cap({}, [{ price: 1499 }]))[0].code, "price_sources_disagree");
  assert.ok(priceConsistency(cap({}, [{ price: 1678, currency: "USD" }])).some((f) => f.code === "currency_not_inr"));
  assert.ok(priceConsistency(cap({ price: 499, mrp: 4999, variants: [{ id: "1", title: "M", price: 499, mrp: 4999, available: true }] })).some((f) => f.code === "extreme_discount"));
  assert.ok(priceConsistency(cap({ variants: [{ id: "1", title: "M", price: 1678, mrp: 2999, available: false }] })).some((f) => f.code === "sold_out"));
  assert.ok(priceConsistency(cap({ price: 99, variants: [{ id: "1", title: "Gift wrap", price: 99, mrp: null, available: true }, { id: "2", title: "M", price: 1678, mrp: null, available: true }] })).some((f) => f.code === "variant_price_spread"));
});

const mk = (title: string, price: number, extra: Partial<ShopifyProduct> = {}): ShopifyProduct => ({
  id: 1, handle: title.toLowerCase().replace(/\W+/g, "-"), title, vendor: "", product_type: "", tags: [], body_html: "", options: [],
  variants: [{ id: 1, title: "", price, compare_at_price: null, available: true }], images: [`${title}.jpg`], published_at: "2026-01-01T00:00:00Z", created_at: null, ...extra,
});

test("store profile: kids stores and per-category tiers", () => {
  const kids = Array.from({ length: 12 }, (_, i) => mk(`Printed Tee ${i}`, 599, { options: [{ name: "Size", values: ["2-3Y", "4-5Y"] }] }));
  const p = storeProfile(kids);
  assert.equal(p.audience, "kids-unisex");
  assert.equal(p.tiers["t-shirt"], "value");
  assert.ok(!storeProfile([...kids, mk("Gift Card", 1000), mk("Gift Card 2", 2000)]).categories.includes("non-product"));
});

test("store discovery: vendors of a multi-brand store become verified candidates", async () => {
  assert.deepEqual(hostsForBrand("Kids & Co."), ["kidsco.com", "kidsco.in", "kidsco.co.in", "shopkidsco.com", "wearkidsco.com"]);
  const products = (vendor: string, n: number, title: string, opts: Partial<ShopifyProduct> = {}) => Array.from({ length: n }, (_, i) => ({ ...mk(`${title} ${i}`, 799, opts), vendor }));
  const stores: Record<string, { meta: Record<string, string>; products: ShopifyProduct[] }> = {
    "multi.test": { meta: { country: "IN", currency: "INR", name: "Multi" }, products: [...products("Tiny Tots", 4, "Tee"), ...products("Little Owl", 4, "Tee"), ...products("Acme Tools", 3, "Tee")] },
    "tinytots.in": { meta: { country: "IN", currency: "INR", name: "Tiny Tots" }, products: products("Tiny Tots", 12, "Dino Tee", { options: [{ name: "Size", values: ["2-3Y"] }] }) },
    "littleowl.com": { meta: { country: "US", currency: "USD", name: "Little Owl" }, products: products("Little Owl", 12, "Tee") },
    "acmetools.com": { meta: { country: "IN", currency: "INR", name: "Acme Hardware Pvt" }, products: products("x", 12, "Drill") },
  };
  const env: SourceEnv = {
    fetchJSON: async (url) => {
      const u = new URL(url);
      const s = stores[u.host];
      if (!s) throw new Error(`404 ${url}`);
      if (u.pathname === "/meta.json") return s.meta;
      const page = Number(u.searchParams.get("page") ?? 1);
      return { products: page === 1 ? s.products.map((p) => ({ ...p, variants: p.variants.map((v) => ({ ...v, price: String(v.price) })) })) : [] };
    },
    fetchText: async () => "",
    parseHTML: () => { throw new Error("unused"); },
  };
  const r = await discoverStores(env, { schema: "threadflo.competitor-registry/v1", updated_at: "", stores: [] }, { multiBrandHosts: ["multi.test"], checkedAt: "2026-12-13" });
  assert.equal(r.vendors_seen, 3);
  assert.deepEqual(r.added.map((s) => s.host), ["tinytots.in"]);
  assert.equal(r.added[0].audience, "kids-unisex");
  assert.match(r.added[0].found_via ?? "", /vendor on multi.test/);
  assert.ok(r.excluded.some((e) => e.host === "littleowl.com" && /US\/USD/.test(e.reason)));
  assert.ok(r.excluded.some((e) => e.host === "acmetools.com" && /different business/.test(e.reason)));
});

const snap = (at: string, products: ShopifyProduct[], o: Partial<StoreSnapshot> = {}): StoreSnapshot => ({
  schema: SNAPSHOT_SCHEMA, host: "peer.test", observed_at: at, catalogue_complete: true, products: products.map(productState),
  policies: { refund: { url: "u", text: "7 day returns", sha: sha("7 day returns") }, shipping: { url: "u", text: "Ships in 2 days", sha: sha("Ships in 2 days") } },
  tracked: [], sources: ["https://peer.test/products.json?limit=250"], failures: [], content_sha: "x", ...o,
});
const v = (price: number, compare: number | null = null, available = true) => ({ id: 1, title: "M", price, compare_at_price: compare, available });

test("monitoring classifies real changes, promotions, errors and location effects", () => {
  const filler = Array.from({ length: 8 }, (_, i) => mk(`Basic Tee ${i}`, 999));
  const before = snap("2026-12-01T00:00:00Z", [
    ...filler,
    mk("Cap A", 999, { variants: [v(999)] }),
    mk("Cap B", 1299, { variants: [v(1299)] }),
    mk("Cap C", 899, { variants: [v(899)] }),
    mk("Cap D", 1499, { variants: [v(1499)], options: [{ name: "Colour", values: ["Black"] }] }),
    mk("Cap Gone", 799),
  ], { tracked: [{ handle: "cap-a", delivery: ["Delivery by 4 Dec to 560001"], rating: { value: 4.4, count: 120 }, review_lines: ["Great cap"], returns: [], promo_lines: [] }] });
  const after = snap("2026-12-08T00:00:00Z", [
    ...filler,
    mk("Cap A", 799, { variants: [v(799, 999)] }), // markdown with a struck price: promotion
    mk("Cap B", 1499, { variants: [v(1499)] }), // plain increase: commercial
    mk("Cap C", 89.9, { variants: [v(89.9)] }), // ×0.1: extraction error
    mk("Cap D", 1499, { variants: [v(1499, null, false)], options: [{ name: "Colour", values: ["Black", "Olive"] }], images: ["Cap D.jpg", "Cap D-2.jpg"] }),
    mk("Cap New", 1099, { published_at: "2026-12-05T00:00:00Z" }),
  ], {
    policies: { refund: { url: "u", text: "No returns on caps", sha: sha("No returns on caps") }, shipping: { url: "u", text: "Ships in 2 days", sha: sha("Ships in 2 days") } },
    tracked: [{ handle: "cap-a", delivery: ["Delivery by 11 Dec to 560001"], rating: { value: 4.4, count: 12 }, review_lines: ["Great cap", "Size runs small"], returns: [], promo_lines: ["Use code FIRST10 on your first order"] }],
  });
  const r = compareSnapshots(before, after);
  const find = (kind: string, handle: string | null) => r.changes.find((c) => c.kind === kind && c.handle === handle);
  assert.equal(find("price_change", "cap-a")?.class, "temporary_promotion");
  assert.equal(find("price_change", "cap-b")?.class, "commercial_change");
  assert.equal(find("price_change", "cap-c")?.class, "possible_extraction_error");
  assert.equal(find("availability_change", "cap-d")?.detail, "Sold out.");
  assert.equal(find("colourway_added", "cap-d")?.class, "commercial_change");
  assert.equal(find("photography_change", "cap-d")?.class, "commercial_change");
  assert.equal(find("new_product", "cap-new")?.class, "commercial_change");
  assert.equal(find("product_disappeared", "cap-gone")?.class, "needs_confirmation");
  assert.equal(find("return_policy_change", null)?.class, "commercial_change");
  assert.equal(find("delivery_commitment_change", "cap-a")?.class, "location_or_personalised");
  assert.equal(find("rating_change", "cap-a")?.class, "possible_extraction_error");
  assert.ok(find("review_theme_new", "cap-a"));
  assert.equal(find("discount_change", "cap-a")?.class, "location_or_personalised", "a first-order code is personal, not a price change");
  for (const c of r.changes) assert.ok(c.evidence.before_at && c.evidence.after_at && c.evidence.sources.length, "every change carries its evidence");

  // A partial catalogue read never reports disappearances as real.
  const partial = compareSnapshots(before, { ...after, catalogue_complete: false });
  assert.equal(partial.changes.find((c) => c.kind === "product_disappeared")?.class, "possible_extraction_error");
});

test("monitoring: store-wide sale, confirmation on the next snapshot, and stored history", () => {
  const base = Array.from({ length: 10 }, (_, i) => mk(`Tee ${i}`, 1000));
  const sale = Array.from({ length: 10 }, (_, i) => mk(`Tee ${i}`, 700));
  const s1 = snap("2026-12-01T00:00:00Z", base);
  const s2 = snap("2026-12-02T00:00:00Z", sale);
  const s3 = snap("2026-12-03T00:00:00Z", sale.map((p, i) => (i === 0 ? { ...p, variants: [v(650)] } : p)));
  const r1 = compareSnapshots(s1, s2);
  assert.ok(r1.notes.some((n) => /store-wide sale/.test(n)));
  assert.ok(r1.changes.filter((c) => c.kind === "price_change").every((c) => c.class === "temporary_promotion"));
  const dir = mkdtempSync(path.join(tmpdir(), "watch-"));
  try {
    for (const s of [s1, s2, s3]) saveSnapshot(dir, s);
    assert.throws(() => saveSnapshot(dir, s1), /already stored/, "observations are never overwritten");
    const h = changeHistory(dir, "peer.test");
    assert.equal(h.length, 2);
    const again = h[1].changes.find((c) => c.kind === "price_change" && c.handle === "tee-0");
    assert.equal(again?.confirmed, true, "a second change on the same product is marked as seen before");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluation scoring: precision, pooled recall, false positives and agreement", async () => {
  const { scoreRun, agreement, blindSheet, EVAL_SCHEMA } = await import("@/lib/intelligence/competitor/evaluate");
  const item = (id: string, pipeline: "selected" | "rejected" | "pool") => ({ id, store: id, title: id, price: 1, url: id, pipeline, score: 0.9, role: "direct" });
  const run = {
    schema: EVAL_SCHEMA, pipeline_version: "t", started_at: "t", split: "evaluation" as const,
    records: [{
      anchor: { id: "a", store: "s", title: "A", price: 1, url: "", category: "cap", audience: "adult-unisex", attributes: [], escalated: [] },
      items: [item("s1", "selected"), item("s2", "selected"), item("s3", "selected"), item("r1", "rejected"), item("p1", "pool")],
      extraction: [], review_items: 0, metrics: { seconds: 1, requests: 1, stores_read: 1, products_scored: 1, competitors: 3 },
    }],
  };
  const labels = [
    { anchor: "a", id: "s1", label: "yes" as const }, { anchor: "a", id: "s2", label: "borderline" as const }, { anchor: "a", id: "s3", label: "no" as const },
    { anchor: "a", id: "r1", label: "no" as const }, { anchor: "a", id: "p1", label: "yes" as const },
  ];
  const m = scoreRun(run, labels);
  assert.equal(m.precision_strict, 33.3);
  assert.equal(m.precision_lenient, 66.7);
  assert.equal(m.pooled_recall, 50, "one of two acceptable products was selected");
  assert.equal(m.rejection_accuracy, 100);
  assert.deepEqual(m.false_positives.map((f) => f.id), ["s3"]);
  const sheet = blindSheet(run);
  assert.equal(sheet[0].candidates.length, 5);
  assert.ok(sheet[0].candidates.every((c) => !("pipeline" in c) && !("score" in c)), "the evaluator never sees the pipeline's verdict");
  assert.equal(agreement(labels, labels).kappa, 1);
  assert.equal(agreement(labels, labels.map((l) => ({ ...l, label: "yes" as const }))).observed, 40);
});

test("JSON-LD offers are read from a ProductGroup's variants as well as from a Product", async () => {
  const { offersOf } = await import("../lib/intelligence/competitor/shopify-source");
  const offer = (price: string) => ({ "@type": "Offer", price, priceCurrency: "INR", availability: "https://schema.org/InStock" });
  assert.deepEqual(offersOf({ "@type": "Product", offers: offer("999.00") }).map((o) => o.price), ["999.00"]);
  assert.deepEqual(offersOf({ "@type": "Product", offers: { "@type": "AggregateOffer", lowPrice: "899", offers: [offer("899"), offer("999")] } }).map((o) => o.price), ["899", "999"]);
  // The shape current Shopify themes emit (seen on all 163 pages of the 20 Dec live run).
  const group = { "@type": "ProductGroup", name: "Tee", hasVariant: [{ "@type": "Product", sku: "S", offers: offer("4700.00") }, { "@type": "Product", sku: "M", offers: [offer("4700.00")] }] };
  assert.deepEqual(offersOf(group).map((o) => o.price), ["4700.00", "4700.00"]);
  assert.deepEqual(offersOf({ "@type": "ProductGroup" }), []);
});
