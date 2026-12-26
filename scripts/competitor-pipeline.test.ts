/**
 * Competitor pipeline (V3) tests.
 *
 * The pipeline runs in a browser page against public Shopify endpoints, so
 * the test does the same: it builds the browser bundle, opens a Chromium page
 * and serves synthetic stores through Playwright routes (no network). Stores:
 *   anchor.test   the merchant's oversized cotton tee (no size chart, no returns line)
 *   peer-a.test   a close adult tee with a cm size chart and 7-day returns
 *   peer-b.test   a close adult tee with a size chart and returns
 *   peer-c.test   kids tees only (misleading: wrong audience)
 *   peer-d.test   hoodies only (no product in the category)
 *   peer-e.test   catalogue fails (500)
 *   peer-f.test   a ₹9,999 designer tee (misleading: different price tier)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Route } from "playwright";
import { nameColour, dominantColour } from "@/lib/intelligence/competitor/colour";
import { extractAttributes } from "@/lib/intelligence/competitor/attributes";
import { parseRunFile } from "@/lib/intelligence/external-research/import";
import { analyse } from "@/lib/intelligence/external-research/rules";

const root = path.resolve(__dirname, "..");
const bundle = path.join(root, "scripts/.competitor-pipeline.bundle.js");

type P = { handle: string; title: string; price: number; tags?: string[]; type?: string; body: string; page: string[]; hidden?: string[] };
const tee = (o: Partial<P> & { handle: string; title: string; price: number }): P => ({ tags: [], type: "T-Shirt", body: "", page: [], ...o });

const STORES: Record<string, { name: string; products: P[]; fail?: boolean }> = {
  "anchor.test": {
    name: "Anchor",
    products: [tee({ handle: "oversized-black-tee", title: "Oversized Black Cotton T-Shirt", price: 999, tags: ["Fabric_Cotton", "Colour_Black", "Men"], body: "<p>Heavyweight 100% cotton oversized tee.</p>", page: ["₹999", "Free shipping above ₹499"] })],
  },
  "peer-a.test": {
    name: "Peer A",
    products: [
      tee({ handle: "black-oversized-tee", title: "Black Oversized Tee", price: 899, tags: ["Fabric_Cotton", "Colour_Black", "Fit_Oversized", "Men"], body: "<p>240 GSM cotton.</p>", page: ["₹899", "Size chart: S chest 104 cm, M chest 110 cm, L chest 116 cm", "Easy 7 day returns and exchange", "Delivered in 3-5 days"] }),
      tee({ handle: "white-oversized-tee", title: "White Oversized Tee", price: 899, tags: ["Fabric_Cotton", "Colour_White", "Men"], body: "<p>Cotton.</p>", page: ["₹899"] }),
    ],
  },
  "peer-b.test": {
    name: "Peer B",
    products: [tee({ handle: "noir-tee", title: "Noir Oversized Cotton T-Shirt", price: 1099, tags: ["Fabric_Cotton", "Colour_Black", "Men"], body: "<p>Cotton jersey.</p>", page: ["₹1,099", "Chest 42 in, length 29 in for size M", "Returns accepted within 15 days"] })],
  },
  "peer-c.test": {
    name: "Peer C",
    products: [tee({ handle: "kids-black-tee", title: "Kids Black Cotton T-Shirt", price: 799, tags: ["Kids", "Fabric_Cotton", "Colour_Black"], body: "<p>For boys and girls.</p>", page: ["₹799"] })],
  },
  "peer-d.test": { name: "Peer D", products: [tee({ handle: "black-hoodie", title: "Black Cotton Hoodie", price: 1999, type: "Hoodie", tags: ["Fabric_Cotton"], page: ["₹1,999"] })] },
  "peer-e.test": { name: "Peer E", products: [], fail: true },
  "peer-f.test": { name: "Peer F", products: [tee({ handle: "atelier-tee", title: "Atelier Black Cotton T-Shirt", price: 9999, tags: ["Fabric_Cotton", "Colour_Black", "Men"], page: ["₹9,999"] })] },
};

const REGISTRY = {
  schema: "threadflo.competitor-registry/v1",
  updated_at: "2026-12-12",
  stores: Object.entries(STORES).map(([host, s]) => ({ host, label: s.name, categories: ["t-shirt", "hoodie"] })),
};

function json(p: P, cents: boolean) {
  const k = cents ? 100 : 1;
  return {
    id: p.handle.length * 1000,
    handle: p.handle,
    title: p.title,
    vendor: "v",
    product_type: p.type,
    type: p.type,
    tags: cents ? p.tags : p.tags!.join(", "),
    body_html: p.body,
    description: p.body,
    options: [{ name: "Size", values: ["S", "M", "L"] }],
    variants: ["S", "M", "L"].map((s, i) => ({ id: i + 1, title: s, price: cents ? p.price * k : String(p.price), compare_at_price: null, available: true })),
    images: [cents ? `//cdn.test/${p.handle}.jpg` : { src: `https://cdn.test/${p.handle}.jpg` }],
    published_at: "2026-10-01T00:00:00Z",
    created_at: "2026-10-01T00:00:00Z",
  };
}
const html = (p: P) =>
  `<!doctype html><html><head><title>${p.title}</title></head><body><header><a>Menu</a></header><main><h1>${p.title}</h1>${p.page.map((l) => `<p>${l}</p>`).join("")}${(p.hidden ?? []).map((l) => `<details><summary>More</summary><p>${l}</p></details>`).join("")}</main><footer><p>Returns policy</p></footer></body></html>`;

async function withPage<T>(fn: (page: import("playwright").Page) => Promise<T>, mutate?: (s: typeof STORES) => void) {
  const stores = structuredClone(STORES);
  mutate?.(stores);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const cors = { "access-control-allow-origin": "*" };
    await page.route("https://**/*", (route: Route) => {
      const u = new URL(route.request().url());
      const s = stores[u.hostname];
      if (u.pathname === "/" ) return route.fulfill({ status: 200, contentType: "text/html", body: "<html><body>start</body></html>" });
      if (!s) return route.fulfill({ status: 404, headers: cors, body: "" });
      if (s.fail) return route.fulfill({ status: 500, headers: cors, body: "" });
      if (u.pathname === "/products.json") return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ products: (u.searchParams.get("page") ?? "1") === "1" ? s.products.map((p) => json(p, false)) : [] }) });
      const m = u.pathname.match(/^\/products\/([^/.]+)(\.js)?$/);
      const p = m && s.products.find((x) => x.handle === m[1]);
      if (!p) return route.fulfill({ status: 404, headers: cors, body: "" });
      // Like Shopify, a product URL answers with JSON instead of the page when the request prefers JSON.
      const prefersJSON = /^\s*application\/json/.test(route.request().headers()["accept"] ?? "");
      return m![2] || prefersJSON ? route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(json(p, true)) }) : route.fulfill({ status: 200, headers: cors, contentType: "text/html", body: html(p) });
    });
    await page.goto("https://anchor.test/");
    await page.addScriptTag({ content: readFileSync(bundle, "utf8") });
    return await fn(page);
  } finally {
    await browser.close();
  }
}

