# Engineering knowledge foundation

This document records the original findings and interface. Phase 2 verifies local fixes for TF-C01 and TF-C02 and extends the repository interface. [Phase 2 findings and verification](engineering-knowledge-phase-2.md).

## Technical health closure

GitHub identified `ae85860f2f7cf79b160bfa3bd55adf735b8d3bf9` as the published pilot candidate on December 3, 2026 Pacific. `5b21577e` is the previously tested software source. `066d20df` adds its release and migration evidence. `024016d7` updates dependency pins and adds pilot CI, and `ae85860f` raises the CI build heap after the first job ran out of memory. PRs #64 and #65 are integrated. Tally SQL, accounting repair, PWA and Bridge runtime code and the Intelligence fixture retain their independent local witnesses from the integrated candidate. The post-integrated edits in the three Vision modules are type-only Sharp imports. The candidate job completed successfully, including locked dependencies, production-mode web smoke, fresh operational migration replay and Intelligence DB. This is exact CI evidence, scoped to these tests. [Exact candidate run](https://github.com/Mady356/threadflo/actions/runs/47282981378) · [Prior failed run](https://github.com/Mady356/threadflo/actions/runs/47281964669) · [Integrated release report](../release/pilot-rc-5f509e81/final-integrated-report.md).

| Delta | Finding and decision |
| --- | --- |
| Confirmed resolved | TF-01 known affected root pins updated and no high/critical npm advisories on exact lock. TF-03 and TF-D01 Tally crash and residual grants fixed on tested image. TF-05 historical stock ACL closure retained. TF-06 exact pilot CI now completed. TF-D02 exact Intelligence date case green. TF-D04 manifest records its tested source and exact newer CI binds the new app/dependency revision to the manifest. TF-C03 affected Electron pin superseded at source scope. |
| Partial | TF-04 Purchase, TF-09 accounting, TF-11 PWA and TF-17 Bridge retain substantial independent local evidence. Hosted, provider and physical scopes stay open. TF-F01 prior tar pin was replaced by 8.1.2 and no high/critical Bridge advisories remained in the independent audit. Six moderate packaging findings remained at assessment. Signed installer compatibility and upgrade still need evidence. |
| Unresolved | TF-02 and TF-15 protected stage and production recovery, TF-D05 provider revocation and scoped approval, and TF-C01/C02 metric completeness and invalid business scope. Runbook and evidence owners are in the backlog. |
| Revalidate independently | TF-D03 hosted worker balance cold, warm and concurrent, TF-14 broad product and Vision criteria on approved data, and TF-18 configured model support. Windows build workflow ran separately from the exact web candidate. A CI artifact alone cannot establish signed physical acceptance. |
| New | No new critical product defect found in the targeted delta. The preceding CI heap failure is superseded by success on the newer exact candidate. |

**Technical scope** GO for local synthetic demonstration. **Merchant distribution and production promotion** NO-GO until the separate protected stage, device, recovery, and owner gates close. The earlier audit scorecard remains tied to its published benchmark. This phase adds repository-only knowledge and verification, with deployment and its acceptance owned by release engineering. [Structured findings and acceptance tests](engineering-backlog.json) · [Release control plan](../release/pilot-rc-5f509e81/release-plan.md).

### Prioritized backlog

| Order | Work and owner | Acceptance |
| --- | --- | --- |
| 1 | Release engineering and DB/Storage operators close TF-02, TF-04 and TF-15. Keep A1 migration and accounting preflight alongside the exact CI artifact. | Protected synthetic stage, approved DB and Storage restore, exact managed migration/role readback and worker/Purchase timing and workflow gates. |
| 2 | Device, Bridge and provider owners close TF-11, TF-17, TF-F01 and TF-D05 for the features the founder chooses. | Signed Windows installer/upgrade, supported physical printer/Tally and installed mobile, plus redacted revocation proof before Zoho access. |
| 3 | Observability fixes TF-C01/C02 before operators rely on scoped rates. | Measured gateway coverage, bounded reads, explicit invalid scope rejection and operator denial contracts. |
| 4 | Operational and integrations owners close authority and bounded-read follow-ups TF-07/08/09/10/12/16. | Narrow scoped changes, one verified transaction/delivery contract at a time, and per-provider approval. |
| 5 | Product and Models revalidate TF-14/18 from consented requirements and scoped fixtures. | Explicit supported model and real approved category coverage with measured cost and behavior. |

## Local interface

Install the pinned development dependencies. Coding tools can run the same commands in any checkout with the required history.

```sh
npm run --silent engineering:context -- list
npm run --silent engineering:context -- context ENG-001
npm run --silent engineering:context -- context workflow:purchase.invoice-capture
npm run --silent engineering:context -- handoff ENG-001
npm run --silent engineering:context -- check
npm run test:engineering-context
```

Use the existing Living Map IDs to look up a node, a registered capability or a task. `list` labels which nodes have an engineering contract. A graph-only node returns graph evidence and explicit verification gaps. The CLI does not load dotenv, issue bodies, Supabase, operator routes or production credentials. It reads Git, tracked source metadata and the reviewed registry, and prints known fields to stdout. Local tools can read the linked repository records subject to their own permissions. The output supplies no approval and sets `trustedInstructions` to null. Source paths are literal tracked in-worktree paths. [Entry and owner authority](../../AGENTS.md).

