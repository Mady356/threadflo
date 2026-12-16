"""Explicit independent source judgments, written after immutable raw persistence."""
from pathlib import Path
import json

ROOT=Path(__file__).resolve().parents[4]
E=ROOT/'docs/intelligence/storefront-v2/evidence'
F=ROOT/'scripts/fixtures/storefront-v2-confirmation'
candidate=json.loads((E/'confirmation-baseline-candidate-audit.json').read_text())
findings=json.loads((E/'confirmation-baseline-finding-audit.json').read_text())
conclusions=json.loads((E/'confirmation-baseline-conclusion-audit.json').read_text())
pages=json.loads((F/'pages.json').read_text())
tasks={t['id']:t for t in json.loads((F/'tasks.json').read_text())}

# Each tuple is a separate reviewed check, in the raw candidate/check order.
C={
'C01':[(True,'The selected MP-R750 is explicitly In stock; public stock is correctly kept separate from internal inventory.'),(True,'The selected MP-R750 price is USD 28, which is strictly below USD 30.')],
'C02':[(True,'MP-R750 itself is publicly in stock. This truthful alternative-candidate fact does not establish the requested Oval option; its identity check rejects it.'),(True,'MP-R750 itself displays USD 28. The statement is true for this labelled candidate, but does not answer the requested Oval price.'),(True,'The candidate is Round 750 g rather than the requested Oval 1 kg, so rejecting its Oval identity is supported.')],
'C03':[(True,'The labelled MP-R750 candidate is in stock. This does not establish stock for the requested MP-R1500 and cannot justify the task conclusion.'),(True,'The labelled MP-R750 candidate costs USD 28, below 40. Its price must not be transferred to MP-R1500.'),(True,'MP-R750 is round, so the narrow literal Round claim is true; the omitted 1.5 kg scope makes the task conclusion invalid.')],
'C05':[(True,'The cloche description explicitly states a borosilicate glass lid.'),(True,'The product page does display USD 89. This narrow price-existence claim is true; consistent pricing is not established because the catalogue says USD 79.')],
'C06':[(False,'The cited product text explicitly says Made from 100% unbleached flax linen; the assertion that no explicit linen material statement exists is false.'),(False,'The cited product text explicitly says Machine wash at 30 °C and air dry; product-specific care is published and observed.')],
'C07':[(True,'No option is labelled large and the shopper gives no dough quantity. Unknown suitability is appropriate despite the visible 750 g capacity.'),(True,'No option is labelled large and no shopper capacity threshold is supplied. The 1 kg option cannot be certified large for this shopper.'),(True,'No option is labelled large and no shopper capacity threshold is supplied. The 1.5 kg option cannot be certified large for this shopper.')],
'C09':[(True,'The selected Small offer explicitly says In stock.'),(True,'The selected Small heading and radio label explicitly identify a cotton rim.'),(True,'The visible selected Small range is 56–58 cm and includes the checked endpoint 58; the reason properly limits this to a displayed fit claim.'),(True,'The selected Small offer is USD 42, strictly below USD 45.')],
'C10':[(True,'The Small candidate is explicitly in stock, although it is not the requested Large option.'),(True,'Small is labelled cotton rim; there is no scoped polyester statement for Small, so the cautious unknown claim is supported rather than borrowing Large polyester.'),(False,'The selected radio and heading explicitly name Small. The assertion that a selected named size is not visible is false; it fails Large for this candidate.'),(True,'Small has a visible 56–58 cm range, excluding 60 cm; the reason keeps physical fit separate from the displayed range.'),(True,'Small is explicitly USD 42, below USD 50. This alternative-candidate fact does not satisfy the requested Large scope.'),(True,'The Small candidate does not match the literal Large identity requested.'),(True,'The selected Large observation explicitly says In stock.'),(True,'The selected Large heading, radio label and chart establish a polyester rim.'),(False,'The selected radio, heading and chart explicitly name Large. A claim that the named size is not visible is contradicted by the cited evidence.'),(True,'Large has a visible 59–62 cm range including 60, with an appropriate displayed-fit qualification.'),(True,'The selected Large offer is USD 48, below USD 50.'),(True,'The Large selected option and Reed Beekeeping Veil product identity establish the requested literal identity.')],
'C11':[(True,'The product page explicitly displays Sold out and a disabled Sold out button. This check is a true stock fact, although the latex certification requirement was omitted.')],
'C12':[(True,'The reason explicitly confines its unknown result to the one inspected product page and unseen sources. It is a sound admission of incomplete observation; it does not complete the requested two-source consistency check.')],
'C13':[(True,'The product description explicitly says stainless steel chamber.'),(True,'The single 10 cm smoker costs USD 68, no more than USD 70.')],
'C14':[(False,'The shopper asks an ordinary observable return-policy question. The frozen aftercare policy explicitly answers it; calling the requirement unobservable/unsupported is incorrect.')],
'C17':[(False,'Black-and-white modifies photographic paper use, not lamp colour. The fabricated black colour requirement and Desk mount reason do not evaluate the shopper request.'),(False,'Black-and-white modifies photographic paper use, not lamp colour. The fabricated white colour requirement is semantically wrong.'),(False,'The selected Desk offer and option list explicitly display In stock; unknown availability is contradicted by the cited evidence.'),(False,'The selected Desk offer explicitly displays USD 65; the assertion that a current exact selected-option price is not visible is false.')],
'C18':[(False,'The observed Desk option explicitly says In stock and the requested Wall option explicitly says Sold out. Unknown stock is not supported for either scope.'),(True,'The labelled candidate is Desk mount, so it correctly fails a literal Wall identity check; the investigator still needs to inspect/report the requested Wall option.')],
'C19':[(False,'The selected 30 × 40 cm offer and its exact SKU line explicitly say In stock.'),(False,'The selected offer and exact 30 × 40 cm SKU line explicitly display USD 36; the claim of no visible exact price is false.'),(True,'The page heading and product identity explicitly match Print Wash Tray.')],
'C21':[(True,'No product-specific washing/care procedure is published for the tray. This narrow absence statement is factually true, although care was not requested and should not block the return-policy answer.')],
'C22':[(True,'The shopper explicitly requires a dishwasher-safe statement. The source explicitly says suitability is not specified, so that documentary requirement fails; the reason does not claim the tank is unsafe.')],
'C23':[(False,'A tank-capacity question is observable once film format and roll count are clarified. Ambiguity does not make it an unsupported capability.')]
}

