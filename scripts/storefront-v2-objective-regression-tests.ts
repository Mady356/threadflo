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
test("An unfamiliar literal predicate stays hard instead of becoming an unsupported task or disappearing", () => {
 const o = parseObjective("Find a humidity monitor below €40 with a proprietary mist lock."); assert.ok(o.requirements.some(r => r.key === "literal_predicate" && r.value === "proprietary mist lock" && r.hard));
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
 const o=parseObjective("Can this cap fit a 60.125 cm head?");assert.equal(o.requirements.find(r=>r.key==="head_circumference")?.value,60.125);assert.equal(o.intent,"information");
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
 const q = parseObjective("Find a speaker, not collapsible."); assert.ok(q.requirements.some(r => r.kind === "exclusion" && r.key === "literal_predicate" && r.value === "collapsible" && r.hard));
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
 for (const text of ["Before I buy, how long do I have to return an unworn coat and what return-label fee would I pay?", "Before I buy, can I find the return conditions and understand the refund charges?"]) { const o = parseObjective(text); assert.equal(o.intent,"information"); assert.ok(o.requirements.some(r => r.kind === "information" && /^return/.test(r.key||""))); assert.equal(o.requirements.some(r => r.kind === "unknown" || r.kind === "availability" || r.kind === "category"),false); }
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
 const p = parseObjective("Can an unused Print Wash Tray be returned 23 days after delivery?"); assert.ok(has(p,"return_window",23)); assert.equal(field(p,"return_eligibility")[0].query?.condition,"unused"); assert.equal(has(p,"care"),false); assert.equal(has(p,"shipping"),false);
 const q = parseObjective("Can a Harbor Veil that I already wore be returned within 12 days?"); assert.ok(has(q,"return_window",12)); assert.equal(field(q,"return_eligibility")[0].query?.condition,"worn");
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

test("A definite lower-case named size and quantity stay separate from the literal product title",()=>{
 const o=parseObjective("Can I order the medium Harbor Planter in the 19 cm pot for less than EUR 28 today? It must be in stock.");assert.ok(has(o,"product_query","Harbor Planter"));assert.ok(has(o,"size","medium"));assert.ok(has(o,"selected_option","19 cm"));assert.equal(has(o,"size","s"),false);assert.equal(o.intent,"find");
});
test("Plural shoe sizes cannot leak a letter S or replace the full EU interval",()=>{
 const o=parseObjective("Find the large black Harbor Walking Socks for EU shoe sizes 42 to 45, in stock under EUR 22.");assert.ok(has(o,"size","large"));assert.equal(has(o,"size","s"),false);const r=field(o,"shoe_size")[0];assert.equal(r.value,42);assert.equal(r.maxValue,45);assert.equal(r.unit,"EU");assert.equal(r.operator,"contains");
});
test("A lower-case unfamiliar finish is retained as a native selection, not lost inside a name",()=>{
 const o=parseObjective("I want the ochre Harbor Jug for under EUR 28.");assert.ok(has(o,"product_query","Harbor Jug"));assert.ok(has(o,"selected_option","ochre"));
});
test("Common-family variant comparison does not invent two product names",()=>{
 const o=parseObjective("Compare the front and rear Harbor Cycle Lights: give brightness and price for each and which costs less.");assert.equal(o.intent,"compare");assert.deepEqual(field(o,"variant_comparison")[0].value,["front","rear"]);assert.equal(field(o,"variant_comparison")[0].scope?.product,"Harbor Cycle Lights");assert.ok(has(o,"brightness"));assert.ok(has(o,"price"));
});
test("Explicit option nouns permit unfamiliar finish names without guessing two brands",()=>{
 const o=parseObjective("Compare satin and raw finishes of Harbor Table Lamp.");assert.deepEqual(field(o,"variant_comparison")[0].value,["satin","raw"]);assert.equal(field(o,"variant_comparison")[0].scope?.product,"Harbor Table Lamp");
});
test("A positive property question requests an answer while an explicit need still demands the property",()=>{
 const q=parseObjective("Is Harbor Carry Bag waterproof?");assert.equal(q.intent,"information");assert.ok(q.requirements.some(r=>r.kind==="information"&&r.key==="waterproof"));const d=parseObjective("I need the Harbor Carry Bag to be waterproof.");assert.ok(d.requirements.some(r=>r.kind==="attribute"&&r.key==="waterproof"));
});
test("All-options information retains universal coverage without becoming a positive stock promise",()=>{
 const q=parseObjective("Are all options of Harbor Table Lamp in stock?");const r=field(q,"availability")[0];assert.equal(q.intent,"information");assert.equal(r.kind,"information");assert.equal(r.quantifier,"all");assert.ok(!q.requirements.some(r=>r.key==="selected_option"&&["options","of"].includes(String(r.value))));const d=parseObjective("I need all options of Harbor Table Lamp in stock.");assert.ok(d.requirements.some(r=>r.kind==="availability"&&r.quantifier==="all"));
});
test("An explicit container capacity is exact unless a minimum or holding need is actually requested",()=>{
 const exact=parseObjective("Find a steel bottle with a 640 ml capacity and a price below EUR 24.");assert.equal(field(exact,"capacity")[0].value,640);assert.equal(field(exact,"capacity")[0].operator,"is");const min=parseObjective("Find a bottle with at least 0.6 litres capacity below EUR 24.");assert.equal(field(min,"capacity")[0].operator,"gte");assert.equal(has(min,"unresolved_requirement"),false);
});
test("Brightness and a named position are independent requirements",()=>{
 const o=parseObjective("Can I buy the front Harbor Cycle Light with 275 lumens and USB-C for under EUR 30?");assert.ok(has(o,"selected_option","front"));const r=field(o,"brightness")[0];assert.equal(r.value,275);assert.equal(r.unit,"lm");assert.ok(has(o,"connector","USB-C"));
});
test("Thermal retention and runtime preserve explicit numbers and units in questions",()=>{
 const cold=parseObjective("Does the blue Harbor Bottle keep drinks cold for at least 9 hours?");const c=field(cold,"cold_retention")[0];assert.equal(c.value,9);assert.equal(c.unit,"h");assert.equal(c.operator,"gte");assert.equal(c.kind,"information");const run=parseObjective("Will the front Harbor Cycle Light run for at least 5 hours at maximum brightness?");assert.equal(field(run,"battery_life")[0].value,5);assert.equal(field(run,"battery_life")[0].operator,"gte");
});
test("Charging time, manufacture country and mature height are precise requested fields",()=>{
 const charging=parseObjective("How many hours does it take to fully charge the rear Harbor Cycle Light?");assert.ok(has(charging,"charging_time"));const origin=parseObjective("Is Harbor Cutting Board made in Canada?");assert.ok(has(origin,"country_of_manufacture","Canada"));const mature=parseObjective("How tall will the small Harbor Fern be when fully mature?");assert.ok(has(mature,"mature_height"));assert.equal(has(mature,"height"),false);
});
test("Context about a home does not become a fabricated literal use requirement",()=>{
 const o=parseObjective("I need the small Harbor Fern for a home with pets and bright indirect light, in stock under EUR 25.");assert.equal(has(o,"intended_use","a home"),false);assert.ok(has(o,"pet_safe","pet safe"));assert.ok(has(o,"light_requirement","bright indirect"));assert.ok(has(o,"size","small"));
});
test("Public return questions carry condition, window and postage without product qualification",()=>{
 const o=parseObjective("Find your returns policy. Can I return Harbor Socks after I have worn them?");assert.equal(o.intent,"information");assert.equal(field(o,"return_eligibility")[0].query?.condition,"worn");assert.equal(has(o,"product_query"),false);assert.equal(has(o,"category"),false);const p=parseObjective("Find the returns page: how long can I return unused goods and who pays return postage?");assert.ok(has(p,"return_window"));assert.equal(field(p,"return_postage")[0].value,"return postage payer");
});
test("Return-label amount and who pays remain different questions",()=>{
 const a=parseObjective("Before I buy, how long do I have to return an unworn coat and what return-label fee would I pay?");assert.equal(field(a,"return_postage")[0].value,"return postage charge");assert.equal(field(a,"return_postage")[0].query?.condition,"unworn");const b=parseObjective("Who pays return postage for unused goods?");assert.equal(field(b,"return_postage")[0].value,"return postage payer");
});
test("Delivery charge queries preserve the exact order threshold context without inventing currency",()=>{
 const o=parseObjective("Find delivery information and tell me the standard delivery charge for a $32 order.");const r=field(o,"shipping_charge")[0];assert.equal(r.query?.orderValueMinor,3200);assert.equal(r.currency,undefined);assert.equal(o.requirements.some(r=>r.kind==="price"),false);
});
test("Literal concrete clauses do not absorb unresolved numeric or conditional requirements",()=>{
 const o=parseObjective("Find a monitor with a ratchet lock and a 7-blink readiness cycle.");assert.ok(has(o,"literal_predicate","ratchet lock"));assert.ok(has(o,"unresolved_requirement"));assert.equal(has(o,"literal_predicate","7-blink readiness cycle"),false);
});
test("Model output cannot rewrite policy conditions, order totals or the currency of a query",()=>{
 for(const [text,key,change]of [["Can I return Harbor Socks after I have worn them?","return_eligibility",{query:{condition:"unused"}}],["What is the delivery charge for a $32 order?","shipping_charge",{query:{orderValueMinor:100000}}],["What is the delivery charge for a $32 order?","shipping_charge",{currency:"USD"}] ] as const){const r=field(parseObjective(text),key)[0];assert.ok(r);const output={intent:"information",requirements:[{...r,...change}],ambiguities:[]};assert.equal(validateObjectiveOutput(output,text,"synthetic_replay","adversarial"),null);}
});
test("A model cannot change an explicit volume unit or replace a demand with an information question",()=>{
 const text="Find a bottle with a capacity of 640 ml.",r=field(parseObjective(text),"capacity")[0];assert.ok(r);for(const change of [{unit:"l"},{kind:"information"}])assert.equal(validateObjectiveOutput({intent:"information",requirements:[{...r,...change}],ambiguities:[]},text,"synthetic_replay","adversarial"),null);
});
test("Validated declared policy query parameters survive model replay without live execution",()=>{
 const text="Can I return Harbor Socks after I have worn them?",o=parseObjective(text),r=field(o,"return_eligibility")[0];const result=validateObjectiveOutput({intent:o.intent,requirements:[r],ambiguities:[]},text,"synthetic_replay","declared-query");assert.ok(result);assert.ok(result.requirements.some(value=>value.query?.condition==="worn"));
});
test("Lower-case negative material wording cannot become a selected option",()=>{
 for(const text of ["I need the non-leather Harbor Bag.","I need the Harbor Bag with no leather."]){const o=parseObjective(text);assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.key==="material"&&r.value==="leather"));assert.ok(!field(o,"selected_option").some(r=>/^(?:no|non-leather)$/.test(String(r.value))));}
});
test("Affirmative conjunctions reset negation and literal clause polarity",()=>{
 for(const text of ["Find a bag that is not leather and must have cotton lining.","Find a bag without a zip and with cotton lining."]){const o=parseObjective(text);assert.ok(o.requirements.some(r=>r.kind==="attribute"&&r.key==="material"&&r.value==="cotton"));assert.ok(!o.requirements.some(r=>r.kind==="exclusion"&&/cotton/.test(String(r.value))));}
});
test("Opposing mentions stay explicit and require clarification for a purchase",()=>{
 const o=parseObjective("Find a bag with cotton and without cotton.");assert.ok(o.requirements.some(r=>r.kind==="attribute"&&r.value==="cotton"));assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.value==="cotton"));assert.ok(o.ambiguities.some(value=>/opposing/.test(value)));
});
test("Runtime and charging durations bind to their local subjects",()=>{
 const o=parseObjective("Does Harbor Lamp run for 8 hours and charge in 2 hours?");assert.equal(field(o,"battery_life")[0].value,8);assert.equal(field(o,"charging_time")[0].value,2);assert.equal(has(o,"unresolved_numeric_qualifier"),false);
});
test("Return after a stated day count retains condition and numeric window",()=>{
 const o=parseObjective("Can I return unused goods after 14 days?");assert.equal(field(o,"return_window")[0].value,14);assert.equal(field(o,"return_window")[0].query?.condition,"unused");
});
test("A measured qualifier on a known boolean stays hard when its interpretation is unresolved",()=>{
 const text="Is Harbor Bag waterproof for at least 30 minutes?",o=parseObjective(text);assert.ok(has(o,"waterproof"));assert.ok(o.requirements.some(r=>r.hard&&r.kind==="unknown"&&r.key==="unresolved_numeric_qualifier"&&/30 minutes/.test(String(r.value))));const replay=validateObjectiveOutput({intent:"information",requirements:[],ambiguities:[]},text,"synthetic_replay","empty");assert.ok(replay?.requirements.some(r=>r.hard&&r.kind==="unknown"));
});
test("Empty model output cannot erase an unresolved required numeric behavior",()=>{
 const text="Find a humidity monitor with a 7-blink readiness cycle.",o=validateObjectiveOutput({intent:"find",requirements:[],ambiguities:[]},text,"synthetic_replay","empty");assert.ok(o);assert.ok(o.requirements.some(r=>r.kind==="unknown"&&r.hard&&/7-blink/.test(String(r.value))));const graph:KnowledgeGraph={storefrontId:"handcrafted",inspectedAt:new Date().toISOString(),pages:[],products:[],policies:[],evidence:[]};assert.notEqual(evaluateObjective(o,graph).outcome,"successful");
});
test("Contain wording does not add a second unresolved literal exclusion",()=>{
 const o=parseObjective("Find a bag that must not contain leather and must have a cotton lining.");assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.key==="material"&&r.value==="leather"));assert.ok(o.requirements.some(r=>r.kind==="attribute"&&r.key==="material"&&r.value==="cotton"));assert.ok(!field(o,"literal_predicate").some(r=>/contain leather/.test(String(r.value))));
});
test("Runtime and charging time work before and after their bounded quantities",()=>{
 for(const text of ["Find a light with a runtime of at most 3 hours and a charging time of at least 2 hours.","Find a light with no more than 3 hours charging time and at least 8 hours runtime."]){const o=parseObjective(text);assert.equal(has(o,"unresolved_requirement"),false);assert.equal(has(o,"unresolved_numeric_qualifier"),false);const charge=field(o,"charging_time")[0],runtime=field(o,"battery_life")[0];assert.ok(charge&&runtime);if(/no more/.test(text)){assert.equal(charge.value,3);assert.equal(charge.operator,"lte");assert.equal(runtime.value,8);assert.equal(runtime.operator,"gte");}else{assert.equal(charge.value,2);assert.equal(charge.operator,"gte");assert.equal(runtime.value,3);assert.equal(runtime.operator,"lte");}}
});
test("Existential shopping questions retain product qualification instead of answering each condition separately",()=>{
 const o=parseObjective("Is there any available blue bag for less than EUR 30?");assert.equal(o.intent,"find");assert.ok(o.requirements.some(r=>r.kind==="price"));assert.ok(o.requirements.some(r=>r.kind==="availability"));assert.ok(!o.requirements.some(r=>r.kind==="information"));
});
test("May-return eligibility and financial return-label charges cannot become product charging time",()=>{
 const o=parseObjective("May I return a bag after wearing it once, and who pays the return postage?");assert.ok(has(o,"return_eligibility"));assert.ok(has(o,"return_postage"));assert.equal(has(o,"category"),false);const p=parseObjective("Before I buy, how long do I have to return an unworn shirt and what return-label charge would I pay?");assert.ok(has(p,"return_window"));assert.equal(field(p,"return_postage")[0].value,"return postage charge");assert.equal(has(p,"charging_time"),false);
});
test("Material percentages and sleeve length remain explicit hard requirements",()=>{const o=parseObjective("Find an in-stock long sleeve shirt made of 100% linen under EUR 70.");assert.ok(has(o,"material","100% linen"));assert.ok(has(o,"sleeve_length","long sleeve"));});
test("A typed oven-safe request is a property rather than a dropped adjective",()=>{const o=parseObjective("Find an in-stock oven-safe serving bowl under EUR 40.");assert.ok(has(o,"oven_safe","oven safe"));});
test("A fronted named product query preserves its option, size and information intent",()=>{const o=parseObjective("For the Larch Field Shirt in Pearl, size M, tell me its price, whether it is in stock, and what it is made from.");assert.equal(o.intent,"information");assert.ok(has(o,"product_query","Larch Field Shirt"));assert.ok(has(o,"selected_option","Pearl"));assert.ok(has(o,"size","M"));assert.ok(!has(o,"intended_use"));});
test("A Boolean question containing or requests both source answers",()=>{const o=parseObjective("Is Larch Field Shirt lined or waterproof?");assert.ok(o.requirements.some(r=>r.kind==="information"&&r.key==="lining"));assert.ok(o.requirements.some(r=>r.kind==="information"&&r.key==="waterproof"));});
test("A lid question does not disappear beside another care question",()=>{const o=parseObjective("Can I microwave the Reed Mug, and does it come with a lid?");assert.ok(has(o,"microwave"));assert.ok(o.requirements.some(r=>r.kind==="information"&&r.key==="lid"));});
test("Specific unknown weight and cold-duration questions have precise fields",()=>{const w=parseObjective("How much does the Meadow Scarf weigh in grams?");assert.equal(field(w,"weight")[0].unit,"g");assert.equal(has(w,"unresolved_assessment"),false);const c=parseObjective("How long does the Valley Bottle keep drinks cold?");assert.ok(has(c,"cold_retention"));assert.equal(has(c,"unresolved_assessment"),false);});
test("Instruction against inference cannot turn rechargeability into the requested predicate",()=>{const o=parseObjective("Does the Camp Lantern have a replaceable battery? Please do not infer this just because it is rechargeable.");assert.ok(has(o,"replaceable_battery"));assert.equal(has(o,"rechargeable"),false);});
test("Cable inclusion and charger exclusion remain separate from connector compatibility",()=>{const o=parseObjective("Find an in-stock rechargeable lantern under EUR 45 that includes a USB-C cable but does not include a wall charger.");assert.ok(has(o,"category","lantern"));assert.ok(has(o,"rechargeable"));assert.ok(o.requirements.some(r=>r.key==="cable_included"&&r.kind==="attribute"));assert.ok(o.requirements.some(r=>r.key==="wall_charger"&&r.kind==="exclusion"));assert.equal(has(o,"literal_predicate","include a wall charger"),false);});
test("An unlisted excluded option cannot replace the following product subject",()=>{const o=parseObjective("I don't want Cinder. Which Vale Serving Bowl sizes in Pearl are in stock, and what does each cost?");assert.ok(has(o,"product_query","Vale Serving Bowl"));assert.equal(has(o,"product_query","Cinder"),false);assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.key==="selected_option"&&r.value==="Cinder"));assert.ok(has(o,"selected_option","Pearl"));assert.ok(has(o,"enumerate_matches"));});
test("Battery capacity is an exact native identity independent of a named finish",()=>{const o=parseObjective("Is the Camp Lantern in Slate with a 4200 mAh battery in stock, and what is its price?");assert.ok(has(o,"selected_option","4200 mAh"));assert.ok(has(o,"selected_option","Slate"));});
test("Uppercase litre options cannot become part of the product title or laptop dimensions",()=>{const o=parseObjective("Find an in-stock 32 L Moor Daypack that fits a 14-inch laptop and costs less than EUR 90. Exclude Ochre.");assert.ok(has(o,"product_query","Moor Daypack"));assert.equal(has(o,"product_query","L Moor Daypack"),false);assert.ok(has(o,"capacity",32));assert.ok(has(o,"laptop_screen_size",14));});
test("Can I get a selected product remains an availability and fit demand",()=>{const o=parseObjective("Can I get the Moor Daypack in Ochre, 22 L, for my 14-inch laptop?");assert.equal(o.intent,"find");assert.ok(o.requirements.some(r=>r.kind==="availability"));assert.ok(has(o,"laptop_screen_size",14));assert.ok(has(o,"capacity",22));});
test("A warranty period cannot borrow return-window meaning",()=>{const o=parseObjective("What is the Reed Mug's warranty period?");assert.ok(has(o,"warranty"));assert.equal(has(o,"return_window"),false);assert.equal(has(o,"returns"),false);});
test("Saturday delivery retains the requested day and express condition",()=>{const o=parseObjective("Does your delivery policy offer Saturday delivery, including on express orders?");const r=field(o,"shipping").find(r=>r.operator==="contains");assert.equal(r?.value,"Saturday delivery");assert.equal(r?.query?.condition,"express");assert.equal(has(o,"returns"),false);});
test("Collecting all qualifying options does not demand every offered option be in stock",()=>{const o=parseObjective("Show all in-stock Valley Bottle combinations and their prices, excluding Clay.");assert.ok(has(o,"enumerate_matches"));assert.ok(has(o,"product_query","Valley Bottle"));assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.key==="selected_option"&&r.value==="Clay"));assert.ok(!o.requirements.some(r=>r.quantifier==="all"));});
test("Universal single-product comparison keeps the shared size and scoped information fields",()=>{const o=parseObjective("Compare every listed Larch Field Shirt color in size L: give the price and stock status for each color.");assert.ok(has(o,"product_query","Larch Field Shirt"));assert.ok(has(o,"size","L"));assert.equal(has(o,"comparison"),false);for(const key of ["price","availability"])assert.ok(field(o,key).some(r=>r.quantifier==="all"&&r.scope?.product==="Larch Field Shirt"));});
test("Shared product option comparison keeps capacity and does not invent a second product",()=>{const o=parseObjective("Compare the 450 ml Reed Mug in Clear and Smoke on price, availability, and dishwasher safety.");assert.deepEqual(field(o,"variant_comparison")[0].value,["Clear","Smoke"]);assert.equal(field(o,"variant_comparison")[0].scope?.product,"Reed Mug");assert.ok(has(o,"capacity",450));assert.equal(field(o,"selected_option").find(r=>r.value==="450 ml")?.scope?.variant,undefined);assert.ok(o.requirements.some(r=>r.kind==="information"&&r.value==="dishwasher safe"));});
test("A mixed selection and property question keeps identity while allowing a negative answer",()=>{const o=parseObjective("I want the Vale Bowl in Pearl, 2.2 L. What does that exact option cost, is it available, and can it go in the dishwasher?");assert.ok(has(o,"selected_option","Pearl"));assert.ok(has(o,"capacity",2.2));assert.ok(o.requirements.some(r=>r.key==="dishwasher"&&r.kind==="information"));assert.ok(o.requirements.some(r=>r.key==="availability"&&r.kind==="information"));assert.equal(has(o,"unresolved_numeric_qualifier"),false);});
test("An explicitly unchosen native option requests clarification rather than a fabricated exact price",()=>{const o=parseObjective("I want the Vale Bowl but haven't chosen a size or color. Tell me the exact price of the one I'll receive.");assert.ok(o.ambiguities.some(value=>/Clarify the native option/.test(value)));});
test("A requested cable connector never invents the device charging port",()=>{const o=parseObjective("Find a rechargeable lantern that includes a USB-C cable but does not include a wall charger.");assert.ok(has(o,"cable_connector","USB-C"));assert.equal(has(o,"connector"),false);const p=parseObjective("Does the delivery policy offer Saturday delivery on express orders?");assert.equal(field(p,"shipping").length,1);assert.equal(field(p,"shipping")[0].operator,"contains");});
test("Manufacturing country is not a selected native option",()=>{const o=parseObjective("Is Maple Cutting Board made in Canada?");assert.ok(has(o,"country_of_manufacture","Canada"));assert.equal(has(o,"selected_option","Canada"),false);});
test("An explicit stock demand survives a later stock question without inventing an in-stock option",()=>{for(const text of ["I need the Aurora Mug in stock. Tell me whether it is available.","Find an in-stock Aurora Mug and tell me whether it is available."]){const o=parseObjective(text);assert.ok(o.requirements.some(r=>r.kind==="availability"&&r.key==="availability"));assert.ok(!has(o,"selected_option","in-stock"));const now=new Date().toISOString(),graph:KnowledgeGraph={storefrontId:"handcrafted",inspectedAt:now,pages:[],policies:[],evidence:[{id:"display",url:"https://fixture.invalid/mug",kind:"browser_display",pageVersion:"one",observedAt:now,text:"Aurora Mug is sold out."}],products:[{id:"mug",url:"https://fixture.invalid/mug",pageId:"page",name:"Aurora Mug",description:"Mug",attributes:{},evidenceIds:["display"],variants:[{id:"default",label:"Default",options:{},availability:"sold_out",attributes:{},evidenceIds:["display"]}]}]};const evaluated=evaluateObjective(o,graph);assert.notEqual(evaluated.outcome,"successful");assert.deepEqual(evaluated.selectedVariantIds,[]);}});
test("A negated native battery capacity cannot become a positive identity",()=>{const o=parseObjective("Find the Aurora Lantern without a 4200 mAh battery.");assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.key==="selected_option"&&r.value==="4200 mAh"));assert.ok(!o.requirements.some(r=>r.kind==="attribute"&&r.key==="selected_option"&&r.value==="4200 mAh"));});
test("A minimum battery capacity stays numeric and cannot become exact volume or native equality",()=>{const o=parseObjective("Find the Aurora Lantern with at least 4200 mAh battery capacity.");const r=field(o,"battery_capacity")[0];assert.equal(r.value,4200);assert.equal(r.unit,"mAh");assert.equal(r.operator,"gte");assert.equal(has(o,"selected_option","4200 mAh"),false);assert.equal(has(o,"capacity"),false);});
test("Universal comparison exclusions filter subjects and plain stock remains requested",()=>{const o=parseObjective("Compare every Aurora Jacket color excluding Red: give price and stock for each.");assert.ok(o.requirements.some(r=>r.kind==="exclusion"&&r.key==="colour"&&r.value==="red"&&r.quantifier!=="all"));assert.ok(has(o,"availability"));assert.ok(!o.requirements.some(r=>r.kind==="information"&&r.key==="colour"&&r.value==="red"));});
test("Alternative native colours in a universal comparison form an allowed identity set",()=>{const o=parseObjective("Compare all Aurora Bottle sizes in Blue and Red: give price and stock for each.");assert.deepEqual(field(o,"selected_options")[0].value,["Blue","Red"]);assert.deepEqual(field(o,"variant_comparison")[0].value,["Blue","Red"]);assert.ok(!o.requirements.some(r=>r.kind==="colour"));});
test("Exact model replay accepts a baseline-grounded component material information question",()=>{const text="Is Aurora Veil made with a cotton rim?",o=parseObjective(text),r=field(o,"material")[0];assert.equal(r.kind,"information");assert.equal(r.scope?.component,"rim");assert.ok(validateObjectiveOutput({intent:o.intent,requirements:[r],ambiguities:[]},text,"synthetic_replay","exact-component"));});
test("An explicit product-page and policy check retains both source obligations",()=>{const o=parseObjective("Can I return the Meadow Scarf? Check the product page and the returns policy.");assert.ok(has(o,"return_eligibility"));const r=field(o,"policy_sources")[0];assert.equal(r.value,"product page and returns policy");assert.equal(r.scope?.product,"Meadow Scarf");});
console.log(`${passed}/${passed} objective-mapping regression groups passed; handcrafted cases only.`);