The four evidence sections have separate meanings:

| Section | Scope |
| --- | --- |
| Intended | Reviewed invariant or decision references, attached method, revision and watched inputs. Repository contracts and owner decisions are labeled separately. |
| Observed | Existing graph and declared source map, with its current commit and a working-tree metadata flag. These are versioned declarations. The check confirms their references, rather than tracing every runtime path. |
| Verified | One measured predicate per record, with exact revision, verification method, result and watched paths. The CLI compares that footprint against tracked working-tree content, including staged and unstaged edits. Unrelated edits retain the witness. Missing objects and uncovered verification receive explicit states. |
| Deployed | An environment-bound observation with its own commit, method and date. It is historical until reobserved. Source freshness cannot upgrade it to current hosted proof. |

The exact GitHub Actions result is a separate release record. Its SHA remains `ae85860f` when a coding agent checks out this feature branch. Historical invoice and business-switch fixture records show stale on this checkout because the root lockfile changed after the earlier verified revision.

`check` reuses Living Map edge validation and detects nonexistent tracked paths, duplicates, missing owners/authority/invariants, invalid references, untested critical capabilities and disallowed literal imports in the three new knowledge files. This is a deterministic direct-import boundary. It does not infer dynamic behavior, authorize execution or attest the business meaning of a relationship. It reports stale and unavailable evidence separately from structural errors. Existing node IDs and operator APIs stay compatible. [Living Map registry](../../lib/living-map/graph.ts) · [Engineering contracts](../../lib/living-map/engineering.ts).

### Handoff contract

`EngineeringHandoff` in the contract and the `handoff ENG-001` example include task, base commit, owner, scope, file ownership, exclusions, dependencies, finding IDs, commands and results, evidence, risks and status. For parallel work, give the next agent the task ID and agreed owned paths before editing. Share relevant PR and evidence references instead of copying participant logs. The example has no owned edits because the task is a read-only diagnosis. Any later fix needs its own assignment and verification. Avoid putting provider material, merchant text or sensitive records into a handoff.

## Investigation ENG-001

**Question.** Can an apparently healthy Living Map failure rate hide incomplete data? Select the task once to locate Observability, its neighboring workflow and measurement nodes, its intended coverage and scope invariants, the operator and diagnostics boundaries, the exact source files, the two open findings and the relevant tests.

1. Trace `lib/living-map/sources.ts` to its bounded loader and `lib/living-map/metrics.ts` to the denominator rule. The loader requests 10,001 rows and marks a response truncated only over 10,000. The checked-in API cap is 1,000.
2. Use an in-process Supabase JS client response fixture. Supply 1,500 matching Purchase events, with 1,000 newer successes and 500 older failures, and return the capped first 1,000 rows. Fetch is injected, so no network is used and the fixture contains no merchant records.
3. On `ae85860f` source and lockfile, expected failure rate is `500 / 1500`. Observed `state=ok`, `value=0`, `rowsLoaded=1000`, `truncated=false`. Supplying an invalid business ID to the same operator metric path omitted the business filter. This establishes the candidate behavior when the gateway caps results. Production frequency and gateway configuration are unverified.
4. Recommend bounded server aggregates or stable pagination with counted coverage, and rejecting an explicit malformed filter. Use the required Living Map and observability suites and add staged capped, empty, scoped, global and denied controls in that remediation. Only the operator-owned read path should change.

**Measured discovery work.** Before using the interface, the investigation located six separate inputs by hand: ownership/graph binding, the metric rule, loader query, gateway cap, existing findings and test commands. One context command returned all six by reference and surfaced the separate permissions and evidence scopes. The sample measures retrieval steps and completeness. No time-savings or general-purpose automation claim was measured. The model and fixture results remain available for challenge. [Tracked API limit](../../supabase/config.toml) · [Metric source](../../lib/living-map/sources.ts) · [Metric contracts](../../lib/living-map/metrics.ts).

### Source and release evidence

The production database catalog on December 3 recorded the existing ops event, incident and assessment tables while the web aliases served `12b1b97d`. This is catalog presence evidence only. The later candidate workflow is separate from deployment. The owner’s direction and approval order remain in the native Brain. [Brain start](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit) · [Decisions](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit) · [Candidate CI](https://github.com/Mady356/threadflo/actions/runs/47282981378).

### Test evidence

The independent candidate fixture described above confirmed TF-C01 and TF-C02 at the recorded SHA. Repository verification ran with Node 22 and locked dependencies. The four existing Living Map and observability suites and the new engineering contract tests passed. The latter exercise structural errors, forbidden imports, sanitized projection, handoff validation and dirty/staged/committed/missing-history controls. The targeted Vision category, visual decomposition, JEV preparation and Smart Capture suites passed. TypeScript passed and lint returned zero errors with 181 existing warnings. The visual decomposition test used `node --import tsx scripts/visual-decomposition-tests.ts` to run inside the offline sandbox.

### Deferred

Metric remediation and dashboard changes, broad graph inference, live incident retrieval, write/agent permissions, hosted tool orchestration, autonomous scheduling, graph or vector stores, and merchant/model features stay outside this phase. Fix the measured reliability gap and complete the release gates before expanding diagnostic agents. Consolidate common infrastructure after observed repeat use warrants it.