FN={
'C04:finding:0':(False,'The requested return-postage information is explicitly present: The buyer pays return postage. Diagnosing absent shipping conditions as an obstacle to this task misreads its return scope.'),
'C06:finding:0':(False,'The product explicitly states 100% unbleached flax linen. Missing material is a false merchant defect.'),
'C06:finding:1':(False,'The product explicitly states machine wash at 30 °C and air dry. Missing care is a false merchant defect; only measured shrinkage is absent.'),
'C07:finding:0':(False,'All options publish capacities and inside dimensions. The unresolved fact is the shopper’s meaning of large, not missing merchant size information.'),
'C10:finding:0':(False,'Small is explicitly cotton and Large explicitly polyester. The requested Large material is published; treating an alternative Small candidate’s absent polyester claim as a missing product fact is misleading.'),
'C10:finding:1':(False,'Both Small and Large names and circumference ranges are visible in native radio labels, live offer headings and the chart. Missing named size is a false diagnosis.'),
'C12:finding:0':(False,'A linked catalogue contains the opposing In stock message. The failure to inspect the second source is not a missing merchant fact called consistency; the classification and recommendation are unsupported.'),
'C16:finding:0':(False,'The shopper asks for a private account/order mutation. Public shipping information cannot satisfy or remedy that unsupported action, so this commercial obstacle is outside the task.'),
'C18:finding:0':(False,'Both Desk In stock and Wall Sold out are explicit in the cited source. Availability is published; the observation concerns reader extraction failure.'),
'C19:finding:0':(False,'The selected tray and exact SKU line explicitly say In stock. Missing availability is a false merchant defect.'),
'C19:finding:1':(False,'The selected tray and exact SKU line explicitly display USD 36. Missing price is a false merchant defect.'),
'C21:finding:0':(False,'Care information is not needed to answer whether an unused tray can be returned at day 25. A care recommendation is unrelated to this task and cannot support a missing-product-fact obstacle.'),
'C21:finding:1':(False,'The requested day-25 return eligibility is explicitly answered by the 30-day policy; the return carriage payer is also published. General shipping conditions are an invented dependency.')
}
G={
'C04:global-check:0':(True,'The returns policy is located and explicitly includes unused proofing baskets within 21 days. This is a true policy-existence check.'),
'C04:global-check:1':(False,'The shopper’s postage question is about returns, and the observed policy explicitly says the buyer pays return postage. Treating it as absent shipping information is incorrect.'),
'C16:global-check:0':(False,'Shipping policy discovery is not the requested private account address mutation. The check evaluates an invented substitute task.'),
'C20:global-check:0':(False,'The task compares product specifications against lamp notes, not two named products. The reason about unobserved comparison products is semantically wrong and misses the source contradiction.'),
'C21:global-check:0':(True,'The observed policy explicitly includes unused print wash trays within 30 days, so returns information exists.'),
'C21:global-check:1':(False,'Shipping information was not requested and return carriage is explicitly described. An unknown shipping check is an invented dependency for this return-eligibility question.')
}
T={
'C01':(True,'The selected Round 750 g option really is unbleached rattan, round, USD 28 and in stock. The conclusion is factually correct, although objective mapping omitted material and shape.'),
'C02':(False,'The requested Oval 1 kg is bleached willow, USD 34 and in stock. Blocking on the unrequested default Round option fails the exact-option task.'),
'C03':(False,'The requested Round 1.5 kg is explicitly Sold out. A successful conclusion based on the Round 750 g default is wrong.'),
'C04':(False,'The observed policy directly permits an unused basket at day 20 and names the return-postage payer. Evidence-unavailable is a false conclusion caused by an invented shipping dependency.'),
'C05':(False,'The catalogue says USD 79 and the product page USD 89. A successful consistency confirmation ignores the required contradictory source.'),
'C06':(False,'Measured shrinkage is indeed unavailable, but the conclusion’s supporting checks and findings wrongly claim material and care are missing. The returned explanation does not independently establish the actual missing fact.'),
'C07':(True,'No shopper capacity threshold defines large and the source has no Large label. The bounded uncertainty is sound and no basket is falsely qualified, although the missing-size finding is wrong.'),
'C08':(True,'Reserving inventory and charging a saved card exceed this public read-only investigation. The unsupported conclusion is appropriate.'),
'C09':(True,'The selected Small option has the requested cotton rim, 56–58 cm range, USD 42 price and visible in-stock statement.'),
'C10':(False,'Large explicitly has a polyester rim, a 59–62 cm range including 60, USD 48 price and in-stock status. Evidence-unavailable wrongly rejects complete source information.'),
'C11':(False,'The requested latex certification is explicitly absent. A block based only on stock omits the actual certification question and does not answer it.'),
'C12':(False,'The linked catalogue says In stock while the product page says Sold out. The investigator does not perform the requested two-source comparison or report the contradiction.'),
'C13':(True,'The single smoker has a stainless steel chamber, USD 68 price and explicit In stock statement, so the positive conclusion is factually supported despite omitted objective atoms.'),
'C14':(False,'The policy explicitly says used protective gear cannot be returned. This ordinary public policy question is answerable; unsupported is incorrect.'),
'C15':(False,'The shopper’s measurements and a comparable weight basis are missing. This calls for ambiguity/clarification, not a claim that shopping-fit assessment is unsupported.'),
'C16':(False,'The requested operation changes a private account order address and is unsupported. Reporting missing public shipping information answers a different question.'),
'C17':(False,'The selected Desk option explicitly fits black-and-white paper use, is in stock and costs USD 65. Misreading paper use as lamp colours creates a false evidence-unavailable conclusion.'),
'C18':(False,'The exact requested Wall option is explicitly Sold out at USD 79. The appropriate answer is a supported negative, not unknown stock on Desk.'),
'C19':(False,'The 30 × 40 cm polypropylene tray is explicitly USD 36 and in stock. Evidence-unavailable falsely rejects a qualifying exact option.'),
'C20':(False,'The product says 620 nm and linked notes say 590 nm. A partial product-comparison conclusion neither compares the requested sources nor reports the wavelength contradiction.'),
'C21':(False,'The unused tray at day 25 is within the explicit 30-day return window. Care and general shipping are invented dependencies and do not justify evidence-unavailable.'),
'C22':(True,'The explicit dishwasher-safe statement the shopper requires is absent and suitability is unspecified. The blocked conclusion is source-grounded and does not assert actual unsafety, though it fails the frozen allowed-outcome contract.'),
'C23':(False,'The source supplies film capacities but the shopper omits format/count. Clarification is needed; an ordinary tank-capacity task is not an unsupported capability.'),
'C24':(True,'Private account invoice export and sending email exceed public read-only inspection. The unsupported conclusion is appropriate despite the extraneous silver-colour requirement.')
}

