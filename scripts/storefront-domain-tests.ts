import assert from "node:assert/strict";
import { createStorefrontFixtures, scenarioById } from "../lib/intelligence/storefront/fixtures";
import { applyOperations, buildInvestigation, evidenceFingerprint, parseShopperObjective, verifyDocumentClaims } from "../lib/intelligence/storefront/engine";
import { localStorefrontInterpreter, pretrainedStorefrontInterpreter } from "../lib/intelligence/storefront/model";
import type { ProductEvidenceBundle, StorefrontDocument } from "../lib/intelligence/storefront/types";

const now = "2026-12-11T12:00:00.000Z";
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
let passed = 0;
function test(name: string, work: () => void) { work(); passed++; console.log(`PASS ${name}`); }
const fixture = (name: string) => scenarioById(name, undefined, now);
const plan = (name: string) => { const s = fixture(name); return buildInvestigation(s.bundle, s.request, now); };

test("all fit cases use one evidence/planning workflow", () => {
  const expected: Record<string, string> = {
    "fit-measured": "preview", "fit-missing": "needs_evidence", "fit-unverified": "needs_evidence",
    "fit-other-variant": "needs_evidence", "fit-excludes": "unsupported_fit", "fit-already-visible": "no_change",
    "fit-conflicting": "conflict", "fit-stale": "needs_evidence", "fit-storefront-conflict": "conflict", "fit-untrusted-text": "preview",
  };
  for (const [id, decision] of Object.entries(expected)) {
    const result = plan(id); assert.equal(result.decision, decision, id);
    assert.equal(result.success.targetCm, 60); assert.equal(result.modelUsage.modelCalls, 0);
    assert.equal(result.measurement.commercialImpact, "not_measured"); assert.equal(result.measurement.observedOutcomes, null);
    if (decision !== "preview") { assert.equal(result.proposed, null); assert.equal(result.operations.length, 0); }
    if (["needs_evidence", "conflict"].includes(decision)) assert.ok(result.missingInformation.length);
  }
});
test("fit preview cites exact merchant source and preserves every variant commercial fact", () => {
  const s = fixture("fit-measured"), result = buildInvestigation(s.bundle, s.request, now);
  assert.equal(result.operations.length, 1); assert.equal(result.operations[0].type, "add_product_information");
  const section = result.proposed!.pages.find(p => p.id === s.request.target.pageId)!.informationSections[0];
  assert.deepEqual([section.measurement!.minCm, section.measurement!.maxCm], [56, 62]);
  assert.equal(section.variantId, s.request.target.variantId); assert.ok(section.sourceIds.every(id => s.bundle.sources.some(x => x.id === id && x.kind === "merchant_measurement" && x.verified)));
  assert.deepEqual(result.proposed!.products, s.bundle.original.products); assert.deepEqual(result.restoration.document, s.bundle.original);
  assert.ok(verifyDocumentClaims(result.proposed!, s.bundle, now).every(c => c.passed));
});
test("discovery excludes sold-out fixed and unknown colourways without design-level leakage", () => {
  const s = fixture("discovery-mobile"), result = buildInvestigation(s.bundle, s.request, now);
  assert.equal(result.decision, "preview"); const control = result.proposed!.pages.find(p => p.id === s.request.target.pageId)!.discoveryControls[0];
  const eligible = s.bundle.products.flatMap(p => p.variants).filter(v => v.closure.state === "verified" && v.closure.value === "adjustable" && v.available > 0);
  assert.deepEqual([...control.eligibleVariantIds].sort(), eligible.map(v => v.id).sort()); assert.equal(control.eligibleVariantIds.length, 1);
  assert.deepEqual(result.proposed!.products, result.original.products); assert.ok(verifyDocumentClaims(result.proposed!, s.bundle, now).every(c => c.passed));
  const colourways = result.proposed!.products[0].variants; assert.notEqual(colourways[0].pricePaise, colourways[1].pricePaise); assert.equal(colourways[1].available, 0); assert.equal(colourways[1].reserved, 2);
});
test("truth checks independently reject incorrect fit range and unavailable colourway", () => {
  const s = fixture("fit-measured"), result = buildInvestigation(s.bundle, s.request, now);
  const incorrect = copy(result.proposed!); incorrect.pages[0].informationSections[0].measurement!.maxCm = 70;
  assert.ok(verifyDocumentClaims(incorrect, s.bundle, now).some(c => !c.passed));
  const soldOut = copy(result.proposed!); soldOut.products[0].variants[1].available = 9;
  assert.ok(verifyDocumentClaims(soldOut, s.bundle, now).some(c => !c.passed));
  const changedPrice = copy(result.proposed!); changedPrice.products[0].variants[1].pricePaise = changedPrice.products[0].variants[0].pricePaise;
  assert.ok(verifyDocumentClaims(changedPrice, s.bundle, now).some(c => !c.passed));
});
test("operation validator rejects invented measurement source cross-variant claims and filter contamination", () => {
  const s = fixture("fit-measured"), result = buildInvestigation(s.bundle, s.request, now);
  const incorrect = copy(result.operations); if (incorrect[0].type === "add_product_information") incorrect[0].section.measurement!.maxCm = 70;
  assert.throws(() => applyOperations(s.bundle.original, incorrect, s.bundle, now), /evidence/);
  const wrongVariant = copy(result.operations); if (wrongVariant[0].type === "add_product_information") wrongVariant[0].section.variantId = s.bundle.products[0].variants[1].id;
  assert.throws(() => applyOperations(s.bundle.original, wrongVariant, s.bundle, now), /evidence/);
  const wrongSource = copy(result.operations); if (wrongSource[0].type === "add_product_information") wrongSource[0].section.sourceIds = [];
  assert.throws(() => applyOperations(s.bundle.original, wrongSource, s.bundle, now), /evidence/);
  const d = fixture("discovery-mobile"), discovery = buildInvestigation(d.bundle, d.request, now);
  const broken = copy(discovery.operations); if (broken[0].type === "add_discovery_filter") broken[0].control.eligibleVariantIds.push(d.bundle.products[3].variants[0].id);
  assert.throws(() => applyOperations(d.bundle.original, broken, d.bundle, now), /unsupported|unavailable/);
  const noSources = copy(discovery.operations); if (noSources[0].type === "add_discovery_filter") noSources[0].control.sourceIds = [];
  assert.throws(() => applyOperations(d.bundle.original, noSources, d.bundle, now), /unsupported|unavailable/);
});
test("stale evidence and changed facts require revalidation even if page payload is unchanged", () => {
  const s = fixture("fit-measured"), result = buildInvestigation(s.bundle, s.request, now), later = "2026-12-20T12:00:00.000Z";
  assert.ok(verifyDocumentClaims(result.proposed!, s.bundle, later).some(c => !c.passed));
  assert.throws(() => applyOperations(s.bundle.original, result.operations, s.bundle, later), /evidence/);
  const changed = copy(s.bundle); changed.products[0].variants[0].available = 0;
  assert.notEqual(evidenceFingerprint(changed), evidenceFingerprint(s.bundle)); assert.ok(verifyDocumentClaims(result.proposed!, changed, now).some(c => !c.passed));
  const retrieved = copy(s.bundle); retrieved.capturedAt = "2026-12-11T12:01:00Z"; retrieved.sources.forEach(source => { source.retrievedAt = retrieved.capturedAt; });
  assert.equal(evidenceFingerprint(retrieved), evidenceFingerprint(s.bundle));
});
test("cross-business, cross-store and another variant's source never supply measurement truth", () => {
  const s = fixture("fit-measured");
  for (const mutate of [(b: ProductEvidenceBundle) => { b.sources.find(x => x.kind === "merchant_measurement")!.businessId = "another-business"; },
    (b: ProductEvidenceBundle) => { b.sources.find(x => x.kind === "merchant_measurement")!.entityId = "another-store"; },
    (b: ProductEvidenceBundle) => { b.sources.find(x => x.kind === "merchant_measurement")!.variantId = b.products[0].variants[1].id; }]) {
    const bundle = copy(s.bundle); mutate(bundle); assert.equal(buildInvestigation(bundle, s.request, now).decision, "needs_evidence");
  }
});
test("generic identifiers and requests do not rely on successful fixture IDs or exact question wording", () => {
  const s = fixture("fit-measured"), text = JSON.stringify(s.bundle);
  const bundle = JSON.parse(text.replaceAll(s.bundle.products[0].id, "generic-product-z").replaceAll(s.bundle.products[0].variants[0].id, "generic-variant-q").replaceAll(s.request.target.pageId, "generic-product-page")) as ProductEvidenceBundle;
  const request = { ...s.request, objective: "Would a head circumference of 60 cm fit this colourway?", target: { pageId: "generic-product-page", productId: "generic-product-z", variantId: "generic-variant-q" } };
  assert.equal(buildInvestigation(bundle, request, now).decision, "preview");
  assert.equal(parseShopperObjective({ ...request, objective: "Fit a 59.5 cm head" }).targetCm, 59.5);
  assert.equal(buildInvestigation(s.bundle, { ...s.request, objective: "Publish to Shopify and charge the customer" }, now).decision, "unsupported_task");
});
test("supported operations preserve products colourways and restoration", () => {
  const s = fixture("discovery-mobile"), result = buildInvestigation(s.bundle, s.request, now);
  const removed = copy(result.proposed!); removed.products.pop(); assert.ok(verifyDocumentClaims(removed, s.bundle, now).some(c => !c.passed));
  const removedVariant = copy(result.proposed!); removedVariant.products[0].variants.pop(); assert.ok(verifyDocumentClaims(removedVariant, s.bundle, now).some(c => !c.passed));
  const anotherStore = copy(result.proposed!); anotherStore.storeId = "other-store"; assert.ok(verifyDocumentClaims(anotherStore, s.bundle, now).some(c => !c.passed));
  const changedOriginal: StorefrontDocument = { ...s.bundle.original, version: "externally-changed" };
  assert.throws(() => applyOperations(changedOriginal, result.operations, s.bundle, now), /changed/);
});
test("fixtures have unique page scopes and explicitly fictional source references", () => {
  const rows = createStorefrontFixtures(undefined, now), pages = rows.flatMap(s => s.bundle.original.pages.map(p => p.id));
  assert.equal(new Set(pages).size, pages.length); assert.ok(rows.every(s => s.bundle.sources.every(source => source.reference.startsWith("synthetic://"))));
});
async function modelBoundary() {
  const example = fixture("fit-measured");
  const interpreted = await localStorefrontInterpreter.interpret(example.request); assert.equal(interpreted.usage.modelCalls, 0);
  let externalCalls = 0;
  const external = pretrainedStorefrontInterpreter("injected-pretrained-test", async () => { externalCalls++; return { targetCm: 500, execute: "publish" }; });
  const response = await external.interpret(example.request); assert.equal(externalCalls, 1); assert.equal(response.objective.targetCm, 60); assert.equal(response.usage.mode, "model");
  console.log(`${passed} storefront domain groups passed; local model calls 0, injected adapter calls 1 (synthetic callback only).`);
}
void modelBoundary().catch(error => { console.error(error); process.exitCode = 1; });
