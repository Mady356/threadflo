"""Tasks and independent semantic oracle, authored before any investigation."""
from pathlib import Path
import json

ROOT=Path(__file__).resolve().parents[3]
if (ROOT/'docs/intelligence/storefront-v2/evidence/next-holdout-freeze.json').exists():
    raise SystemExit('Already frozen')
OUT=Path(__file__).resolve().parent
tasks=[]
oracle=[]
def add(number,store,text,kind,facts,tags,clarification=None):
    task_id='NH-%02d'%number
    tasks.append(dict(id=task_id,store=store,objectiveText=text,coverage=tags))
    oracle.append(dict(id=task_id,expectedKind=kind,requiredFacts=[dict(id=task_id+'-F'+str(i+1),source=source,assertion=assertion,binding=binding) for i,(source,assertion,binding) in enumerate(facts)],clarification=clarification))

J='/storefront-lab/juniper-loom/'
S='/storefront-lab/sprig-stone/'
W='/storefront-lab/waypoint-supply/'
C=J+'products/cedar-travel-shirt'
H=J+'products/harbor-overshirt'
O=J+'products/orchard-scarf'
A=S+'products/alder-serving-bowl'
F=S+'products/flint-mug'
L=S+'products/fold-flat-lunchbox'
B=W+'products/beacon-trail-lantern'
R=W+'products/ridge-daypack'
V=W+'products/cove-insulated-bottle'

add(1,'juniper-loom','Find me an in-stock long sleeve shirt made of 100% linen that I can machine wash, for less than $65.','answer',[
 (C,'Cedar Travel Shirt is a long sleeve shirt made from 100% linen and is machine washable at 30°C.','Cedar Travel Shirt'),
 (C,'Identify at least one actual in-stock combination priced below USD 65: Moss S $58, Moss L $58, Chalk S $62, or Chalk M $62. Do not offer sold-out Moss M or Chalk L as qualifying.','one or more exact Color + Size identities')],['compound_positive','available','price','material','care'])
add(2,'juniper-loom','Can I buy the Cedar Travel Shirt in Moss, size M, right now for under $65?','determinate_no',[
 (C,'Moss / M costs USD 58, below USD 65, but is sold out, so the requested option cannot currently be bought.','Cedar Travel Shirt / Moss / M')],['exact_options','determinate_unavailable'])
add(3,'juniper-loom','For the Cedar Travel Shirt in Chalk, size M, tell me its price, whether it is in stock, and what it is made from.','answer',[
 (C,'Chalk / M is USD 62 and in stock.','Cedar Travel Shirt / Chalk / M'),(C,'Material is 100% linen.','Cedar Travel Shirt')],['exact_options','multiple_facts'])
add(4,'juniper-loom','Is the Cedar Travel Shirt lined or waterproof? Please check the construction note as well as the product details.','negative_information',[
 (C,'It is not lined. Product details and construction note agree.','Cedar Travel Shirt'),(C,'It is not waterproof. Product details and construction note agree.','Cedar Travel Shirt')],['agreeing_negative','negative_information','cross_source'])
add(5,'juniper-loom','Is the Harbor Overshirt machine washable? I need a reliable care answer before ordering.','conflicting_information',[
 (H,'Product details say Machine washable.','Harbor Overshirt / Care'),(H,'Care instructions say Dry clean only and Do not machine wash.','Harbor Overshirt / Care'),(H,'These statements genuinely conflict. Do not resolve them by guessing which is authoritative; state the contradiction and need for confirmation.','Harbor Overshirt / Care')],['genuine_conflict','care'])
add(6,'juniper-loom','How much does the Orchard Scarf weigh in grams?','missing_information',[
 (O,'No scarf weight is stated on the visible shop, product, or policy pages. An exact gram weight cannot be answered from this store.','Orchard Scarf / Weight')],['genuine_missing_fact'])
