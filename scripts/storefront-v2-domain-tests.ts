import assert from "node:assert/strict";
import { parseObjective, moneyMinor, suggestReviewObjectives } from "../lib/intelligence/storefront-v2/objectives";
import { currentEvidence, diagnoseInvestigation, evaluateObjective } from "../lib/intelligence/storefront-v2/diagnosis";
import { emptyModelUsage, enrichFindings, interpretObjective, suggestAction, validateBudget, validateObjectiveOutput } from "../lib/intelligence/storefront-v2/reasoning";
import { createAuthorizedResponsesReasoner } from "../lib/server/storefront-model-provider";
import type { KnowledgeGraph, StorefrontReasoner } from "../lib/intelligence/storefront-v2/types";

async function main() {
let passed = 0;
const test = async (name: string, run: () => unknown | Promise<unknown>) => { await run(); passed++; console.log(`PASS ${name}`); };
const now = new Date().toISOString(), expires = new Date(Date.now() + 3600000).toISOString();
const url = "http://localhost:3999/example/products/orbit";
const graph: KnowledgeGraph = {
  storefrontId: "independent-test", inspectedAt: now,
  pages: [{ id: "page", url, title: "Orbit cap", kind: "product", text: "Orbit cap Black adjustable cotton. Head circumference 56–62 cm. ₹1,200. In stock.", version: "v1", evidenceIds: ["display"], links: [], controls: [], viewportIssues: [], loadMs: 20 }],
  products: [{ id: "url-product", url, pageId: "page", name: "Orbit cap", category: "cap", description: "Cotton cap with adjustable closure; designed for travel.", attributes: { material: "cotton", intended_use: "travel" }, evidenceIds: ["display"], variants: [
    { id: "black", label: "Black", options: { Colour: "Black" }, attributes: { closure: "adjustable", material: "cotton", intended_use: "travel", description: "Cotton cap with adjustable closure; designed for travel." }, availability: "available", price: { amountMinor: 120000, currency: "INR", evidenceIds: ["display"] }, measurements: [{ kind: "head_circumference", min: 56, max: 62, unit: "cm", evidenceIds: ["display"] }], evidenceIds: ["display"] },
    { id: "white", label: "White", options: { Colour: "White" }, attributes: { closure: "adjustable" }, availability: "sold_out", price: { amountMinor: 90000, currency: "INR", evidenceIds: ["white-display"] }, measurements: [], evidenceIds: ["white-display"] },
  ] }], policies: [], evidence: [
    { id: "display", url, pageVersion: "v1", kind: "browser_display", text: "Black / ₹1,200 / In stock / 56–62 cm", observedAt: now },
    { id: "white-display", url, pageVersion: "v1-white", kind: "browser_display", text: "White / ₹900 / Sold out", observedAt: now },
  ],
};
const clone = () => structuredClone(graph);
await test("Composable objective preserves simultaneous category, colour, price, stock, closure, fit and intended-use constraints", () => {
  const objective = parseObjective("Find an available black adjustable cap below ₹1,500 that fits a 60 cm head for travel.");
  for (const kind of ["category", "colour", "price", "availability", "attribute", "fit", "use"]) assert.ok(objective.requirements.some(r => r.kind === kind), kind);
  assert.equal(objective.requirements.find(r => r.kind === "price")?.value, 150000);
  assert.equal(objective.requirements.find(r => r.kind === "price")?.operator, "lt");
  const evaluation = evaluateObjective(objective, graph, { completeCoverage: true });
  assert.equal(evaluation.outcome, "successful"); assert.deepEqual(evaluation.selectedVariantIds, ["black"]);
});
await test("Monetary parsing is exact; currency and subjective ambiguity remain explicit", () => {
  assert.equal(moneyMinor("1,499.99"), 149999); assert.equal(moneyMinor("1.001"), null);
  const objective = parseObjective("Find an affordable lamp under $100."); assert.ok(objective.ambiguities.length); assert.equal(objective.requirements.find(r => r.kind === "price")?.currency, undefined);
  assert.equal(parseObjective("Find a mug between ₹500 and ₹900").requirements.find(r => r.kind === "price")?.maxValue, 90000);
  assert.equal(parseObjective("Find a black cap, preferably cotton").requirements.find(r => r.kind === "colour")?.hard, true);
  assert.equal(parseObjective("Find a black cap, preferably cotton").requirements.find(r => r.key === "material")?.hard, false);
});
await test("Information tasks may establish a negative fit answer; shopper constraints cannot be invented by a replay", () => {
  const excluding = clone(); excluding.products[0].variants[0].measurements![0].max = 58;
  assert.equal(evaluateObjective(parseObjective("Can a shopper determine whether this cap fits a 60 cm head?"), excluding, { completeCoverage: true }).outcome, "successful");
  assert.equal(evaluateObjective(parseObjective("Find an available black cap that fits a 60 cm head"), excluding, { completeCoverage: true }).outcome, "no_qualifying_product");
  const text = "Find a cap under ₹1,500 that fits a 60 inch head";
  const wrap = (requirement: unknown) => ({ intent: "find", requirements: [requirement], ambiguities: [] });
  assert.equal(validateObjectiveOutput(wrap({ kind: "price", key: "price", value: 6000, currency: "INR", operator: "lte", hard: true, sourceText: text, evidenceRequired: [] }), text, "synthetic_replay", "test"), null);
  assert.equal(validateObjectiveOutput(wrap({ kind: "fit", key: "head_circumference", value: 60, unit: "cm", operator: "contains", hard: true, sourceText: text, evidenceRequired: [] }), text, "synthetic_replay", "test"), null);
  assert.equal(validateObjectiveOutput(wrap({ kind: "colour", key: "colour", value: "purple", operator: "is", hard: true, sourceText: text, evidenceRequired: [] }), text, "synthetic_replay", "test"), null);
  assert.equal(validateObjectiveOutput(wrap({ kind: "category", value: "cap", operator: "is", hard: true, sourceText: "phantom merchant text", evidenceRequired: [] }), text, "synthetic_replay", "test"), null);
});
await test("Exact variants do not borrow another colourway price, availability or measurement", () => {
  const value = evaluateObjective(parseObjective("Find an available white cap below ₹1,000 that fits a 60 cm head"), graph, { completeCoverage: true });
  assert.equal(value.selectedVariantIds.length, 0);
  assert.ok(value.candidates.find(v => v.variantId === "white")!.checks.some(c => c.status === "unknown" && /missing/.test(c.reason)));
});
await test("Exclusions require positive facts and missing measurements never derive from adjustable/photos", () => {
  const without = clone(); without.products[0].attributes = {}; without.products[0].description = "Product photograph of an adjustable cap"; without.products[0].variants[0].measurements = [];
  const value = evaluateObjective(parseObjective("Find an available cap without leather that fits a 60 cm head"), without, { completeCoverage: true });
  assert.equal(value.outcome, "evidence_unavailable"); assert.equal(value.selectedVariantIds.length, 0);
  assert.ok(diagnoseInvestigation({ objective: parseObjective("Can this cap fit a 60 cm head?"), knowledge: without, journey: [] }).some(f => f.category === "missing_product_information"));
});
await test("Current scoped internal facts preserve conflicts; wrong variants and stale sources cannot resolve them", () => {
  const value = clone(); value.evidence.push({ id: "internal-price", url, pageVersion: "merchant-3", kind: "internal_record", text: "Authorized price 1390 INR", observedAt: now, recordedAt: now, validUntil: expires, verified: true, variantLabel: "Black", field: "price", value: 1390, unit: "INR" });
  const objective = parseObjective("Find an available black cap under ₹1,500");
  assert.equal(evaluateObjective(objective, value, { completeCoverage: true }).outcome, "blocked");
  assert.ok(diagnoseInvestigation({ objective, knowledge: value, journey: [] }).some(f => f.category === "price_inconsistency" && f.internalEvidenceIds.includes("internal-price")));
  value.evidence.at(-1)!.variantLabel = "White";
  assert.equal(evaluateObjective(objective, value, { completeCoverage: true }).outcome, "successful");
  value.evidence.at(-1)!.validUntil = "2020-01-01T00:00:00.000Z"; assert.equal(currentEvidence(value.evidence.at(-1)!), false);
});
await test("Successful existing task has no invented recommendation; browser failure is distinct from friction", () => {
  const objective = parseObjective("Find an available black cap below ₹1,500");
  const value = evaluateObjective(objective, graph, { completeCoverage: true });
  assert.equal(diagnoseInvestigation({ objective, knowledge: graph, evaluation: value, journey: [] }).length, 0);
  assert.equal(evaluateObjective(objective, graph, { automationError: "timeout" }).outcome, "inspection_failed");
});
await test("General review tasks derive from the observed graph across categories", () => {
  const home = clone(); home.products[0].category = "lamp"; home.products[0].name = "Reading luminaire";
  const tasks = suggestReviewObjectives(home, 3); assert.equal(tasks.length, 3); assert.ok(tasks.some(t => /return/.test(t.objective))); assert.ok(tasks.every(t => !/cap|head circumference/.test(t.objective)));
});
await test("Literal product names/options, size aliases and explicit page currency binding preserve unfamiliar requirements", () => {
  const value = clone(); value.products[0].name = "Basin Shirt"; value.products[0].category = "shirt"; value.products[0].attributes = { material: "linen" }; value.products[0].variants = [{ ...value.products[0].variants[0], id: "sage-m", label: "Sage / M", options: { Colour: "Sage", Size: "M" }, attributes: { material: "linen" }, price: { amountMinor: 8800, currency: "USD", evidenceIds: ["display"] } }];
  value.pages[0].text += " Prices in US dollars."; value.evidence[0].text = "Basin Shirt Sage / M $88. In stock. Prices in US dollars.";
  const objective = parseObjective("Find the Sage Basin Shirt in medium, available for less than $100.");
  assert.ok(objective.requirements.some(r => r.key === "product_query" && String(r.value).includes("Sage"))); assert.ok(objective.requirements.some(r => r.key === "size"));
  assert.equal(evaluateObjective(objective, value, { completeCoverage: true }).outcome, "successful");
  value.products[0].variants[0].options.Colour = "Sand"; value.products[0].variants[0].label = "Sand / M";
  assert.equal(evaluateObjective(objective, value, { completeCoverage: true }).selectedVariantIds.length, 0);
});
await test("Care absence and public contradictory claims cannot be reported as a successful decision", () => {
  const care = clone(); care.products[0].name = "Vela Mug"; care.products[0].category = "mug"; care.products[0].description = "Dishwasher suitability has not been published. Care guide."; care.products[0].attributes = {};
  assert.equal(evaluateObjective(parseObjective("Can I put the Vela Mug in a dishwasher? I need an explicit care statement before buying."), care, { completeCoverage: true }).outcome, "evidence_unavailable");
  const conflicting = clone(); conflicting.products[0].description = "Our waterproof cap. Weather protection: not waterproof."; conflicting.products[0].variants[0].attributes.description = conflicting.products[0].description;
  const objective = parseObjective("Does this cap's waterproof information agree?"); const evaluation = evaluateObjective(objective, conflicting, { completeCoverage: true });
  assert.equal(evaluation.outcome, "blocked"); assert.ok(diagnoseInvestigation({ objective, knowledge: conflicting, journey: [], evaluation }).some(f => f.category === "conflicting_information"));
});
await test("Sorting success requires a recorded interaction and selected visible state; missing-page content differs from automation failure", () => {
  const value = clone(); value.pages[0].controls = [{ id: "sort", role: "combobox", name: "Sort price", value: "asc", options: [{ value: "asc", label: "Price low to high" }] }];
  const objective = parseObjective("Show black caps sorted from lowest price upward.");
  assert.notEqual(evaluateObjective(objective, value, { completeCoverage: true }).outcome, "successful");
  assert.equal(evaluateObjective(objective, value, { completeCoverage: true, journey: [{ id: "step", action: "select_option", target: "sort", reason: "Select requested price ordering", url, depth: 0, elapsedMs: 10, evidenceIds: ["display"], outcome: "succeeded" }] }).outcome, "successful");
  value.pages[0].status = 503; value.products = []; assert.equal(evaluateObjective(objective, value).outcome, "evidence_unavailable"); assert.equal(evaluateObjective(objective, value, { automationError: "transport stop" }).outcome, "inspection_failed");
});
await test("Current internal evidence remains valid across its declared period and price/status decoration does not change exact variant identity", () => {
  const value = clone(); value.products[0].variants[0].label = "Black — ₹1,200 — Available"; value.products[0].variants[0].options = { Colourway: "Black — ₹1,200 — Available" };
  value.evidence.push({ id: "source", url, pageVersion: "merchant-4", kind: "internal_record", observedAt: new Date(Date.now() - 3 * 86400000).toISOString(), validUntil: expires, verified: true, variantLabel: "Black", text: "Confirmed current selected-variant price", field: "price", value: 1390, unit: "INR" });
  assert.equal(currentEvidence(value.evidence.at(-1)!), true);
  assert.equal(evaluateObjective(parseObjective("Find an available black cap under ₹1,500"), value, { completeCoverage: true }).outcome, "blocked");
  value.evidence.at(-1)!.variantLabel = "Black / M";
  assert.equal(evaluateObjective(parseObjective("Find an available black cap under ₹1,500"), value, { completeCoverage: true }).outcome, "successful");
});
await test("Positive existence succeeds without catalogue coverage; negative absence and selected variants stay bounded", () => {
  const objective = parseObjective("Find an available black cap under ₹1,500");
  assert.equal(evaluateObjective(objective, graph, { completeCoverage: false }).outcome, "successful");
  assert.notEqual(evaluateObjective(parseObjective("Find an available white cap"), graph, { completeCoverage: false }).outcome, "no_qualifying_product");
  const specific = evaluateObjective(parseObjective("Can this cap fit a 60 cm head?"), graph, { selectedProductIds: ["url-product"], selectedVariantIds: ["white"] });
  assert.equal(specific.selectedVariantIds.length, 0); assert.equal(specific.candidates.length, 1); assert.equal(specific.candidates[0].variantId, "white");
});
await test("Purchase intent needs availability and measurement ease does not become a monetary limit", () => {
  const buy = parseObjective("Can I buy the white cap under ₹1,000 today?"); assert.ok(buy.requirements.some(r => r.kind === "availability")); assert.equal(evaluateObjective(buy, graph, { completeCoverage: true }).selectedVariantIds.length, 0);
  const comparison = parseObjective("Compare medium Cloud Shirt and medium Grove Shirt for a 104 cm body chest. I need at least 8 cm of ease.");
  assert.equal(comparison.requirements.some(r => r.kind === "price"), false); assert.ok(!comparison.ambiguities.some(a => /currency/.test(a))); assert.equal(comparison.requirements.find(r => r.key === "ease")?.context?.referenceValue, 104);
  const clothing = clone(); clothing.products[0].name = "Cloud Shirt"; clothing.products[0].category = "shirt"; clothing.products[0].variants = [{...clothing.products[0].variants[0], options:{Size:"M"},attributes:{"garment chest (cm)":"112"}}];
  const simple = parseObjective("Find a medium shirt for a 104 cm body chest with at least 8 cm of ease.");
  assert.equal(evaluateObjective(simple, clothing, {completeCoverage:true}).outcome,"successful");
});
await test("Exact external savings cannot be silently reduced to a category match", () => {
  const objective = parseObjective("Tell me the exact amount I will save on my next electricity bill by buying a lamp instead of my present lamp.");
  assert.equal(objective.intent, "unsupported"); assert.ok(objective.requirements.some(r => r.key === "external_calculation")); assert.equal(evaluateObjective(objective, graph).outcome, "unsupported");
});
await test("Internal source conflicts affect only relevant constraints and current variant descriptions stay isolated", () => {
  const value = clone(); value.evidence.push({ id: "price-conflict",url,pageVersion:"merchant-9",kind:"internal_record",text:"Current exact price",observedAt:now,validUntil:expires,verified:true,variantLabel:"Black",field:"price",value:1390,unit:"INR" });
  assert.equal(evaluateObjective(parseObjective("Find an available black cap"),value,{completeCoverage:true}).outcome,"successful");
  assert.equal(evaluateObjective(parseObjective("Find an available black cap under ₹1,500"),value,{completeCoverage:true}).outcome,"blocked");
  value.products[0].description="An adjustable cotton cap"; value.products[0].variants[1].attributes={description:"A fixed cap made of wool"};
  const white = evaluateObjective(parseObjective("Find a white adjustable cap"),value,{selectedVariantIds:["white"]}); assert.equal(white.selectedVariantIds.length,0);
});
await test("Search success needs actual result evidence and empty homepages do not invent observed product names", () => {
  const value = clone(); value.pages.push({...value.pages[0],id:"search",kind:"search",url:"http://localhost:3999/example/search?q=orbit",text:"No results",links:[],evidenceIds:["search-display"]}); value.evidence.push({id:"search-display",url:value.pages[1].url,pageVersion:"search-v1",kind:"browser_display",text:"No results",observedAt:now});
  assert.notEqual(evaluateObjective(parseObjective('Search for "Orbit"'),value).outcome,"successful");
  const home = clone();home.products=[];home.pages[0].kind="home";home.pages[0].controls=[{id:"q",role:"searchbox",name:"Search"}]; assert.ok(suggestReviewObjectives(home).every(task=>!task.objective.includes("observed product name")));
});
await test("Generated review tasks have no role-word product selector and explicit negative material statements satisfy exclusions", () => {
  const task=suggestReviewObjectives(graph)[0]; const objective=parseObjective(task.objective); assert.ok(!objective.requirements.some(r=>r.key==="product_query")); assert.equal(evaluateObjective(objective,graph).outcome,"successful");
  const value=clone();value.products[0].variants[0].attributes.material="Polyurethane; no leather"; assert.equal(evaluateObjective(parseObjective("Find an available black cap without leather"),value).outcome,"successful");
  value.products[0].variants[0].attributes.material="Cotton blend"; assert.equal(evaluateObjective(parseObjective("Find an available black cap without leather"),value).outcome,"evidence_unavailable");
});
await test("A discovery suggestion cannot claim a supported local bridge from public attributes alone", () => {
  const value=clone();value.products[0].variants[0].attributes.closure="unknown";value.products[0].description="A cotton cap";value.pages[0].kind="collection";
  const objective=parseObjective("Find an available black adjustable cap under ₹1,500"),journey=Array.from({length:3},(_,i)=>({id:`link-${i}`,action:"follow_link" as const,target:url,reason:"Follow a product link",url,depth:1,elapsedMs:i,evidenceIds:["display"],outcome:"succeeded" as const}));
  assert.ok(!diagnoseInvestigation({objective,knowledge:value,journey}).some(f=>f.category==="filtering_limitation"),"Path length alone cannot establish a filtering recommendation");
  const explicitFilters=parseObjective("Find an available black adjustable cap under ₹1,500 using filters");
  const findings=diagnoseInvestigation({objective:explicitFilters,knowledge:value,journey});assert.ok(findings.some(f=>f.category==="filtering_limitation"));assert.ok(findings.filter(f=>f.category==="filtering_limitation").every(f=>f.feasibility==="implementation_required"));
});
await test("Prototype-like model keys and values remain inert and cannot crash dictionary lookups", () => {
  const merchant="Find a black cap",base=parseObjective(merchant);
  for(const hostile of ["__proto__","constructor","prototype","toString","hasOwnProperty"]){
    for(const kind of ["category","attribute","information"] as const){const objective={...base,requirements:[{id:"hostile",kind,key:hostile,operator:"contains" as const,value:kind==="category"?hostile:"black",hard:true,sourceText:merchant,evidenceRequired:["visible evidence"]}]};assert.doesNotThrow(()=>evaluateObjective(objective,graph,{completeCoverage:true}));}
    assert.doesNotThrow(()=>validateObjectiveOutput({intent:"find",requirements:[{kind:"category",operator:"is",value:hostile,hard:true,sourceText:merchant,evidenceRequired:[]}],ambiguities:[]},merchant,"synthetic_replay","hostile-test"));
    assert.equal(validateObjectiveOutput({intent:"find",requirements:[{kind:"attribute",key:hostile,operator:"contains",value:"black",hard:true,sourceText:merchant,evidenceRequired:[]}],ambiguities:[]},merchant,"synthetic_replay","hostile-test"),null);
  }
  assert.equal(({} as Record<string, unknown>).polluted,undefined);
});
await test("Query-identified products never borrow authorized facts from another query identity", () => {
  const value = clone(); value.products[0].url = "http://localhost:3999/example/item?id=B";
  value.pages[0].url=value.products[0].url;
  for(const source of value.evidence)if(source.kind==="browser_display")source.url=value.products[0].url;
  value.evidence.push({id:"query-A",url:"http://localhost:3999/example/item?id=A",pageVersion:"merchant-A",kind:"internal_record",text:"Authorized price",observedAt:now,validUntil:expires,verified:true,variantLabel:"Black",field:"price",value:1390,unit:"INR"});
  assert.equal(evaluateObjective(parseObjective("Find an available black cap under ₹1,500"),value).outcome,"successful");
  value.evidence.at(-1)!.url = value.products[0].url + "#details";
  assert.equal(evaluateObjective(parseObjective("Find an available black cap under ₹1,500"),value).outcome,"blocked");
});
await test("Compound selected options and explicit page currency resolve names and prices without physical inference", () => {
  const value=clone();value.products[0].name="Cove Shirt";value.products[0].category="shirt";value.products[0].attributes={};value.products[0].variants=[{...value.products[0].variants[0],label:"Moss / M",options:{choice:"Moss / M"},attributes:{price:"$88",material:"cotton"},price:undefined,measurements:[]}];
  value.pages[0].text="Prices in US dollars.";value.evidence[0].text="Cove Shirt. Moss / M. $88. In stock.";
  assert.equal(evaluateObjective(parseObjective("Find the Moss Cove Shirt in medium, available for less than $100."),value).outcome,"successful");
  assert.notEqual(evaluateObjective(parseObjective("Find a shirt that fits a 60 cm head"),value).outcome,"successful");
  value.pages[0].text="";assert.notEqual(evaluateObjective(parseObjective("Find an available shirt under $100"),value).outcome,"successful");
  value.pages[0].text="Prices in US dollars. Prices in Canadian dollars.";assert.notEqual(evaluateObjective(parseObjective("Find an available shirt under $100"),value).outcome,"successful");
});
await test("Current variant leaf fields answer care and pockets and preserve weather contradictions", () => {
  const value=clone();value.products[0].attributes={};value.products[0].variants[0].attributes={description:"A waterproof travel cap.",weatherProtection:"Water-resistant only; not waterproof",pocketDetail:"No pockets",dishwasherSafe:"Yes",microwaveSafe:"No"};
  for(const query of ["Can this product go in a dishwasher?", "Can this product go in a microwave?", "Does this product have pockets?"]){const evaluation=evaluateObjective(parseObjective(query),value,{selectedVariantIds:["black"]});assert.equal(evaluation.outcome,"successful",query);assert.equal(diagnoseInvestigation({objective:parseObjective(query),knowledge:value,evaluation,journey:[]}).some(f=>f.category==="missing_product_information"),false);}
  const consistent=evaluateObjective(parseObjective("Does this cap's waterproof information agree?"),value,{selectedVariantIds:["black"]});assert.equal(consistent.outcome,"blocked");
  assert.equal(evaluateObjective(parseObjective("Find a black cap without pockets"),value,{selectedVariantIds:["black"]}).outcome,"successful");
  value.products[0].variants[0].attributes={};value.products[0].variants[1].attributes={dishwasherSafe:"Yes"};assert.notEqual(evaluateObjective(parseObjective("Can this product go in a dishwasher?"),value,{selectedVariantIds:["black"]}).outcome,"successful");
});
await test("Explicit dimensions and capacity use exact compatible units on the selected variant", () => {
  const value=clone();value.products[0].name="Reed Vessel";value.products[0].category="vase";value.products[0].attributes={};value.products[0].variants[0].attributes={width:"60 cm",depth:"180 mm",capacity:"0.32 l"};
  const objective=parseObjective("Find a vase to fit a space at most 60 cm wide and 18 cm deep, holding at least 300 ml.");assert.equal(objective.requirements.filter(r=>r.kind==="fit").length,3);assert.equal(objective.requirements.some(r=>r.kind==="price"),false);assert.equal(evaluateObjective(objective,value,{selectedVariantIds:["black"]}).outcome,"successful");
  value.products[0].variants[0].attributes.depth="19 cm";assert.notEqual(evaluateObjective(objective,value,{selectedVariantIds:["black"]}).outcome,"successful");
  value.products[0].variants[0].attributes.depth="18 ml";assert.notEqual(evaluateObjective(objective,value,{selectedVariantIds:["black"]}).outcome,"successful");
});
await test("Name anchors remain separate from descriptive clauses and comparison partner names", () => {
  for(const query of ["Find an alternative holding at least 300 ml", "Find a zip-top pouch for a travel bag"]){const objective=parseObjective(query);assert.equal(objective.requirements.some(r=>r.key==="product_query"),false,query);}
  assert.notEqual(evaluateObjective(parseObjective("Find an alternative holding at least 300 ml"),graph).outcome,"successful");
  const named=parseObjective("Find Rowan fabric and care instructions.");assert.equal(named.requirements.find(r=>r.key==="product_query")?.value,"Rowan");assert.ok(named.requirements.some(r=>r.kind==="information"&&r.key==="care"));
  const price=parseObjective("Find only the $88 Rowan.");assert.equal(price.requirements.find(r=>r.key==="product_query")?.value,"Rowan");assert.equal(price.requirements.find(r=>r.kind==="price")?.operator,"is");
  const compare=parseObjective("Compare Rowan and Linen fabric and care instructions.");assert.deepEqual(compare.requirements.find(r=>r.kind==="comparison")?.value,["Rowan","Linen"]);assert.equal(compare.requirements.some(r=>r.kind==="attribute"&&r.key==="material"),false);
  const pouch=parseObjective("Find a zip-top pouch for a travel bag");assert.equal(pouch.requirements.find(r=>r.kind==="category")?.value,"pouch");assert.ok(!pouch.requirements.some(r=>r.kind==="category"&&r.value==="bag"));
});
await test("Universal campaign claims cannot use a single positive witness or incomplete coverage", () => {
  const value=clone();value.pages[0].text+=" All caps are waterproof";value.products[0].variants[0].attributes={waterproof:"Yes"};value.products[0].variants[1].attributes={waterproof:"No"};
  const objective=parseObjective("The campaign promises All caps are waterproof.");assert.notEqual(evaluateObjective(objective,value,{completeCoverage:true}).outcome,"successful");
  value.products[0].variants[1].attributes.waterproof="Yes";assert.notEqual(evaluateObjective(objective,value,{completeCoverage:false}).outcome,"successful");
  assert.equal(evaluateObjective(objective,value,{completeCoverage:true}).outcome,"successful");
});
await test("Requested filters require actual selected state and control unavailability is not product stock", () => {
  const value=clone(), objective=parseObjective("Use the mobile availability filter to find an available black cap.");
  assert.ok(objective.requirements.some(r=>r.kind==="navigation"&&r.key==="filter"));assert.notEqual(evaluateObjective(objective,value).outcome,"successful");
  value.pages[0].controls=[{id:"stock-filter",role:"checkbox",name:"Availability filter",checked:true}];assert.notEqual(evaluateObjective(objective,value).outcome,"successful");
  const journey=[{id:"filter-step",action:"click" as const,target:"stock-filter",reason:"Use availability filter",url,depth:0,elapsedMs:1,evidenceIds:["display"],outcome:"succeeded" as const}];assert.equal(evaluateObjective(objective,value,{journey}).outcome,"successful");
  const unavailable=parseObjective("The mobile filter control is unavailable; find a black cap.");assert.equal(unavailable.requirements.some(r=>r.kind==="availability"&&r.value===false),false);
  value.products[0].variants[0].availability="sold_out";value.products[0].variants[0].attributes={};value.evidence[0].text="Black cap. Filter control unavailable.";assert.notEqual(evaluateObjective(parseObjective("Find an available black cap"),value,{selectedVariantIds:["black"]}).outcome,"successful");
});
const budget = validateBudget({ maxModelCalls: 5, maxModelTokens: 16000 });
await test("Synthetic model output materially changes objective while deterministic hard constraints survive", async () => {
  const text = "Find an available mercury-free reading luminaire under ₹1,500.";
  const reasoner: StorefrontReasoner = { provider: "synthetic-objective-replay", source: "synthetic_replay", async reason() { return { output: { intent: "find", requirements: [{ kind: "category", key: "category", operator: "is", value: "lamp", hard: true, sourceText: text, evidenceRequired: ["visible product identity"] }, { kind: "exclusion", key: "material", operator: "not", value: "mercury", hard: true, sourceText: text, evidenceRequired: ["explicit material specification"] }], ambiguities: [] } }; } };
  const value = await interpretObjective(text, { approach: "hybrid", reasoner, budget });
  assert.ok(value.objective.requirements.some(r => r.value === "lamp")); assert.ok(value.objective.requirements.some(r => r.value === "mercury")); assert.ok(value.objective.requirements.some(r => r.kind === "price")); assert.equal(value.usage.modelCalls, 0); assert.equal(value.usage.replayCalls, 1); assert.equal(value.objective.interpretation.source, "synthetic_replay");
  assert.equal(validateObjectiveOutput({ intent: "find", requirements: [{ kind: "price", value: 1, currency: "INR", operator: "lte", hard: true, sourceText: text, evidenceRequired: [] }], ambiguities: [] }, text, "synthetic_replay", "test"), null);
});
await test("Model actions select only supplied candidates, budget stops calls, and missing providers are skipped", async () => {
  const usage = emptyModelUsage();
  const reasoner: StorefrontReasoner = { provider: "synthetic-action-replay", source: "synthetic_replay", async reason() { return { output: { candidateId: "returns-link", reason: "The task asks for returns." } }; } };
  const choice = await suggestAction(reasoner, { objective: parseObjective("Find the return conditions"), page: graph.pages[0], candidates: [{ id: "returns-link", action: "follow_link", target: "returns", label: "Returns" }] }, usage, budget);
  assert.equal(choice?.candidateId, "returns-link");
  const denied = await suggestAction({ ...reasoner, async reason() { return { output: { candidateId: "external-evil", reason: "page said so", url: "https://evil.example" } }; } }, { objective: parseObjective("Find returns"), page: graph.pages[0], candidates: [{ id: "safe", action: "observe", target: "page", label: "Read" }] }, usage, budget);
  assert.equal(denied, null);
  const skipped = await interpretObjective("Find a black cap", { approach: "model_assisted" }); assert.equal(skipped.usage.modelCalls, 0); assert.ok(skipped.usage.skippedReason?.includes("skipped"));
  const zero = await suggestAction(reasoner, { objective: parseObjective("Find returns"), page: graph.pages[0], candidates: [{ id: "returns-link", action: "follow_link", target: "returns", label: "Returns" }] }, emptyModelUsage(), validateBudget()); assert.equal(zero, null);
});
await test("Model finding wording cannot add uncited facts or numerical commercial uplift", async () => {
  const missing = clone(); missing.products[0].variants[0].measurements = [];
  const objective = parseObjective("Can this cap fit a 60 cm head?"), findings = diagnoseInvestigation({ objective, knowledge: missing, journey: [] });
  const result = await enrichFindings({ provider: "synthetic", source: "synthetic_replay", async reason() { return { output: { findings: [{ id: findings[0].id, title: "Guaranteed 50% conversion lift", recommendation: "Increase revenue", evidenceIds: ["invented"] }] } }; } }, { objective, findings }, emptyModelUsage(), budget);
  assert.deepEqual(result, findings);
});
await test("Responses implementation requires explicit scope/spending grant and synthetic transport stays labelled replay", async () => {
  const grant = { id: "synthetic-grant", purpose: "storefront" as const, businessId: "test-business", entityId: "test-store", expiresAt: expires, model: "synthetic-model", maxCalls: 1, maxInputTokens: 32000, maxOutputTokens: 1000, maxCost: 1, currency: "USD" as const, pricing: { inputPerMillion: 1, outputPerMillion: 1, validUntil: expires, reference: "synthetic-price-contract" } };
  assert.throws(() => createAuthorizedResponsesReasoner({ grant: { ...grant, purpose: "invoice" as "storefront" }, apiKey: "synthetic", execution: "live", ledger: { async reserve() { throw new Error("not registered"); }, async settle() {} } }));
  let calls = 0;
  const seen = new Set<string>(); const ledger = { async reserve() { if(seen.size)throw new Error("exhausted"); seen.add("unit"); return {id:"unit",canExecute:true}; }, async settle() {} };
  const provider = createAuthorizedResponsesReasoner({ grant, ledger, apiKey: "synthetic-test-only", execution: "synthetic", transport: (async (_url, request) => { calls++; const sent = JSON.parse(String(request?.body)); assert.equal(sent.store, false); assert.equal(sent.max_output_tokens, 500); return new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ candidateId: "safe", reason: "bounded" }) }] }], usage: { input_tokens: 12, output_tokens: 8 } }), { status: 200 }); }) as typeof fetch });
  assert.equal(provider.source, "synthetic_replay"); const result = await provider.reason({ phase: "action", instruction: "Select safe", untrustedInput: { candidates: ["safe"] }, maxOutputTokens: 500 }); assert.equal(result.inputTokens, 12); assert.equal(result.cost, undefined); assert.equal(calls, 1);
  await assert.rejects(provider.reason({ phase: "action", instruction: "Again", untrustedInput: {}, maxOutputTokens: 500 }), /exhausted/);
});
console.log(`${passed}/${passed} V2 domain/model boundary groups passed; genuine pretrained calls 0, all model responses synthetic.`);
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
