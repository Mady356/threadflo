/**
 * Adversarial, compositional and metamorphic tests for grounded clause reasoning (semantics.ts).
 * Categories, names, vocabulary, units, layouts and sentence structures are generated here and appear in no benchmark
 * corpus. Each family asserts that a decision survives transformations that should not change it, and flips under
 * transformations that should. Synthetic knowledge graphs only; no browser, merchant data or model calls.
 */
import assert from "node:assert/strict";
import { decomposeObjective, evaluateSemantic, reconcileFindings } from "../lib/intelligence/storefront-v2/semantics";
import { validateClauseOutput } from "../lib/intelligence/storefront-v2/reasoning";
import type { Finding, GeneralObjective, KnowledgeGraph, ProductObservation } from "../lib/intelligence/storefront-v2/types";

type Opt = { options: Record<string, string>; price: number; currency?: string; available: boolean; state?: string };
type Spec = { name: string; url: string; page: string; variants: Opt[] };
const at = "2026-12-16T00:00:00.000Z";
function store(specs: Spec[], policies: Array<{ title: string; text: string }> = [], declared = "All prices in USD."): KnowledgeGraph {
  const k: KnowledgeGraph = { storefrontId: "synthetic", pages: [], products: [], policies: [], evidence: [], inspectedAt: at };
  k.pages.push({ id: "page-home", url: "https://shop.test/", title: "Home", kind: "home", text: declared, version: "v", evidenceIds: ["e-home"], links: [], controls: [], viewportIssues: [], loadMs: 1 });
  k.evidence.push({ id: "e-home", url: "https://shop.test/", pageVersion: "v", kind: "browser_display", text: declared, observedAt: at });
  specs.forEach((spec, p) => {
    const pid = `product-${p}`, product: ProductObservation = { id: pid, url: spec.url, pageId: `page-${p}`, name: spec.name, description: "", attributes: {}, variants: [], evidenceIds: [] };
    k.pages.push({ id: `page-${p}`, url: spec.url, title: spec.name, kind: "product", text: spec.page, version: "v", evidenceIds: [], links: [], controls: [], viewportIssues: [], loadMs: 1 });
    spec.variants.forEach((v, i) => {
      const vid = `${pid}-v${i}`, eid = `e-${p}-${i}`, label = Object.values(v.options).join(" / ");
      const status = v.available ? "In stock" : "Sold out", money = `$${(v.price / 100).toFixed(2)}`;
      k.evidence.push({ id: eid, url: spec.url, pageVersion: "v", kind: "browser_display", text: `${spec.name}\n${spec.page}\n${label}\n${money}\n${status}${v.state ? `\n${v.state}` : ""}`, observedAt: at, productId: pid, variantId: vid });
      product.variants.push({ id: vid, label, options: v.options, price: { amountMinor: v.price, currency: v.currency || "USD", evidenceIds: [eid] }, availability: v.available ? "available" : "sold_out",
        attributes: { ...v.options, price: money, availability: status, ...(v.state ? { visible_facts: v.state } : {}) }, evidenceIds: [eid] });
      product.evidenceIds.push(eid);
    });
    k.products.push(product);
  });
  policies.forEach((policy, i) => {
    const url = `https://shop.test/policies/${i}`;
    k.evidence.push({ id: `e-policy-${i}`, url, pageVersion: "v", kind: "browser_display", text: policy.text, observedAt: at });
    k.pages.push({ id: `page-policy-${i}`, url, title: policy.title, kind: "policy", text: policy.text, version: "v", evidenceIds: [`e-policy-${i}`], links: [], controls: [], viewportIssues: [], loadMs: 1 });
    k.policies.push({ id: `policy-${i}`, kind: /return/i.test(policy.title) ? "returns" : "shipping", url, title: policy.title, text: policy.text, evidenceIds: [`e-policy-${i}`] });
  });
  return k;
}
const ask = (text: string, k: KnowledgeGraph) => evaluateSemantic(decomposeObjective(text), k, { completeCoverage: true });
const selected = (r: ReturnType<typeof ask>, k: KnowledgeGraph) => r.evaluation.selectedVariantIds.map(id => k.products.flatMap(p => p.variants).find(v => v.id === id)!.label).sort();
let passed = 0; const failures: string[] = [];
function test(name: string, body: () => void) { try { body(); passed++; console.log(`PASS ${name}`); } catch (error) { failures.push(name); console.log(`FAIL ${name}: ${(error as Error).message.slice(0, 600)}`); } }

