# Storefront V2.3 local model selection

Keep both models outside the merchant decision path. Qwen2.5 7B is a more promising experimental interpreter than the 1.5B checkpoint on these tasks. Current evidence does not justify adding a model call to routine product lookups.

## Identical planning comparison

The original V2.2 planner processed the same 30 synthetic questions with the same settings. The [1.5B recording](../storefront-v22/plans.json) is reused. The [7B recording](large-plans.json) was generated locally. Counts below compare sets of requested fields against the existing keyword-based reference. The reference has limitations. This score does not measure the accuracy of the entire plan.

| Metric | 1.5B | 7B |
| --- | ---: | ---: |
| Exact field set | 6/30 | 19/30 |
| At least one reference field omitted | 9 | 6 |
| At least one extra field | 24 | 7 |
| Additional lookups over the deterministic control | 93 | 19 |
| Changes to primary evidence over the control | 0 | 0 |
| Median prompt time | 5.532 s | 13.745 s |
| p95 prompt time | 6.521 s | 17.068 s |

The protected reader still uses explicit requirements and checks exact source rows. The model can add evidence readers, while proposed exclusions and product names have no authority. This matters in F03 where the larger model listed the desired Clay wide strap as an exclusion. In F17 it placed laptop and clearance requirements into exclusions. Neither should drive a stock decision.

## New retail questions

The [12 cases](cases.json), [answer key](key.json), prompt and runner were [fixed](freeze.sha256) before decision inference. These are author-designed probes, not an independently authored blind study. They include rupee amounts, a Hindi-English question, delivery conditions, returns, size conflicts and multi-record reasoning. Both models saw the same three numbered snippets per question. The task is a constrained decision and evidence selection. It does not measure real storefront navigation, open-ended answers or conversion impact.

| Metric | 1.5B | 7B |
| --- | ---: | ---: |
| Correct decision | 3/12 | 9/12 |
| Correct decision and exactly the required sources | 2/12 | 3/12 |
| Correct decision and all required sources, allowing extras | 2/12 | 8/12 |
| Unknown decisions | 11 | 5 |
| Incorrect yes | 0 | 0 |
| Median prompt time | 2.041 s | 8.769 s |
| p95 prompt time | 2.505 s | 11.642 s |

Allowing extra sources is a secondary diagnostic added after observing frequent over-citation. The strict score was retained. The 7B model used records 1 and 2 in ten of the twelve decisions. It answered I07 correctly in Hindi-English while missing the actual sale-price record. It abstained on the charcoal cap fit and price, the leather-free bag and the lounge set with mandatory shipping. The latter costs ₹2,029 including shipping and exceeds the ₹2,000 limit. Implementing the arithmetic as a typed calculation would remove one source of uncertainty.

Read the [small responses](small.json), [large responses](large.json), [paired report](report.json) and [reproduction steps](reproduce.md). No hosted inference, paid service or live store was used. Local compute costs were unmeasured. Times exclude model loading. All products and policies are synthetic.

## Position sensitivity

After scoring the fixed test, the same 7B runner received records in order 3, 1, 2. No facts changed. After remapping citations back to their original meanings, three decisions and ten source sets changed. The charcoal cap moved from unknown to yes. The personalised return moved from no to unknown. The conflicting visor sizing moved from conflict to unknown. The [rotated recording](rotated.json) scored 8/12 correct decisions, 5/12 correct with all required evidence allowing extra sources, and 0/12 correct with exactly the required evidence. The number of incorrect affirmative answers was zero, which is insufficient to establish safety with this small sample.

The follow-up used the same cases and must not be counted as additional independent questions. The next experiment should bind each proposed claim to a stable record and exact quotation, compute monetary totals and range comparisons in code, and test evidence consistency under permutations. Evaluate a new independently authored corpus after freezing the implementation. Keep automated promises and merchant changes disabled.
