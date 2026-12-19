/**
 * Competitor intelligence V2: normaliser, discovery, diff, study and export.
 * Uses the real public-listing captures in fixtures/competitor-intelligence
 * and one local browser run of the capture script. No network calls.
 *
 *   npm run test:competitor-intelligence
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { chromium } from "playwright";
import { parseRunFile } from "@/lib/intelligence/external-research/import";
import { analyse } from "@/lib/intelligence/external-research/rules";
import type { StoredRun } from "@/lib/intelligence/external-research/contracts";
import type { ListingObservation, ProductDescriptor } from "@/lib/intelligence/competitor/contracts";
import { attributesFromTags, audiencesOverlap, scoreCandidate } from "@/lib/intelligence/competitor/discovery";
import { diffObservations } from "@/lib/intelligence/competitor/diff";
import { studyToRunFile } from "@/lib/intelligence/competitor/export-run";
import { loadCapture, loadStudy } from "@/lib/intelligence/competitor/files";
import { captureProblems, normalizeCapture } from "@/lib/intelligence/competitor/normalize";

const ROOT = "fixtures/competitor-intelligence";
const obs = (path: string, category: string, root = `${ROOT}/captures`) => normalizeCapture(loadCapture(`${root}/${path}`), { category });
const flags = (o: ListingObservation) => o.flags.map((f) => f.code).sort();
const stored = (run: ReturnType<typeof parseRunFile>): StoredRun => ({ ...run, run_key: run.run.id, content_sha: "test", imported_at: run.run.collected_at });

describe("normaliser on real captures", () => {
  it("reads the cap anchor: price, no-returns policy, AI image file names, empty size chart left for a person", () => {
    const o = obs("caps/bonkers-webcode-cap.json", "cap");
    assert.equal(o.fields.price.value, 799);
    assert.equal(o.fields.mrp.value, 1099);
    assert.equal(o.fields.discount_pct.value, 27);
    assert.equal(o.fields.returns.value?.returns, "none");
    assert.equal(o.fields.returns.status, "observed");
    assert.equal(o.fields.material.value?.gsm, 220);
    assert.equal(o.fields.sizing.status, "needs_review");
    assert.deepEqual(flags(o), ["generated_image_filenames"]);
    assert.equal(o.fields.photos.value?.generated_filenames, 3);
  });

  it("keeps a product-level 'no returns' over site-wide return marketing, and flags the contradiction", () => {
    for (const path of ["caps/bewakoof-spidey-stealth-cap.json", "caps/souled-store-webline-cap.json"]) {
      const o = obs(path, "cap");
      assert.equal(o.fields.returns.value?.returns, "none", path);
      assert.equal(o.fields.returns.status, "conflicting", path);
      assert.ok(flags(o).includes("site_policy_contradicts_product"), path);
    }
  });

  it("reads measurements from closed accordions on a non-Shopify page", () => {
    const o = obs("caps/bewakoof-spidey-stealth-cap.json", "cap");
    const labels = o.fields.sizing.value!.measurements.map((m) => `${m.label}:${m.value}${m.unit}`);
    assert.ok(labels.includes("circumfrence:54cm"));
    assert.ok(labels.includes("visor:7cm"));
    assert.equal(o.fields.price.source, "page_text");
    assert.equal(o.fields.availability.status, "unknown");
  });

  it("flags unit errors, price-band tags that miss the price, and ambiguous review counts", () => {
    const o = obs("sarees/teejh-taffy.json", "saree");
    assert.deepEqual(flags(o), ["implausible_measurement", "price_tag_mismatch", "rating_count_ambiguous"]);
    assert.equal(o.fields.rating.status, "needs_review");
  });

  it("flags a compare-at price below the selling price instead of computing a negative discount", () => {
    const o = obs("tshirts/bluorng-black-basic.json", "t-shirt");
    assert.deepEqual(flags(o), ["compare_at_below_price"]);
    assert.equal(o.fields.discount_pct.status, "unknown");
  });

  it("treats an exclusion for sale items as a condition, not the product's policy", () => {
    const ag = obs("tshirts/almost-gods-est-2018-black.json", "t-shirt");
    assert.equal(ag.fields.returns.value?.returns, "allowed");
    assert.equal(ag.fields.returns.value?.days, 30);
    assert.ok(ag.fields.returns.value!.conditions.some((c) => /marked down/i.test(c)));
    const rr = obs("tshirts/rare-rabbit-heros-black.json", "t-shirt");
    assert.equal(rr.fields.returns.value?.exchange, "allowed", "exchange-only tag");
    assert.deepEqual(flags(rr), ["few_sizes_available", "generated_description_tag", "site_policy_contradicts_product"]);
  });

  it("converts a return window in hours, and ignores a compare-at price equal to the price", () => {
    const o = obs("sarees/chidiyaa-pink-gul.json", "saree");
    assert.equal(o.fields.returns.value?.days, 2);
    assert.equal(o.fields.mrp.status, "not_shown");
    assert.equal(o.fields.discount_pct.value, 0);
  });

  it("flags a description whose colours contradict the title", () => {
    const o = obs("sarees/aaradhya-checked-pink.json", "saree");
    assert.ok(flags(o).includes("description_contradicts_title"));
    assert.ok(flags(o).includes("generated_image_filenames"));
  });

  it("rejects malformed captures before normalising", () => {
    assert.deepEqual(captureProblems({}).length > 0, true);
    assert.ok(captureProblems({ schema: "threadflo.listing-capture/v1", url: "https://user:pw@x.test/p", captured_at: "2026-12-11T00:00:00Z", jsonld: [], text: {} }).some((p) => /credentials/.test(p)));
  });
});

const d = (over: Partial<ProductDescriptor>): ProductDescriptor => ({
  category: "cap",
  attributes: ["type:baseball-cap", "colour:black", "material:cotton"],
  price: 800,
  use_cases: ["everyday"],
  positioning: "mid",
  channels: ["own_store"],
  ships_in_india: true,
  audience: "adult-unisex",
  evidence_source: "listing",
  ...over,
});

describe("discovery scoring", () => {
  const anchor = d({});
  it("classifies roles by price ratio and attribute overlap", () => {
    assert.equal(scoreCandidate("a", anchor, d({})).role, "direct");
    assert.equal(scoreCandidate("b", anchor, d({ price: 400, positioning: "value" })).role, "price_challenger");
    assert.equal(scoreCandidate("c", anchor, d({ price: 1600, positioning: "premium" })).role, "premium_peer");
    assert.equal(scoreCandidate("e", anchor, d({ attributes: ["type:bucket-hat", "colour:red", "material:nylon"] })).role, "adjacent");
  });
  it("rejects misleading matches with a reason", () => {
    const cases: [Partial<ProductDescriptor>, RegExp][] = [
      [{ category: "beanie" }, /Different category/],
      [{ price: 150 }, /different market tier/],
      [{ audience: "kids-unisex" }, /Different audience/],
      [{ same_product_as: "bewakoof.com/p/x" }, /Same product/],
      [{ ships_in_india: false }, /Not sold to shoppers in India/],
    ];
    for (const [over, reason] of cases) {
      const r = scoreCandidate("x", anchor, d(over));
      assert.equal(r.qualifies, false, JSON.stringify(over));
      assert.ok(r.misleading.some((m) => reason.test(m)), `${JSON.stringify(over)} → ${r.misleading.join(" ")}`);
    }
  });
  it("never qualifies a search-snippet-only candidate", () => {
    const r = scoreCandidate("s", anchor, d({ evidence_source: "snippet_only" }));
    assert.equal(r.role, "direct");
    assert.equal(r.qualifies, false);
  });
  it("lets unisex overlap a gendered audience of the same age group only", () => {
    assert.ok(audiencesOverlap("adult-unisex", "adult-men"));
    assert.ok(!audiencesOverlap("adult-women", "adult-men"));
    assert.ok(!audiencesOverlap("adult-unisex", "kids-unisex"));
  });
  it("reads attribute tokens from store tags", () => {
    assert.deepEqual(attributesFromTags(["Fabric_Mul Cotton", "Colour: Black", "Pattern_Plain", "New"]), ["colour:black", "fabric:mul-cotton", "pattern:plain"]);
  });
});

describe("snapshot diff", () => {
  it("reports real changes and keeps collection failures out of business changes", () => {
    const before = obs("tshirts/bluorng-black-basic.json", "t-shirt");
    const after = structuredClone(before);
    after.captured_at = "2026-12-19T00:00:00Z";
    after.fields.price.value = 3600;
    after.fields.availability.value = { available: 5, total: 9, labels_available: before.fields.availability.value!.labels_available.filter((l) => l !== "M") };
    after.fields.photos = { value: null, status: "unknown", evidence: [], source: null };
    const diff = diffObservations(before, after);
    const kinds = diff.changes.map((c) => c.kind);
    assert.ok(kinds.includes("price"));
    assert.ok(diff.changes.find((c) => c.kind === "availability")!.summary.includes("sold out: M"));
    assert.ok(kinds.includes("coverage"));
    assert.ok(!kinds.includes("photos"), "an unknown photo count is not a change in photos");
  });

  it("finds the real promotion change on the cap anchor 4.8 hours later, and nothing on an unchanged saree", () => {
    const rec = `${ROOT}/recollection-2026-12-12`;
    const caps = diffObservations(obs("caps/bonkers-webcode-cap.json", "cap"), obs("caps/bonkers-webcode-cap.json", "cap", rec));
    assert.equal(caps.hours_apart, 4.8);
    assert.ok(caps.changes.some((c) => c.kind === "promotions" && /HUSTLE10/.test(c.summary)));
    const delivery = caps.changes.find((c) => c.kind === "delivery");
    assert.ok(delivery && /PIN or session state/.test(delivery.summary));
    const saree = diffObservations(obs("sarees/mayin-peony.json", "saree"), obs("sarees/mayin-peony.json", "saree", rec));
    assert.deepEqual(saree.changes, []);
  });
});

describe("studies", () => {
  it("caps: two direct competitors, BYFORD as a price challenger, sizing gap after the analyst check", () => {
    const r = loadStudy(`${ROOT}/studies/caps.json`);
    assert.deepEqual(r.competitors.map((c) => c.discovery!.role), ["direct", "direct", "price_challenger"]);
    assert.equal(r.anchor.answers.sizing.answer, "not_stated");
    assert.ok(r.anchor.answers.sizing.overridden_by);
    assert.equal(r.themes.find((t) => t.theme === "sizing")!.position, "anchor_gap");
    assert.ok(r.opportunities.some((o) => o.theme === "sizing" && o.kind === "peer_gap"));
    assert.equal(r.timing.failures, 2);
  });
  it("sarees: rejects the cheapest look-alike and the snippet-only result; flags the price premium", () => {
    const r = loadStudy(`${ROOT}/studies/sarees.json`);
    assert.equal(r.competitors.length, 3);
    assert.deepEqual(r.rejected.map((l) => l.candidate.label).sort(), ["House of Aaradhya", "Ivikta"]);
    assert.equal(r.price.anchor_vs_median, 1.96);
    assert.ok(r.opportunities.some((o) => o.kind === "price_premium"));
    assert.ok(r.opportunities.some((o) => o.theme === "returns"));
  });
  it("t-shirts: anchor at price parity with no strong page gap", () => {
    const r = loadStudy(`${ROOT}/studies/tshirts.json`);
    assert.equal(r.price.anchor_vs_median, 1);
    assert.ok(!r.opportunities.some((o) => o.theme === "returns"));
  });
  it("a later collection marks listings that were not recollected as not run", () => {
    const r = loadStudy(`${ROOT}/studies/caps.json`, `${ROOT}/recollection-2026-12-12`);
    assert.ok(r.anchor.observation);
    assert.equal(r.competitors.filter((c) => !c.observation).length, 3);
  });
});

describe("export to External Intelligence", () => {
  for (const name of ["caps", "sarees", "tshirts"]) {
    it(`${name}: produces a valid observed run file`, () => {
      const run = parseRunFile(studyToRunFile(loadStudy(`${ROOT}/studies/${name}.json`)));
      assert.equal(run.evidence_class, "observed");
      assert.equal(run.catalogue_baseline.length, 1, "only the anchor is a catalogue entry");
      assert.ok(run.evidence.every((e) => e.evidence_type !== "buyer_question"));
    });
  }
  it("competitor statements never become buyer demand, but two verified competitor gaps suggest a low-risk experiment", () => {
    const run = parseRunFile(studyToRunFile(loadStudy(`${ROOT}/studies/caps.json`)));
    const a = analyse("observed", [stored(run)]);
    assert.equal(a.totals.buyerVoices, 0);
    const sizing = a.themes.find((t) => t.theme === "sizing")!;
    assert.equal(sizing.page.status, "gap_verified");
    assert.equal(sizing.outcome, "competitor_gap_experiment");
    assert.equal(sizing.basis, "competitive_observation");
    assert.deepEqual(sizing.competitorGap.sellers, ["bewakoof", "the souled store"]);
    assert.equal(sizing.buyerVoices.length, 0);
    assert.equal(sizing.contraryVoices.length, 1, "the positive fit reviews point the other way");
    assert.ok(sizing.sellerPromotions.length >= 2);
    assert.ok(a.falsePositives.some((r) => /Snippets are never used/.test(r.item.relevance_note ?? "")));
    assert.equal(a.coverage.status, "unknown", "the failed Myntra capture leaves coverage unknown");
  });
});

describe("browser capture script", () => {
  it("reads JSON-LD, Shopify product JSON and text inside closed sections from a local page", async () => {
    const script = readFileSync("lib/intelligence/competitor/browser-capture.js", "utf8");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.route("https://shop.test/**", (route) => {
        const url = route.request().url();
        if (url.endsWith("/products/demo-cap.js"))
          return route.fulfill({ contentType: "application/json", body: JSON.stringify({ handle: "demo-cap", title: "Demo Cap", vendor: "Demo", tags: ["Non-Returnable"], price: 79900, compare_at_price: 109900, options: [{ name: "Size", values: ["Free Size"] }], variants: [{ id: 1, title: "Free Size", price: 79900, compare_at_price: 109900, available: true }], images: ["//cdn/x/Seedream_cap.png?v=1"] }) });
        return route.fulfill({
          contentType: "text/html",
          body: `<html><body><main><h1>Demo Cap</h1><p>₹799</p>
            <script type="application/ld+json">{"@type":"Product","name":"Demo Cap","offers":{"price":"799","priceCurrency":"INR","availability":"https://schema.org/InStock"},"aggregateRating":{"ratingValue":"4.5","reviewCount":"12"}}</script>
            <details><summary>Size & Fit</summary><p>Circumference 56 cm, adjustable strap</p></details>
            <details><summary>Returns</summary><p>Caps cannot be returned or exchanged</p></details>
            <div hidden><span>Delivered within 3-5 days</span></div></main></body></html>`,
        });
      });
      await page.goto("https://shop.test/products/demo-cap");
      const cap = await page.evaluate(script);
      const c = cap as Parameters<typeof normalizeCapture>[0];
      assert.deepEqual(captureProblems(c), []);
      assert.equal(c.shopify?.price, 799);
      assert.equal(c.jsonld[0].rating?.count, 12);
      const o = normalizeCapture(c, { category: "cap" });
      assert.equal(o.fields.sizing.value?.measurements[0].value, 56);
      assert.equal(o.fields.returns.value?.returns, "none");
      assert.ok(o.fields.delivery.value?.promise?.includes("3-5 days"));
      assert.deepEqual(flags(o), ["generated_image_filenames"]);
    } finally {
      await browser.close();
    }
  });
});