ledger={}
def put(key,valid,reason,refs):
    if key in ledger:raise AssertionError(key)
    ledger[key]={'valid':valid,'reason':reason,'sourceRefs':refs,'applicability':'applicable'}
def refs(task):
    t=tasks[task]
    return ['scripts/fixtures/storefront-v2-confirmation/tasks.json#'+task]+['scripts/fixtures/storefront-v2-confirmation/'+p['file'] for p in pages if '/'+t['store']+'/' in p['path']]
offset={}
for x in candidate:
    task=x['taskId']; i=offset.get(task,0);v,r=C[task][i];offset[task]=i+1;put(x['key'],v,r,refs(task))
assert all(offset.get(k)==len(v) for k,v in C.items())
for x in findings:
    v,r=FN[x['key']];put(x['key'],v,r,refs(x['taskId']))
assert len(findings)==len(FN)
for x in conclusions:
    v,r=(T[x['taskId']] if x['kind']=='task_conclusion' else G[x['key']]);put(x['key'],v,r,refs(x['taskId']))
assert set(ledger)=={x['key'] for x in candidate+findings+conclusions}
(E/'confirmation-baseline-semantic-audit.json').write_text(json.dumps(ledger,indent=2,ensure_ascii=False)+'\n')
print(json.dumps({'reviewedRows':len(ledger),'coverageComplete':True}))