// ---- Family generators: vocabulary/name/unit/layout variants of the same underlying catalogue.
type Lex = { product: string; axisA: string; axisB: string; a: [string, string]; b: [string, string]; prop: string; unit: "cm" | "mm" };
const LEXICONS: Lex[] = [
  { product: "Heron paddle", axisA: "Blade", axisB: "Shaft", a: ["Touring", "Sprint"], b: ["Carbon", "Alloy"], prop: "shaft length", unit: "cm" },
  { product: "Quill grinder", axisA: "Burr", axisB: "Body", a: ["Conical", "Flat"], b: ["Black", "Steel"], prop: "hopper height", unit: "mm" },
  { product: "Lark harness", axisA: "Size", axisB: "Colour", a: ["Small", "Large"], b: ["Moss", "Rust"], prop: "girth reach", unit: "cm" },
];
const scale = (lex: Lex, cm: number) => lex.unit === "mm" ? `${cm * 10} mm` : `${cm} cm`;
type Layout = "table" | "label" | "prose" | "lines";
function catalogue(lex: Lex, layout: Layout, values: Record<string, number>, extra = ""): Spec {
  const combos: Array<[string, string]> = lex.a.flatMap(a => lex.b.map(b => [a, b] as [string, string]));
  const rows = combos.map(([a, b]) => ({ a, b, v: values[`${a}/${b}`] }));
  const cap = lex.prop[0].toUpperCase() + lex.prop.slice(1);
  const body = layout === "table" ? `${lex.axisA} ${lex.axisB} ${cap}\n${rows.map(r => `${r.a} ${r.b} ${scale(lex, r.v)}`).join("\n")}`
    : layout === "label" ? rows.map(r => `${cap}: ${r.a} ${r.b} ${scale(lex, r.v)}`).join("\n")
    : layout === "prose" ? rows.map(r => `The ${r.a} ${r.b} version has a ${lex.prop} of ${scale(lex, r.v)}.`).join(" ")
    : rows.map(r => `${r.a} ${r.b} ${lex.prop}\n${scale(lex, r.v)}`).join("\n");
  return { name: lex.product, url: `https://shop.test/${lex.product.split(" ")[0].toLowerCase()}`, page: `${body}${extra ? `\n${extra}` : ""}`,
    variants: combos.map(([a, b], i) => ({ options: { [lex.axisA.toLowerCase()]: a, [lex.axisB.toLowerCase()]: b }, price: 3000 + i * 500, available: i !== 1 })) };
}
const base = (lex: Lex) => ({ [`${lex.a[0]}/${lex.b[0]}`]: 110, [`${lex.a[0]}/${lex.b[1]}`]: 115, [`${lex.a[1]}/${lex.b[0]}`]: 120, [`${lex.a[1]}/${lex.b[1]}`]: 125 });

for (const lex of LEXICONS) for (const layout of ["table", "label", "prose", "lines"] as Layout[]) {
  const values = base(lex), k = store([catalogue(lex, layout, values)]);
  const [a0, a1] = lex.a, [b0, b1] = lex.b;
  test(`[${lex.product}/${layout}] exact value question binds to the named option across paraphrases`, () => {
    for (const q of [`What is the ${lex.prop} of the ${a1} ${b0} ${lex.product}?`, `Tell me the ${lex.prop} for the ${lex.product} in ${a1} with ${b0}.`, `For the ${b0} ${a1} ${lex.product}, what ${lex.prop} does it have?`]) {
      const r = ask(q, k);
      assert.equal(r.evaluation.outcome, "successful", `${q} → ${r.evaluation.summary}`);
      assert.deepEqual(selected(r, k), [`${a1} / ${b0}`], q);
      assert.match(r.evaluation.summary, new RegExp(lex.unit === "mm" ? "1200 mm" : "120 cm"), q);
    }
  });
  test(`[${lex.product}/${layout}] numeric discovery follows thresholds, units and exclusions`, () => {
    const atLeast = lex.unit === "mm" ? "1180 mm" : "118 cm";
    const r = ask(`Which ${lex.product} has a ${lex.prop} of at least ${atLeast}? Leave out ${b1}.`, k);
    assert.deepEqual(selected(r, k), [`${a1} / ${b0}`], r.evaluation.summary);
    // Changed measurement crosses the threshold: the decision must flip.
    const moved = store([catalogue(lex, layout, { ...values, [`${a1}/${b0}`]: 117, [`${a0}/${b0}`]: 119 })]);
    assert.deepEqual(selected(ask(`Which ${lex.product} has a ${lex.prop} of at least ${atLeast}? Leave out ${b1}.`, moved), moved), [`${a0} / ${b0}`]);
    // Equivalent unit restatement: 1.18 m ≡ 118 cm.
    assert.deepEqual(selected(ask(`Which ${lex.product} has a ${lex.prop} of at least 1.18 m? Leave out ${b1}.`, k), k), [`${a1} / ${b0}`]);
  });
  test(`[${lex.product}/${layout}] values that differ between options are not a conflict; a same-option contradiction is`, () => {
    assert.equal(ask(`What is the ${lex.prop} of the ${a0} ${b1} ${lex.product}?`, k).conflicts.length, 0);
    const contradicted = store([catalogue(lex, layout, values, `Workshop note for ${a0} ${b1}: ${lex.prop} is ${scale(lex, 140)}.`)]);
    const r = ask(`What is the ${lex.prop} of the ${a0} ${b1} ${lex.product}?`, contradicted);
    assert.equal(r.evaluation.outcome, "blocked", r.evaluation.summary); assert.ok(r.conflicts.length > 0);
    assert.equal(ask(`What is the ${lex.prop} of the ${a1} ${b0} ${lex.product}?`, contradicted).conflicts.length, 0, "conflict must stay scoped to its option");
  });
}

