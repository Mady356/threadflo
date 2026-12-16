# Storefront V2: generalization remediation (sixth study)

Status: **draft PR #108, not merged, not deployed. Not ready: the sixth independent holdout shows the generalization problem is not solved (candidate 1/24 strict vs baseline 0/24).** Synthetic, local and deterministic: 0 model calls, no live merchant, Shopify or provider traffic.

## Why earlier attempts did not generalize

Every earlier round passed its own regressions and then failed new tasks. Re-running the fifth holdout (F01–F24) stage by stage found that knowledge extraction (pages, products, variants, displayed facts) was mostly right. The failures came earlier, in interpretation:

| Stage | Earlier behaviour | Effect on unseen tasks |
|---|---|---|
| Objective | ~390-line regex vocabulary decided the requirements *before* browsing | Questions outside that vocabulary (price, stock, chest, runtime) had no requirement, so nothing answered them |
| Decomposition | One requirement per vocabulary hit; questions, constraints and exclusions not separated | Value questions became filters; "leave out X" and "without Y" were lost |
| Identity | Option scope flattened across the product page | Differences *between* options were reported as contradictions; a real same-option contradiction was missed |
| Predicates | Numeric clauses kept only when a known key matched | "at least 110 cm garment chest" → `unresolved_numeric_qualifier`; measured use ("my 12-inch tablet") unsupported |
| Negation / conditions | Positive keyword match | "free of A and B", "unflown", "unless personalised" read as positive or ignored |
| Policy | Source presence, not applicability | Exception sentences and day windows not applied to the shopper's situation |
| Clarification | Never asked; a bare "$" without a declared currency stopped the run as ambiguous | Guessed fits; early stops before options were traversed |
| Findings | Generated from the flattened view | False "conflicting information" and "missing fact" merchant defects |

Each round added vocabulary for the failures it had seen, so each new corpus found new gaps. The fix had to move interpretation out of a fixed vocabulary and bind it to what the store actually shows.

## What changed

`lib/intelligence/storefront-v2/semantics.ts` adds a compositional layer used for directed shopper questions and constraints:

- **Clause IR.** The objective is split into clauses with a role (`hard`, `preference`, `question`, `exclusion`, `condition`), an answer kind, open-vocabulary property terms, OR alternatives, unit-aware quantities, money, comparatives and universal quantifiers. Hard constraints are atomic per predicate (stock, price, measured relation, properties), so one passing check cannot hide another.
- **Late binding.** After browsing, product names, native option values (captured variants plus page controls) and axis names come from the observed store, not a vocabulary. Statements are scoped to the options they mention: table rows inherit column headers, `;` parts inherit the sentence head, and state-captured text applies only to its own variant unless static. Option-specific statements outrank general prose.
- **Predicates.** Units are converted within a dimension. Ranges, "up to" spans, dimension triples and count units are supported. Money is compared only against a compatible currency. Measured use ("fits a 60 cm head", "for a 12-inch tablet") is checked against published ranges.
- **Polarity.** Negation lists, "-free", "no X included", "not published" (missing evidence, kept separate from interpreter limits), and the most discriminative term decide polarity, so a generic head noun cannot stand in for the asked property.
- **Policy reasoning.** Exception sentences apply only when they share the shopper's situation; un-prefixed states ("unflown", "unused") satisfy rather than trigger an exception. Day windows, "must be un-X" conditions, who pays, and delivery non-guarantees are applied.
- **Contradiction.** Reported only when statements applicable to the *same* option disagree. Cross-option differences are never conflicts.
- **Clarification.** Asked when the answer depends on a shopper-owned measurement that was not given, or on a bare `$` the store does not disambiguate.
- **Findings.** `reconcileFindings` drops cross-option "conflicts" and "missing fact" findings for answered properties, and adds genuine same-option conflicts.

### Rules vs model

The semantic layer is authoritative for directed questions and constraints. The existing evaluator keeps storefront-experience reviews ("can a shopper…"), navigation, campaign and unsupported actions, body-measurement fit questions, and explicit source-coverage audits. V1 and the read → propose → approve → apply → verify path are unchanged.

There is an optional model phase, `clauses` (`interpretClauses`). It runs through the existing budgeted `runReasoning` and is validated by `validateClauseOutput`:

- the output must match a strict schema;
- every span must be an exact substring, and every term must appear literally in its span;
- numbers and money are re-derived deterministically;
- deterministic hard, exclusion and quantity clauses cannot be dropped;
- the result is atomized the same way as the deterministic path.

