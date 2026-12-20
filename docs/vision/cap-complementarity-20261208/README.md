# Cap shortlist complementarity — offline AI development study

The saved whole-photo DINO (`fingerprint_whole`) and colour-and-shape (`palette_shape`) rankings reproduce **8 first-choice agreements, 23 disagreements and 15 colour-and-shape first choices outside DINO's top five**, over the unchanged 31-photo gallery.

Source base: `568c5b5cb7600c57352364d7922c2a5afe581d7b`. Original diagnostic protocol: `3daa790bca4d9a652202f73282e9e1c7a1a6256aa675cbda3eb4879b77fcbacd`. Original artifacts: `/private/tmp/threadflo-cap-study-20261206`. This study's frozen protocol: `7a6ea626eaa33a96b7da4c844bd92486e525732d7301b92806c11cc93b84c2da`; conditional audit protocol: `63a82d6dbf9938ca9dbd1924be23acf2f20f59f26ba29b4468ebb384d1a44774`.

Two fresh AI reviewer contexts received only anonymous photos and the fixed overall-design question. Pair order, orientation and filenames were separately randomized. Both reviewed all 37 unique photo pairs covering the 46 first-choice comparison slots. The 3 consensus-supported outside candidates triggered 11 additional unique DINO comparisons. Reverse/duplicate photo pairs reuse judgments rather than inflating independent observations. There were 48 unique pairs and 96 individual AI judgments in total.

Across the 23 first-choice disagreements:

| Outcome | Queries |
|---|---:|
| Only DINO first supported | 1 |
| Only colour-and-shape first supported | 5 |
| Both supported | 0 |
| Neither supported | 11 |
| Unresolved | 6 |

Across the 15 outside-top-five additions:

| Recovery outcome | Queries |
|---|---:|
| Entire DINO top-five miss recovered under the AI rule | 1 |
| DINO already had an observed supported match | 2 |
| Extra rejected; no recovery, with no DINO match observed | 9 |
| Recovery question unresolved | 3 |

The extra candidates themselves received 3 supported, 10 rejected and 2 unresolved verdicts. The recovery table is mutually exclusive: one rejected extra belongs to a case where DINO already had a supported match. DINO coverage is known present for 2 cases, known absent under the AI rule for 1, and unresolved or unaudited for 12. Rejected extras cannot recover a match, so they are not confused with unresolved recovery cases.

The confirmed recovery is **C30 → C31**. Both reviewers supported its overall design, while all five original DINO candidates (C03, C13, C19, C21, C18) received consensus different_design. The front artwork is obscured from the rear; this is not evidence of the same graphic being visible twice. C30/C31 also appeared in the historical anonymous packet as P006; its value here is shortlist coverage, not discovery of a new photo relationship. No old labels were supplied to the fresh reviewers.

This is a directional recovery: the reverse query C31 already contained C30 in DINO's top five. Across this fixed gallery, caching reverse-pair judgments would reduce the baseline to 112 unique unordered pairs and add 11 new unordered pairs. The requested operational workload remains 15 added query-candidate entries.

**C07 → C04** is a wrong added suggestion: both reviewers judged its overall design different. **C03 → C06** is a matching extra view but DINO already contained C04. **C38 → C36** stays unresolved because one DINO comparison was disputed. No parent adjudication overrode reviewer uncertainty.

The two reviewers agreed exactly on 43/48 pair labels, including 3 insufficient-evidence agreements. These are AI development reviews from separate contexts of the same model family, not human ground truth or a matching-accuracy measurement. Previously playground-tested pairs are marked in the CSV, including reversed pairs; C18/C17 does not count as new shortlist coverage.

Adding outside candidates creates **15 extra review entries per 31 queries**, increasing 155 DINO entries to 170 (+9.7%). The next Palitu test should add that candidate for review while preserving DINO order: one AI-supported query-level recovery for 15 extra reviews warrants testing the tradeoff on Palitu evidence. No production change is made or authorized by this study.

All outputs, raw judgments and visual examples are in `/private/tmp/threadflo-cap-complementarity-study-20261208`. There were no Jev calls, separately invoked provider APIs, purchases, training or production writes. Reviews ran in the current assistant environment.

Reproduce aggregation offline from this checkout:

```sh
python3 scripts/cap_complementarity/tests.py
python3 scripts/cap_complementarity/study.py evaluate --output /private/tmp/threadflo-cap-complementarity-study-20261208
```

The evidence archive also includes the code, source pack, original rankings, blinded packets, raw votes and portable aggregation inputs. After extraction:

```sh
python3 code/scripts/cap_complementarity/study.py evaluate --output evidence --source source-study --review-root reviewers
```

New AI judgments need not reproduce exactly; use the saved raw votes and checksums. Original source images, ranks and scores were verified unchanged. The six policy tests check uncertainty handling, all-five miss requirements, rejected extras, first-choice categories and symmetric pair identity.
