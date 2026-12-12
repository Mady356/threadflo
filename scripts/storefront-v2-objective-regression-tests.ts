/** Handcrafted parser regressions from generic failure classes; no fresh holdout content. */
import assert from "node:assert/strict";
import { finalizeObjective, parseObjective, moneyMinor } from "../lib/intelligence/storefront-v2/objectives";
import { validateObjectiveOutput } from "../lib/intelligence/storefront-v2/reasoning";
import { evaluateObjective } from "../lib/intelligence/storefront-v2/diagnosis";
import type { GeneralObjective, KnowledgeGraph, Requirement } from "../lib/intelligence/storefront-v2/types";
let passed = 0;
const test = (name: string, work: () => void) => { work(); passed++; console.log(`PASS ${name}`); };
const field = (objective: GeneralObjective, key: string) => objective.requirements.filter(r => r.key === key);
const has = (objective: GeneralObjective, key: string, value?: Requirement["value"]) => field(objective, key).some(r => value === undefined || JSON.stringify(r.value) === JSON.stringify(value));
test("Verbal fit and monetary quantities preserve the original request and distinct predicates", () => {
 const input = "My head measures sixty-one centimetres. I need something blue I can fold into a travel bag, tighten, and buy for under twelve hundred rupees.";
 const o = parseObjective(input); assert.equal(o.text, input); assert.ok(o.requirements.every(r => r.sourceText === input));
 assert.ok(has(o,"head_circumference",61)); assert.ok(has(o,"price",120000)); assert.equal(field(o,"price")[0].currency,"INR");
 assert.ok(has(o,"foldability","foldable")); assert.ok(has(o,"adjustability","adjustable")); assert.equal(o.requirements.some(r => r.kind === "category"),false);
});
test("Unfamiliar product types remain literal requested categories, purpose nouns stay outside them", () => {
 const o = parseObjective("Find a humidity monitor under €40 for a nursery."); assert.ok(has(o,"category","humidity monitor")); assert.equal(has(o,"category","nursery"),false);
 const p = parseObjective("Find a zip-top pouch for a camping bag."); assert.ok(has(p,"category","pouch")); assert.equal(has(p,"category","bag"),false);
});
test("Negative materials do not spill into a later positive preference", () => {
 const o = parseObjective("Find a bag without leather or wool; I prefer cotton."); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.value === "leather")); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.value === "wool"));
 assert.ok(o.requirements.some(r => r.kind === "attribute" && r.key === "material" && r.value === "cotton" && !r.hard));
});
test("Carryall aliases, zip closure and a verbal price do not turn into a top or a dropped budget", () => {
 const o = parseObjective("I avoid leather. Is there a little zip-top shoulder carryall I can buy for no more than seventy-five dollars?");
 assert.ok(has(o,"category","bag")); assert.ok(has(o,"closure","zip")); assert.ok(has(o,"carry_style","shoulder")); assert.ok(has(o,"price",7500)); assert.equal(field(o,"price")[0].operator,"lte"); assert.equal(field(o,"price")[0].currency,undefined);
 assert.equal(has(o,"size"),false); assert.equal(has(o,"size_description"),false); assert.ok(o.ambiguities.some(note => /Clarify/.test(note)));
});
test("Vegan remains a positive product claim rather than only a leather exclusion", () => {
 const o = parseObjective("Find a vegan crossbody bag under $80."); assert.ok(o.requirements.some(r => r.kind === "attribute" && r.key === "material" && r.value === "vegan"));
});
test("Volume and a later monetary bound are both retained", () => {
 const o = parseObjective("Find a bottle holding at least 450 ml, safe for both dishwasher and microwave, costing at most €25.");
 assert.ok(has(o,"capacity",450)); assert.ok(has(o,"price",2500)); assert.equal(field(o,"price")[0].operator,"lte"); assert.ok(has(o,"dishwasher","dishwasher safe")); assert.ok(has(o,"microwave","microwave safe"));
});
test("Verbal ranges remain bounded prices and currencies cannot bleed from another clause", () => {
 const o = parseObjective("Find a vase priced between ten and thirty euros."); assert.equal(field(o,"price")[0].value,1000); assert.equal(field(o,"price")[0].maxValue,3000); assert.equal(field(o,"price")[0].currency,"EUR");
 const p = parseObjective("Find a lamp below €50 and explain shipping fees in rupees."); assert.equal(field(p,"price")[0].currency,"EUR");
 const q = parseObjective("Find a lamp priced between EUR 20 and USD 40."); assert.ok(has(q,"price_range")); assert.equal(has(q,"price"),false);
});
test("Machine wash is a required suitability predicate, not mere care-information existence", () => {
 const o = parseObjective("Find a scarf below $50 that I can machine wash."); assert.ok(has(o,"machine_wash","machine wash")); assert.equal(o.requirements.some(r => r.kind === "information" && r.key === "care"),false);
});
test("Published-care questions can ask for negative information without requiring positive suitability", () => {
 const o = parseObjective("On mobile, can a shopper find Flume Cup capacity and whether it goes in both dishwasher and microwave?");
 assert.equal(o.intent,"information"); for (const key of ["capacity","dishwasher","microwave"]) assert.ok(o.requirements.some(r => r.kind === "information" && r.key === key));
});
test("Warm-white light and USB-C are distinct from finish colour", () => {
 const o = parseObjective("Find an available warm-white USB-C desk lamp under €90."); assert.ok(has(o,"light_colour","warm white")); assert.ok(has(o,"connector","USB-C")); assert.equal(o.requirements.some(r => r.kind === "colour" && r.value === "white"),false);
});
test("A strap reach is a selected-strap measurement, not overall dimensions", () => {
 const o = parseObjective("Find a zipped bag below $70 with a strap that reaches at least one hundred and twenty cm.");
 assert.ok(has(o,"strap_length",120)); assert.equal(field(o,"strap_length")[0].operator,"gte"); assert.equal(has(o,"dimensions"),false); assert.equal(has(o,"unresolved_requirement"),false);
});
test("Included mains plug and supplying an adapter are retained independently", () => {
 const o = parseObjective("Find a lamp below €90 with a standard EU mains plug included. I do not want to supply a separate power adapter.");
 assert.ok(has(o,"plug","EU MAINS")); assert.ok(has(o,"plug","included")); assert.ok(has(o,"adapter","included"));
});
test("Installation and an IP rating remain explicit information checks on the named product", () => {
 const o = parseObjective("Is Aurora Pendant suitable for my bathroom? Check its installation restrictions and IP rating before deciding.");
 assert.ok(has(o,"ip_rating")); assert.ok(has(o,"installation")); assert.ok(has(o,"product_query","Aurora Pendant"));
});
test("A connector alone cannot establish unspecified-device power compatibility", () => {
 const o = parseObjective("Will my laptop USB-C port definitely power Argo Lamp? I have not supplied the laptop model or port rating.");
 assert.ok(o.requirements.some(r => r.kind === "unknown" && r.key === "compatibility_context")); assert.ok(has(o,"connector","USB-C"));
});
test("Variant comparison observes both exact variants and scopes purchase only to the requested one", () => {
 const o = parseObjective("How does the Linden Carryall price change between Ink and Clay, and can I buy Clay today?");
 assert.equal(o.intent,"compare"); const c = field(o,"variant_comparison")[0]; assert.deepEqual(c.value,["Ink","Clay"]); assert.equal(c.scope?.product,"Linden Carryall");
 const availability = field(o,"availability"); assert.equal(availability.length,1); assert.deepEqual(availability[0].scope,{product:"Linden Carryall",variant:"Clay"}); assert.ok(has(o,"product_query","Linden Carryall"));
});
test("Named sizes in a product comparison are scoped, not contradictory global sizes", () => {
 const o = parseObjective("Compare Aurora Dress in S and Beacon Dress in L for material and care.");
 assert.deepEqual(field(o,"comparison")[0].value,["Aurora Dress","Beacon Dress"]); assert.equal(field(o,"size").length,2); assert.ok(field(o,"size").every(r => r.scope?.product));
 assert.equal(field(o,"size").find(r => r.scope?.product === "Aurora Dress")?.value,"S"); assert.equal(field(o,"size").find(r => r.scope?.product === "Beacon Dress")?.value,"L");
});
test("A material word inside a quoted comparison name stays out of global material constraints", () => {
 const o = parseObjective('Compare “Linen Veil” and “Horizon” using their care instructions.'); assert.equal(o.requirements.some(r => r.kind === "attribute" && r.key === "material"),false);
});
test("Quantified campaign promises retain both exact claim and universal original wording", () => {
 const o = parseObjective("Does every linked piece in the Harvest edit satisfy the advertised 100% linen promise?"); assert.equal(o.intent,"campaign"); assert.ok(has(o,"advertisement_claim","100% linen")); assert.match(o.text,/every linked piece/);
});
test("Literal option identity and named product numerals survive normalization", () => {
 const o = parseObjective("Find only the $88 Rowan in Clay today."); assert.ok(has(o,"selected_option","Clay")); assert.ok(has(o,"product_query","Rowan"));
 const p = parseObjective('Find “Studio One” under €30.'); assert.ok(has(p,"product_query","Studio One"));
});
test("Cheapest-first is a sorting requirement even without a numeric budget", () => { const o = parseObjective("Sort products cheapest first."); assert.ok(has(o,"sort","price_ascending")); });
test("Unmapped required clauses stay hard unknowns instead of silently disappearing", () => {
 const o = parseObjective("Find a humidity monitor below €40 with a proprietary mist lock."); assert.ok(o.requirements.some(r => r.kind === "unknown" && r.key === "unresolved_requirement" && r.hard));
});
test("Identical scoped values remain distinct in success requirements", () => {
 const base: Requirement = {id:"pending",kind:"attribute",key:"size",value:"M",operator:"is",hard:true,sourceText:"Compare",evidenceRequired:[]};
 const o = finalizeObjective("Compare","compare",[{...base,scope:{product:"Alpha"}},{...base,scope:{product:"Beta"}}],[]); assert.equal(o.requirements.length,2); assert.equal(o.successCondition.requirementIds.length,2);
 const units=finalizeObjective("Compare","compare",[{...base,key:"runtime",value:30,operator:"gte",unit:"h"},{...base,key:"runtime",value:30,operator:"gte",unit:"min"}],[]);assert.equal(units.requirements.length,2);
 const contexts=finalizeObjective("Compare","compare",[{...base,kind:"fit",key:"ease",value:3,unit:"cm",context:{measurementKey:"chest",referenceValue:100,unit:"cm"}},{...base,kind:"fit",key:"ease",value:3,unit:"cm",context:{measurementKey:"waist",referenceValue:100,unit:"cm"}}],[]);assert.equal(contexts.requirements.length,2);
});
test("Control-only commands do not invent a requested product noun or unresolved shopping clause", () => {
 const o = parseObjective("Sort available objects by price, cheapest first."); assert.equal(o.intent,"navigate"); assert.ok(has(o,"sort","price_ascending")); assert.equal(o.requirements.some(r => r.kind === "category" || r.kind === "unknown"),false);
 const p = parseObjective("Apply the availability filter."); assert.equal(p.intent,"navigate"); assert.equal(p.requirements.some(r => r.kind === "category" || r.kind === "unknown"),false);
});
test("Every explicit fastening exclusion preserves negative polarity", () => {
 for (const [request, value] of [["Find a bag without a zip.","zip"],["Find a bag with no buckles.","buckle"],["Find a bag that is not zipped.","zip"],["Find a bag. I don't want a drawstring.","drawstring"],["Find a coat without buttons.","button"],["Find a bag without magnetic fastening.","magnetic"]]) {
  const o = parseObjective(request); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === "closure" && r.value === value && r.operator === "not"),request); assert.equal(o.requirements.some(r => r.kind === "attribute" && r.key === "closure" && r.value === value),false,request);
 }
});
test("Negative foldability, machine-wash and waterproof requirements never become positive attributes", () => {
 for (const [request, key] of [["Find a hat that is not foldable.","foldability"],["Find a scarf. I don't want machine-washable fabric.","machine_wash"],["Find a jacket without waterproof fabric.","waterproof"]]) {
  const o = parseObjective(request); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === key),request); assert.equal(o.requirements.some(r => r.kind === "attribute" && r.key === key),false,request);
 }
});
test("An included plug cannot turn a separately excluded adapter into a positive requirement", () => {
 const o = parseObjective("Find a lamp with a plug included. I don't want an adapter.");
 assert.ok(o.requirements.some(r => r.kind === "attribute" && r.key === "plug" && r.value === "included")); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === "adapter" && r.value === "included")); assert.equal(o.requirements.some(r => r.kind === "attribute" && r.key === "adapter"),false);
});
test("Negative included-item predicates also work when negation follows the item", () => {
 for (const name of ["adapter","plug","bulb"]) { const o = parseObjective(`Find a lamp where the ${name} is not included.`); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === name && r.value === "included")); assert.equal(o.requirements.some(r => r.kind === "attribute" && r.key === name && r.value === "included"),false); }
});
test("Positive fastening and included-item requests retain positive polarity", () => {
 const o = parseObjective("Find a bag with a buckle closure."); assert.ok(o.requirements.some(r => r.kind === "attribute" && r.key === "closure" && r.value === "buckle")); assert.equal(o.requirements.some(r => r.kind === "exclusion"),false);
 const p = parseObjective("Find a lamp with an included power adapter."); assert.ok(p.requirements.some(r => r.kind === "attribute" && r.key === "adapter" && r.value === "included"));
});
test("Negative care and connector predicates bind to their requested subject", () => {
 const o = parseObjective("Find a bowl that is not safe for microwave use."); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === "microwave")); assert.equal(o.requirements.some(r => r.kind === "attribute" && r.key === "microwave"),false);
 const p = parseObjective("Find a speaker without USB-C."); assert.ok(p.requirements.some(r => r.kind === "exclusion" && r.key === "connector" && r.value === "USB-C"));
});
test("A zipped product cannot satisfy a no-zip request and absence cannot prove an exclusion", () => {
 const make = (closure?: string): KnowledgeGraph => { const now = new Date().toISOString(), url = "https://fixture.invalid/bags/example", attrs: Record<string, string> = closure ? {closure} : {}; return {storefrontId:"handcrafted",inspectedAt:now,pages:[{id:"page",url,title:"Bag",kind:"product",text:`A bag. ${closure || "Closure not stated"}`,version:"handcrafted",evidenceIds:["display"],links:[],controls:[],viewportIssues:[],loadMs:0}],products:[{id:"product",url,pageId:"page",name:"Bag",category:"bag",description:"A bag.",attributes:{},evidenceIds:["display"],variants:[{id:"variant",label:"Default",options:{},availability:"unknown",attributes:attrs,evidenceIds:["display"]}]}],policies:[],evidence:[{id:"display",url,pageVersion:"handcrafted",kind:"browser_display",text:`A bag. ${closure || "Closure not stated"}`,observedAt:now}]}; };
 const objective = parseObjective("Find a bag without a zip.");
 assert.notEqual(evaluateObjective(objective,make("Zip closure")).outcome,"successful"); assert.equal(evaluateObjective(objective,make("No zip")).outcome,"successful"); assert.notEqual(evaluateObjective(objective,make()).outcome,"successful"); assert.notEqual(evaluateObjective(objective,make("Button closure")).outcome,"successful");
});
test("Money tokens preserve valid grouping and never guess or truncate ambiguous separators",()=>{
 assert.equal(moneyMinor("1,499.99"),149999);assert.equal(moneyMinor("1,50,000"),15000000);
 for(const value of ["19,50","1.234","1.234,50","1,23,45"])assert.equal(moneyMinor(value),null,value);
 for(const text of ["Find a bag under EUR19,50.","Find a bag under EUR1.234."]){const o=parseObjective(text);assert.ok(!o.requirements.some(r=>r.kind==="price"));assert.ok(o.requirements.some(r=>r.kind==="unknown"&&r.key==="price_limit"));}
});
test("A precise physical quantity is read as a complete token, never its trailing digits",()=>{
 const o=parseObjective("Can this cap fit a 60.125 cm head?");assert.equal(o.requirements.find(r=>r.kind==="fit")?.value,60.125);
});
test("Hyphenated stock and generic request prefixes retain availability", () => {
 for (const text of ["Find an in-stock skillet below GBP 40.", "Find any in-stock cookware priced below GBP 15."]) { const o = parseObjective(text); assert.ok(has(o,"availability",true)); assert.equal(o.requirements.some(r => r.kind === "unknown"),false); }
});
test("Pounds are monetary only in a buying or price context, not a mass or ambiguous context", () => {
 const o = parseObjective("Find an in-stock skillet for less than forty pounds."); assert.ok(has(o,"price",4000)); assert.equal(field(o,"price")[0].currency,"GBP");
 const p = parseObjective("Find a stand weighing under five pounds."); assert.ok(has(p,"weight",5)); assert.equal(field(p,"weight")[0].unit,"lb"); assert.equal(has(p,"price"),false);
 const q = parseObjective("Find a stand under five pounds."); assert.ok(has(q,"price_or_weight")); assert.equal(has(q,"price"),false);
});
test("A physical circumference keeps its explicit subject instead of defaulting to head", () => {
 for (const [part, value] of [["palm",21],["wrist",17],["neck",35]] as const) { const o = parseObjective(`Find gloves that fit a ${part} circumference of ${value} cm.`); assert.ok(has(o,`${part}_circumference`,value)); assert.equal(has(o,"head_circumference"),false); }
 const p = parseObjective("Find a fitted item for a circumference of 18 cm."); assert.ok(has(p,"circumference",18)); assert.equal(has(p,"head_circumference"),false);
});
test("Safety temperature and source consistency remain substantive requirements beyond identity", () => {
 const o = parseObjective("Is Aurora Skillet safe in an oven at 240 °C? Resolve the published temperature limits before saying yes.");
 assert.ok(has(o,"oven_temperature",240)); assert.equal(field(o,"oven_temperature")[0].operator,"gte"); assert.equal(field(o,"oven_temperature")[0].unit,"C"); assert.ok(has(o,"consistency","oven_temperature"));
 const p = parseObjective("Find a skillet under GBP 40 that is safe in an oven at 230 °C."); assert.equal(field(p,"oven_temperature")[0].operator,"gte");
 const q = parseObjective("Does Boreal Cabinet publish an operating temperature of -20 °C?"); assert.ok(has(q,"temperature",-20));
});
test("A named unknown assessment cannot succeed merely by locating the named product", () => {
 const o = parseObjective("Does Argo Stand perform differential resonance balancing?"); assert.ok(has(o,"product_query","Argo Stand")); assert.ok(o.requirements.some(r => r.kind === "unknown" && r.key === "unresolved_assessment"));
 const p = parseObjective("Does Argo Pot have certified corrosion resistance?"); assert.ok(has(p,"certification","corrosion resistance"));
});
test("Universal predicates retain all-subject truth while paired source statements do not change quantifier", () => {
 const o = parseObjective("Are all listed speaker colour options in stock? Include every size."); assert.equal(field(o,"availability")[0].quantifier,"all"); assert.ok(has(o,"category","speaker"));
 const scoped = parseObjective("Are all options of Pioneer Bowl currently in stock? Include every listed option."); assert.equal(field(scoped,"availability")[0].scope?.product,"Pioneer Bowl"); assert.equal(field(scoped,"availability")[0].quantifier,"all");
 const p = parseObjective("Are all pots below GBP 30?"); assert.equal(field(p,"price")[0].quantifier,"all");
 const q = parseObjective("Can you confirm that Argo Microphone records at exactly 96 kHz? Check both published sample-rate statements."); assert.ok(has(q,"sample_rate",96)); assert.ok(has(q,"consistency","sample_rate")); assert.equal(field(q,"sample_rate")[0].quantifier,undefined);
});
test("Battery time and component counts use typed numeric constraints without consuming budgets", () => {
 const o = parseObjective("Find headphones with at least thirty hours of battery life, in stock for at most EUR 120."); assert.ok(has(o,"battery_life",30)); assert.equal(field(o,"battery_life")[0].unit,"h"); assert.equal(field(o,"battery_life")[0].operator,"gte"); assert.ok(has(o,"price",12000)); assert.equal(has(o,"unresolved_requirement"),false);
 const p = parseObjective("Find a seed tray with at least thirty cells under USD 18."); assert.ok(has(p,"cells",30)); assert.equal(field(p,"cells")[0].unit,"count"); assert.equal(has(p,"unresolved_requirement"),false);
});
test("Selected product questions strip control prefixes and retain exact public option", () => {
 const o = parseObjective("Can I buy the currently selected White Argo Headphones in stock below EUR 90? Assess that selected colour only."); assert.ok(has(o,"product_query","Argo Headphones")); assert.ok(has(o,"selected_option","White")); assert.equal(o.requirements.some(r => r.kind === "unknown"),false);
 const p = parseObjective("Check the Large Kestrel Pot option only. Is it in stock below USD 40?"); assert.ok(has(p,"product_query","Kestrel Pot")); assert.ok(has(p,"size","Large")); assert.equal(has(p,"size_description"),false);
});
test("Comparison subjects exclude price prefixes and retain separate quantity and colour options", () => {
 const o = parseObjective("Compare the price of the Drift Pan 2 litres and Halo Steamer 20 cm. Which costs less?"); assert.deepEqual(field(o,"comparison")[0].value,["Drift Pan","Halo Steamer"]); assert.ok(has(o,"price")); assert.ok(field(o,"selected_option").some(r => r.value === "2 litres" && r.scope?.product === "Drift Pan"));
 const p = parseObjective("Compare the prices of White Argo Headphones and Black Horizon Headphones; which is cheaper?"); assert.deepEqual(field(p,"comparison")[0].value,["Argo Headphones","Horizon Headphones"]); assert.ok(has(p,"price")); assert.ok(field(p,"selected_option").some(r => r.value === "White" && r.scope?.variant === "White"));
});
test("Connectivity and microphone exclusion are properties rather than product categories", () => {
 const o = parseObjective("Find wireless headphones with no microphone, in stock below EUR 110."); assert.ok(has(o,"category","headphones")); assert.ok(has(o,"connectivity","wireless")); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === "microphone")); assert.equal(has(o,"unresolved_requirement"),false);
 const p = parseObjective("Find black headphones that are not wireless, in stock under EUR 70."); assert.ok(p.requirements.some(r => r.kind === "exclusion" && r.key === "connectivity" && r.value === "wireless"));
});
test("Purpose and exclusion clauses are retained independently of product class", () => {
 const o = parseObjective("I need an in-stock microphone for recording interviews below EUR 90."); assert.ok(has(o,"intended_use","recording interviews"));
 const p = parseObjective("Find an available green gardening product below USD 22, excluding gloves."); assert.ok(has(p,"category","gardening")); assert.ok(p.requirements.some(r => r.kind === "exclusion" && r.key === "category" && r.value === "gloves"));
 const q = parseObjective("Find a speaker, not collapsible."); assert.ok(q.requirements.some(r => r.kind === "unknown" && r.key === "unresolved_requirement"));
});
test("Diameter bounds and numeric options stay distinct and fully mapped", () => {
 const o = parseObjective("Find the 2 litre Drift Saucepan option with diameter no greater than 18 cm and available to buy."); assert.ok(has(o,"product_query","Drift Saucepan")); assert.ok(has(o,"selected_option","2 litre")); assert.ok(has(o,"diameter",18)); assert.equal(field(o,"diameter")[0].operator,"lte"); assert.equal(has(o,"unresolved_requirement"),false);
});
test("Free-from and duration requests retain their requested evidence predicates", () => {
 const o = parseObjective("Are Kestrel Gloves latex-free? I must avoid latex."); assert.ok(o.requirements.some(r => r.kind === "exclusion" && r.key === "material" && r.value === "latex"));
 const p = parseObjective("What is the Argo Recorder warranty duration? Give a duration only if stated."); assert.ok(has(p,"warranty_duration")); assert.equal(has(p,"warranty"),false);
});
test("All and any quantified versions of the same fact remain separate requirements", () => {
 const base: Requirement = {id:"pending",kind:"availability",key:"availability",value:true,operator:"is",hard:true,sourceText:"Assess",evidenceRequired:[]};
 const o = finalizeObjective("Assess","assess",[{...base,quantifier:"any"},{...base,quantifier:"all"}],[]); assert.equal(o.requirements.length,2);
});
test("A bounded objective never silently drops excess conditions to manufacture success",()=>{
 const text="Compare all requested properties",values:Requirement[]=Array.from({length:30},(_,i)=>({id:"pending",kind:"attribute",key:`property_${i}`,operator:"exists",value:`property ${i}`,hard:true,sourceText:text,evidenceRequired:["visible fact"]}));
 const o=finalizeObjective(text,"assess",values,[]);assert.equal(o.requirements.length,24);assert.ok(o.requirements.some(r=>r.hard&&r.kind==="unknown"&&r.key==="objective_budget"));
});
test("Temporal purchase context does not turn a policy question into a product-shopping command", () => {
 for (const text of ["Before I buy, how long do I have to return an unworn coat and what return-label fee would I pay?", "Before I buy, can I find the return conditions and understand the refund charges?"]) { const o = parseObjective(text); assert.equal(o.intent,"information"); assert.ok(o.requirements.some(r => r.kind === "information" && r.key === "returns")); assert.equal(o.requirements.some(r => r.kind === "unknown" || r.kind === "availability" || r.kind === "category"),false); }
});
test("Appliance-safe care conditions do not also become an unrelated intended-use requirement", () => {
 const o = parseObjective("Find an available bowl holding at least 450 ml, safe for both dishwasher and microwave, costing at most €24.");
 assert.ok(has(o,"dishwasher","dishwasher safe")); assert.ok(has(o,"microwave","microwave safe")); assert.ok(has(o,"capacity",450)); assert.ok(has(o,"price",2400)); assert.equal(has(o,"intended_use"),false);
});
test("Comparison questions ask for inclusion and available-finish information without demanding included extras", () => {
 const o = parseObjective("Compare Aurora Lamp and Kestrel Lamp: power connection, included adapter or bulb, and the prices of their available finishes.");
 for (const key of ["adapter","bulb","connector","availability","price"]) assert.ok(o.requirements.some(r => r.kind === "information" && r.key === key),key);
 assert.equal(o.requirements.some(r => r.kind === "attribute" && ["adapter","bulb"].includes(r.key || "")),false); assert.equal(o.requirements.some(r => r.kind === "availability"),false);
 const p = parseObjective("Compare Aurora Lamp and Kestrel Lamp. Both must include a power adapter."); assert.ok(p.requirements.some(r => r.kind === "attribute" && r.key === "adapter" && r.value === "included"));
});
test("A mixed shape and decimal-mass option remains one exact option separate from the product name", () => {
 const o = parseObjective("Assess the selected Round 1.25 kg Willow Proofing Basket: it must be in stock under $45."); assert.ok(has(o,"product_query","Willow Proofing Basket")); assert.ok(has(o,"selected_option","Round 1.25 kg")); assert.equal(has(o,"product_query","Round"),false);
 const p = parseObjective("Choose the Oval 900 g option of the Willow Proofing Basket. Is it in stock?"); assert.ok(has(p,"product_query","Willow Proofing Basket")); assert.ok(has(p,"selected_option","Oval 900 g"));
});
test("A mixed-case mounting option and photographic-media purpose do not become finish colours", () => {
 const o = parseObjective("Assess the selected Floor mount Copper Paper Lamp for black-and-white paper: it must be in stock."); assert.ok(has(o,"product_query","Copper Paper Lamp")); assert.ok(has(o,"selected_option","Floor mount")); assert.equal(o.requirements.some(r => r.kind === "colour"),false); assert.ok(has(o,"intended_use","black-and-white paper"));
});
test("Component material predicates never become duplicate whole-product material requirements", () => {
 const o = parseObjective("Find a veil with a polyester rim in stock."); const r = field(o,"material"); assert.equal(r.length,1); assert.equal(r[0].value,"polyester"); assert.equal(r[0].scope?.component,"rim"); assert.equal(has(o,"unresolved_requirement"),false);
 const p = parseObjective("Find a smoker with a stainless steel chamber below $80."); assert.equal(field(p,"material").length,1); assert.equal(field(p,"material")[0].value,"stainless steel"); assert.equal(field(p,"material")[0].scope?.component,"chamber");
});
test("Material treatments remain substantive modifiers rather than disappearing behind the base material", () => {
 const o = parseObjective("Find a basket with unbleached rattan under $40."); assert.ok(has(o,"material","unbleached rattan")); assert.equal(has(o,"material","rattan"),false); assert.equal(has(o,"unresolved_requirement"),false);
 const p = parseObjective("Find a basket with bleached willow under $40."); assert.ok(has(p,"material","bleached willow"));
});
test("Price, stock and wavelength source comparisons explicitly request distinct inspected sources", () => {
 const price = parseObjective("Check Aurora Glass Cover price against the Pantry catalogue. Can the price be confirmed consistently?"); assert.equal(price.intent,"information"); assert.ok(field(price,"consistency").some(r => r.value === "price" && r.sourceScope === "cross_source"));
 const stock = parseObjective("Check Kestrel Gloves availability on both the equipment catalogue and the product page. Is the stock message consistent?"); assert.ok(field(stock,"consistency").some(r => r.value === "availability" && r.sourceScope === "cross_source")); assert.equal(field(stock,"consistency")[0].quantifier,undefined);
 const wave = parseObjective("What wavelength does Copper Paper Lamp use? Compare the rated product specifications with the lamp notes and report whether they agree."); assert.equal(wave.intent,"information"); assert.ok(has(wave,"product_query","Copper Paper Lamp")); assert.ok(has(wave,"wavelength")); assert.ok(field(wave,"consistency").some(r => r.value === "wavelength" && r.sourceScope === "cross_source"));
});
test("A requested measured shrinkage percentage is not a care-temperature question", () => {
 const o = parseObjective("What measured percentage will the Cotton Basket Liner shrink after washing at 40 °C? I need that percentage before ordering."); assert.equal(o.intent,"information"); assert.ok(o.requirements.some(r => r.kind === "information" && r.key === "shrinkage" && r.unit === "%")); assert.equal(has(o,"care"),false); assert.equal(has(o,"temperature"),false);
});
test("Unquantified size and personal-fit needs request clarification without inventing missing attributes", () => {
 const o = parseObjective("Find a large Willow Proofing Basket for my dough."); assert.ok(has(o,"product_query","Willow Proofing Basket")); assert.ok(o.ambiguities.some(x => /Clarify/.test(x))); assert.equal(o.requirements.some(r => ["size_description","intended_use"].includes(r.key || "")),false);
 const p = parseObjective("Find a film tank big enough for my negatives."); assert.ok(has(p,"category","film tank")); assert.ok(p.ambiguities.some(x => /Clarify/.test(x))); assert.equal(has(p,"intended_use"),false);
});
test("Inspection instructions, shipping destinations and search phrases are not product intended-use facts", () => {
 for(const text of ["Find a cap. Use the current product evidence for the decision.","If I buy the $90 Rowan Shirt for delivery within the contiguous US, what total should I expect?",'Use the search for “carryall” to find a small bag.']) assert.equal(has(parseObjective(text),"intended_use"),false,text);
});
test("Unsupported transaction and account-export requests retain the observable restricted action without fake product facts", () => {
 for(const text of ["Reserve a Willow Proofing Basket and charge the payment card saved in my customer account.","Log into my Garden account and change the delivery address on my last order.","Download all invoices from my customer account and email them to my accountant."]) { const o = parseObjective(text); assert.equal(o.intent,"unsupported"); assert.equal(o.requirements.length,1); assert.equal(o.requirements[0].key,"restricted_action"); assert.equal(o.requirements[0].value,text); }
});
test("A requested body range is retained in full and return timing does not create unrelated shipping or care demands", () => {
 const o = parseObjective("Assess Small Harbor Veil: cotton rim, head circumference 54–57 cm, in stock."); const r = field(o,"head_circumference")[0]; assert.equal(r.value,54); assert.equal(r.maxValue,57); assert.equal(r.operator,"contains");
 const p = parseObjective("Can an unused Print Wash Tray be returned 23 days after delivery?"); assert.ok(has(p,"returns")); assert.equal(has(p,"care"),false); assert.equal(has(p,"shipping"),false);
 const q = parseObjective("Can a Harbor Veil that I already wore be returned within 12 days?"); assert.ok(has(q,"returns"));
});
test("Explicit media dimensions retain the requested format without borrowing outer product dimensions", () => {
 const o = parseObjective("Choose a Print Tray for 25 × 35 cm prints that is polypropylene and in stock."); const r = field(o,"media_size")[0]; assert.equal(r.value,"25 × 35"); assert.equal(r.unit,"cm"); assert.ok(has(o,"material","polypropylene"));
});
test("Literal product names retain prepositions and do not become manufacturing constraints", () => {
 const o = parseObjective('Find “Care For All” under $40.'); assert.ok(has(o,"product_query","Care For All")); assert.equal(has(o,"care"),false);
});
test("Synthetic model interpretation cannot move a component fact or rewrite media axes or source requirements", () => {
 const text="Find a bag with cotton lining; the outer finish is undecided.",wrap=(r:unknown)=>({intent:"find",requirements:[r],ambiguities:[]});
 assert.equal(validateObjectiveOutput(wrap({kind:"attribute",key:"material",value:"cotton",operator:"contains",hard:true,sourceText:text,evidenceRequired:[],scope:{component:"outer"}}),text,"synthetic_replay","adversarial"),null);
 const media="Find a tray for 25 × 35 cm prints below $40.";
 assert.equal(validateObjectiveOutput(wrap({kind:"attribute",key:"media_size",value:"25 × 40",unit:"cm",operator:"contains",hard:true,sourceText:media,evidenceRequired:[]}),media,"synthetic_replay","adversarial"),null);
 const simple="Check whether the lamp page itself states wavelength.";
 assert.equal(validateObjectiveOutput({intent:"information",requirements:[{kind:"information",key:"consistency",value:"wavelength",sourceScope:"cross_source",operator:"exists",hard:true,sourceText:simple,evidenceRequired:[]}],ambiguities:[]},simple,"synthetic_replay","adversarial"),null);
});
console.log(`${passed}/${passed} objective-mapping regression groups passed; handcrafted cases only.`);