const RUN = `async ([registry]) => {
  const T = window.ThreadfloCompetitor;
  const env = { ...T.browserEnv({ delayMs: 0 }), sampleColour: undefined, now: () => "2026-12-12T08:00:00.000Z" };
  const r = await T.run({ anchor: { host: "anchor.test", handle: "oversized-black-tee", label: "Anchor" }, registry, env });
  window.__last = r;
  return r;
}`;

test("bundle builds", () => {
  execFileSync("npm", ["run", "-s", "build:competitor-browser"], { cwd: root, stdio: "pipe" });
});

test("an anchor store listed with www. in the registry is never its own competitor", async () => {
  const registry = { ...REGISTRY, stores: [...REGISTRY.stores.filter((s: { host: string }) => s.host !== "anchor.test"), { host: "www.anchor.test", label: "Anchor", categories: ["t-shirt"] }] };
  const run = RUN.replace('host: "anchor.test"', 'host: "www.anchor.test"');
  const r = await withPage((page) => page.evaluate(new Function(`return (${run})`)() as never, [registry]), (s) => { s["www.anchor.test"] = s["anchor.test"]; });
  const res = r as Awaited<ReturnType<typeof import("@/lib/intelligence/competitor/pipeline").runPipeline>>;
  assert.equal(res.spec.anchor.listing_id, "anchor.test/products/oversized-black-tee");
  assert.ok(!res.stores.some((s) => /anchor\.test$/.test(s.host)), "the anchor's store is not read as a competitor store");
  const all = [...res.study.competitors, ...res.study.rejected].map((c) => c.candidate.listing_id);
  assert.ok(all.length > 0 && !all.some((id) => id.startsWith("anchor.test/")), "the anchor never appears among its own candidates");
});