// ---- Option permutation: swapping which option holds a property moves the answer with it.
test("Swapped variants: the boolean property follows its own option, never the default", () => {
  const spec = (good: string): Spec => ({ name: "Tarn stove", url: "https://shop.test/tarn", page: `Burner Fuel Notes\nCompact Gas ${good === "Gas" ? "includes a windscreen" : "no windscreen included"}\nCompact Spirit ${good === "Spirit" ? "includes a windscreen" : "no windscreen included"}`,
    variants: [{ options: { burner: "Compact", fuel: "Gas" }, price: 4000, available: true }, { options: { burner: "Compact", fuel: "Spirit" }, price: 4200, available: true }] });
  for (const good of ["Gas", "Spirit"]) {
    const k = store([spec(good)]);
    assert.deepEqual(selected(ask("Is there a Tarn stove that includes a windscreen?", k), k), [`Compact / ${good}`]);
    assert.deepEqual(selected(ask("I need a Tarn stove with a windscreen included.", k), k), [`Compact / ${good}`]);
  }
});
// ---- Negation and OR semantics with unfamiliar materials.
test("Negations: without / -free / free of A and B / avoid, plus OR inclusion", () => {
  const k = store([{ name: "Wren brush", url: "https://shop.test/wren", page: "Bristle Handle Materials\nSoft Oak Bristles are boar hair; handle is oak\nFirm Oak Bristles are nylon; no animal hair\nSoft Beech Free of boar hair and horsehair; bristles are agave fibre",
    variants: [{ options: { bristle: "Soft", handle: "Oak" }, price: 1800, available: true }, { options: { bristle: "Firm", handle: "Oak" }, price: 1800, available: true }, { options: { bristle: "Soft", handle: "Beech" }, price: 2100, available: true }] }]);
  assert.deepEqual(selected(ask("Which Wren brush contains boar hair or horsehair? I need one with at least one of those.", k), k), ["Soft / Oak"]);
  assert.deepEqual(selected(ask("I want a Wren brush without boar hair, with a Beech handle.", k), k), ["Soft / Beech"]);
  const none = ask("Is there a Wren brush with horsehair bristles?", k);
  assert.notEqual(none.evaluation.outcome, "successful", none.evaluation.summary);
});
// ---- Conditional policy applicability: changing the shopper's stated situation flips the answer.
test("Conditional policies: exceptions, windows and who pays follow the stated situation", () => {
  const k = store([{ name: "Moth kite", url: "https://shop.test/moth", page: "Span Colour\nA delta kite.", variants: [{ options: { span: "Large", colour: "Red" }, price: 5000, available: true }] }],
    [{ title: "Returns", text: "Unflown kites can be returned within 21 days of delivery. Kites with custom lettering are final sale. Kites that have been flown cannot be returned. The buyer pays return postage." }]);
  const lettered = ask("If I add custom lettering to the Large Red Moth kite, can I send it back within 14 days?", k);
  assert.match(lettered.evaluation.summary, /\bNo\b.*final sale/i, lettered.evaluation.summary);
  const flown = ask("I flew the Moth kite twice and changed my mind. Can I return it?", k);
  assert.match(flown.evaluation.summary, /\bNo\b/, flown.evaluation.summary);
  const late = ask("Can I return an unflown Moth kite 30 days after delivery?", k);
  assert.match(late.evaluation.summary, /outside the window|No/i, late.evaluation.summary);
  const plain = ask("Can I return an unflown Moth kite within 10 days for free?", k);
  assert.match(plain.evaluation.summary, /not free/i, plain.evaluation.summary);
});
// ---- Missing evidence is kept separate from interpreter limits.
test("Missing evidence: explicitly unpublished vs not stated are both answered as merchant gaps", () => {
  const k = store([{ name: "Pike lantern", url: "https://shop.test/pike", page: "Body Size\nRuntime is not published for the Mini lantern.\nMini Brass 200 lumens\nTall Brass 350 lumens",
    variants: [{ options: { body: "Brass", size: "Mini" }, price: 3000, available: true }, { options: { body: "Brass", size: "Tall" }, price: 3600, available: true }] }]);
  const r = ask("How many hours does the Mini Brass Pike lantern run?", k);
  assert.equal(r.evaluation.outcome, "successful", r.evaluation.summary); assert.match(r.evaluation.summary, /not published/i);
  const absent = ask("What is the waterproof rating of the Tall Brass Pike lantern?", k);
  assert.match(absent.evaluation.summary, /not (?:stated|published)|leaves it missing/i, absent.evaluation.summary);
  assert.doesNotMatch(absent.evaluation.summary, /interpret/i);
});
// ---- Targeted clarification, and its near-miss that must not ask.
test("Clarification only when a shopper-owned measurement is missing", () => {
  const k = store([{ name: "Gull wetsuit", url: "https://shop.test/gull", page: "Size\nGarment chest: S 92 cm; M 100 cm; L 108 cm",
    variants: ["S", "M", "L"].map((size, i) => ({ options: { size, thickness: "3 mm" }, price: 9000 + i * 500, available: true })) }]);
  const vague = ask("Which Gull wetsuit size will fit my chest snugly?", k);
  assert.equal(vague.evaluation.outcome, "ambiguous"); assert.match(vague.clarification || "", /chest/);
  const answerable = ask("Which Gull wetsuit size has a garment chest of at least 100 cm and costs under $96?", k);
  assert.notEqual(answerable.evaluation.outcome, "ambiguous", answerable.evaluation.summary);
  assert.deepEqual(selected(answerable, k), ["M / 3 mm"]);
});
test("A bare dollar sign without a declared currency asks instead of assuming", () => {
  const spec: Spec = { name: "Ibis kettle", url: "https://shop.test/ibis", page: "Finish\nMatte", variants: [{ options: { finish: "Matte", size: "1 L" }, price: 4000, currency: "USD", available: true }] };
  assert.equal(ask("Is there an Ibis kettle under $50?", store([spec], [], "Welcome")).evaluation.outcome, "ambiguous");
  assert.equal(ask("Is there an Ibis kettle under $50?", store([spec])).evaluation.outcome, "successful");
});
// ---- Comparison of two products and a comparative question.
test("Comparison binds each named product and answers the comparative", () => {
  const k = store([
    { name: "Fen tent", url: "https://shop.test/fen", page: "Packed weight: 1.9 kg", variants: [{ options: { berth: "Two", fly: "Green" }, price: 21000, available: true }] },
    { name: "Bog tent", url: "https://shop.test/bog", page: "Packed weight: 2300 g", variants: [{ options: { berth: "Two", fly: "Grey" }, price: 18000, available: false }] },
  ]);
  const r = ask("Compare the Fen tent and the Bog tent: what does each weigh, which is cheaper, and can I order them today?", k);
  assert.deepEqual(selected(r, k).length, 2, r.evaluation.summary);
  assert.match(r.evaluation.summary, /Lowest: Bog tent/); assert.match(r.evaluation.summary, /1\.9 kg/); assert.match(r.evaluation.summary, /2300 g/);
});
// ---- Measured-use compatibility from the shopper's stated situation.
test("Measured-use: a stated device size is checked against the product's published limit", () => {
  const k = store([{ name: "Rook sleeve", url: "https://shop.test/rook", page: "Size\nSmall fits tablets up to 11 inches\nLarge fits tablets up to 13 inches",
    variants: [{ options: { size: "Small", colour: "Ink" }, price: 2500, available: true }, { options: { size: "Large", colour: "Ink" }, price: 2900, available: true }] }]);
  assert.deepEqual(selected(ask("I have a 12-inch tablet. Which Rook sleeve should I buy?", k), k), ["Large / Ink"]);
  assert.deepEqual(selected(ask("I have a 10-inch tablet. Which Rook sleeve should I buy?", k), k), ["Large / Ink", "Small / Ink"]);
});
// ---- No false merchant defects.
test("Findings: cross-option differences and answered facts never become merchant defects", () => {
  const lex = LEXICONS[0], k = store([catalogue(lex, "table", base(lex))]);
  const r = ask(`What is the ${lex.prop} of the ${lex.a[0]} ${lex.b[0]} ${lex.product}?`, k);
  const fake = (category: Finding["category"]): Finding => ({ id: category, category, classification: "missing_product_fact", title: "x", pageUrls: [], productIds: ["product-0"], variantIds: ["product-0-v0"], objective: "x", observedBehavior: "x", evidenceIds: [], internalEvidenceIds: [], whyItMayMatter: "", alternativeExplanations: [], observationConfidence: "low", explanationConfidence: "low", potentialMerchantImpact: { status: "unmeasured", description: "" }, recommendation: "", feasibility: "implementation_required", missingInformation: [], verification: "", priority: { level: "low", reasons: [], observedSeverity: "informational", measuredFrequency: null, demandEvidence: null, effort: "unknown", reversible: true, adverseEffects: [] }, rootCauseKey: category });
  const kept = reconcileFindings([fake("conflicting_information"), fake("missing_product_information"), fake("mobile_interaction")], r, { text: "x" } as GeneralObjective, k);
  assert.deepEqual(kept.map(f => f.category), ["mobile_interaction"]);
});
// ---- Compound hard constraints are atomic: price never short-circuits a measured or property predicate.
test("Compound constraint: stock, price and a single measured statement are each checked", () => {
  const k = store([{ name: "Kestrel visor", url: "https://shop.test/kestrel", page: "A sun visor with an adjustable strap.\nHead circumference\n54–58 cm",
    variants: [{ options: { colour: "Sand" }, price: 2000, available: true }, { options: { colour: "Slate" }, price: 2000, available: false }] }]);
  assert.deepEqual(selected(ask("Find an available sand adjustable visor under $30 that fits a 57 cm head.", k), k), ["Sand"]);
  const tooBig = ask("Find an available sand adjustable visor under $30 that fits a 60 cm head.", k);
  assert.deepEqual(selected(tooBig, k), []); assert.equal(tooBig.evaluation.outcome, "no_qualifying_product", tooBig.evaluation.summary);
  assert.ok(tooBig.requirements.length >= 4, "identity, stock, price and measured-fit requirements are separate");
});
// ---- Model-assisted clause interpretation is bounded and independently checked.
test("Model clauses: exact spans only, no invented numbers or terms, no dropped hard clauses", () => {
  const text = "Which Heron paddle costs under $40 and is in stock? Avoid Alloy.", det = decomposeObjective(text);
  const good = { discovery: true, clauses: [{ role: "hard", text: "costs under $40", terms: [] }, { role: "hard", text: "is in stock", terms: ["stock"], answer: "availability" }, { role: "exclusion", text: "Avoid Alloy", terms: ["Alloy"] }, { role: "question", text: "Which Heron paddle", terms: ["Heron", "paddle"], answer: "selection" }] };
  const ok = validateClauseOutput(good, text, det, "synthetic_replay");
  assert.ok(ok); assert.equal(ok!.clauses[0].money?.amountMinor, 4000, "money is re-derived from the span, not trusted from the model");
  assert.equal(validateClauseOutput({ ...good, clauses: [{ role: "hard", text: "costs under $30", terms: [] }, ...good.clauses.slice(1)] }, text, det, "synthetic_replay"), null, "non-substring span rejected");
  assert.equal(validateClauseOutput({ ...good, clauses: [{ role: "hard", text: "is in stock", terms: ["waterproof"] }] }, text, det, "synthetic_replay"), null, "invented term rejected");
  assert.equal(validateClauseOutput({ ...good, clauses: good.clauses.filter(c => c.role !== "exclusion") }, text, det, "synthetic_replay"), null, "dropping a hard exclusion is rejected");
});

console.log(`${passed}/${passed + failures.length} semantic generalization groups passed (synthetic, ${LEXICONS.length} unseen lexicons × 4 layouts; model calls 0)`);
if (failures.length) process.exitCode = 1;
