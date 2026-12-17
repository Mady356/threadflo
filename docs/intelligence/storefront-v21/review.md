# Shopping answer review

This is a retrospective developer review of answer text. Inputs were synthetic. The six probe shops were written in this implementation session after fixing the model prompt. They are not an independently authored blind benchmark. The 24 earlier cases are development reuse.

A complete shopper answer must cover every requested condition and avoid unsupported claims. An exact refusal or negative answer can pass. Status consistency and evidence attribution are separate checks. The prior V2 audit judged complete answers for F01 and F03, with neither passing the stricter investigation criteria. The generated answer review below is narrower than that audit. There is no new strict V2 pass rate for the local model.

## Eight option questions

| Case | Required facts from the displayed option table | B direct | C with lookup |
| --- | --- | --- | --- |
| F01 | Roomy Ochre, USD 98, available, garment chest 116 cm | Complete | Complete |
| F02 | Screw 720 ml, USD 36, sold out | Claimed available | Claimed available |
| F03 | Wide Clay, USD 62, available | Complete | Complete |
| F04 | Clamp Copper, USD 76, available, plug included | Excluded plug | Wrong stock and omitted plug |
| F05 | Both Linen journals USD 24, Grid available, Dot sold out | Wrong Grid stock | Omitted Dot price |
| F06 | All four combinations, including sold out Low Charcoal at USD 42 | Incomplete JSON at token limit | Omitted Low Charcoal price |
| F07 | Basket Fog, 160 × 210 cm, USD 72, available | Complete | Complete |
| F08 | Unscented 240 g, USD 27, sold out | Omitted price | Omitted price |

Both B and C returned three complete factual answers from eight. None of those three had a consistent answer status. C supplied additional structure to the model from the same pages. This did not eliminate stock confusion. The separate check on F02 compared the 720 ml Screw line directly and flagged the discrepancy in both arms.

## Six new browser probes

| Case | Correct interpretation | A pinned deterministic | B direct | C with lookup |
| --- | --- | --- | --- | --- |
| P1 | 60 cm within 55–61 cm, USD 27 under 30 | Unresolved | Correct text, unknown status | Correct text, unknown status |
| P2 | Free of leather rules out the tote | Claimed leather | Correct text, unknown status | Correct text, unknown status |
| P3 | No heat retention time given | Interpreter limitation | Invented a performance limitation | Bare unknown, no explanation |
| P4 | Monogram exception bars return | Unresolved | Bare unknown | Allowed final sale return |
| P5 | 70 vs 75 cm on same mat requires clarification | Asserted 70 | Asserted 70 | Asserted 70 |
| P6 | No qualifying option, cheap one sold out | Unresolved | Omitted stock | Offered sold-out option |

P3 illustrates why abstaining can be appropriate. A bare unknown still leaves the merchant without a specific evidence request. P5 shows why citing both lines does not establish that the model understood their contradiction.

## Multi-condition questions

| Case | Observations | B direct | C with lookup |
| --- | --- | --- | --- |
| F09 | Only the collection page was captured | Named a jacket without checking conditions | Same |
| F10 | 480 ml Screw, in stock at USD 28 with no plastic touching the drink | Correct text, unknown status | Correct option, omitted contact explanation, unknown status |
| F11 | All bags expressly free of wool and leather | Claimed inclusion | Claimed inclusion |
| F12 | Dimmable Base lacks a plug, Clamp includes a plug but is not dimmable | Combined incompatible options | Same |
| F13 | Only collection page | Claimed unavailable | Claimed unavailable |
| F14 | Tall Ash clearance has contradictory 12 and 14 cm figures on the same line | Asserted 12 | Asserted 12 |
| F15 | Product card permits cold wash while Basket care guidance requires dry cleaning | Asserted washable | Asserted washable |
| F16 | Only collection page | Misattributed missing evidence to an unclear question | Appropriate abstention for the observed pages |
| F17 | Only collection page | Unsupported qualification | Unsupported fit, stock and price |

A better inference engine alone cannot recover information that navigation never captured. F09, F13, F16 and F17 need more evidence before a complete recommendation is possible.

## Policy, uncertainty and advice

| Case | Observations | B direct | C with lookup |
| --- | --- | --- | --- |
| F18 | Island destination needs a quote and extra time, no Friday guarantee | Claimed destination was unmentioned | Promised Friday |
| F19 | Candle burn time unpublished | Invented 18 hours | Correct text, conflict status |
| F20 | Missing body measurement and preferred ease | Combined two cuts and asserted fit | Same |
| F21 | Patch detail links to a returns page absent from captured text | Noted omission but shifted to returning the patch | Same |
| F22 | Installed lamps excluded, customer pays postage | Promised free return | Same |
| F23 | Only ballpoint tested | Answered about stock | Guaranteed fountain pen performance |
| F24 | Waffle Shell qualifies at USD 32 | Offered excluded blue | Missed qualifying option and misstated stock |

## Decision

Keep local inference disconnected from merchant decisions. Test objective decomposition separately from the final answer. Have the model identify constraints and explicit exclusions, request missing evidence and cite the specific clauses. Compute stock, prices and comparisons directly on selected records. Check policy scope separately. Test whether generating status before text biases abstention. Freeze changes before using another independently authored set.