test("pipeline discovers competitors, rejects misleading matches and exports a run file", async () => {
  const r = await withPage((page) => page.evaluate(new Function(`return (${RUN})`)() as never, [REGISTRY]));
  const res = r as Awaited<ReturnType<typeof import("@/lib/intelligence/competitor/pipeline").runPipeline>>;

  assert.equal(res.anchor.descriptor.category, "t-shirt");
  assert.ok(res.anchor.descriptor.attributes.includes("colour:black"));
  assert.ok(res.anchor.descriptor.attributes.includes("fabric:cotton"));

  const store = (h: string) => res.stores.find((s) => s.host === h)!;
  assert.equal(store("peer-e.test").status, "failed");
  assert.equal(store("peer-d.test").same_category, 0);

  const comp = res.study.competitors.map((c) => c.candidate.listing_id).sort();
  assert.deepEqual(comp, ["peer-a.test/products/black-oversized-tee", "peer-b.test/products/noir-tee"]);
  // One product per seller, even though peer A has two tees.
  assert.ok(!comp.some((c) => c.includes("white-oversized")));

  const rejected = res.spec.rejected_matches.map((m) => `${m.url} ${m.reason}`).join("\n");
  assert.match(rejected, /kids-black-tee.*Different audience/);
  assert.match(rejected, /atelier-tee.*different market tier/);

  assert.ok(res.review.some((x) => /Peer E could not be read/.test(x)));
  assert.equal(res.metrics.cost_inr, 0);
  assert.ok(res.metrics.requests >= 10);

  const sizing = res.study.themes.find((t) => t.theme === "sizing")!;
  assert.equal(sizing.position, "anchor_gap");
  assert.equal(res.hypothesis?.theme === "sizing" || res.hypothesis?.theme === "returns", true);
  assert.ok(res.hypothesis!.counter_evidence.some((c) => /Competitive observation only/.test(c)));

  const run = parseRunFile(JSON.parse(JSON.stringify(res.run)));
  const a = analyse("observed", [{ ...run, run_key: run.run.id, content_sha: "test", imported_at: run.run.collected_at }]);
  const s = a.themes.find((t) => t.theme === "sizing")!;
  assert.equal(s.outcome, "competitor_gap_experiment");
  assert.equal(s.basis, "competitive_observation");
});

test("monitoring re-captures the same listings", async () => {
  const out = (await withPage(async (page) => {
    await page.evaluate(new Function(`return (${RUN})`)() as never, [REGISTRY]);
    return page.evaluate("(async () => { const T = window.ThreadfloCompetitor; return T.monitor(window.__last); })()");
  })) as { diffs: { changes: { kind: string }[] }[]; failures: string[] };
  assert.ok(out.diffs.length >= 3);
  // Nothing changed in the served data, so no listing reports a change.
  assert.ok(out.diffs.every((d) => d.changes.length === 0), JSON.stringify(out.diffs.map((d) => d.changes)));
});

