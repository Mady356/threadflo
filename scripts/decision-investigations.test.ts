/** Tests for combined decision investigations: npm run test:decisions */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import type { DecisionCase, DecisionPack } from "../lib/intelligence/decisions/contracts";
import { checkCase, freshness } from "../lib/intelligence/decisions/guard";
import { kumaonKnits, saffronLane } from "../lib/intelligence/decisions/merchant";
import * as Q from "../lib/intelligence/decisions/questions";
import { onHand, summary, window } from "../lib/intelligence/decisions/metrics";

const pack = JSON.parse(readFileSync("fixtures/intelligence-decisions/pack.json", "utf8")) as DecisionPack;
const bySlug = (s: string) => pack.cases.find((c) => c.slug === s)!;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const noExt: Q.ExternalInput = { competitors: {}, reobservations: [], geography: null };

test("the committed pack is reproducible from its inputs", () => {
  const r = spawnSync("node", ["--import", "tsx", "scripts/decision-investigations.ts", "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test("all eight questions are answered for the connected merchant and every case passes the evidence rules", () => {
  const nums = new Set(pack.cases.filter((c) => c.business.id === "saffron-lane").map((c) => c.number));
  assert.deepEqual([...nums].sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const c of pack.cases) assert.deepEqual(checkCase(c), [], c.slug);
  assert.deepEqual(pack.guard, []);
});

test("competitor observations are never customer demand, and area statistics are only context", () => {
  for (const c of pack.cases) for (const f of [...c.internal_facts, ...c.external_facts]) {
    if (f.provenance === "observed_public_listing") assert.equal(f.basis, "competitive_observation", `${c.slug} ${f.id}`);
    if (f.provenance === "official_public_statistic") assert.equal(f.basis, "public_context", `${c.slug} ${f.id}`);
    if (f.side === "internal") assert.equal(f.provenance, "synthetic_internal");
  }
});

test("real external evidence is present and labelled with its source and time", () => {
  const ext = pack.cases.flatMap((c) => c.external_facts);
  assert.ok(ext.some((f) => f.provenance === "observed_public_listing" && f.source.ref.startsWith("https://")));
  assert.ok(ext.some((f) => f.provenance === "official_public_statistic" && f.source.vintage === "2019-21"));
  for (const f of ext) assert.ok(f.source.observed_at && f.freshness.rule, f.id);
});

test("the guard rejects a competitor listing relabelled as demand", () => {
  const c = clone(bySlug("saffron-lane-pricing-webcode"));
  c.external_facts[0].basis = "customer_demand";
  assert.ok(checkCase(c).some((p) => /cannot be customer_demand/.test(p)));
});

test("the guard rejects a demand claim resting only on competitor evidence", () => {
  const c = clone(bySlug("saffron-lane-pricing-webcode"));
  c.explanations.push({ id: "x_bad", claim: "demand", statement: "Shoppers want spider caps because Bewakoof sells one.", supported_by: [c.external_facts[0].id], weakened_by: [], status: "leading" });
  const p = checkCase(c);
  assert.ok(p.some((x) => /demand claim without customer evidence/.test(x)));
  assert.ok(p.some((x) => /supported by competitive_observation/.test(x)));
});

test("the guard rejects missing sections, executed actions and overconfidence", () => {
  const c = clone(bySlug("saffron-lane-reorder-slc-cls-olv")) as DecisionCase;
  c.assumptions = [];
  (c.action as unknown as { executed: boolean }).executed = true;
  c.confidence.level = "high";
  c.missing[0].blocking = true;
  const p = checkCase(c);
  assert.ok(p.includes("no assumptions"));
  assert.ok(p.some((x) => /reversible, unexecuted/.test(x)));
  assert.ok(p.includes("high confidence with blocking information missing"));
});

test("the guard rejects external facts placed among internal facts and unknown calculation inputs", () => {
  const c = clone(bySlug("saffron-lane-pricing-webcode"));
  c.internal_facts.push(c.external_facts[0]);
  c.calculations.push({ id: "k_x", label: "x", formula: "x", inputs: ["nope"], result: 1, unit: "" });
  const p = checkCase(c);
  assert.ok(p.some((x) => /external provenance in internal facts/.test(x)));
  assert.ok(p.some((x) => /unknown input nope/.test(x)));
});

test("reorder calculations reproduce from the records and respond to stock", () => {
  const m = saffronLane();
  const c = Q.reorder(m, "SLC-CLS-OLV", noExt);
  const v = c.calculations.find((k) => k.id === "k_v")!.result!;
  const cover = c.calculations.find((k) => k.id === "k_cover")!.result!;
  assert.ok(Math.abs(cover - onHand(m, "SLC-CLS-OLV") / v) / cover < 0.01, "cover = stock ÷ planning rate (rates shown to 2 decimals)");
  const s = summary(m, "SLC-CLS-OLV", window(m, 28));
  assert.equal(c.internal_facts.find((f) => f.id === "i_sold28")!.value, s.units);
  assert.match(c.answer.headline, /^Yes/);
  // Same merchant with plenty of stock: the answer flips.
  m.stock.find((x) => x.sku === "SLC-CLS-OLV")!.on_hand = 600;
  assert.match(Q.reorder(m, "SLC-CLS-OLV", noExt).answer.headline, /^Not yet/);
});

test("lost-sales estimate subtracts customers who switched colourway", () => {
  const c = bySlug("saffron-lane-missing-inventory-slc-trk-blk-l");
  const k = (id: string) => c.calculations.find((x) => x.id === id)!.result!;
  const subs = Number(c.internal_facts.find((f) => f.id === "i_subs")!.value);
  assert.ok(Math.abs(k("k_lost") - Math.max(0, k("k_hidden") - subs)) < 0.01);
  assert.ok(c.internal_facts.some((f) => f.basis === "customer_demand"));
});

test("cash tied up adds up and leaves in-season knitwear alone", () => {
  const c = bySlug("saffron-lane-cash-tied-up");
  const total = c.calculations.find((k) => k.id === "k_total")!;
  const sum = total.inputs.reduce((s, id) => s + Number(c.internal_facts.find((f) => f.id === id)!.value), 0);
  assert.equal(total.result, sum);
  for (const id of total.inputs) assert.doesNotMatch(c.internal_facts.find((f) => f.id === id)!.statement, /Beanie/);
});

test("a Threadflo-only merchant gets honest gaps, not invented answers", () => {
  const k = kumaonKnits();
  const adv = Q.advertising(k, noExt), pres = Q.presentation(k, noExt), miss = Q.missingInventory(k, "KK-SHL-GRY", noExt);
  for (const c of [adv, pres]) {
    assert.equal(c.answer.status, "insufficient");
    assert.equal(c.confidence.level, "none");
    assert.ok(c.missing.some((m) => m.blocking));
    assert.equal(c.action, null);
    assert.deepEqual(checkCase(c), []);
  }
  assert.notEqual(miss.answer.status, "supported");
  assert.ok(!miss.internal_facts.some((f) => f.basis === "customer_demand"));
});

test("freshness follows the kind of evidence", () => {
  const asOf = "2026-12-12T18:00:00Z";
  assert.equal(freshness("2026-12-11T00:00:00Z", asOf, "competitive_observation").status, "fresh");
  assert.equal(freshness("2026-11-01T00:00:00Z", asOf, "competitive_observation").status, "stale");
  assert.equal(freshness("2026-12-11T00:00:00Z", asOf, "public_context", "2011").status, "stale");
  assert.equal(freshness("2026-12-11T00:00:00Z", asOf, "public_context", "2023-24").status, "fresh");
});

test("no personal data leaves the synthetic records", () => {
  const text = readFileSync("fixtures/intelligence-decisions/pack.json", "utf8");
  assert.doesNotMatch(text, /\+91\d{10}|\b[6-9]\d{9}\b/);
  assert.doesNotMatch(text, /"customer":/);
});