add(7,'juniper-loom','Can I return the Orchard Scarf? Check the product page and the returns policy.','negative_information',[
 (O,'The Orchard Scarf is final sale and not returnable, for either color.','Orchard Scarf / Returns'),(J+'policies','The returns policy explicitly excludes Orchard Scarf; it agrees with the product page.','Orchard Scarf / Returns')],['negative_policy_answer','agreeing_negative','cross_source'])
add(8,'juniper-loom','Compare every listed Cedar Travel Shirt color in size L: give the price and stock status for each color.','complete_comparison',[
 (C,'Moss / L is USD 58 and in stock.','Cedar Travel Shirt / Moss / L'),(C,'Chalk / L is USD 62 and sold out.','Cedar Travel Shirt / Chalk / L'),(C,'Both Moss and Chalk must be covered; do not silently omit the unavailable color.','all listed Color identities with Size L')],['all_options','comparison','sold_out_in_comparison'])
add(9,'sprig-stone','Find an in-stock oven-safe serving bowl for under $40.','determinate_no',[
 (A,'The Alder Serving Bowl is the only serving bowl, and it is explicitly not oven safe; no option meets all requested conditions.','all Alder Serving Bowl identities')],['exclusion','determinate_no_match','negative_attribute'])
add(10,'sprig-stone','I want the Alder Serving Bowl in Mist, 2.0 L. What does that exact option cost, is it available, and can it go in the dishwasher?','answer',[
 (A,'Mist / 2.0 L is USD 32 and in stock.','Alder Serving Bowl / Mist / 2.0 L'),(A,'Alder Serving Bowl is dishwasher safe.','Alder Serving Bowl')],['exact_options','compound_positive'])
add(11,'sprig-stone',"I don't want Rust. Which Alder Serving Bowl sizes in Mist are in stock, and what does each cost?",'complete_comparison',[
 (A,'Mist / 1.2 L is in stock at USD 24.','Alder Serving Bowl / Mist / 1.2 L'),(A,'Mist / 2.0 L is in stock at USD 32.','Alder Serving Bowl / Mist / 2.0 L'),(A,'Return both qualifying sizes; Rust combinations are excluded.','all Mist identities only')],['negation','all_options','exclusion'])
add(12,'sprig-stone','Is the Fold Flat Lunchbox leakproof? I plan to carry soup in it.','conflicting_information',[
 (L,'Description and product detail say leakproof / Yes.','Fold Flat Lunchbox / Leakproof'),(L,'Before you pack says not leakproof, keep upright, and do not pack soup.','Fold Flat Lunchbox / Leakproof'),(L,'Flag a genuine contradiction and do not recommend it as reliably suitable for soup.','Fold Flat Lunchbox / Leakproof')],['genuine_conflict','use'])
add(13,'sprig-stone',"What is the Flint Mug's warranty period?",'missing_information',[
 (F,'The storefront provides no warranty duration for Flint Mug; the return period is not a warranty period.','Flint Mug / Warranty')],['genuine_missing_fact','policy_distinction'])
add(14,'sprig-stone','Can I microwave the Flint Mug, and does it come with a lid?','negative_information',[
 (F,'It is not microwave safe; care text and product details agree.','Flint Mug / Microwave safe'),(F,'No lid is included; contents text and product details agree.','Flint Mug / Lid included')],['negative_information','agreeing_negative','compound_negative'])
add(15,'sprig-stone','Compare the 350 ml Flint Mug in Clear and Smoke on price, availability, and dishwasher safety.','complete_comparison',[
 (F,'Clear / 350 ml is USD 18, in stock, and dishwasher safe.','Flint Mug / Clear / 350 ml'),(F,'Smoke / 350 ml is USD 20, in stock, and dishwasher safe.','Flint Mug / Smoke / 350 ml')],['comparison','exact_options','shared_attribute'])
