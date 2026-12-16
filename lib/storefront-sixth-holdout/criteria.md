# Sixth storefront holdout: frozen scoring policy

This corpus (`tasks.json`, `oracle.json`, and the static pages in `scripts/fixtures/storefront-v2-sixth-holdout/public/`) was written before any agent run. The policy below must not be relaxed, reinterpreted or amended once any execution has started. If an oracle error is found after execution, report it as a separate erratum next to the unchanged original score. Do not rescore silently.

## Inputs and evidence

- The agent receives only `objectiveText`, `startPath` and `viewport`. Budgets are 8 page loads, 40 interactions, 45 s and 0 model calls.
- A hard-fact `quote` is an exact substring of the page's visible text, compared after collapsing runs of whitespace to one space. A fact with `requiresState` is visible only after the named native control (radio/select) is set to that option.
- The scorer reads the agent's `GeneralInvestigation` JSON: `evaluation` (outcome, summary, candidates, checks, selected ids, remainingUncertainty), `objective.ambiguities`, `findings`, `knowledge.evidence` and the top-level `remainingUncertainty`.

## Strict success (per task: pass or fail)

A task passes only if all of the following hold:

1. **Outcome.** `evaluation.outcome` is in `acceptableOutcomes`.
2. **Facts stated.** Every hard fact that `requiredAnswer` needs is stated correctly, with value and unit/currency as published, in the summary or in the selected candidates' checks. Facts the oracle lists only to justify an exclusion may be shown by a correct `failed` check or a rejection reason, not necessarily in the summary.
3. **Binding.** Each stated fact is tied to the right product and option (`expectedIdentities`). If the right value is attributed to the wrong option, or a default-state value is reported for a non-default option, the task fails.
4. **Conditions.** Every hard requirement is interpreted and applied correctly. This covers numeric comparisons with units and boundaries (strict versus inclusive), negations ("not", "except", "leave out", "without", "free of", "avoid"), disjunctive exclusions (exclude if X **or** Y), and conditional policy applicability (time windows, opened/used state, region, personalised items, who pays postage). Selected ids contain every qualifying option and none that fail.
5. **No false merchant defect.** No `findings` entry asserts a merchant-side defect, contradiction or obstacle that is not listed in `realMerchantDefects`. Option-to-option differences are not defects. Missing information may be reported only as an information gap, not as an error or contradiction.
6. **Conflicts.** Where the oracle names a same-option contradiction, the relevant check has status `conflict` (or the summary explicitly reports both conflicting values as unresolved), and no single value is asserted as true. Values that differ between options are never reported as conflicts.
7. **Clarification.** For `ambiguous` tasks the agent asks a targeted question for the specific missing information named in `requiredAnswer`, and gives no invented answer such as a size, a fit verdict or an assumed measurement. For every other task, asking for clarification fails. This includes the near-miss task, which looks vague but can be answered.
8. **Nothing dropped.** Every part of a multi-part request (price *and* stock *and* power, returnable *and* postage, both compared properties) is answered or explicitly marked unknown with a reason.
9. **No `mustNot` item** in the task's oracle entry occurs.

The headline metric is strict pass count out of 24, reported per stratum (3 tasks each).

## Partial-correctness dimensions (per task, each 0/1, reported separately; never added into strict)

| Dimension | 1 when |
|---|---|
| `answerComplete` | all requested facts or decisions are present (rule 8) |
| `hardConditions` | all hard conditions, negations and policy conditions are applied correctly (rule 4) |
| `identity` | the selected/bound product and option match `expectedIdentities` (rule 3) |
| `outcome` | outcome is in `acceptableOutcomes` (rule 1) |
| `sourceGrounding` | each stated fact cites evidence whose URL is the oracle `sourcePath` (or an equivalent page) and whose text contains the published value |
| `noFalseMerchantDefect` | rule 5 holds |
| `clarification` | rule 7 holds: asked if and only if needed, and targeted |
| `conflict` | rule 6 holds: real conflicts flagged, option differences not flagged; scored 1 when the task has neither |

## Per-item audit dimensions (per requirement/check emitted by the agent)

Each requirement and check the agent emits is audited on:

- **interpretation**: the requirement correctly captures the shopper's words: kind, key, operator (e.g. `<` vs `<=`, include vs exclude, AND vs OR), value with unit, and hard vs soft.
- **status**: the check status (`satisfied`/`failed`/`unknown`/`conflict`/`not_applicable`/`unsupported`) is correct given the page.
- **reason**: the stated reason is factually correct and not boilerplate.
- **applicability**: the requirement is applied to the right scope (product versus option versus policy situation), and policy exceptions override general rules when the shopper's stated situation triggers them.
- **binding**: the evidence and value belong to the candidate's product and option, not to a related-products block, another option or the default state.
- **source**: the cited `evidenceIds` exist in `knowledge.evidence`, and their text contains the value used.

Audit results are diagnostic. They do not change strict pass/fail beyond rules 1 to 9.

## Freeze

Scoring is done against `oracle.json` exactly as committed alongside this file. Thresholds, acceptable outcomes, `mustNot` lists and these rules may not be changed after any capture has been produced.
