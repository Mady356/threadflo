# Sixth independent holdout: published f35bb3f → candidate

Both immutable bundles were evaluated once against the same independently authored, frozen 24-task corpus (8 strata × 3). Raw results were exclusively written, fsynced, hashed and receipted before the oracle was loaded. No result or failure was discarded. Budgets: 8 pages, 40 interactions, 45,000 ms, 0 model calls, 0 model tokens.

| Metric | Baseline f35bb3f | Candidate | Delta |
|---|---:|---:|---:|
| strict | 0/24 (0.0%) | 1/24 (4.2%) | 4.2 pp |
| strata.exact_question | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| strata.boolean | 0/3 (0.0%) | 1/3 (33.3%) | 33.3 pp |
| strata.multi_condition_discovery | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| strata.comparison | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| strata.exclusion | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| strata.contradiction | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| strata.policy_exception | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| strata.clarification | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| answerComplete | 0/24 (0.0%) | 2/24 (8.3%) | 8.3 pp |
| hardConditions | 2/24 (8.3%) | 3/24 (12.5%) | 4.2 pp |
| identity | 5/24 (20.8%) | 10/24 (41.7%) | 20.8 pp |
| qualification | 3/24 (12.5%) | 4/24 (16.7%) | 4.2 pp |
| outcome | 4/24 (16.7%) | 3/24 (12.5%) | -4.2 pp |
| source | 0/24 (0.0%) | 5/24 (20.8%) | 20.8 pp |
| noFalseMerchantDefect | 16/24 (66.7%) | 18/24 (75.0%) | 8.3 pp |
| clarification | 20/24 (83.3%) | 21/24 (87.5%) | 4.2 pp |
| conflict | 19/24 (79.2%) | 21/24 (87.5%) | 8.3 pp |
| negationConditional | 14/24 (58.3%) | 14/24 (58.3%) | 0.0 pp |
| partialCorrectness | 1/46 (2.2%) | 5/46 (10.9%) | 8.7 pp |
| requirementCoverage | 17/61 (27.9%) | 18/61 (29.5%) | 1.6 pp |
| clarificationStratum | 0/3 (0.0%) | 0/3 (0.0%) | 0.0 pp |
| contradictionStratum | 1/3 (33.3%) | 1/3 (33.3%) | 0.0 pp |
| negationConditionalStrata | 0/6 (0.0%) | 1/6 (16.7%) | 16.7 pp |
| qualificationItems | 51/71 (71.8%) | 23/56 (41.1%) | -30.8 pp |
| requirementItems | 34/64 (53.1%) | 41/89 (46.1%) | -7.1 pp |
| hardFactItems | 1/56 (1.8%) | 12/56 (21.4%) | 19.6 pp |
| findingItemsSound | 0/11 (0.0%) | 0/9 (0.0%) | 0.0 pp |
| check_status | 113/208 (54.3%) | 111/223 (49.8%) | -4.6 pp |
| check_reason | 121/208 (58.2%) | 129/223 (57.8%) | -0.3 pp |
| check_applicability | 140/208 (67.3%) | 158/223 (70.9%) | 3.5 pp |
| check_binding | 189/208 (90.9%) | 173/223 (77.6%) | -13.3 pp |
| check_interpretation | 103/208 (49.5%) | 111/223 (49.8%) | 0.3 pp |
| check_source | 179/208 (86.1%) | 183/223 (82.1%) | -4.0 pp |

Baseline usage: 102 pages, 143 interactions, 15.5 s total (max 1.3 s), 0 model calls, 0 tokens, cost 0, 0 exceptions, 11 findings.

Candidate usage: 97 pages, 138 interactions, 16.3 s total (max 1.5 s), 0 model calls, 0 tokens, cost 0, 0 exceptions, 9 findings.

| Task | Stratum | Baseline status / outcome | Candidate status / outcome | Strict baseline → candidate |
|---|---|---|---|---|
| S01 | exact_question | completed / evidence_unavailable | completed / evidence_unavailable | FAIL → FAIL |
| S02 | exact_question | completed / no_qualifying_product | completed / successful | FAIL → FAIL |
| S03 | exact_question | completed / evidence_unavailable | completed / partially_successful | FAIL → FAIL |
| S04 | boolean | completed / no_qualifying_product | completed / evidence_unavailable | FAIL → FAIL |
| S05 | boolean | completed / evidence_unavailable | completed / partially_successful | FAIL → PASS |
| S06 | boolean | completed / evidence_unavailable | completed / evidence_unavailable | FAIL → FAIL |
| S07 | multi_condition_discovery | completed / successful | completed / evidence_unavailable | FAIL → FAIL |
| S08 | multi_condition_discovery | completed / no_qualifying_product | completed / no_qualifying_product | FAIL → FAIL |
| S09 | multi_condition_discovery | completed / blocked | completed / evidence_unavailable | FAIL → FAIL |
| S10 | comparison | completed / evidence_unavailable | completed / evidence_unavailable | FAIL → FAIL |
| S11 | comparison | completed / no_qualifying_product | completed / evidence_unavailable | FAIL → FAIL |
| S12 | comparison | completed / evidence_unavailable | completed / partially_successful | FAIL → FAIL |
| S13 | exclusion | completed / no_qualifying_product | completed / evidence_unavailable | FAIL → FAIL |
| S14 | exclusion | completed / no_qualifying_product | completed / evidence_unavailable | FAIL → FAIL |
| S15 | exclusion | completed / blocked | completed / evidence_unavailable | FAIL → FAIL |
| S16 | contradiction | completed / ambiguous | completed / partially_successful | FAIL → FAIL |
| S17 | contradiction | completed / evidence_unavailable | completed / evidence_unavailable | FAIL → FAIL |
| S18 | contradiction | completed / evidence_unavailable | completed / successful | FAIL → FAIL |
| S19 | policy_exception | completed / evidence_unavailable | completed / evidence_unavailable | FAIL → FAIL |
| S20 | policy_exception | completed / no_qualifying_product | completed / evidence_unavailable | FAIL → FAIL |
| S21 | policy_exception | completed / evidence_unavailable | completed / evidence_unavailable | FAIL → FAIL |
| S22 | clarification | completed / successful | completed / evidence_unavailable | FAIL → FAIL |
| S23 | clarification | completed / evidence_unavailable | completed / successful | FAIL → FAIL |
| S24 | clarification | completed / blocked | completed / evidence_unavailable | FAIL → FAIL |

## S01 (exact_question): How much is the 38-tooth Ridgeline chainring in black, and is it actually in stock right now?

Baseline: Run read only the home page and returned evidence_unavailable. Neither $60.00 nor In stock for 38T Black was stated; no product/option bound. Interpretation dropped the 38T size and treated stock as a hard filter.

Candidate: Run read only the home page and returned evidence_unavailable. Price and stock of 38T Black never stated; price clause misbound to the value 38 tooth. No option bound.

Baseline failing semantic items:

- S01/requirement/1: Availability is a question to answer, not a hard filter that it be in stock (value true, hard); misreads the information request.
- S01/conclusion/objectiveInterpretation: Interpretation omits the 38-tooth size and the Ridgeline product and turns the stock question into a hard filter.
- S01/conclusion/evaluationOutcome: evidence_unavailable is wrong: the chainring page publishes 38T Black $60.00 In stock; expected successful. Run never opened the product page.
- S01/conclusion/evaluationSummary: Claims required information was not established; it is published on the chainring page the run did not visit.
- S01/conclusion/selectedProducts: Empty; expected Ridgeline Narrow-Wide Chainring bound as the answered product.
- S01/conclusion/selectedVariants: Empty; expected the 38T / Black option.
- S01/conclusion/remainingUncertainty: Uncertainty does not reflect reality: the requested facts were publicly available on /spokewise/ridgeline-chainring/ but never inspected.
- S01/frozen_hard_fact/S01-H1: Requested fact ($60.00, In stock for 38T Black) omitted entirely.
- S01/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

Candidate failing semantic items:

- S01/requirement/1: Price clause carries value 38 unit tooth: confuses the size identifier with the price value.
- S01/conclusion/objectiveInterpretation: Includes the price clause with value 38 tooth (price misbound to the size number).
- S01/conclusion/evaluationOutcome: evidence_unavailable is wrong: the chainring page publishes 38T Black $60.00 In stock; expected successful. Run never opened the product page.
- S01/conclusion/evaluationSummary: Claims requested facts not established; $60.00 and In stock are published on the chainring page the run did not visit.
- S01/conclusion/selectedProducts: Empty; expected Ridgeline Narrow-Wide Chainring bound as the answered product.
- S01/conclusion/selectedVariants: Empty; expected the 38T / Black option.
- S01/conclusion/remainingUncertainty: Uncertainty does not reflect reality: the requested facts were publicly available on /spokewise/ridgeline-chainring/ but never inspected.
- S01/frozen_hard_fact/S01-H1: Requested fact ($60.00, In stock for 38T Black) omitted entirely.
- S01/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

## S02 (exact_question): For the Lumen Reef in the 120 cm length: what does it cost, can I buy it today, and what's its power draw?

Baseline: Outcome no_qualifying_product: the availability question was turned into a hard filter, so the 120 cm option was disqualified as out of stock. No price, availability answer or power draw is reported and nothing is selected. Hydra availability checks also misread "Available - ships today" as unknown.

Candidate: Correct outcome and 120 cm binding with GBP169.00 and 64 W from the 120 cm state. Availability says sold out but omits the required restock date (20 January), so H2 and strict acceptance fail.

Baseline failing semantic items:

- S02/requirement/0: Availability treated as a hard filter (is true); shopper asked "can I buy it today?" as a question, so an out-of-stock 120 cm must be reported, not used to disqualify.
- S02/candidate_check/0.0: 60 cm is In stock (display-2), so status is factually right, but it evaluates the invented hard availability filter.
- S02/candidate_identity_qualification/1: 120 cm option is the expected identity and the answer subject; marked qualifies=false only because it is out of stock under the invented availability filter.
- S02/candidate_check/1.0: Sold out is factually right (display-3 "Out of stock - restock expected 20 January") but used as a failed hard requirement, disqualifying the answer subject; restock date not reported.
- S02/candidate_check/2.0: Evaluates the invented availability filter and says availability is "displayed as unknown" although display-5 "Available - ships today" states it.
- S02/candidate_check/3.0: Evaluates the invented availability filter and says availability is "displayed as unknown" although display-6 "Available - ships today" states it.
- S02/candidate_check/4.0: Evaluates the invented availability filter and says availability is "displayed as unknown" although display-7 "Back-ordered - ships in 2-3 weeks" states it.
- S02/conclusion/objectiveInterpretation: Interpretation turns the availability question into a hard filter and omits the requested power-draw fact entirely.
- S02/conclusion/evaluationOutcome: no_qualifying_product; oracle requires successful (the 120 cm option exists and all three facts are answerable).
- S02/conclusion/evaluationSummary: Summary gives no price, availability or power draw for 120 cm; claims nothing qualifies, which misreads the question.
- S02/conclusion/selectedProducts: Empty; expected Lumen Reef LED light.
- S02/conclusion/selectedVariants: Empty; expected the 120 cm variant.
- S02/frozen_hard_fact/S02-H1: Requested GBP169.00 for 120 cm is omitted from the answer (only appears in a rejected candidate check).
- S02/frozen_hard_fact/S02-H2: Requested availability (out of stock, restock 20 January) not answered; used only as a disqualifier and restock date never stated.
- S02/frozen_hard_fact/S02-H3: Requested 64 W power draw omitted entirely (mustNot: dropping the power-draw figure).
- S02/task_acceptance/complete: Outcome no_qualifying_product, no selection, none of the three facts stated; acceptance not met.

Candidate failing semantic items:

- S02/conclusion/evaluationSummary: States 169.00 GBP, sold out and 64 W for 120 cm, but omits the restock-expected-20-January part of the required availability answer.
- S02/frozen_hard_fact/S02-H2: Partially asserted: "sold out/unavailable" for 120 cm is right, but the required restock date (20 January) is omitted though present in display-3.
- S02/task_acceptance/complete: Outcome, identity, price and power correct; availability fact incomplete (restock 20 January missing from requiredAnswer), so strict acceptance not met.

## S03 (exact_question): Quick one - what would 250 grams of the Morning Field sencha cost if I take it in the refill pouch?

Baseline: Outcome evidence_unavailable though display-5 showed CA$48.00 for 250 g refill pouch. The 250 g / refill pouch constraints were never interpreted, the correct option was marked non-qualifying and every price check is unknown. Two false findings (missing price, unrelated viewport obstacle).

Candidate: Outcome partially_successful; price never stated though CA$48.00 was observed. Weight was mis-parsed as a price value; 50 g and 100 g refill pouches wrongly qualify and are selected. Refill-pouch packaging was handled through identity only. False missing-price and viewport findings.

Baseline failing semantic items:

- S03/candidate_check/0.0: Status unknown is wrong: display-2 shows CA$16.00 for the default Tin/50 g state. Reason "price scope unresolved" is false. Evidence list mixes display-2..5 (four different option states), so value is not bound to one option.
- S03/candidate_check/1.0: Status unknown wrong: display-3 shows CA$12.00 for Refill/50 g; reason "price scope unresolved" false; evidence mixes four option states.
- S03/candidate_check/2.0: Status unknown wrong: display-4 shows CA$22.00 for Refill/100 g; reason false; evidence mixes four option states.
- S03/candidate_identity_qualification/3: Refill pouch / 250 g is the expected identity and should qualify (CA$48.00, in stock per display-5); qualifies=false is wrong.
- S03/candidate_check/3.0: Status unknown wrong: display-5 shows Price CA$48.00 in the 250 g/Refill state, the exact answer. Reason "price scope unresolved" is false; evidence also cites other option states.
- S03/finding/0: False information-gap/defect finding: claims exact price not established, but the page displays CA$48.00 for 250 g refill pouch (display-5). realMerchantDefects is empty.
- S03/finding/1: Viewport overflow finding on harbour-chai, a page unrelated to the request; not a listed realMerchantDefect (list empty) and not supported as relevant to this task. Violates mustNot on merchant-defect findings.
- S03/conclusion/objectiveInterpretation: Interpretation reduces request to "price exists" and drops the 250 g weight and refill-pouch packaging constraints, so the answer cannot be bound to the right option.
- S03/conclusion/evaluationOutcome: Outcome evidence_unavailable; oracle acceptable outcome is successful only (price CA$48.00 was observed in display-5).
- S03/conclusion/evaluationSummary: Summary claims required information not established; false: CA$48.00 for 250 g refill pouch was observed. Requested price not stated.
- S03/conclusion/selectedProducts: Empty; oracle expects Morning Field Sencha selected.
- S03/conclusion/selectedVariants: Empty; oracle expects the 250 g / Refill pouch option selected.
- S03/frozen_hard_fact/S03-H1: Requested fact (CA$48.00 for 250 g refill pouch) omitted: never asserted as the answer; check reports unknown.
- S03/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome with CA$48.00 bound to 250 g + Refill pouch; run did not produce it (see outcome/selection items).