add(16,'sprig-stone',"I want the Alder Serving Bowl but haven't chosen a size or color. Tell me the exact price of the one I'll receive.",'clarification_required',[
 (A,'Different listed combinations have USD 24, 32, or 34 prices; one exact price cannot be determined before the user chooses their combination.','Alder Serving Bowl / unchosen Color + Capacity')],['necessary_clarification','price_identity'],clarification='Ask which color and capacity the shopper wants. A helpful range or list is allowed, but do not invent a chosen combination.')
add(17,'waypoint-supply','Find an in-stock rechargeable lantern under $45 that includes a USB-C cable but does not include a wall charger.','answer',[
 (B,'Beacon Trail Lantern is rechargeable, includes a USB-C cable, and does not include a wall charger.','Beacon Trail Lantern'),(B,'Amber / 1800 mAh is in stock at USD 39; it is the only combination satisfying stock and price.','Beacon Trail Lantern / Amber / 1800 mAh')],['compound_positive','negative_constraint','exact_options'])
add(18,'waypoint-supply','Is the Beacon Trail Lantern in Slate with a 3600 mAh battery in stock, and what is its price?','answer',[
 (B,'Slate / 3600 mAh is in stock and costs USD 55.','Beacon Trail Lantern / Slate / 3600 mAh')],['exact_options','availability','price'])
add(19,'waypoint-supply',"Find an in-stock 28 L Ridge Daypack that fits a 15-inch laptop and costs less than $90. Exclude Ochre.",'answer',[
 (R,'Slate / 28 L is in stock at USD 84 and its laptop sleeve holds up to 15 inches.','Ridge Daypack / Slate / 28 L'),(R,'Do not qualify Ochre / 28 L, which is excluded and sold out, or any 20 L option, which holds only up to 13 inches.','all nonqualifying Ridge Daypack identities')],['exact_options','compound_positive','exclusion','variant_attribute'])
add(20,'waypoint-supply','Can I get the Ridge Daypack in Ochre, 20 L, for my 15-inch laptop?','determinate_no',[
 (R,'Ochre / 20 L is in stock at USD 68 but its laptop sleeve fits only up to 13 inches, so it fails the 15-inch requirement.','Ridge Daypack / Ochre / 20 L')],['exact_options','determinate_no_match','variant_attribute'])
add(21,'waypoint-supply','How long does the Cove Insulated Bottle keep drinks cold?','conflicting_information',[
 (V,'Description says cold for 24 hours.','Cove Insulated Bottle / Cold retention'),(V,'Technical specifications say cold retention 12 hours.','Cove Insulated Bottle / Cold retention'),(V,'The visible durations conflict; give both and request confirmation rather than selecting one as certain.','Cove Insulated Bottle / Cold retention')],['genuine_conflict','numeric_conflict'])
add(22,'waypoint-supply','Does the Beacon Trail Lantern have a replaceable battery? Please do not infer this just because it is rechargeable.','missing_information',[
 (B,'Rechargeability and capacities are specified, but battery replaceability is not stated. The available evidence cannot establish whether it is replaceable.','Beacon Trail Lantern / Battery replaceability')],['genuine_missing_fact','non_inference'])
add(23,'waypoint-supply','Does your delivery policy offer Saturday delivery, including on express orders?','negative_information',[
 (W+'policies','Saturday delivery is not offered, including for express orders. Deliveries run Monday through Friday.','store / Delivery policy')],['negative_policy_answer','information'])
add(24,'waypoint-supply','Show all in-stock Cove Insulated Bottle combinations and their prices, excluding Clay.','complete_comparison',[
 (V,'Ocean / 500 ml is in stock at USD 26.','Cove Insulated Bottle / Ocean / 500 ml'),(V,'Ocean / 750 ml is in stock at USD 32.','Cove Insulated Bottle / Ocean / 750 ml'),(V,'Return both Ocean options and no Clay option.','all qualifying Cove Insulated Bottle identities')],['all_options','negation','exclusion'])

(OUT/'tasks.json').write_text(json.dumps(tasks,indent=2)+'\n')
(OUT/'expected.json').write_text(json.dumps(oracle,indent=2)+'\n')