test("colour naming from pixels", () => {
  assert.equal(nameColour(10, 10, 10), "black");
  assert.equal(nameColour(250, 250, 250), "white");
  assert.equal(nameColour(128, 128, 128), "grey");
  assert.equal(nameColour(200, 30, 30), "red");
  assert.equal(nameColour(240, 150, 190), "pink");
  assert.equal(nameColour(30, 60, 160), "blue");
  assert.equal(nameColour(40, 140, 60), "green");
  assert.equal(nameColour(230, 200, 40), "yellow");
  const w = 20, h = 20, px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const bg = i % w < 4 || i % w > 15;
    px.set(bg ? [255, 255, 255, 255] : [20, 40, 150, 255], i * 4);
  }
  assert.equal(dominantColour(px, w, h), "blue");
});

test("image colour alone stays a weak signal", () => {
  const a = extractAttributes({ title: "Classic Cotton Tee", image_colours: ["blue"] });
  assert.equal(a.colour.value, "blue");
  assert.notEqual(a.colour.status, "confident");
  const b = extractAttributes({ title: "Classic Black Cotton Tee", image_colours: ["blue"] });
  assert.equal(b.colour.value, "black");
});

// Regression cases from evaluation round 1 (these titles are now development examples, not evaluation ones).
test("category: the title says what the product is", () => {
  const cat = (title: string, product_type?: string, tags: string[] = []) => extractAttributes({ title, product_type, tags }).category.value;
  assert.equal(cat("Cap Sweat Guard // Pack of 5", "Accessories"), "accessory");
  assert.equal(cat("Udaan Bag Charm", "Apparel & Accessories"), "accessory");
  assert.equal(cat("Black Regular Fit Cargo", "Bottom", ["Jeans & Cargo"]), "trousers");
  assert.equal(cat("Wine Satin Pleated Pants", "Clothing-Bottoms", ["Earrings"]), "trousers");
  assert.equal(cat("Dildaar White Hand Block Print Bamboo T- Shirt - TOF", "Shirts"), "t-shirt");
  assert.equal(cat("UM Street Polo // 001", "Apparel Shirt"), "polo");
  assert.equal(cat("Anjuman Maroon Handblock Print Cotton Kurta Set - RSH", "Kurtis & Bottoms"), "kurta-set");
  assert.equal(cat("Oon Woon", "Co-ord Set"), "co-ord-set");
  assert.equal(cat("Okhai \"Smokey Geode\" Pure Cotton Ikkat Black Jumpsuit", "Okhai Apparels", ["Dresses"]), "jumpsuit");
  assert.equal(cat("GeoOptics Baguette", "Baguette"), "handbag");
  assert.equal(cat("Laptop Bag // 002", "Acc_bags"), "backpack");
  assert.equal(cat("O Haseena Red Velvet Embroidered Potli Bag", "Potli Bags"), "potli-clutch");
});

// Evaluation round 2 findings (development examples from here on).
test("category: garments and jewellery that round 2 mismatched", () => {
  const cat = (title: string, product_type?: string, tags: string[] = []) => extractAttributes({ title, product_type, tags }).category.value;
  assert.equal(cat("Black Oversized Puffer Jacket", "Clothing-Jackets & Cardigans", ["Pants"]), "jacket");
  assert.equal(cat("Cargo Utility Black Vest", "Winter | Vest | Jacket | Regular fit"), "jacket");
  assert.equal(cat("Yellow Extended Sleeve Top", "Clothing-Tops", ["Necklace"]), "top");
  assert.equal(cat("Black Distressed Barrel Fit Trackpant", "Bottom"), "track-pants");
  assert.equal(cat("Golden Gossip Beaded Chain Ear Cuff Set of 2", "Earrings"), "earrings");
  assert.equal(extractAttributes({ title: "Teejh Adwetta Grey Sequin Embroidery Organza Saree" }).fabric.value, "organza");
});

test("static HTML reads leave unseen sections unknown, not missing", async () => {
  const { normalizeCapture } = await import("@/lib/intelligence/competitor/normalize");
  const base = { shopify: null, schema: "threadflo.listing-capture/v1" as const, url: "https://a.test/products/x", host: "a.test", captured_at: "2026-12-12T00:00:00Z", title: "X", jsonld: [], text: { price: [], delivery: [], returns: [], sizing: [], material: [], stock: [], rating: [] } };
  assert.equal(normalizeCapture(base).fields.returns.status, "not_shown");
  const o = normalizeCapture({ ...base, rendering: "static_html" });
  assert.equal(o.fields.returns.status, "unknown");
  assert.equal(o.fields.delivery.status, "unknown");
});