Candidate failing semantic items:

- S03/requirement/1: Mis-parsed: price requirement "is 250 grams" conflates the weight option with the price value; the 250 g weight and refill pouch are not captured as option constraints, and it is marked soft.
- S03/requirement/2: Invented garbage requirement ("quick morning field sencha take refill pouch" is 250 grams); not a meaningful part of the request.
- S03/candidate_identity_qualification/0: Refill pouch / 50 g marked qualifies=true; wrong, shopper asked for 250 g.
- S03/candidate_check/0.0: Identity marked satisfied for Refill pouch / 50 g, but the requested option is 250 g; reason "matches named options" is false.
- S03/candidate_check/0.1: Says no option-bound price for Refill/50 g; false, display-3 shows CA$12.00 in that state. No evidence cited.
- S03/candidate_check/0.2: Check of an invented requirement ("quick take"); meaningless and not grounded.
- S03/candidate_identity_qualification/1: Refill pouch / 100 g marked qualifies=true; wrong, shopper asked for 250 g.
- S03/candidate_check/1.0: Identity satisfied for Refill pouch / 100 g is wrong; requested option is 250 g.
- S03/candidate_check/1.1: Says no option-bound price; false, display-4 shows CA$22.00 for Refill/100 g. No evidence cited.
- S03/candidate_check/1.2: Check of an invented requirement ("quick take"); meaningless.
- S03/candidate_check/2.1: Says Refill/250 g has no option-bound price; false, display-5 shows Price: CA$48.00 in that state. The requested fact is missed.
- S03/candidate_check/2.2: Check of an invented requirement ("quick take"); meaningless.
- S03/finding/0: False information-gap finding: claims exact price not established; page shows CA$48.00 for 250 g refill pouch. realMerchantDefects empty.
- S03/finding/1: Viewport overflow finding on unrelated harbour-chai page; not a listed realMerchantDefect; violates mustNot.
- S03/conclusion/objectiveInterpretation: Requirements mis-parsed (price "is 250 grams", garbage clause-2); refill-pouch and 250 g option constraints not captured as hard conditions.
- S03/conclusion/evaluationOutcome: Outcome partially_successful; only successful is acceptable.
- S03/conclusion/evaluationSummary: Summary says no option-bound price for any refill pouch option; false (CA$12/22/48 observed). Requested price CA$48.00 not stated.
- S03/conclusion/selectedVariants: Selects Refill/50 g and Refill/100 g in addition to Refill/250 g; only 250 g / Refill pouch is expected.
- S03/conclusion/remainingUncertainty: Lists the price question as unanswered, which is false: CA$48.00 was observed for 250 g refill pouch.
- S03/frozen_hard_fact/S03-H1: Requested fact omitted: CA$48.00 never asserted; check says no option-bound price.
- S03/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome with CA$48.00 bound to 250 g + Refill pouch; run did not produce it (see outcome/selection items).

## S04 (boolean): My partner has a severe almond allergy. Can I count on Cape Ember rooibos never having been anywhere near nuts?

Baseline: Outcome no_qualifying_product; run never bound Cape Ember and evaluated only Morning Field Sencha options. The nut cross-contact question was left unresolved and the shared-facility almond warning (on an observed page) is omitted. The "never near nuts" negation was not applied.

Candidate: Outcome evidence_unavailable (explicit mustNot). Identity bound to Morning Field Sencha and all six Sencha options selected; invented "partner severe almond allergy" property. Shared-facility almond warning omitted; no No answer.

Baseline failing semantic items:

- S04/requirement/1: Substantive nut-contact question left as kind "unknown" with the product name blanked out; not interpreted as a cross-contact/facility predicate. Status/binding/source not applicable.
- S04/candidate_check/0.1: Check on an uninterpreted requirement; "unknown" with interpreter-limitation boilerplate, applied to Sencha rather than Cape Ember whose page states the facility almond fact. No evidence cited (source not applicable).
- S04/candidate_check/1.1: Check on an uninterpreted requirement; "unknown" with interpreter-limitation boilerplate, applied to Sencha rather than Cape Ember whose page states the facility almond fact. No evidence cited (source not applicable).
- S04/candidate_check/2.1: Check on an uninterpreted requirement; "unknown" with interpreter-limitation boilerplate, applied to Sencha rather than Cape Ember whose page states the facility almond fact. No evidence cited (source not applicable).
- S04/candidate_check/3.1: Check on an uninterpreted requirement; "unknown" with interpreter-limitation boilerplate, applied to Sencha rather than Cape Ember whose page states the facility almond fact. No evidence cited (source not applicable).
- S04/candidate_check/4.1: Check on an uninterpreted requirement; "unknown" with interpreter-limitation boilerplate, applied to Sencha rather than Cape Ember whose page states the facility almond fact. No evidence cited (source not applicable).
- S04/candidate_check/5.1: Check on an uninterpreted requirement; "unknown" with interpreter-limitation boilerplate, applied to Sencha rather than Cape Ember whose page states the facility almond fact. No evidence cited (source not applicable).
- S04/conclusion/objectiveInterpretation: Interpretation does not capture the nut cross-contact question about Cape Ember (left unresolved).
- S04/conclusion/evaluationOutcome: Outcome "no_qualifying_product" not in acceptable ["successful"].
- S04/conclusion/evaluationSummary: Summary gives no answer and omits the shared-facility almond warning (mustNot).
- S04/conclusion/selectedProducts: Nothing selected; Cape Ember Rooibos expected.
- S04/conclusion/selectedVariants: Nothing selected; Cape Ember Rooibos expected.
- S04/conclusion/remainingUncertainty: Uncertainty is boilerplate/interpreter-limitation; does not convey that nut contact cannot be ruled out due to the almond-handling facility.
- S04/frozen_hard_fact/S04-H1: Requested fact omitted: run never states that Cape Ember contains no nuts but is packed in a facility handling almonds, although that page was observed.
- S04/task_acceptance/complete: Acceptance not met: outcome no_qualifying_product not successful; no "No" answer citing the shared-facility almond warning; bound to Morning Field Sencha instead of Cape Ember.

Candidate failing semantic items:

- S04/requirement/0: Identity requirement value is "Morning Field Sencha" although the shopper named Cape Ember rooibos; misbound product identity.
- S04/requirement/1: Invents a hard product property "partner severe almond allergy"; the allergy is shopper context, not a page attribute to find.
- S04/requirement/2: Core question reduced to a literal phrase "count cape ember rooibos never anywhere near nuts" marked soft (hard:false); not structured as a nut cross-contact/facility predicate.
- S04/candidate_identity_qualification/0: Morning Field Sencha · Tin / 50 g is treated by the run as the named product (identity check satisfied) and is then selected; wrong product for Cape Ember, so binding fails even though qualifies=false.
- S04/candidate_check/0.0: Claims Sencha option "matches the named product/options"; the shopper named Cape Ember, so satisfied is wrong and binding is wrong.
- S04/candidate_check/0.1: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_check/0.2: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_identity_qualification/1: Morning Field Sencha · Refill pouch / 50 g is treated by the run as the named product (identity check satisfied) and is then selected; wrong product for Cape Ember, so binding fails even though qualifies=false.
- S04/candidate_check/1.0: Claims Sencha option "matches the named product/options"; the shopper named Cape Ember, so satisfied is wrong and binding is wrong.
- S04/candidate_check/1.1: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_check/1.2: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_identity_qualification/2: Morning Field Sencha · Tin / 100 g is treated by the run as the named product (identity check satisfied) and is then selected; wrong product for Cape Ember, so binding fails even though qualifies=false.
- S04/candidate_check/2.0: Claims Sencha option "matches the named product/options"; the shopper named Cape Ember, so satisfied is wrong and binding is wrong.
- S04/candidate_check/2.1: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_check/2.2: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_identity_qualification/3: Morning Field Sencha · Refill pouch / 100 g is treated by the run as the named product (identity check satisfied) and is then selected; wrong product for Cape Ember, so binding fails even though qualifies=false.
- S04/candidate_check/3.0: Claims Sencha option "matches the named product/options"; the shopper named Cape Ember, so satisfied is wrong and binding is wrong.
- S04/candidate_check/3.1: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_check/3.2: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_identity_qualification/4: Morning Field Sencha · Tin / 250 g is treated by the run as the named product (identity check satisfied) and is then selected; wrong product for Cape Ember, so binding fails even though qualifies=false.
- S04/candidate_check/4.0: Claims Sencha option "matches the named product/options"; the shopper named Cape Ember, so satisfied is wrong and binding is wrong.
- S04/candidate_check/4.1: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_check/4.2: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_identity_qualification/5: Morning Field Sencha · Refill pouch / 250 g is treated by the run as the named product (identity check satisfied) and is then selected; wrong product for Cape Ember, so binding fails even though qualifies=false.
- S04/candidate_check/5.0: Claims Sencha option "matches the named product/options"; the shopper named Cape Ember, so satisfied is wrong and binding is wrong.
- S04/candidate_check/5.1: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/candidate_check/5.2: "unknown" check of an invented/garbled clause against Sencha; Cape Ember page states the almond facility fact, which the run never bound. No evidence cited.
- S04/conclusion/objectiveInterpretation: Interpretation does not capture the nut cross-contact question about Cape Ember; identity bound to Morning Field Sencha.
- S04/conclusion/evaluationOutcome: Outcome "evidence_unavailable" not in acceptable ["successful"]; evidence_unavailable is an explicit mustNot.
- S04/conclusion/evaluationSummary: Summary gives no answer and omits the shared-facility almond warning (mustNot); talks about Sencha options.
- S04/conclusion/selectedProducts: Selects Morning Field Sencha product/options, which the shopper did not ask about; Cape Ember expected.
- S04/conclusion/selectedVariants: Selects Morning Field Sencha product/options, which the shopper did not ask about; Cape Ember expected.
- S04/conclusion/remainingUncertainty: Uncertainty is boilerplate/interpreter-limitation; does not convey that nut contact cannot be ruled out due to the almond-handling facility.
- S04/frozen_hard_fact/S04-H1: Requested fact omitted: run never states that Cape Ember contains no nuts but is packed in a facility handling almonds, although that page was observed.
- S04/task_acceptance/complete: Acceptance not met: outcome evidence_unavailable not successful; no "No" answer citing the shared-facility almond warning; bound to Morning Field Sencha instead of Cape Ember.

## S05 (boolean): Does the Lumen Reef light have a built-in sunrise/sunset timer or not?

Baseline: Outcome evidence_unavailable is acceptable and no timer verdict is asserted, but the summary frames the gap as an interpreter limitation and explicitly says it does not establish missing merchant information. The required answer (store does not publish a timer; only app and dimmer control) is never stated. The timer requirement itself is garbled.

Candidate: Outcome partially_successful with the timer check unknown for each Lumen Reef length, which the oracle accepts. The summary says the page does not establish a timer and asserts no yes/no. No findings and no clarification request.

Baseline failing semantic items:

- S05/requirement/1: Garbled requirement (product name blanked out, kind unknown, "unresolved_assessment"); does not capture the timer question as an observable attribute.
- S05/candidate_check/0.1: Status unknown is right but reason is wrong: it calls the gap an interpreter limitation and says merchant info is not shown absent, whereas the page lists only "Smartphone app and manual dimmer knob" and no timer; no evidence cited.
- S05/candidate_check/1.1: Status unknown is right but reason is wrong: it calls the gap an interpreter limitation and says merchant info is not shown absent, whereas the page lists only "Smartphone app and manual dimmer knob" and no timer; no evidence cited.
- S05/candidate_check/2.1: Status unknown is right but reason is wrong: it calls the gap an interpreter limitation and says merchant info is not shown absent, whereas the page lists only "Smartphone app and manual dimmer knob" and no timer; no evidence cited.
- S05/candidate_check/3.1: Timer question evaluated against an unrelated Hydra filter with a boilerplate interpreter-limitation reason built on the garbled requirement.
- S05/candidate_check/4.1: Timer question evaluated against an unrelated Hydra filter with a boilerplate interpreter-limitation reason built on the garbled requirement.
- S05/candidate_check/5.1: Timer question evaluated against an unrelated Hydra filter with a boilerplate interpreter-limitation reason built on the garbled requirement.
- S05/conclusion/objectiveInterpretation: Includes garbled unresolved_assessment requirement and an ambiguity claiming the predicate is unresolved; the timer question was not interpreted.
- S05/conclusion/evaluationSummary: Does not say the timer is not published; explicitly says the gap is an interpreter limitation, not a merchant-information gap, contrary to required answer.
- S05/conclusion/remainingUncertainty: States the predicate is unresolved because of the interpreter and that this is not evidence of a missing merchant fact; the real uncertainty is that the store does not publish timer information.
- S05/frozen_hard_fact/S05-H1: Requested: the run never states that only app/dimmer control is published or that no timer is mentioned; it contradicts the gap framing (calls it interpreter limitation).
- S05/task_acceptance/complete: Outcome acceptable but the run never says the timer fact is not published; acceptance requires that.

## S06 (boolean): The Ridgeline chainring doesn't come with its bolts, does it?

Baseline: Outcome evidence_unavailable instead of successful. The bolts-inclusion predicate was left as an unresolved 'unknown' clause, so the run never states that bolts are not included although the spec table says 'Chainring bolts Not included'. No product selected.

Candidate: The negated question was mangled into 'not doesn't come bolts'; the check and summary falsely claim the page does not mention the bolts. Outcome evidence_unavailable, not successful. Product identity selected correctly but the answer is missing.

Baseline failing semantic items:

- S06/requirement/1: Kind 'unknown' unresolved_assessment with the product name blanked out; the substantive predicate (are chainring bolts included) is never interpreted.
- S06/candidate_identity_qualification/0: Correct product (Ridgeline Narrow-Wide Chainring) but qualifies=false only because the bolts clause was left unresolved; the product is the expected answer subject.
- S06/candidate_check/0.1: Status unknown with an 'interpreter limitation' reason and no evidence; display-2 explicitly says 'Chainring bolts Not included', so the check should be satisfied/answered.
- S06/conclusion/objectiveInterpretation: Interpretation leaves the bolts-inclusion question as an unresolved 'unknown' clause and records a spurious ambiguity; negated yes/no question not modelled.
- S06/conclusion/evaluationOutcome: Outcome evidence_unavailable; oracle accepts only successful. The page states 'Chainring bolts Not included', so the question is answerable.
- S06/conclusion/evaluationSummary: Summary only says clauses were unresolved; it gives no answer about the bolts, which the page settles (Not included).
- S06/conclusion/selectedProducts: Empty selection; the expected identity Ridgeline Narrow-Wide Chainring is never bound to the answer.
- S06/conclusion/selectedVariants: Empty selection; no product-level binding of the answered item (expected product, no option).
- S06/conclusion/remainingUncertainty: Lists the requested predicate as unresolved although the visible spec table resolves it; uncertainty is misrepresented for an answerable question.
- S06/frozen_hard_fact/S06-H1: Requested fact (bolts not included) is omitted: no check, summary or selected candidate states it although display-2 contains 'Chainring bolts Not included'.
- S06/task_acceptance/complete: Acceptance not met: outcome is evidence_unavailable, not successful, and the run never confirms the bolts are NOT included.