It is **off by default** (0 model calls). There is no Storefront spending grant, so no live model evaluation was run. That is the named dependency.

## Verification

- `npm run test:storefront:v2:semantic`: 47 synthetic groups covering:
  - three unseen product lexicons × four layouts (table, label, prose, split lines);
  - paraphrased value questions; thresholds with unit restatement and exclusions;
  - cross-option vs same-option conflict; swapped variants; negation and OR;
  - conditional policies; missing evidence; clarification vs near-miss; currency ambiguity; comparison; measured use;
  - finding reconciliation; model-clause validation; compound constraints.
- Full regressions and browser walkthroughs: see `evidence/generalization-regressions.json`.
- All earlier corpora are recorded as development data before reuse: `evidence/sixth-study-data-use.json`.

## Sixth independent holdout: result

A fresh-context author wrote 24 tasks (8 strata × 3) on 4 unseen shops. The unchanged published f35bb3f bundle and the candidate cc8fda08 bundle each ran once, under identical budgets (8 pages, 40 interactions, 45 s, 0 model calls). Raw captures were hashed and committed (e937f20a) before the oracle was loaded. Six independent auditors then judged all 1,227 inventoried items. They worked blind: runs were labelled A/B and the mapping was revealed only after validation. Full report: `evidence/sixth-holdout-paired-report.md`. Hashes: `evidence/sixth-holdout-provenance.json`.

| Metric | Baseline f35bb3f | Candidate |
|---|---:|---:|
| Strict task pass | 0/24 | **1/24** (S05, boolean) |
| Answer complete | 0/24 | 2/24 |
| Requested facts correct (partial correctness) | 1/46 | 5/46 |
| Hard conditions interpreted (coverage) | 17/61 | 18/61 |
| Option identity | 5/24 | 10/24 |
| Candidate qualification (task) / items | 3/24 · 51/71 | 4/24 · 23/56 |
| Negation/conditional strata (exclusion + policy) | 0/6 | 1/6 |
| Contradiction stratum | 1/3 | 1/3 |
| Clarification stratum | 0/3 | 0/3 |
| Source soundness (task) | 0/24 | 5/24 |
| No false merchant defect | 16/24 | 18/24 |
| Check binding | 189/208 | 173/223 |
| Runtime / model calls / cost | 15.5 s, 0, 0 | 16.3 s, 0, 0 |

The candidate improves identity, sourcing and partial correctness, but does not change readiness. It regresses on qualification items and check binding, and on outcome appropriateness (4 → 3).

### Why it still fails on unseen tasks

The audits point to the same root as before: **interpretation**. The deterministic grammar moved the vocabulary from "keys" to "syntax", but it is still the implementation author's grammar.

1. **Clause parsing breaks on unfamiliar phrasing.** Literal fragments become requirements ("Between Morning Field", "not doesn't come bolts", "use: me"). "Black pepper" is read as the colour black. "Quieter than 36 dB" is inverted to ≥ 36. A shopper's situation ("partner has a severe almond allergy", "in the Highlands") is read as a product property.
2. **Subject binding follows the first product seen, not the one named.** Runs bind to whichever product the crawl reached (a sencha, a chainring, a capo) and never open the named page (Cascade pads, Aurora strings, the H450 filter, the delivery policy).
3. **Tables of options presented as rows of one page** are partly treated as one product, which produces false "conflicts" between rows.
4. **Clarification is too narrow.** It only fires for a shopper's body measurement. None of the three clarification tasks (strap length, tooth count, guitar neck) asked.
5. **Requested details beyond the asked predicate** (restock date, price differences) are not volunteered.

The 47 synthetic generalization tests passed but did not predict this: they were written by the same author as the parser and share its assumptions. That is the main lesson of this round. A rule grammar written by the implementer keeps encoding the implementer's phrasing, and each new independent corpus finds new gaps.

### What would plausibly work, and the open decision

- **Model-assisted clause interpretation.** The schema-validated, span-grounded `clauses` phase already exists (a matching phase that names the product to open does not yet). It cannot be evaluated without a **Storefront model spending grant**. That is the open founder decision.
- **Navigation to the named subject** before evaluation: search, or follow the link whose text matches the named product, then evaluate only that product's options.
- **Generic clarification** whenever an answer depends on any shopper-owned quantity, not only body measurements.

All earlier corpora, and now this sixth corpus, are development data. A further claim needs a seventh, fresh corpus.