test("audience and colour from tags", () => {
  assert.notEqual(extractAttributes({ title: "It Girl Contour Shirt" }).audience.value, "kids");
  assert.equal(extractAttributes({ title: "Cotton Tee", tags: ["Girls"] }).audience.value, "kids");
  // A mystery box is not a product to compare, whatever category tags it carries (it was picked as a "shirt" anchor on the 18 Dec live run).
  for (const title of ["Women's Mystery Box Tier I", "Mystery Box Tier II", "Surprise Bag", "Lucky Dip"])
    assert.equal(extractAttributes({ title, tags: ["Black Friday", "Category: Mystery Box", "Category: Shirts", "Category: Sweatshirts"] }).category.value, "non-product", title);
  // "Drape" is a garment word; only drapes and curtains are home furnishing.
  assert.notEqual(extractAttributes({ title: "Gulab Rosette Drape Skirt Set" }).category.value, "curtain");
  assert.equal(extractAttributes({ title: "Pre-Draped Saree" }).category.value, "saree");
  assert.equal(extractAttributes({ title: "Linen Drapes" }).category.value, "curtain");
  // Measurements in a size chart or a saree description are not ages (found on the 18 Dec live run: two adult stores profiled as kids).
  for (const description of [
    "Details Collection: Gul Type: Padded Fabric: Artifical Silk Shoulder Length: 0.28 m (28 cm) Blouse Length: 0.37 m (36.83 cm)",
    "SIZE GUIDE SIZE CHART SIZE CHEST SHOULDER LENGTH XXS 40\" 19.5\" 26.5\" XS 42\" 20.5\" 27\" S 44\" 21\" 27.5\" M 46\" 21.5\" 28\" L 48\"",
    "Saree length 5.5 m with a 0.8 m blouse piece. Width 44 m.",
    "Model is 5 ft 8 and wears size 28 M. Ships in 3-5 days. 12 months of wear tested.",
  ])
    assert.notEqual(extractAttributes({ title: "Printed Cotton Saree", description }).audience.value, "kids", description.slice(0, 40));
  for (const description of ["Sizes 2-3 Y and 4-5 Y available.", "For ages 6 to 12 months.", "A soft romper for everyday wear."])
    assert.equal(extractAttributes({ title: "Printed Cotton Set", description }).audience.value, "kids", description);
  assert.equal(extractAttributes({ title: "JAMAY-GY", product_type: "Trousers", tags: ["Grey", "Black Friday"] }).colour.value, "grey");
});

test("store profile infers a single-gender store", async () => {
  const { storeProfile } = await import("@/lib/intelligence/competitor/pipeline");
  const mk = (title: string, tags: string[]) => ({ id: 1, handle: title, title, vendor: "", product_type: "", tags, body_html: "", options: [], variants: [{ id: 1, title: "", price: 999, compare_at_price: null, available: true }], images: [], published_at: null, created_at: null });
  const women = Array.from({ length: 12 }, (_, i) => mk(`Linen Dress ${i}`, ["Women"]));
  assert.equal(storeProfile(women).audience, "adult-women");
  assert.deepEqual(storeProfile(women).categories, ["dress"]);
  assert.equal(storeProfile([...women.slice(0, 6), ...Array.from({ length: 6 }, (_, i) => mk(`Tee ${i}`, ["Men"]))]).audience, undefined);
  // Evaluation round 2 finding: a women's jewellery store labels only its men's sunglasses.
  const jewellery = [...Array.from({ length: 40 }, (_, i) => mk(`Pearl Earrings ${i}`, [])), ...Array.from({ length: 6 }, (_, i) => mk(`Sporty Frame For Men ${i}`, []))];
  assert.equal(storeProfile(jewellery).audience, undefined);
});