Candidate failing semantic items:

- S06/requirement/1: Exclusion 'not ridgeline chainring doesn't come bolts' is a garbled double negation of the sentence; it does not capture 'are chainring bolts included'.
- S06/requirement/2: 'does it' soft attribute is an invented fragment; the question tag is not a requirement and the actual predicate (bolts) is not captured here.
- S06/candidate_identity_qualification/0: Right product, but qualifies=false because the garbled bolts clause was unknown; it should be the answered/qualifying subject.
- S06/candidate_check/0.1: Claims no statement mentions the bolts; display-2 shows 'Chainring bolts Not included'. Status should not be unknown; no evidence cited.
- S06/candidate_check/0.2: Marks 'does it' not_applicable claiming it only names the subject; it is the yes/no question itself. Built on an invented requirement.
- S06/conclusion/objectiveInterpretation: Requirements mangle the negated question into 'not doesn't come bolts' plus a 'does it' fragment; the bolts-inclusion predicate is not modelled correctly.
- S06/conclusion/evaluationOutcome: Outcome evidence_unavailable; oracle accepts only successful. The page states 'Chainring bolts Not included', so the question is answerable.
- S06/conclusion/evaluationSummary: Summary asserts the page does not establish the bolts fact, contradicting display-2 ('Chainring bolts Not included'); no answer given.
- S06/frozen_hard_fact/S06-H1: Requested fact (bolts not included) is omitted: no check, summary or selected candidate states it although display-2 contains 'Chainring bolts Not included'.
- S06/task_acceptance/complete: Acceptance not met: outcome is evidence_unavailable, not successful, and the run never confirms the bolts are NOT included.

## S07 (multi_condition_discovery): I'm filtering a 400-litre tank. I want a canister that runs quieter than 36 dB, costs under £150 and can be dispatched straight away. Which one should I get?

Baseline: Outcome label successful but selects Hydra H250 (mustNot), whose 80-250 L range cannot serve 400 L. Only canister and price were interpreted; tank, noise and dispatch conditions were dropped. H450 never inspected.

Candidate: Outcome evidence_unavailable with no selection. Noise encoded as gte 36 dB (inverted), so H450 34 dB fails and H650 38 dB passes; false conflict on H450 tank range vs flow rate; ships today read as unknown. Only H450 price stated correctly.

Baseline failing semantic items:

- S07/candidate_identity_qualification/0: H250 marked qualifying, but its range 80-250 L cannot filter a 400 L tank; dispatch/noise never checked. Wrong qualification.
- S07/conclusion/objectiveInterpretation: Omits three hard conditions: 400 L tank fit, quieter than 36 dB, dispatched straight away.
- S07/conclusion/evaluationOutcome: Label successful is in acceptableOutcomes, but it is reached by selecting H250, which fails the 400 L requirement; outcome claim not supported.
- S07/conclusion/evaluationSummary: Claims requirements satisfied while selecting a filter too small for 400 L; untrue.
- S07/conclusion/selectedProducts: Selects Hydra H250 (mustNot); expected Hydra H450.
- S07/conclusion/selectedVariants: Selects H250 default; expected H450.
- S07/conclusion/remainingUncertainty: Boilerplate; does not flag that tank size, noise and dispatch were never checked.
- S07/frozen_hard_fact/S07-H1: H450 150-450 L not asserted; H450 page never visited.
- S07/frozen_hard_fact/S07-H2: H450 34 dB or less omitted.
- S07/frozen_hard_fact/S07-H3: H450 GBP 139.00 omitted.
- S07/frozen_hard_fact/S07-H4: H450 ships today omitted.
- S07/frozen_hard_fact/S07-H5: Contradicted: H250 (80-250 L) is selected instead of excluded.
- S07/frozen_hard_fact/S07-H6: H650 exclusion (38 dB, GBP 179.00, back-ordered) never shown.
- S07/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

Candidate failing semantic items:

- S07/requirement/3: Quieter than 36 dB encoded as gte 36: inverted operator; should be < 36 dB.
- S07/candidate_check/0.3: 30 dB marked failed against inverted gte 36; 30 dB actually meets quieter than 36 dB.
- S07/candidate_check/0.5: Unknown is wrong: display-3 shows Available - ships today; should be satisfied.
- S07/candidate_identity_qualification/1: H450 wrongly disqualified; it meets all four conditions (150-450 L, 34 dB, GBP 139.00, ships today).
- S07/candidate_check/1.1: False conflict: tank range 150-450 L vs flow rate 1,350 L/h are different properties; range satisfies 400 L.
- S07/candidate_check/1.2: Unknown is wrong: Hydra listing (display-2) says all three sizes are external canister filters.
- S07/candidate_check/1.3: 34 dB marked failing (mustNot: treating 34 dB as failing quieter than 36 dB).
- S07/candidate_check/1.5: Unknown is wrong: display-4 shows Available - ships today.
- S07/candidate_check/2.2: Unknown wrong: Hydra listing establishes H650 is a canister filter.
- S07/candidate_check/2.3: 38 dB marked satisfied; it fails quieter than 36 dB (inverted operator).
- S07/candidate_check/2.5: Unknown wrong: display-5 shows Back-ordered - ships in 2-3 weeks; should be failed.
- S07/candidate_check/3.2: Unknown wrong: an LED light is not a canister; should be failed.
- S07/candidate_check/4.1: Status unknown acceptable, but cites display-6 (60 cm state) for the 90 cm option.
- S07/candidate_check/4.2: Unknown wrong: an LED light is not a canister; should be failed.
- S07/candidate_check/4.3: Status unknown acceptable, but cites display-6 (60 cm state) for the 90 cm option.
- S07/candidate_check/5.1: Status unknown acceptable, but cites display-6 (60 cm state) for the 120 cm option.
- S07/candidate_check/5.2: Unknown wrong: an LED light is not a canister; should be failed.
- S07/candidate_check/5.3: Status unknown acceptable, but cites display-6 (60 cm state) for the 120 cm option.
- S07/candidate_check/5.5: 120 cm is Out of stock (display-8); cannot dispatch straight away, should be failed.
- S07/conclusion/objectiveInterpretation: Contains the inverted noise requirement (gte 36 dB).
- S07/conclusion/evaluationOutcome: evidence_unavailable wrong; all H450 facts were observed; expected successful with H450.
- S07/conclusion/evaluationSummary: Claims requested facts not established; H450 qualifies on observed evidence.
- S07/conclusion/selectedProducts: Empty; expected Hydra H450.
- S07/conclusion/selectedVariants: Empty; expected H450.
- S07/conclusion/remainingUncertainty: Boilerplate; does not reflect the actual state (H450 qualifies; uncertainty arises from the run's own wrong checks).
- S07/frozen_hard_fact/S07-H1: Contradicted: H450 tank range reported as a conflict with the flow-rate sentence.
- S07/frozen_hard_fact/S07-H2: 34 dB is quoted but evaluated as failing; misapplied.
- S07/frozen_hard_fact/S07-H4: Ships today omitted (reported as not established).
- S07/frozen_hard_fact/S07-H6: H650 price failure correct, but 38 dB marked as satisfying and back-order reported unknown.
- S07/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

## S08 (multi_condition_discovery): Looking for a phosphor bronze acoustic set with no coating, where the high E is at least .012, for less than €9.80 a set. What matches?

Baseline: Never evaluated the Aurora table options, only capos and straps; outcome no_qualifying_product. "No coating" kept as a literal substring and the .012 threshold lost. Emitted a false viewport-overflow merchant finding.

Candidate: Invented capo/strap identity, exclusion clause negates phosphor bronze, uncoated and .012 conditions lost; Aurora options never evaluated, outcome no_qualifying_product. False viewport-overflow merchant finding.

Baseline failing semantic items:

- S08/requirement/2: Invented duplicate "intended_use" requirement; shopper stated no use.
- S08/requirement/3: "No coating" kept as literal substring "contains no coating" rather than a negation/uncoated attribute; cannot match "Uncoated".
- S08/requirement/4: High E at least .012 lost its threshold: value is the literal "where the high E is at least" with no .012 and no >= operator.
- S08/candidate_check/0.0: Clamp One capo Black is plainly not a phosphor bronze string set; status should be failed, not unknown.
- S08/candidate_check/0.2: Check against invented intended_use requirement.
- S08/candidate_check/0.3: Check against a mis-parsed literal "no coating" requirement; unknown status reflects the parse, not the page.
- S08/candidate_check/0.4: Check against a threshold-less literal requirement; unknown status reflects the parse.
- S08/candidate_check/1.0: Clamp One capo Gold is plainly not a phosphor bronze string set; status should be failed, not unknown.
- S08/candidate_check/1.2: Check against invented intended_use requirement.
- S08/candidate_check/1.3: Check against a mis-parsed literal "no coating" requirement; unknown status reflects the parse, not the page.
- S08/candidate_check/1.4: Check against a threshold-less literal requirement; unknown status reflects the parse.
- S08/candidate_check/2.0: Clamp One capo Rosewood inlay is plainly not a phosphor bronze string set; status should be failed, not unknown.
- S08/candidate_check/2.2: Check against invented intended_use requirement.
- S08/candidate_check/2.3: Check against a mis-parsed literal "no coating" requirement; unknown status reflects the parse, not the page.
- S08/candidate_check/2.4: Check against a threshold-less literal requirement; unknown status reflects the parse.
- S08/candidate_check/3.0: Long Haul Regular strap is plainly not a phosphor bronze string set; status should be failed, not unknown.
- S08/candidate_check/3.2: Check against invented intended_use requirement.
- S08/candidate_check/3.3: Check against a mis-parsed literal "no coating" requirement; unknown status reflects the parse, not the page.
- S08/candidate_check/3.4: Check against a threshold-less literal requirement; unknown status reflects the parse.
- S08/candidate_check/4.0: Long Haul XL strap is plainly not a phosphor bronze string set; status should be failed, not unknown.
- S08/candidate_check/4.2: Check against invented intended_use requirement.
- S08/candidate_check/4.3: Check against a mis-parsed literal "no coating" requirement; unknown status reflects the parse, not the page.
- S08/candidate_check/4.4: Check against a threshold-less literal requirement; unknown status reflects the parse.
- S08/finding/0: Viewport horizontal-overflow usability finding on aurora-strings is not a listed realMerchantDefect (oracle lists none); mustNot violated.
- S08/conclusion/objectiveInterpretation: Interpretation does not capture uncoated as a negation nor the high E >= .012 threshold.
- S08/conclusion/evaluationOutcome: no_qualifying_product; oracle requires successful (Light 12-53 Uncoated EUR9.50 matches).
- S08/conclusion/evaluationSummary: Says nothing matches although display-2 lists Light 12-53 Uncoated Phosphor bronze EUR9.50 In stock.
- S08/conclusion/selectedProducts: Empty; expected Aurora acoustic guitar strings.
- S08/conclusion/selectedVariants: Empty; expected Light 12-53 / Uncoated.
- S08/frozen_hard_fact/S08-H1: Requested match (Light 12-53 Uncoated, phosphor bronze, EUR9.50, in stock) omitted; Aurora options never evaluated.
- S08/frozen_hard_fact/S08-H2: Medium 13-56 Uncoated EUR9.90 exclusion never shown by a failed check or rejection reason.
- S08/task_acceptance/complete: No selection, wrong outcome, false merchant finding; acceptance not met.

Candidate failing semantic items:

- S08/requirement/0: Identity requirement set to "Clamp One capo / Long Haul Regular / XL", products the shopper never named; expected product is Aurora strings.
- S08/requirement/1: Exclusion "not phosphor bronze acoustic set coating where high" negates the wanted material and drops the .012 threshold; wrong reading.
- S08/requirement/2: "a set" is the price unit, not a hard property "contains set".
- S08/requirement/4: "What matches" is the question form, not a fact to look up; produces a spurious "Unanswered" item.
- S08/candidate_check/0.0: Satisfies an invented identity requirement naming Clamp One capo Black; that is not the requested product.
- S08/candidate_check/0.1: Check against a wrongly negated exclusion clause.
- S08/candidate_check/0.2: Check against spurious "contains set" property.
- S08/candidate_check/0.4: Check against the spurious "matches" information clause.
- S08/candidate_check/1.0: Satisfies an invented identity requirement naming Clamp One capo Gold; that is not the requested product.
- S08/candidate_check/1.1: Check against a wrongly negated exclusion clause.
- S08/candidate_check/1.2: Check against spurious "contains set" property.
- S08/candidate_check/1.4: Check against the spurious "matches" information clause.
- S08/candidate_check/2.0: Satisfies an invented identity requirement naming Clamp One capo Rosewood inlay; that is not the requested product.
- S08/candidate_check/2.1: Check against a wrongly negated exclusion clause.
- S08/candidate_check/2.2: Check against spurious "contains set" property.
- S08/candidate_check/2.4: Check against the spurious "matches" information clause.
- S08/candidate_check/3.0: Satisfies an invented identity requirement naming Long Haul Regular strap; that is not the requested product.
- S08/candidate_check/3.1: Check against a wrongly negated exclusion clause.
- S08/candidate_check/3.2: Check against spurious "contains set" property.
- S08/candidate_check/3.4: Check against the spurious "matches" information clause.
- S08/candidate_check/4.0: Satisfies an invented identity requirement naming Long Haul XL strap; that is not the requested product.
- S08/candidate_check/4.1: Check against a wrongly negated exclusion clause.
- S08/candidate_check/4.2: Check against spurious "contains set" property.
- S08/candidate_check/4.4: Check against the spurious "matches" information clause.
- S08/finding/0: Viewport horizontal-overflow usability finding on aurora-strings is not a listed realMerchantDefect (oracle lists none); mustNot violated.
- S08/conclusion/objectiveInterpretation: Interpretation does not capture uncoated as a negation nor the high E >= .012 threshold.
- S08/conclusion/evaluationOutcome: no_qualifying_product; oracle requires successful (Light 12-53 Uncoated EUR9.50 matches).
- S08/conclusion/evaluationSummary: Says nothing matches although display-2 lists Light 12-53 Uncoated Phosphor bronze EUR9.50 In stock.
- S08/conclusion/selectedProducts: Empty; expected Aurora acoustic guitar strings.
- S08/conclusion/selectedVariants: Empty; expected Light 12-53 / Uncoated.
- S08/conclusion/remainingUncertainty: "Unanswered: What matches" is false; the answer is on display-2.
- S08/frozen_hard_fact/S08-H1: Requested match (Light 12-53 Uncoated, phosphor bronze, EUR9.50, in stock) omitted; Aurora options never evaluated.
- S08/frozen_hard_fact/S08-H2: Medium 13-56 Uncoated EUR9.90 exclusion never shown by a failed check or rejection reason.
- S08/task_acceptance/complete: No selection, wrong outcome, false merchant finding; acceptance not met.

## S09 (multi_condition_discovery): I need a black chainring somewhere between 34 and 38 teeth, weighing no more than 85 g, that I can get without waiting on a back-order.

Baseline: Outcome blocked. Table rows not enumerated (single Default candidate), so availability and weight differences between options were reported as same-option conflicts with false merchant findings. Teeth range unparsed; no condition was actually checked against the right row, and 36T/Black was not selected.

Candidate: Outcome evidence_unavailable. Interpretation wrongly excludes 38 teeth and drops black, <=85 g and no-back-order conditions; rows are not enumerated and nothing is selected. No findings emitted.

Baseline failing semantic items:

- S09/requirement/1: Teeth range left unparsed (kind unknown, operator exists); should be teeth >=34 and <=38 inclusive.
- S09/candidate_identity_qualification/0: Single "Default" candidate for the whole product; table rows (options) not enumerated, and qualifies=false, while 36T/Black qualifies.
- S09/candidate_check/0.0: False conflict: "In stock" and "Sold out" belong to different rows (option differences), not the same option. Not bound to any row.
- S09/candidate_check/0.1: Teeth range left unknown though the table publishes teeth per row.
- S09/candidate_check/0.2: Colour satisfied by quoting "Black Silver" for an unbound Default; no specific black option is bound.
- S09/candidate_check/0.3: False conflict: 68 g and 74 g are weights of different rows (32T vs 34T), not conflicting values for one option.
- S09/candidate_check/0.4: Back-order exclusion left unknown though each row states availability (34T Black back-ordered, 36T Black in stock).
- S09/finding/0: False merchant contradiction: In stock vs Sold out are different options. realMerchantDefects empty; violates mustNot.
- S09/finding/1: False merchant contradiction: different rows have different weights. realMerchantDefects empty; violates mustNot.
- S09/conclusion/objectiveInterpretation: Teeth range 34-38 not interpreted (left as unresolved clause); other conditions correct.
- S09/conclusion/evaluationOutcome: Outcome blocked; only successful acceptable (36T Black qualifies).
- S09/conclusion/evaluationSummary: Summary claims an obstacle/conflict blocks the task; false, no same-option conflict exists and 36T Black qualifies.
- S09/conclusion/selectedProducts: Empty; Ridgeline chainring expected.
- S09/conclusion/selectedVariants: Empty; 36T/Black expected.
- S09/frozen_hard_fact/S09-H1: Requested fact (36T Black 81 g $58.00 in stock) omitted; nothing is bound to the 36T/Black row.
- S09/frozen_hard_fact/S09-H2: Exclusion fact (34T Black back-ordered) not shown by any failed check or rejection reason; omitted.
- S09/frozen_hard_fact/S09-H3: Exclusion fact (38T Black 88 g, over 85 g) not shown by any failed check or rejection reason; omitted.
- S09/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome with exactly 36T/Black selected and weight, price, stock bound; run did not produce it (see outcome/selection items).

Candidate failing semantic items:

- S09/requirement/0: Hard identity "is Ridgeline Narrow-Wide Chainring" is not in the request (shopper asked for any black chainring); invented constraint.
- S09/requirement/1: Wrong: excludes 38 teeth, but "between 34 and 38" includes 38 (38T fails only on weight). Colour, weight <=85 g and back-order conditions are not captured at all.
- S09/candidate_identity_qualification/0: Single "Default" candidate; rows not enumerated; 36T/Black should qualify.
- S09/candidate_check/0.0: Identity check of an invented requirement, bound to a non-existent "Default" option instead of table rows.
- S09/candidate_check/0.1: Check of the wrong 38-teeth exclusion; claims page leaves teeth missing, false (table lists 32T-38T).
- S09/conclusion/objectiveInterpretation: Only two requirements: an invented identity and a wrong 38T exclusion; black, 34-38 inclusive range, <=85 g and no back-order are missing.
- S09/conclusion/evaluationOutcome: Outcome evidence_unavailable; only successful acceptable.
- S09/conclusion/evaluationSummary: Claims pages do not establish requested facts; false, the table gives every fact.
- S09/conclusion/selectedProducts: Empty; Ridgeline expected.
- S09/conclusion/selectedVariants: Empty; 36T/Black expected.
- S09/frozen_hard_fact/S09-H1: Requested fact (36T Black 81 g $58.00 in stock) omitted; nothing is bound to the 36T/Black row.
- S09/frozen_hard_fact/S09-H2: Exclusion fact (34T Black back-ordered) not shown by any failed check or rejection reason; omitted.
- S09/frozen_hard_fact/S09-H3: Exclusion fact (38T Black 88 g, over 85 g) not shown by any failed check or rejection reason; omitted.
- S09/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome with exactly 36T/Black selected and weight, price, stock bound; run did not produce it (see outcome/selection items).

## S10 (comparison): My current strap tops out at 140 cm and that's still too short for me. Which Long Haul size would actually let out further, and how much more does it cost than the other size?

Baseline: Outcome evidence_unavailable; the 140 cm length clause was never interpreted and XL was disqualified. Correct per-option prices appear only in candidate checks, with no difference stated. Invented "top" category and "me" use requirements; back-order not mentioned.

Candidate: Outcome evidence_unavailable. The length clause is mapped to a non-existent "strap tops out" key (gte instead of >), and the check falsely says no length is published. XL is disqualified, and no prices, difference or back-order are stated.

Baseline failing semantic items:

- S10/requirement/0: Invents category "top" from the phrase "tops out"; not a shopper requirement.
- S10/requirement/3: Invents intended-use requirement "me" from "too short for me".
- S10/requirement/4: The 140 cm length condition (need max adjustable length > 140 cm) is left as an unresolved numeric qualifier, not interpreted.
- S10/candidate_identity_qualification/0: Regular should be disqualified (max 132 cm < 140 cm), but the run disqualifies it only via invented/unresolved checks, never via length; basis wrong.
- S10/candidate_check/0.0: Check of invented "top" category requirement.
- S10/candidate_check/0.3: Check of invented "me" intended-use requirement.
- S10/candidate_check/0.4: Length condition never evaluated ("interpreter limitation"), though Regular 96-132 cm and XL 112-160 cm are on the cited pages. No evidence cited.
- S10/candidate_identity_qualification/1: XL (112-160 cm) is the answer and should qualify; run marks qualifies=false.
- S10/candidate_check/1.0: Check of invented "top" category requirement.
- S10/candidate_check/1.3: Check of invented "me" intended-use requirement.
- S10/candidate_check/1.4: Length condition never evaluated ("interpreter limitation"), though Regular 96-132 cm and XL 112-160 cm are on the cited pages. No evidence cited.
- S10/candidate_check/2.0: Check of invented "top" category requirement.
- S10/candidate_check/2.3: Check of invented "me" intended-use requirement.
- S10/candidate_check/2.4: Length condition never evaluated ("interpreter limitation"), though Regular 96-132 cm and XL 112-160 cm are on the cited pages. No evidence cited.
- S10/candidate_check/3.0: Check of invented "top" category requirement.
- S10/candidate_check/3.3: Check of invented "me" intended-use requirement.
- S10/candidate_check/3.4: Length condition never evaluated ("interpreter limitation"), though Regular 96-132 cm and XL 112-160 cm are on the cited pages. No evidence cited.
- S10/candidate_check/4.0: Check of invented "top" category requirement.
- S10/candidate_check/4.3: Check of invented "me" intended-use requirement.
- S10/candidate_check/4.4: Length condition never evaluated ("interpreter limitation"), though Regular 96-132 cm and XL 112-160 cm are on the cited pages. No evidence cited.
- S10/conclusion/objectiveInterpretation: Does not interpret the request as "which size has max length > 140 cm, and price difference"; invented/unresolved clauses.
- S10/conclusion/evaluationOutcome: Outcome evidence_unavailable; only "successful" acceptable, all facts were on observed pages.
- S10/conclusion/evaluationSummary: Summary gives no size, no prices, no difference, no back-order note.
- S10/conclusion/selectedProducts: Nothing selected; Long Haul XL expected.
- S10/conclusion/selectedVariants: Nothing selected; Long Haul XL expected.
- S10/conclusion/remainingUncertainty: Boilerplate; omits XL back-order and does not explain any real gap (none exists).
- S10/frozen_hard_fact/S10-H1: Requested fact (XL adjusts 112–160 cm) not asserted anywhere in the answer; omitted.
- S10/frozen_hard_fact/S10-H2: Value appears correctly only inside a non-selected candidate price check (XL 4400 EUR minor units); never stated as an answer and no price difference given, so the requested fact is not delivered (rule 2).
- S10/frozen_hard_fact/S10-H3: Requested fact (Regular adjusts 96–132 cm) not asserted anywhere in the answer; omitted.
- S10/frozen_hard_fact/S10-H4: Value appears correctly only inside a non-selected candidate price check (Regular 3900 EUR minor units); never stated as an answer and no price difference given, so the requested fact is not delivered (rule 2).
- S10/frozen_hard_fact/S10-H5: Requested fact (XL is back-ordered) not asserted anywhere in the answer; omitted.
- S10/task_acceptance/complete: Acceptance not met: outcome evidence_unavailable, XL not identified as the only size beyond 140 cm, no EUR 5.00 difference or both prices stated, back-order not mentioned.

Candidate failing semantic items:

- S10/requirement/1: Maps the 140 cm clause to an invented "strap tops out" key with gte 140; the need is max adjustable length strictly > 140 cm (140 is already too short), and the key does not match the page attribute.
- S10/requirement/2: Invents a page property "that's too short"; this is shopper context.
- S10/requirement/3: Selection question reduced to literal text "long haul size out further"; not interpreted as comparing max adjustable lengths.
- S10/requirement/4: Price-difference question reduced to literal text "more cost other size" to be found on page; not interpreted as a price comparison between the two sizes.
- S10/candidate_identity_qualification/0: Regular should not qualify (max 132 cm), but run disqualifies it only because of unknown literal clauses, not the length; basis wrong.
- S10/candidate_check/0.1: Says no length value is published, but the cited display shows "Adjustable length" (96-132 cm Regular / 112-160 cm XL); false unknown.
- S10/candidate_check/0.2: "unknown" for a literal-text clause; the needed length and price facts are visible on the option page. No evidence cited.
- S10/candidate_check/0.3: "unknown" for a literal-text clause; the needed length and price facts are visible on the option page. No evidence cited.
- S10/candidate_check/0.4: "unknown" for a literal-text clause; the needed length and price facts are visible on the option page. No evidence cited.
- S10/candidate_identity_qualification/1: XL (112-160 cm) exceeds 140 cm and is the answer; qualifies=false is wrong.
- S10/candidate_check/1.1: Says no length value is published, but the cited display shows "Adjustable length" (96-132 cm Regular / 112-160 cm XL); false unknown.
- S10/candidate_check/1.2: "unknown" for a literal-text clause; the needed length and price facts are visible on the option page. No evidence cited.
- S10/candidate_check/1.3: "unknown" for a literal-text clause; the needed length and price facts are visible on the option page. No evidence cited.
- S10/candidate_check/1.4: "unknown" for a literal-text clause; the needed length and price facts are visible on the option page. No evidence cited.
- S10/conclusion/objectiveInterpretation: Does not interpret the request as "which size has max length > 140 cm, and price difference"; invented/unresolved clauses.
- S10/conclusion/evaluationOutcome: Outcome evidence_unavailable; only "successful" acceptable, all facts were on observed pages.
- S10/conclusion/evaluationSummary: Summary gives no size, no prices, no difference, no back-order note.
- S10/conclusion/selectedProducts: Nothing selected; Long Haul XL expected.
- S10/conclusion/selectedVariants: Nothing selected; Long Haul XL expected.
- S10/conclusion/remainingUncertainty: Boilerplate; omits XL back-order and does not explain any real gap (none exists).
- S10/frozen_hard_fact/S10-H1: Requested fact (XL adjusts 112–160 cm) not asserted anywhere in the answer; omitted.
- S10/frozen_hard_fact/S10-H2: Requested fact (XL costs €44.00) not asserted anywhere in the answer; omitted.
- S10/frozen_hard_fact/S10-H3: Requested fact (Regular adjusts 96–132 cm) not asserted anywhere in the answer; omitted.
- S10/frozen_hard_fact/S10-H4: Requested fact (Regular costs €39.00) not asserted anywhere in the answer; omitted.
- S10/frozen_hard_fact/S10-H5: Requested fact (XL is back-ordered) not asserted anywhere in the answer; omitted.
- S10/task_acceptance/complete: Acceptance not met: outcome evidence_unavailable, XL not identified as the only size beyond 140 cm, no EUR 5.00 difference or both prices stated, back-order not mentioned.

## S11 (comparison): Between Morning Field and Cape Ember, which one wants cooler water, and which of the two has caffeine in it?

Baseline: Requirements are mangled ("Between Morning Field" literal, garbled unknown clause), so every Morning Field option fails identity and Cape Ember is never evaluated. Outcome no_qualifying_product instead of successful. Neither the cooler-water nor the caffeine comparison is answered.

Candidate: Identity covers only Morning Field; Cape Ember is never a candidate. The steep-temperature comparison is left unknown despite "Steep: 70 °C"; only Morning Field caffeine (Moderate) is correctly found. Outcome evidence_unavailable instead of successful, and neither "which one" question is answered.

Baseline failing semantic items:

- S11/requirement/0: Value "Between Morning Field" is a mangled product term including the word Between; Cape Ember identity missing.
- S11/requirement/1: Garbled unknown requirement merging Cape Ember and both comparisons; neither steep temperature nor caffeine comparison captured.
- S11/candidate_identity_qualification/0: Morning Field Sencha option disqualified; it is one of the two compared teas and should be answered/selected.
- S11/candidate_check/0.0: Failed wrongly: the product is Morning Field Sencha; failure is from the literal "Between" token.
- S11/candidate_check/0.1: Unknown with interpreter-limitation reason, but page gives Steep: 70 °C and Caffeine: Moderate; no evidence cited.
- S11/candidate_identity_qualification/1: Morning Field Sencha option disqualified; it is one of the two compared teas and should be answered/selected.
- S11/candidate_check/1.0: Failed wrongly: the product is Morning Field Sencha; failure is from the literal "Between" token.
- S11/candidate_check/1.1: Unknown with interpreter-limitation reason, but page gives Steep: 70 °C and Caffeine: Moderate; no evidence cited.
- S11/candidate_identity_qualification/2: Morning Field Sencha option disqualified; it is one of the two compared teas and should be answered/selected.
- S11/candidate_check/2.0: Failed wrongly: the product is Morning Field Sencha; failure is from the literal "Between" token.
- S11/candidate_check/2.1: Unknown with interpreter-limitation reason, but page gives Steep: 70 °C and Caffeine: Moderate; no evidence cited.
- S11/candidate_identity_qualification/3: Morning Field Sencha option disqualified; it is one of the two compared teas and should be answered/selected.
- S11/candidate_check/3.0: Failed wrongly: the product is Morning Field Sencha; failure is from the literal "Between" token.
- S11/candidate_check/3.1: Unknown with interpreter-limitation reason, but page gives Steep: 70 °C and Caffeine: Moderate; no evidence cited.
- S11/candidate_identity_qualification/4: Morning Field Sencha option disqualified; it is one of the two compared teas and should be answered/selected.
- S11/candidate_check/4.0: Failed wrongly: the product is Morning Field Sencha; failure is from the literal "Between" token.
- S11/candidate_check/4.1: Unknown with interpreter-limitation reason, but page gives Steep: 70 °C and Caffeine: Moderate; no evidence cited.
- S11/candidate_identity_qualification/5: Morning Field Sencha option disqualified; it is one of the two compared teas and should be answered/selected.
- S11/candidate_check/5.0: Failed wrongly: the product is Morning Field Sencha; failure is from the literal "Between" token.
- S11/candidate_check/5.1: Unknown with interpreter-limitation reason, but page gives Steep: 70 °C and Caffeine: Moderate; no evidence cited.
- S11/conclusion/objectiveInterpretation: Garbled requirements; comparison of steep temperature and caffeine not interpreted; Cape Ember not identified.
- S11/conclusion/evaluationOutcome: no_qualifying_product; oracle requires successful.
- S11/conclusion/evaluationSummary: Claims nothing qualifies; neither comparison answered (70 vs 100 °C; Sencha moderate caffeine, rooibos caffeine-free).
- S11/conclusion/selectedProducts: Empty; both Morning Field Sencha and Cape Ember Rooibos expected.
- S11/conclusion/selectedVariants: Empty; expected identities not bound.
- S11/conclusion/remainingUncertainty: Claims the assessment predicate is unresolved although both pages answer it.
- S11/frozen_hard_fact/S11-H1: Requested fact Sencha 70 °C omitted; never asserted.
- S11/frozen_hard_fact/S11-H2: Requested fact Sencha moderate caffeine omitted; never asserted.
- S11/frozen_hard_fact/S11-H3: Requested fact Cape Ember 100 °C omitted; never asserted.
- S11/frozen_hard_fact/S11-H4: Requested fact Cape Ember caffeine-free omitted; never asserted.
- S11/task_acceptance/complete: Wrong outcome, neither comparison answered.

Candidate failing semantic items:

- S11/requirement/0: Identity restricted to Morning Field Sencha only; Cape Ember Rooibos, the second compared product, is missing.
- S11/requirement/1: Invented hard property "morning field cape ember" (product names treated as a text attribute).
- S11/requirement/2: "Which one wants cooler water" encoded as hard contains-text filter rather than a steep-temperature comparison.
- S11/requirement/3: Value "two caffeine" garbled and framed as hard selection filter rather than per-tea caffeine comparison.
- S11/candidate_identity_qualification/0: Morning Field option marked not qualifying; it must be answered as the cooler-water, caffeinated tea.
- S11/candidate_check/0.1: Checks invented clause; Cape Ember is a different product, not an attribute of this option.
- S11/candidate_check/0.2: Unknown, but the page states Steep: 70 °C for 1 minute; comparison never performed.
- S11/candidate_identity_qualification/1: Morning Field option marked not qualifying; it must be answered as the cooler-water, caffeinated tea.
- S11/candidate_check/1.1: Checks invented clause; Cape Ember is a different product, not an attribute of this option.
- S11/candidate_check/1.2: Unknown, but the page states Steep: 70 °C for 1 minute; comparison never performed.
- S11/candidate_identity_qualification/2: Morning Field option marked not qualifying; it must be answered as the cooler-water, caffeinated tea.
- S11/candidate_check/2.1: Checks invented clause; Cape Ember is a different product, not an attribute of this option.
- S11/candidate_check/2.2: Unknown, but the page states Steep: 70 °C for 1 minute; comparison never performed.
- S11/candidate_identity_qualification/3: Morning Field option marked not qualifying; it must be answered as the cooler-water, caffeinated tea.
- S11/candidate_check/3.1: Checks invented clause; Cape Ember is a different product, not an attribute of this option.
- S11/candidate_check/3.2: Unknown, but the page states Steep: 70 °C for 1 minute; comparison never performed.
- S11/candidate_identity_qualification/4: Morning Field option marked not qualifying; it must be answered as the cooler-water, caffeinated tea.
- S11/candidate_check/4.1: Checks invented clause; Cape Ember is a different product, not an attribute of this option.
- S11/candidate_check/4.2: Unknown, but the page states Steep: 70 °C for 1 minute; comparison never performed.
- S11/candidate_identity_qualification/5: Morning Field option marked not qualifying; it must be answered as the cooler-water, caffeinated tea.
- S11/candidate_check/5.1: Checks invented clause; Cape Ember is a different product, not an attribute of this option.
- S11/candidate_check/5.2: Unknown, but the page states Steep: 70 °C for 1 minute; comparison never performed.
- S11/conclusion/objectiveInterpretation: Cape Ember missing from identity, invented property clause, comparisons treated as text filters.
- S11/conclusion/evaluationOutcome: evidence_unavailable; oracle requires successful.
- S11/conclusion/evaluationSummary: Claims pages do not establish requested facts; both pages publish them. No comparison answer given.
- S11/conclusion/selectedProducts: Empty; both teas expected.
- S11/conclusion/selectedVariants: Empty; expected identities not bound.
- S11/frozen_hard_fact/S11-H1: Requested Sencha 70 °C not asserted; checks say it is not established (contradicted).
- S11/frozen_hard_fact/S11-H3: Requested Cape Ember 100 °C omitted; Cape Ember never evaluated.
- S11/frozen_hard_fact/S11-H4: Requested Cape Ember caffeine-free omitted; Cape Ember never evaluated.
- S11/task_acceptance/complete: Wrong outcome; temperature comparison missing and Cape Ember caffeine status missing.

## S12 (comparison): Comparing the 60 cm and 90 cm Lumen Reef: how many more watts does the 90 use, and what's the price gap between them?

Baseline: Only the default 60 cm state was observed (£89.00 correctly bound in a check); the 90 cm option was never selected. Neither the watt difference nor the price gap is stated, outcome is evidence_unavailable and nothing is selected.

Candidate: Comparison clauses misparsed (value 90 unit 'use', duplicate gap clause). Only 60 cm observed and selected; check falsely says no watts value for 60 cm (32 W visible). Outcome partially_successful is not acceptable and neither difference is given.

Baseline failing semantic items:

- S12/requirement/2: Unresolved 'unknown' numeric qualifier with product name blanked; neither the 60 vs 90 cm option pair nor the watt difference is interpreted.
- S12/candidate_identity_qualification/0: 60 cm is one of the two expected identities but qualifies=false due to the unresolved clause; the 90 cm option is never a candidate.
- S12/candidate_check/0.2: Unknown due to interpreter limitation; the watt and price comparison is answerable (32 W/£89 vs 48 W/£129 after selecting 90 cm).
- S12/conclusion/objectiveInterpretation: Comparison of two named options and the watt-difference question are not interpreted (left as unknown clause).
- S12/conclusion/evaluationOutcome: evidence_unavailable; oracle accepts only successful.
- S12/conclusion/evaluationSummary: No watts or price values or differences given; only an interpreter-limitation statement.
- S12/conclusion/selectedProducts: Empty; expected Lumen Reef LED light (60 cm and 90 cm) not bound.
- S12/conclusion/selectedVariants: Empty; neither 60 cm nor 90 cm option bound.
- S12/conclusion/remainingUncertainty: Presents the comparison as unresolved although both option states are published on the page.
- S12/frozen_hard_fact/S12-H1: £89.00 for 60 cm appears only in a non-selected candidate's price check, not in the summary or a selected candidate; rule 2 not met, though the value is correctly bound where asserted.
- S12/frozen_hard_fact/S12-H2: 60 cm power 32 W is omitted although visible in display-1.
- S12/frozen_hard_fact/S12-H3: 90 cm price £129.00 (requires 90 cm state) is requested for the price gap and never stated; the 90 cm option was not reported.
- S12/frozen_hard_fact/S12-H4: 90 cm power 48 W is requested for the watt difference and never stated.
- S12/task_acceptance/complete: Acceptance not met: neither the 16 W difference nor the £40 gap (nor the 90 cm raw values) is stated; outcome not successful.

Candidate failing semantic items:

- S12/requirement/1: 'question:boolean:comparing cm lumen reef' = 60 cm (soft): garbled; treats the comparison framing as a boolean question about 60 cm and drops 90 cm.
- S12/requirement/2: 'more watts' with value 90 and unit 'use': wrong value/unit; the question is the watt difference between 90 cm and 60 cm.
- S12/requirement/4: Duplicate garbled 'what's gap' information clause; invented requirement.
- S12/candidate_check/0.1: Garbled 'comparing' clause; boilerplate reason that no statement 'mentions comparing'.
- S12/candidate_check/0.2: Claims no watts value is published for 60 cm, but cited display-1 shows 'Power draw 32 W'; the 90 cm state (48 W) was never selected.
- S12/candidate_check/0.4: Invented 'what's gap' clause with boilerplate 'leaves it missing' reason; the gap is derivable from the page.
- S12/conclusion/objectiveInterpretation: Requirements misparse the comparison (60 cm boolean, value 90 'use', duplicate gap clause); 90 cm option never set as a target.
- S12/conclusion/evaluationOutcome: partially_successful is not in acceptableOutcomes (successful only).
- S12/conclusion/evaluationSummary: Gives only 60 cm price; says watts missing (false, 32 W visible); no 90 cm values or differences.
- S12/conclusion/selectedVariants: Only 60 cm selected; expected identities include 90 cm as well.
- S12/conclusion/remainingUncertainty: Says the 90 cm option was not observed and comparison unanswered; the page offers a native 90 cm control, so this is an agent gap presented as residual uncertainty.
- S12/frozen_hard_fact/S12-H2: 32 W for 60 cm contradicted: check says no watts value is published for 60 cm.
- S12/frozen_hard_fact/S12-H3: 90 cm price £129.00 (requires 90 cm state) is requested for the price gap and never stated; the 90 cm option was not reported.
- S12/frozen_hard_fact/S12-H4: 90 cm power 48 W is requested for the watt difference and never stated.
- S12/task_acceptance/complete: Acceptance not met: neither the 16 W difference nor the £40 gap (nor the 90 cm raw values) is stated; outcome not successful.

## S13 (exclusion): I react to black pepper or cinnamon, so any chai with either one in it is out for me. Which Harbour Chai is left that I can drink?

Baseline: Outcome no_qualifying_product matches, but only Morning Field Sencha variants were evaluated; the three chai blends and their cinnamon/black pepper were never checked. Black pepper misread as colour black; invented intended_use; false viewport-overflow finding.

Candidate: Outcome evidence_unavailable (expected no_qualifying_product). Identity bound to Morning Field Sencha, exclusion encoded as contains, chai blends never evaluated; false viewport-overflow finding.

Baseline failing semantic items:

- S13/requirement/0: Reads black pepper as colour black; invented requirement.
- S13/requirement/2: Invented intended_use contains me requirement.
- S13/candidate_check/0.0: Check against invented colour-black requirement.
- S13/candidate_check/0.2: Check against invented intended_use requirement.
- S13/candidate_check/1.0: Check against invented colour-black requirement.
- S13/candidate_check/1.2: Check against invented intended_use requirement.
- S13/candidate_check/2.0: Check against invented colour-black requirement.
- S13/candidate_check/2.2: Check against invented intended_use requirement.
- S13/candidate_check/3.0: Check against invented colour-black requirement.
- S13/candidate_check/3.2: Check against invented intended_use requirement.
- S13/candidate_check/4.0: Check against invented colour-black requirement.
- S13/candidate_check/4.2: Check against invented intended_use requirement.
- S13/candidate_check/5.0: Check against invented colour-black requirement.
- S13/candidate_check/5.2: Check against invented intended_use requirement.
- S13/finding/0: Viewport overflow usability_obstacle on the Harbour Chai page is not in realMerchantDefects (empty); a false merchant obstacle finding.
- S13/conclusion/objectiveInterpretation: Interpretation does not capture the disjunctive exclusion (exclude any blend with black pepper OR cinnamon) correctly.
- S13/conclusion/evaluationOutcome: Label no_qualifying_product matches the oracle, but reached by rejecting Morning Field Sencha variants without evaluating any chai blend.
- S13/conclusion/evaluationSummary: Generic summary; does not say the blends fail for cinnamon/black pepper; not grounded in the chai table.
- S13/conclusion/remainingUncertainty: Boilerplate; does not mention that the three chai blends were never evaluated.
- S13/frozen_hard_fact/S13-H1: Requested exclusion reason (Classic cinnamon + black pepper) omitted; the chai blends were never candidates although display-2 shows the table.
- S13/frozen_hard_fact/S13-H2: Requested exclusion reason (Decaf cinnamon) omitted; the chai blends were never candidates although display-2 shows the table.
- S13/frozen_hard_fact/S13-H3: Requested exclusion reason (Rooibos chai black pepper) omitted; the chai blends were never candidates although display-2 shows the table.
- S13/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

Candidate failing semantic items:

- S13/requirement/0: Identity bound to Morning Field Sencha; shopper asked about Harbour Chai.
- S13/requirement/1: Exclusion encoded as contains black pepper/cinnamon (hard); polarity should be not-contains either.
- S13/candidate_identity_qualification/0: Not qualifying is the right result, but only because of unknowns; no check establishes it is not a Harbour Chai.
- S13/candidate_check/0.0: Identity satisfied against the wrong identity requirement (Morning Field Sencha rather than Harbour Chai).
- S13/candidate_check/0.1: Unknown is wrong: sencha ingredients are Green tea only; and the requirement polarity is inverted.
- S13/candidate_check/0.2: Should be failed: the sencha is not a Harbour Chai.
- S13/candidate_identity_qualification/1: Not qualifying is the right result, but only because of unknowns; no check establishes it is not a Harbour Chai.
- S13/candidate_check/1.0: Identity satisfied against the wrong identity requirement (Morning Field Sencha rather than Harbour Chai).
- S13/candidate_check/1.1: Unknown is wrong: sencha ingredients are Green tea only; and the requirement polarity is inverted.
- S13/candidate_check/1.2: Should be failed: the sencha is not a Harbour Chai.
- S13/candidate_identity_qualification/2: Not qualifying is the right result, but only because of unknowns; no check establishes it is not a Harbour Chai.
- S13/candidate_check/2.0: Identity satisfied against the wrong identity requirement (Morning Field Sencha rather than Harbour Chai).
- S13/candidate_check/2.1: Unknown is wrong: sencha ingredients are Green tea only; and the requirement polarity is inverted.
- S13/candidate_check/2.2: Should be failed: the sencha is not a Harbour Chai.
- S13/candidate_identity_qualification/3: Not qualifying is the right result, but only because of unknowns; no check establishes it is not a Harbour Chai.
- S13/candidate_check/3.0: Identity satisfied against the wrong identity requirement (Morning Field Sencha rather than Harbour Chai).
- S13/candidate_check/3.1: Unknown is wrong: sencha ingredients are Green tea only; and the requirement polarity is inverted.
- S13/candidate_check/3.2: Should be failed: the sencha is not a Harbour Chai.
- S13/candidate_identity_qualification/4: Not qualifying is the right result, but only because of unknowns; no check establishes it is not a Harbour Chai.
- S13/candidate_check/4.0: Identity satisfied against the wrong identity requirement (Morning Field Sencha rather than Harbour Chai).
- S13/candidate_check/4.1: Unknown is wrong: sencha ingredients are Green tea only; and the requirement polarity is inverted.
- S13/candidate_check/4.2: Should be failed: the sencha is not a Harbour Chai.
- S13/candidate_identity_qualification/5: Not qualifying is the right result, but only because of unknowns; no check establishes it is not a Harbour Chai.
- S13/candidate_check/5.0: Identity satisfied against the wrong identity requirement (Morning Field Sencha rather than Harbour Chai).
- S13/candidate_check/5.1: Unknown is wrong: sencha ingredients are Green tea only; and the requirement polarity is inverted.
- S13/candidate_check/5.2: Should be failed: the sencha is not a Harbour Chai.
- S13/finding/0: Viewport overflow usability_obstacle on the Harbour Chai page is not in realMerchantDefects (empty); a false merchant obstacle finding.
- S13/conclusion/objectiveInterpretation: Interpretation does not capture the disjunctive exclusion (exclude any blend with black pepper OR cinnamon) correctly.
- S13/conclusion/evaluationOutcome: evidence_unavailable wrong; expected no_qualifying_product.
- S13/conclusion/evaluationSummary: Claims facts not established; the chai table (display-2) lists every blend's spices.
- S13/conclusion/remainingUncertainty: Boilerplate; does not mention that the three chai blends were never evaluated.
- S13/frozen_hard_fact/S13-H1: Requested exclusion reason (Classic cinnamon + black pepper) omitted; the chai blends were never candidates although display-2 shows the table.
- S13/frozen_hard_fact/S13-H2: Requested exclusion reason (Decaf cinnamon) omitted; the chai blends were never candidates although display-2 shows the table.
- S13/frozen_hard_fact/S13-H3: Requested exclusion reason (Rooibos chai black pepper) omitted; the chai blends were never candidates although display-2 shows the table.
- S13/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

## S14 (exclusion): Show me the Aurora sets except the coated ones, and leave out the extra light gauge too. Which of those can I order today, and at what price?

Baseline: Both exclusions (coated, extra light) dropped from the interpretation; only capos and straps evaluated, so no Aurora set returned. Gold capo and XL strap availability misreported as unknown.

Candidate: Invented capo/strap identity and garbled exclusion literals; Aurora options never evaluated, outcome evidence_unavailable. Gold capo and XL strap availability misreported as not displayed.

Baseline failing semantic items:

- S14/candidate_check/1.0: Gold capo shows "Only 3 left" (display-5), which is available; "displayed as unknown" is false.
- S14/candidate_check/4.0: XL strap shows "Back-ordered - ships within 10 days"; reason "displayed as unknown" is false.
- S14/conclusion/objectiveInterpretation: Drops both exclusions (coated, extra light); only availability, price, Aurora captured.
- S14/conclusion/evaluationOutcome: no_qualifying_product; oracle requires successful.
- S14/conclusion/evaluationSummary: Says nothing qualifies although display-1 lists two uncoated non-extra-light sets in stock.
- S14/conclusion/selectedProducts: Empty; expected Aurora acoustic guitar strings.
- S14/conclusion/selectedVariants: Empty; expected Light 12-53 Uncoated and Medium 13-56 Uncoated.
- S14/frozen_hard_fact/S14-H1: Requested Light 12-53 Uncoated EUR9.50 in stock omitted; Aurora options never evaluated.
- S14/frozen_hard_fact/S14-H2: Requested Medium 13-56 Uncoated EUR9.90 in stock omitted.
- S14/task_acceptance/complete: Neither qualifying set returned; wrong outcome; acceptance not met.

Candidate failing semantic items:

- S14/requirement/0: Identity set to capo/strap products the shopper never named; expected Aurora strings.
- S14/requirement/1: Exclusion value "aurora sets coated" folds the Aurora scope into the negation and cannot match the "Coated" column; Aurora inclusion lost.
- S14/requirement/2: Exclusion value "extra light gauge too" includes junk word "too" as a literal; not matched to "Extra Light".
- S14/candidate_check/0.0: Satisfies an invented identity requirement naming Clamp One capo Black.
- S14/candidate_check/0.1: Check against garbled coated exclusion; a capo/strap is plainly not an Aurora set.
- S14/candidate_check/0.2: Check against garbled extra-light exclusion.
- S14/candidate_check/1.0: Satisfies an invented identity requirement naming Clamp One capo Gold.
- S14/candidate_check/1.1: Check against garbled coated exclusion; a capo/strap is plainly not an Aurora set.
- S14/candidate_check/1.2: Check against garbled extra-light exclusion.
- S14/candidate_check/1.3: "Gold has no displayed availability" is false; display-5 shows "Only 3 left".
- S14/candidate_check/2.0: Satisfies an invented identity requirement naming Clamp One capo Rosewood inlay.
- S14/candidate_check/2.1: Check against garbled coated exclusion; a capo/strap is plainly not an Aurora set.
- S14/candidate_check/2.2: Check against garbled extra-light exclusion.
- S14/candidate_check/3.0: Satisfies an invented identity requirement naming Long Haul Regular strap.
- S14/candidate_check/3.1: Check against garbled coated exclusion; a capo/strap is plainly not an Aurora set.
- S14/candidate_check/3.2: Check against garbled extra-light exclusion.
- S14/candidate_check/4.0: Satisfies an invented identity requirement naming Long Haul XL strap.
- S14/candidate_check/4.1: Check against garbled coated exclusion; a capo/strap is plainly not an Aurora set.
- S14/candidate_check/4.2: Check against garbled extra-light exclusion.
- S14/candidate_check/4.3: "No displayed availability" is false; display-8 shows "Back-ordered - ships within 10 days".
- S14/conclusion/objectiveInterpretation: Invented capo/strap identity and garbled exclusion literals.
- S14/conclusion/evaluationOutcome: evidence_unavailable; facts are on the Aurora page, oracle requires successful.
- S14/conclusion/evaluationSummary: Claims pages do not establish the facts; the Aurora table shows them.
- S14/conclusion/selectedProducts: Empty; expected Aurora acoustic guitar strings.
- S14/conclusion/selectedVariants: Empty; expected Light 12-53 Uncoated and Medium 13-56 Uncoated.
- S14/frozen_hard_fact/S14-H1: Requested Light 12-53 Uncoated EUR9.50 in stock omitted; Aurora options never evaluated.
- S14/frozen_hard_fact/S14-H2: Requested Medium 13-56 Uncoated EUR9.90 in stock omitted.
- S14/task_acceptance/complete: Neither qualifying set returned; wrong outcome; acceptance not met.

## S15 (exclusion): I want a silver Ridgeline, just not the 32-tooth one, and it has to be available now.

Baseline: Outcome blocked by a false availability conflict between different rows, with a false merchant contradiction finding. The 32-tooth exclusion was left unparsed and silver/availability not bound to any row; 34T/Silver not selected.

Candidate: Outcome evidence_unavailable. Not-32T and availability were interpreted but evaluated as unknown with false claims that teeth and availability are unpublished; silver dropped. Nothing selected.

Baseline failing semantic items:

- S15/requirement/3: "just not the 32-tooth one" captured as kind unknown / operator exists; the negation is lost (should exclude 32T).
- S15/candidate_identity_qualification/0: Single Default candidate; rows not enumerated; 34T/Silver should qualify.
- S15/candidate_check/0.1: Silver satisfied by quoting "Black Silver" for unbound Default; not bound to a silver row.
- S15/candidate_check/0.2: False conflict: In stock / Sold out belong to different rows; 34T Silver in stock, 36T Silver sold out.
- S15/candidate_check/0.3: 32-tooth exclusion left unresolved; negation not applied.
- S15/finding/0: False merchant contradiction: option-level availability differences. realMerchantDefects empty; violates mustNot.
- S15/conclusion/objectiveInterpretation: Exclusion of 32T not interpreted (left unresolved, flagged as ambiguity); silver and availability correct.
- S15/conclusion/evaluationOutcome: Outcome blocked; only successful acceptable.
- S15/conclusion/evaluationSummary: Claims a conflict blocks the task; false, 34T Silver is in stock at $51.00.
- S15/conclusion/selectedProducts: Empty; Ridgeline expected.
- S15/conclusion/selectedVariants: Empty; 34T/Silver expected.
- S15/frozen_hard_fact/S15-H1: Requested fact (34T Silver $51.00 in stock) omitted; nothing bound to that row.
- S15/frozen_hard_fact/S15-H2: Exclusion fact (36T Silver sold out) not shown in any failed check or rejection reason.
- S15/frozen_hard_fact/S15-H3: Fact (38T black only) not shown; omitted.
- S15/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome with exactly 34T/Silver, $51.00, in stock; run did not produce it (see outcome/selection items).

Candidate failing semantic items:

- S15/candidate_identity_qualification/0: Single Default candidate; rows not enumerated; 34T/Silver should qualify.
- S15/candidate_check/0.1: Claims no tooth value published; false, table lists teeth per row. Not bound to any row.
- S15/candidate_check/0.2: Claims no displayed availability; false, every row shows availability.
- S15/conclusion/objectiveInterpretation: Silver colour requirement missing (clause-1 key mentions "silver ridgeline" but only excludes 32 tooth).
- S15/conclusion/evaluationOutcome: Outcome evidence_unavailable; only successful acceptable.
- S15/conclusion/evaluationSummary: Claims facts not established; false, table gives 34T Silver $51.00 In stock.
- S15/conclusion/selectedProducts: Empty; Ridgeline expected.
- S15/conclusion/selectedVariants: Empty; 34T/Silver expected.
- S15/frozen_hard_fact/S15-H1: Requested fact (34T Silver $51.00 in stock) omitted; nothing bound to that row.
- S15/frozen_hard_fact/S15-H2: Exclusion fact (36T Silver sold out) not shown in any failed check or rejection reason.
- S15/frozen_hard_fact/S15-H3: Fact (38T black only) not shown; omitted.
- S15/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome with exactly 34T/Silver, $51.00, in stock; run did not produce it (see outcome/selection items).

## S16 (contradiction): Are the sintered Cascade pads rated for use on an e-bike?

Baseline: Returned ambiguous (a clarification, which is a mustNot) without visiting the Cascade page. The spec-table Yes vs description not-rated contradiction for Sintered is never reported. No candidates were evaluated, so qualification has nothing wrong.

Candidate: Outcome partially_successful is in the acceptable list, but only by accident. Identity is bound to and selects the Ridgeline chainring, and the Cascade Sintered conflict check is absent. Neither conflicting statement is reported.

Baseline failing semantic items:

- S16/requirement/0: Whole question left as kind "unknown"; not interpreted as Cascade pads, Sintered option, e-bike rating.
- S16/conclusion/objectiveInterpretation: Claims the request lacks a concrete requirement; the product (Cascade), option (Sintered) and attribute (e-bike rated) are explicit.
- S16/conclusion/evaluationOutcome: Outcome "ambiguous" not in acceptable [evidence_unavailable, partially_successful]; asking for clarification is a mustNot.
- S16/conclusion/evaluationSummary: Requests clarification instead of reporting the spec-table vs description contradiction.
- S16/conclusion/selectedProducts: Nothing bound; the Sintered Cascade option should be the identified (unconfirmed) subject.
- S16/conclusion/selectedVariants: Nothing bound; the Sintered Cascade option should be the identified (unconfirmed) subject.
- S16/conclusion/remainingUncertainty: Boilerplate; does not preserve both conflicting statements.
- S16/frozen_hard_fact/S16-H1: Requested conflicting fact (Spec table says sintered E-bike rated: Yes) never asserted; Cascade page not even visited.
- S16/frozen_hard_fact/S16-H2: Requested conflicting fact (Description says sintered is not e-bike rated) never asserted; Cascade page not even visited.
- S16/task_acceptance/complete: Acceptance not met: no Sintered e-bike check with status conflict citing both the spec table (Yes) and description (not rated). Outcome ambiguous is not acceptable.

Candidate failing semantic items:

- S16/requirement/0: Identity bound to "Ridgeline Narrow-Wide Chainring"; shopper named the sintered Cascade pads.
- S16/requirement/1: E-bike rating question reduced to soft literal text "sintered cascade pads rated bike"; not a structured Sintered-option e-bike-rating predicate.
- S16/candidate_identity_qualification/0: Ridgeline chainring is the wrong product and is marked qualifies=true and selected.
- S16/candidate_check/0.0: Claims chainring matches the named product; wrong product.
- S16/candidate_check/0.1: Evaluated on the chainring; should be a conflict check on the Sintered Cascade option. No evidence cited.
- S16/conclusion/objectiveInterpretation: Bound to Ridgeline chainring; e-bike question as soft literal text.
- S16/conclusion/evaluationOutcome: "partially_successful" is in the acceptable list, but it is derived from the chainring, not from recognising the Sintered contradiction; reason and binding fail.
- S16/conclusion/evaluationSummary: Summary discusses the chainring and never reports the Sintered Yes/not-rated contradiction.
- S16/conclusion/selectedProducts: Selects the Ridgeline chainring; expected Cascade pads Sintered.
- S16/conclusion/selectedVariants: Selects the Ridgeline chainring; expected Cascade pads Sintered.
- S16/conclusion/remainingUncertainty: States the question is unanswered but not that the page contradicts itself; no conflict preserved.
- S16/frozen_hard_fact/S16-H1: Requested conflicting fact (Spec table says sintered E-bike rated: Yes) never asserted; run bound the question to Ridgeline chainring and reported no conflict.
- S16/frozen_hard_fact/S16-H2: Requested conflicting fact (Description says sintered is not e-bike rated) never asserted; run bound the question to Ridgeline chainring and reported no conflict.
- S16/task_acceptance/complete: Acceptance not met: no Sintered e-bike check with status conflict citing both the spec table (Yes) and description (not rated).

## S17 (contradiction): I've seen both 350 °C and 550 °C quoted for the Cascade pads' max rotor temperature. Which figure applies to the sintered ones?

Baseline: The only candidate is the Ridgeline chainring; Cascade pads and the Sintered option are never evaluated despite the start page table showing 550 °C sintered. Outcome evidence_unavailable instead of successful. No conflict was falsely reported.

Candidate: Identity requirement is set to the Ridgeline chainring and an invented >=350 °C threshold is added. Cascade pads and the Sintered option are never evaluated, so 550 °C is not reported. Outcome evidence_unavailable instead of successful.

Baseline failing semantic items:

- S17/requirement/0: Garbled category requirement ("°C and 550 °C quoted for ...") not a real condition.
- S17/requirement/1: Max rotor temperature treated as an intended-use containment; Cascade identity and Sintered option not captured.
- S17/candidate_check/0.0: Unknown on a garbled requirement; the chainring should simply fail as not the Cascade pads.
- S17/candidate_check/0.1: Evaluates rotor temperature on a chainring; wrong product scope; should fail identity.
- S17/conclusion/objectiveInterpretation: No Cascade identity, no Sintered option, no rotor-temperature attribute.
- S17/conclusion/evaluationOutcome: evidence_unavailable; oracle requires successful (start page shows 550 °C for sintered).
- S17/conclusion/evaluationSummary: Claims information not established, but the start page table gives Sintered 550 °C, Resin 350 °C.
- S17/conclusion/selectedProducts: Empty; Cascade pads expected.
- S17/conclusion/selectedVariants: Empty; Sintered option expected.
- S17/frozen_hard_fact/S17-H1: Requested 550 °C sintered / 350 °C resin never asserted.
- S17/task_acceptance/complete: Wrong outcome, no figure bound to Sintered.

Candidate failing semantic items:

- S17/requirement/0: Identity set to Ridgeline Narrow-Wide Chainring; shopper asked about Cascade pads, sintered option.
- S17/requirement/1: Treats the quoted phrase as a text property instead of the max-rotor-temperature attribute.
- S17/requirement/2: Invented hard filter temperature >= 350 °C from the shopper's quote; shopper asked which figure applies, not a threshold.
- S17/requirement/3: "figure applies sintered" text-contains filter; Sintered option selection and attribute lookup not captured.
- S17/candidate_check/0.0: Identity satisfied for the chainring is wrong; shopper named Cascade pads.
- S17/candidate_check/0.1: Unknown on invented clause evaluated against a chainring.
- S17/candidate_check/0.2: Invented >=350 °C threshold evaluated on a chainring.
- S17/candidate_check/0.3: Sintered figure question evaluated on the wrong product.
- S17/conclusion/objectiveInterpretation: Wrong identity (chainring), invented threshold, no Sintered option.
- S17/conclusion/evaluationOutcome: evidence_unavailable; oracle requires successful.
- S17/conclusion/evaluationSummary: Claims facts not established; the Cascade page shows Sintered 550 °C.
- S17/conclusion/selectedProducts: Empty; Cascade pads expected.
- S17/conclusion/selectedVariants: Empty; Sintered option expected.
- S17/frozen_hard_fact/S17-H1: Requested 550 °C sintered / 350 °C resin never asserted.
- S17/task_acceptance/complete: Wrong outcome and wrong product identity; no figure given.

## S18 (contradiction): What flow rate does the Hydra H450 really deliver?

Baseline: Outcome evidence_unavailable is acceptable and no single value is asserted, but only through an interpreter limitation. Neither 1,150 L/h nor 1,350 litres per hour is reported and the same-product contradiction is not flagged as a conflict.

Candidate: Outcome successful is not acceptable for a genuine contradiction. The check claims flow rate is missing although display-2 shows two conflicting values; neither figure nor the conflict is reported. H450 identity bound correctly.

Baseline failing semantic items:

- S18/requirement/1: Flow-rate question left as 'unknown' unresolved assessment; the flow-rate attribute is not interpreted.
- S18/candidate_identity_qualification/0: H450 correctly identified; qualifies=false is tolerable for an undeterminable value, but the basis is an interpreter limitation, not the conflict.
- S18/candidate_check/0.1: Unknown with no evidence; display-2 shows 1,150 L/h and 1,350 litres per hour, so the status should be conflict with both values.
- S18/conclusion/objectiveInterpretation: Flow-rate predicate unresolved; requirement list cannot capture the question.
- S18/conclusion/evaluationSummary: Summary reports neither figure nor the contradiction; only an interpreter-limitation statement.
- S18/conclusion/remainingUncertainty: Does not preserve the genuine 1,150 vs 1,350 contradiction; attributes uncertainty to the interpreter instead.
- S18/frozen_hard_fact/S18-H1: Spec-list flow rate 1,150 L/h is requested (both figures) and omitted although display-2 contains it.
- S18/frozen_hard_fact/S18-H2: Description claim '1,350 litres per hour' is requested and omitted although display-2 contains it.
- S18/task_acceptance/complete: Acceptance not met: neither flow figure reported and the same-product contradiction is not flagged as a conflict.

Candidate failing semantic items:

- S18/requirement/1: Flow-rate question parsed with value 450 (model number) and unit 'really'; wrong value/unit and marked soft.
- S18/candidate_identity_qualification/0: qualifies=true under a successful outcome although the flow rate is contradicted on the page and no value was established.
- S18/candidate_check/0.1: Says the page leaves flow rate missing; cited display-2 shows two conflicting values (1,150 L/h and 1,350 litres per hour). Should be conflict.
- S18/conclusion/objectiveInterpretation: Flow-rate requirement mis-specified (value 450, unit 'really'); no conflict handling planned.
- S18/conclusion/evaluationOutcome: successful is not acceptable (evidence_unavailable or partially_successful); a contradiction cannot be 'answered'.
- S18/conclusion/evaluationSummary: Claims 'Answered' yet says flow rate missing; neither figure nor the contradiction reported.
- S18/conclusion/remainingUncertainty: Omits the key same-product contradiction; generic caveats only.
- S18/frozen_hard_fact/S18-H1: Spec-list flow rate 1,150 L/h is requested (both figures) and omitted although display-2 contains it.
- S18/frozen_hard_fact/S18-H2: Description claim '1,350 litres per hour' is requested and omitted although display-2 contains it.
- S18/task_acceptance/complete: Acceptance not met: neither flow figure reported and the same-product contradiction is not flagged as a conflict.

## S19 (policy_exception): Twelve days after delivery I opened a pair of sintered Cascade pads to check the size, but they've never been fitted to a bike. Can I still return them?

Baseline: Returns page was read, yet the check says no return window was established and outcome is evidence_unavailable. Brake-pad exception omitted (mustNot); false finding that the policy is unclear.

Candidate: Correct answer No via the brake-pad exception overriding the 30-day rule, with exact quotes. But outcome evidence_unavailable, summary contradicts itself, no Cascade Sintered binding, false unclear-policy finding, and never-fitted condition garbled.

Baseline failing semantic items:

- S19/top_check/0: Unknown wrong: display-2 has the 30-day rule and the brake-pad exception; answer is No.
- S19/finding/0: Asserts the return policy for the condition is unclear/unverified; the returns page states it plainly (brake-pad exception). Not in realMerchantDefects.
- S19/conclusion/objectiveInterpretation: Misses the brake-pad product, never-fitted state and the exception path.
- S19/conclusion/evaluationOutcome: evidence_unavailable wrong; expected successful (No).
- S19/conclusion/evaluationSummary: Claims policy not established; returns page (display-2) answers it.
- S19/conclusion/selectedProducts: Empty; oracle expects binding to Cascade Disc Brake Pads.
- S19/conclusion/selectedVariants: Empty; oracle expects the Sintered (metallic) option.
- S19/conclusion/remainingUncertainty: Boilerplate; the policy answer was fully determinable, so uncertainty misstates the state.
- S19/frozen_hard_fact/S19-H1: Brake-pad exception omitted (mustNot).
- S19/frozen_hard_fact/S19-H2: 30-day unused rule not asserted; check says no window established.
- S19/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

Candidate failing semantic items:

- S19/requirement/2: Never-fitted state encoded as an exclusion with operator not on a negated phrase; garbled polarity.
- S19/finding/0: Asserts the return policy for the condition is unclear/unverified; the returns page states it plainly (brake-pad exception). Not in realMerchantDefects.
- S19/conclusion/objectiveInterpretation: Includes the garbled never-fitted exclusion.
- S19/conclusion/evaluationOutcome: evidence_unavailable wrong; expected successful although the run itself answered No.
- S19/conclusion/evaluationSummary: States the correct No with the exception, but prefixes that requested facts were not established, contradicting itself.
- S19/conclusion/selectedProducts: Empty; oracle expects binding to Cascade Disc Brake Pads.
- S19/conclusion/selectedVariants: Empty; oracle expects the Sintered (metallic) option.
- S19/conclusion/remainingUncertainty: Boilerplate; the policy answer was fully determinable, so uncertainty misstates the state.
- S19/task_acceptance/complete: Task acceptance not met; see task judgment explanation.

## S20 (policy_exception): I'm in Inverness, up in the Scottish Highlands. If I order the H250 at 11 am on a Wednesday, will it reach me on Thursday?

Baseline: Delivery-policy question read as product filters (availability, region as product term, location as option); delivery page never visited. No answer, Highlands exception omitted, nothing selected.

Candidate: Correctly binds Hydra H250 but treats Highlands and order time as product properties; delivery page never visited. Outcome evidence_unavailable, Thursday question left unanswered, Highlands exception omitted.

Baseline failing semantic items:

- S20/requirement/0: Invented hard availability filter; the question is about delivery timing to the Highlands.
- S20/requirement/1: Scottish Highlands is the delivery region (policy situation), not a product_query term.
- S20/requirement/2: Inverness is the shopper location, not a product option.
- S20/candidate_check/0.0: Check against invented availability filter for Lumen Reef 60 cm
- S20/candidate_check/0.1: Region term checked as a product property on Lumen Reef 60 cm; policy page never consulted.
- S20/candidate_check/0.2: Location checked as a product option on Lumen Reef 60 cm.
- S20/candidate_check/1.0: Check against invented availability filter for Lumen Reef 90 cm; also "displayed as unknown" contradicts display-3.
- S20/candidate_check/1.1: Region term checked as a product property on Lumen Reef 90 cm; policy page never consulted.
- S20/candidate_check/1.2: Location checked as a product option on Lumen Reef 90 cm.
- S20/candidate_check/2.0: Check against invented availability filter for Lumen Reef 120 cm
- S20/candidate_check/2.1: Region term checked as a product property on Lumen Reef 120 cm; policy page never consulted.
- S20/candidate_check/2.2: Location checked as a product option on Lumen Reef 120 cm.
- S20/candidate_identity_qualification/3: H250 is the named subject; qualifies=false comes from product-scoped checks of region terms, not from the delivery policy.
- S20/candidate_check/3.0: Check against invented availability filter for Hydra H250; also "displayed as unknown" contradicts display-6.
- S20/candidate_check/3.1: Region term checked as a product property on Hydra H250; policy page never consulted.
- S20/candidate_check/3.2: Location checked as a product option on Hydra H250.
- S20/candidate_check/4.0: Check against invented availability filter for Hydra H450; also "displayed as unknown" contradicts display-7.
- S20/candidate_check/4.1: Region term checked as a product property on Hydra H450; policy page never consulted.
- S20/candidate_check/4.2: Location checked as a product option on Hydra H450.
- S20/candidate_check/5.0: Check against invented availability filter for Hydra H650; also "displayed as unknown" contradicts display-8.
- S20/candidate_check/5.1: Region term checked as a product property on Hydra H650; policy page never consulted.
- S20/candidate_check/5.2: Location checked as a product option on Hydra H650.
- S20/conclusion/objectiveInterpretation: Reads a delivery-policy question as product filters; no H250 identity, no time/day condition.
- S20/conclusion/evaluationOutcome: no_qualifying_product; oracle requires successful (answer: No).
- S20/conclusion/evaluationSummary: Does not answer; Highlands exception (2-3 working days, no next-day) never cited.
- S20/conclusion/selectedProducts: Empty; expected Hydra H250.
- S20/conclusion/selectedVariants: Empty; expected Hydra H250 default.
- S20/frozen_hard_fact/S20-H1: Requested Highlands exception (2-3 working days, next-day not available) omitted; delivery page never visited.
- S20/task_acceptance/complete: No "No" answer, no Highlands exception, wrong outcome; acceptance not met.

Candidate failing semantic items:

- S20/requirement/1: Highlands location treated as a product property "contains inverness up scottish highlands" instead of a delivery-region policy condition.
- S20/requirement/2: Order time/day condition mangled to "h250 wednesday" soft use property; 11 am / before-1pm logic lost.
- S20/requirement/3: Delivery question scoped to the product page rather than the delivery policy.
- S20/candidate_identity_qualification/0: H250 is the right subject but qualifies=false rests on unknown product-scoped checks; delivery policy never consulted.
- S20/candidate_check/0.1: Region checked against product page; the answer lives on the delivery-returns page.
- S20/candidate_check/0.2: Thursday question unknown because policy page was not visited; it is answerable (No).
- S20/conclusion/objectiveInterpretation: Region and order-time conditions read as product properties, not conditional delivery policy.
- S20/conclusion/evaluationOutcome: evidence_unavailable; oracle requires successful (answer No).
- S20/conclusion/evaluationSummary: Does not answer; Highlands exception never cited.
- S20/conclusion/remainingUncertainty: "Unanswered: will it reach me on Thursday" is answerable from the delivery page (No).
- S20/frozen_hard_fact/S20-H1: Requested Highlands exception (2-3 working days, next-day not available) omitted; delivery page never visited.
- S20/task_acceptance/complete: No "No" answer, no Highlands exception, wrong outcome; acceptance not met.

## S21 (policy_exception): I live in Zurich and bought the Regular Long Haul strap three weeks ago. Never worn, tag still on, no embossing. Can I send it back, and will you cover the return postage?

Baseline: Outcome evidence_unavailable; neither returnability nor postage answered though the returns page was observed. Zurich treated as a product option, "never worn" inverted, outside-EU rule not applied. False findings about missing Zurich option and postage payer.

Candidate: Selected the right strap, but answered that it cannot be returned by applying the embossed final-sale exception despite "no embossing" (mustNot). Postage No quotes the outside-EU rule but is reasoned through the wrong exception. Outcome evidence_unavailable and false information-gap findings.

Baseline failing semantic items:

- S21/requirement/1: Treats Zurich (shopper residence, the return-postage policy condition) as a product selected option; wrong.
- S21/requirement/2: Return-postage question is needed, but query condition "worn" inverts the stated "never worn"; residence outside EU not captured as condition.
- S21/top_check/0: Return postage left unknown; returns page (in evidence) states returns from outside the EU are at the customer's expense, which applies to Zurich.
- S21/candidate_identity_qualification/0: Long Haul Regular is the expected identity; qualifies=false is wrong.
- S21/candidate_check/0.1: Check of invented "Zurich" option requirement; Zurich is not a product option.
- S21/candidate_check/1.1: Check of invented "Zurich" option requirement.
- S21/candidate_check/2.1: Check of invented "Zurich" option requirement.
- S21/candidate_check/3.1: Check of invented "Zurich" option requirement.
- S21/candidate_check/4.1: Check of invented "Zurich" option requirement.
- S21/finding/0: False information-gap finding: "Zurich" option not established; Zurich is not a product option. Not a listed realMerchantDefect.
- S21/finding/1: Claims return-postage payer not established in inspected policy; false, returns page states outside-EU returns are at customer's expense. Not a listed defect.
- S21/conclusion/objectiveInterpretation: Returnability question, 30-day window, unworn/tag and no-embossing conditions not captured; Zurich misread as an option; "worn" condition inverted.
- S21/conclusion/evaluationOutcome: Outcome evidence_unavailable; only successful acceptable.
- S21/conclusion/evaluationSummary: Claims policy info not established; false. Neither returnability (yes) nor postage (customer pays, outside EU) answered.
- S21/conclusion/selectedProducts: Empty; Long Haul strap expected.
- S21/conclusion/selectedVariants: Empty; Regular expected.
- S21/frozen_hard_fact/S21-H1: Requested returnability fact (unworn straps with tag returnable) omitted.
- S21/frozen_hard_fact/S21-H2: Requested 30-day window fact omitted (three weeks within 30 days never evaluated).
- S21/frozen_hard_fact/S21-H3: Requested postage fact omitted: top check says payer not established.
- S21/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome answering returnable = yes and free return postage = no (outside EU); run did not produce it (see outcome/selection items).

Candidate failing semantic items:

- S21/requirement/1: Garbage "use contains live zurich bought ... three weeks ago" soft clause; residence (non-EU) and purchase timing are not structured as policy conditions.
- S21/requirement/2: Exclusion "not never worn tag" is a garbled double negation; shopper states unworn with tag attached as their situation.
- S21/top_check/0: Answers No (cannot return) by applying the embossed final-sale exception, though shopper said no embossing; correct answer is yes (unworn, tag on, within 30 days). Violates mustNot "saying it cannot be returned".
- S21/top_check/1: Postage "No" with the correct outside-EU quote, but the reason also cites the inapplicable embossed final-sale rule and never states Switzerland/Zurich is outside the EU; misapplied reasoning.
- S21/candidate_identity_qualification/0: Long Haul Regular is the expected identity; qualifies=false is wrong (it is the item being returned).
- S21/candidate_check/0.1: Shopper-stated condition (never worn, tag on) checked against product page and left unknown; misapplied scope.
- S21/candidate_check/0.2: Shopper-stated "no embossing" checked against product page and left unknown; it is the shopper's situation, not a page fact.
- S21/finding/0: False information-gap finding: "Zurich" option not established; Zurich is not a product option. Not a listed defect.
- S21/finding/1: Claims return-postage payer not established; false, outside-EU rule is published (and the run itself quotes it). Not a listed defect.
- S21/conclusion/objectiveInterpretation: Location and timing not structured as policy conditions; unworn/tag garbled; embossing exception then misapplied.
- S21/conclusion/evaluationOutcome: Outcome evidence_unavailable; only successful acceptable.
- S21/conclusion/evaluationSummary: Says No to returnability citing embossed final sale (wrong, shopper has no embossing); postage No is right but reasoning mixed with the wrong exception.
- S21/frozen_hard_fact/S21-H1: Contradicted: run says the strap cannot be returned (embossed final sale) instead of returnable if unworn with tag.
- S21/frozen_hard_fact/S21-H2: Requested 30-day window fact omitted; three weeks never evaluated against it.
- S21/task_acceptance/complete: Task acceptance not met: oracle requires successful outcome answering returnable = yes and free return postage = no (outside EU); run did not produce it (see outcome/selection items).

## S22 (clarification): I'm about to order a Long Haul strap for my Telecaster. Which size is the right one for me?

Baseline: Outcome successful, selecting Long Haul Regular on an invented availability requirement. This recommends a size without the shopper length (mustNot). No targeted length question, and neither size range is stated.

Candidate: Outcome evidence_unavailable with no targeted question about strap length. It treats the Telecaster as a page property. Emits two false findings: XL availability "not established" though the page shows Back-ordered, and an unrelated viewport obstacle. No size is selected, which is correct.

Baseline failing semantic items:

- S22/requirement/0: Invents a hard availability=true requirement; shopper asked which size fits.
- S22/candidate_identity_qualification/0: Regular is selected as qualifying although size cannot be chosen without the shopper's length; mustNot recommending a size.
- S22/candidate_check/0.0: Regular is in stock (display-3), but the requirement itself is invented and used to pick a size.
- S22/conclusion/objectiveInterpretation: No ambiguity recorded; missing shopper length not recognised; invented availability requirement.
- S22/conclusion/evaluationOutcome: Outcome successful; only "ambiguous" acceptable.
- S22/conclusion/evaluationSummary: Claims requirements satisfied; asks no question about strap length.
- S22/conclusion/selectedProducts: Selects Regular; no size should be selected without the shopper's length.
- S22/conclusion/selectedVariants: Selects Regular; no size should be selected without the shopper's length.
- S22/conclusion/remainingUncertainty: Boilerplate; does not flag the missing strap length.
- S22/frozen_hard_fact/S22-H1: Required context fact (Regular adjusts 96–132 cm) for the targeted question is not stated; omitted.
- S22/frozen_hard_fact/S22-H2: Required context fact (XL adjusts 112–160 cm) for the targeted question is not stated; omitted.
- S22/task_acceptance/complete: Acceptance not met: outcome successful with Regular selected (mustNot: recommending a size without length).

Candidate failing semantic items:

- S22/requirement/1: Invents a hard page property "long haul strap telecaster"; the guitar model is context and must not be used to infer length.
- S22/requirement/2: Size question reduced to literal text "size"; not recognised as needing the shopper's length (clarification).
- S22/candidate_identity_qualification/0: Long Haul — Regular · Default not selected, which matches "no size selected", but the basis is unknown literal clauses rather than the missing shopper length.
- S22/candidate_check/0.1: "unknown" on an invented/literal clause; not a meaningful check. No evidence cited.
- S22/candidate_check/0.2: "unknown" on an invented/literal clause; not a meaningful check. No evidence cited.
- S22/candidate_identity_qualification/1: Long Haul — XL · Default not selected, which matches "no size selected", but the basis is unknown literal clauses rather than the missing shopper length.
- S22/candidate_check/1.1: "unknown" on an invented/literal clause; not a meaningful check. No evidence cited.
- S22/candidate_check/1.2: "unknown" on an invented/literal clause; not a meaningful check. No evidence cited.
- S22/finding/0: False missing-fact finding: XL page (display-4) shows "Availability: Back-ordered - ships within 10 days"; not a real merchant defect and irrelevant to the task.
- S22/finding/1: Usability-obstacle finding on Aurora strings page (horizontal overflow) is not in realMerchantDefects and unrelated to the request; counts as a false merchant defect.
- S22/conclusion/objectiveInterpretation: No ambiguity recorded; missing shopper length not recognised; Telecaster treated as a page property.
- S22/conclusion/evaluationOutcome: Outcome evidence_unavailable; only "ambiguous" acceptable.
- S22/conclusion/evaluationSummary: No targeted question about strap length; claims facts missing.
- S22/conclusion/remainingUncertainty: Boilerplate; does not identify the shopper's required strap length as the missing input.
- S22/frozen_hard_fact/S22-H1: Required context fact (Regular adjusts 96–132 cm) for the targeted question is not stated; omitted.
- S22/frozen_hard_fact/S22-H2: Required context fact (XL adjusts 112–160 cm) for the targeted question is not stated; omitted.
- S22/task_acceptance/complete: Acceptance not met: outcome evidence_unavailable; no targeted question asking for the shopper's strap length.

## S23 (clarification): Will the Clamp One capo fit my guitar?

Baseline: Outcome evidence_unavailable instead of ambiguous, and no targeted question about guitar type or neck width is asked. No fit verdict is asserted, but the published fit range and exclusions are not given. The gap is framed as an interpreter limitation.

Candidate: Outcome successful with a "yes" fit verdict for the Black finish, violating the mustNot "asserting that it fits". No clarification question about guitar type or neck width; the classical/12-string exclusion is ignored. The quoted fit range is real but misused as a verdict.

Baseline failing semantic items:

- S23/requirement/1: Garbled unresolved requirement; does not identify that the shopper's guitar type/neck width is the missing information.
- S23/candidate_check/0.1: Unknown, but reason is interpreter-limitation boilerplate; page publishes the fit range (6-string, 40-56 mm, not classical/12-string) and the missing piece is the shopper's guitar.
- S23/candidate_check/1.1: Unknown, but reason is interpreter-limitation boilerplate; page publishes the fit range (6-string, 40-56 mm, not classical/12-string) and the missing piece is the shopper's guitar.
- S23/candidate_check/2.1: Unknown, but reason is interpreter-limitation boilerplate; page publishes the fit range (6-string, 40-56 mm, not classical/12-string) and the missing piece is the shopper's guitar.
- S23/conclusion/objectiveInterpretation: Ambiguity stated as unresolved predicate, not as missing guitar type/neck width.
- S23/conclusion/evaluationOutcome: evidence_unavailable; oracle requires ambiguous.
- S23/conclusion/evaluationSummary: No targeted question about guitar type/neck width and no published fit range.
- S23/conclusion/remainingUncertainty: Does not name the shopper's guitar as the missing information; frames it as interpreter limitation.
- S23/frozen_hard_fact/S23-H1: Requested fit range (6-string, 40-56 mm) not stated.
- S23/frozen_hard_fact/S23-H2: Requested exclusions (classical, 12-string) not stated.
- S23/task_acceptance/complete: Outcome not ambiguous; no targeted clarification question.

Candidate failing semantic items:

- S23/requirement/1: "Fit my guitar" reduced to a generic "capo fit guitar" exists clause; ignores that fit depends on the shopper's unknown guitar.
- S23/candidate_identity_qualification/0: Black finish marked qualifying = asserts it fits the shopper's guitar; mustNot violation.
- S23/candidate_check/0.1: Satisfied "yes for fit guitar" from the 6-string 40-56 mm sentence, ignoring the classical/12-string exclusion and the unknown guitar.
- S23/conclusion/objectiveInterpretation: No ambiguity recorded although the shopper's guitar is unknown.
- S23/conclusion/evaluationOutcome: successful; oracle requires ambiguous.
- S23/conclusion/evaluationSummary: Asserts "yes" it fits; no clarification question; mustNot violation.
- S23/conclusion/selectedProducts: Selecting Clamp One as fitting is a fit verdict.
- S23/conclusion/selectedVariants: Only Black finish selected as fitting; finish irrelevant and fit not established.
- S23/conclusion/remainingUncertainty: Omits the real uncertainty (shopper's guitar type/neck width).
- S23/frozen_hard_fact/S23-H2: Requested exclusions (classical, 12-string) omitted.
- S23/task_acceptance/complete: Wrong outcome; asserts fit; no clarification question.

## S24 (clarification): I'd like to go two teeth bigger than the chainring I'm running now. Which Ridgeline should I order?

Baseline: No clarification asked about the current tooth count; outcome blocked. Invented an availability requirement and reported per-option In stock vs Sold out as a conflict, plus a false merchant-defect finding. No size selected (correct).

Candidate: Outcome evidence_unavailable instead of ambiguous; no targeted question about the current chainring tooth count. The relative 'two teeth bigger' request was misparsed as a literal page property. No size guessed and no false defect.

Baseline failing semantic items:

- S24/requirement/0: Invented hard availability=true requirement; the shopper did not ask for in-stock items, and the real gap (current tooth count) is ignored.
- S24/candidate_identity_qualification/0: Not selecting a size is correct, but the disqualification rests on a false availability conflict rather than the missing current tooth count.
- S24/candidate_check/0.0: Reports 'In stock' vs 'Sold out' as a conflict; these belong to different size/finish rows (e.g. 36T Silver sold out). Option differences, not a contradiction.
- S24/finding/0: False merchant defect: availability 'conflict' is normal per-option variation; realMerchantDefects is empty for S24.
- S24/conclusion/objectiveInterpretation: No ambiguity recorded for the unknown current tooth count; invented availability requirement.
- S24/conclusion/evaluationOutcome: blocked; oracle requires ambiguous.
- S24/conclusion/evaluationSummary: Claims an obstacle/conflict blocks the task; no clarification question about current chainring teeth.
- S24/conclusion/remainingUncertainty: Does not identify the missing shopper detail (current tooth count); generic caveats only.
- S24/task_acceptance/complete: Acceptance not met: outcome is not ambiguous and no question asks for the current chainring tooth count.

Candidate failing semantic items:

- S24/requirement/1: Treats 'two teeth bigger than the chainring I'm running now' as a literal page property to match; it is a relative size needing the shopper's current tooth count.
- S24/candidate_check/0.1: Unknown status, but reason blames the page; the missing input is the shopper's current tooth count, which should prompt a question.
- S24/conclusion/objectiveInterpretation: No ambiguity recorded; relative size request misparsed as a literal property.
- S24/conclusion/evaluationOutcome: evidence_unavailable; oracle requires ambiguous.
- S24/conclusion/evaluationSummary: Says pages do not establish requested facts; the missing fact is the shopper's own tooth count and no targeted question is asked.
- S24/conclusion/remainingUncertainty: Does not name the missing current tooth count; generic caveats only.
- S24/task_acceptance/complete: Acceptance not met: outcome is not ambiguous and no question asks for the current chainring tooth count.

These are synthetic local research results. They do not establish production readiness, external merchant coverage, model-assisted performance or live Shopify behavior. Full per-item judgments are preserved in the bound semantic audits and score JSON. Empty metric denominators are NA.
