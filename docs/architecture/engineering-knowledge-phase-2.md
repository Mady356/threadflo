# Engineering knowledge foundation phase 2

Phase 2 starts from draft PR [#66](https://github.com/Mady356/threadflo/pull/66) at `3ae7143e32bedc8ece7702734ddd6a497f2cd411`. The pilot release evidence remains attached to `ae85860f2f7cf79b160bfa3bd55adf735b8d3bf9`. The metric coverage witness is pinned to `174056f4590374cf2c5ebe34a744f99846fdb4a2`, which includes the coverage and scope change and the incomplete assessment regression. Phase 2 changes the internal Living Map read path and repository tooling. The existing graph IDs, merchant application code, native transaction code, migrations and provider runtimes have zero diff from the Phase 1 PR head.

## Repository interface

```sh
npm run --silent engineering:context -- list
npm run --silent engineering:context -- context ENG-001
npm run --silent engineering:context -- diagnostic ENG-001
npm run --silent engineering:context -- handoff ENG-001
npm run --silent engineering:context -- coordinate ENG-001 ENG-002 ENG-003
npm run --silent engineering:context -- impact scripts/inventory-integrity-tests.ts
npm run --silent engineering:context -- check
```

The registry adds operational transactions, inventory, sales and payments, accounting outbox, production custody, Connect and canonical projection, Bridge execution, and release migrations. It records ownership, invariants, authority, dependencies, tests and evidence. An existing graph node can remain graph-only. A partial mapping names the existing nodes the repository actually supports. Connect and canonical projection and release migrations have registry contracts with no dedicated graph binding. The graph is unchanged. [Registry](../../lib/living-map/engineering-registry.ts).

Evidence freshness requires the recorded revision and each watched path at that revision. For fixture verification, the test paths and dependency lockfile also enter the watch footprint. Changes to either the index or working tree stale a witness, including a staged change masked by opposite working-tree content. Missing Git objects or paths leave freshness unavailable. A historical-only verification lane cannot imply a current pass. Current evidence can include a failed predicate, so inspect each record's result, scope and method. The release CI and deployment observation continue to carry their own revisions. [Evidence evaluator](../../lib/living-map/engineering.ts) · [Negative controls](../../scripts/living-map-engineering-tests.ts).

Coordination finds exact and directory ownership overlaps, unresolved task dependencies and contradicting values for named assumptions. Handoffs must agree on owner, scope, base commit, exclusions, assumptions and dependencies. Acceptance needs a human review reference. The change-impact query lists findings, test contracts, and evidence invalidated by changed declared paths. It also includes registered dependants for review. In the inventory example, changing its test file invalidates the custody fixture and brings operational transaction consumers into review. ENG-003's combined custody claim remains blocked on human acceptance of ENG-002. Agents can still review the separate Bridge fixture. [Coordination checks](../../lib/living-map/engineering-coordination.ts).

The `diagnostic` export adds an objective, architecture, approved repository and synthetic references, findings, hypotheses, reproduction, verification, diagnosis and review status. The permission data denies hosted, provider and tenant reads, writes, deploys and model calls. The CLI loads static metadata and emits JSON. Paths, test commands and hypotheses are references for a human or authorized repository session. The interface grants no credentials or execution authority. [Diagnostic contract](../../lib/living-map/engineering.ts).

## Investigation ENG-001

**Observability metric correctness and scope.** The Phase 1 witness recorded 0% for 500 failures among 1,500 matching Purchase events. With the Phase 2 code, the same predicate returns 500/1,500, including through a disposable PostgREST gateway with its actual 1,000-row cap. The transport fixture exercises all six windowed source tables and the business-bound Intelligence audit witness. An incomplete decision read returns 503 before it can create an immutable assessment. It checks counts around the cap, cross-business isolation, empty windows, query failure, missing count, duplicate or short pages, concurrent count changes and the execution budget. Each actual operator route returns 404 to an unauthorized request. The authorized query gate and direct services reject explicit malformed input. An omitted metric scope keeps the global operator view. The overview and agent-context routes accept omission only. [Metric transport and scope tests](../../scripts/living-map-metric-reads-tests.ts).

Reads request at most 500 rows per page and 10,000 rows per windowed input. A first exact count establishes coverage expectations. Multi-page reads use a stable UUID cursor and a final exact count. Incomplete data yields an unavailable or insufficient result with no numerator or denominator. Intelligence audit lookups use bounded batches and one shared traversal deadline. Each windowed source has a six-second client deadline. Transport retries are disabled. Bounded incident previews remain explicitly identified as previews. Multi-page counts and potentially overlapping source queries use independent read-committed statements. Count agreement cannot detect same-cardinality edits or prove a common snapshot. Exact counts can scan matching records even when the client stops after one request. [PostgREST count semantics](https://docs.postgrest.org/en/v12/references/api/pagination_count.html) · [PostgreSQL transaction isolation](https://www.postgresql.org/docs/17/transaction-iso.html).

The cost probe used generated events, PostgreSQL 17, PostgREST 16.6, the repository SDK and a private Docker network. A direct uncapped-request control returned 1,000 of 134,500 rows. Each scoped application sample below is one first run and six subsequent runs. Latency is SDK-to-gateway wall time using local containers. No managed network, multi-user workload or tenant data was measured.

| Matches | Requests | First ms | Warm median ms | Warm max ms |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 1 | 13.68 | 3.74 | 6.78 |
| 999 | 3 | 81.16 | 25.67 | 47.40 |
| 1,000 | 3 | 39.75 | 33.56 | 36.59 |
| 1,001 | 4 | 65.46 | 36.92 | 39.90 |
| 1,500 | 4 | 39.08 | 45.91 | 119.79 |
| 10,000 | 21 | 257.83 | 193.65 | 478.27 |
| 120,000 | 1 | 26.70 | 26.62 | 28.70 |

A separate local PostgREST run exercised the seven inputs together at one synthetic business. It returned all 1,500 operation events, all 1,001 rows for each of five other windowed inputs, and 1,000 matching audit witnesses after excluding a different business. The completed traversal used 35 requests, with 119.88 ms first-run latency, a 35.12 ms warm median and a 57.31 ms warm maximum.

A representative 500-row cursor SQL probe executed in 0.245 ms with 30 shared buffer hits. A separate 120,000-row exact count executed in 16.016 ms with 2,070 shared buffer hits and a parallel sequential scan. The 120,000 case transfers one limited data page and reports insufficient coverage. These are local measurements rather than a hosted latency bound. [Read helper](../../lib/living-map/metric-reads.ts) · [Finding revisions](engineering-backlog.json).

## Investigation ENG-002

**Inventory and transaction integrity.** Retrieve `context ENG-002` and `diagnostic ENG-002` to identify native movement as the stock authority, the one-movement custody invariant, the restricted write helper, and the main fixture. Run `npm run test:inventory`. It passed local synthetic transfer, receipt, issue and receive without double counting, and return and restored availability. The linked restricted-ACL SQL check is a distinct test contract. The current evidence covers the domain fixture and keeps hosted ACLs, installed migration behavior and operational cutover out of its claim. [Synthetic custody fixture](../../scripts/inventory-integrity-tests.ts) · [Restricted stock helper test](../../scripts/production-stock-security-tests.ts).

## Investigation ENG-003

**Bridge recovery under provider failure.** Retrieve `context ENG-003` and `handoff ENG-003` for queue and provider authority, replay and recovery invariants, and the custody dependency. Run `npm run test:bridge`. The 66 service tests and migration, bootstrap and Shop SQL suites passed. The fixture holds Tally work while printing continues independently, and reconciles an uncertain financial write by stable identity without resending it. The acceptance record still needs a signed Windows installer, a staging-only device profile, and actual Tally and printer evidence. [Bridge tests](../../scripts/bridge-tests.ts) · [Device acceptance](../release/bridge/acceptance-and-distribution.md).

## Verification

Ran the targeted Living Map and database checks, SDK metric transport suite, both observability suites, engineering registry and coordination checks, TypeScript, repository lint, inventory, in-memory accounting, Bridge service and SQL suites, and Production planning and transfer contracts. The repository lint baseline has 181 warnings and zero errors. The connected Sales and Production suites require an explicitly authorized isolated fixture. The Research Connect enforcement harness also requires disposable PostgreSQL. This pass retains prior reported evidence for those connected scopes. The worktree's source diff shows no merchant-facing or native transaction changes.

For each investigation the retrieved JSON was checked for six inputs: task owner and scope, an invariant, a source path, a test command or script, a revisioned evidence record, and an explicit limitation. The three exports returned 18 of 18 checklist items in three commands. A direct reference lookup selected 15 files across the three investigations, including six repeated selections of the shared registry, findings and evidence report. There were nine distinct files. The exports provided those references once per task. Raw sources and fixture assertions still need review.

## Release control handoff

The independent release packet review concerns `ae85860f` only. The sampled same-host preview returned 200 for login and 401 for anonymous workspace bootstrap on a loopback-only listener. The release operator's synthetic rehearsal recorded 104 predecessor ledger entries, rollback after migration 8, all 17 applied atomically with exact 121 ledger entries, and repeat recovery of two privately stored objects by digest. The runner hashes the manifest and files before applying, uses the ordinary migration role under TLS on the target, locks the ledger and checks Tally grants and accounting outbox controls before commit. These are local proofs. The protected-stage target, production restore objectives and written pause, immutable deploy and rollback identities, live writer reconciliation and Zoho revocation still require operator evidence.

The Windows CI job produced an unsigned installer on identical build inputs and retained no downloadable installer. The VM report observed installed Bridge 0.5.1 and TallyPrime, with the source build toolchain unavailable on its current PATH. Signed build provenance, clean install and upgrade, machine authentication, device output and physical recovery remain acceptance gates. Production stays outside this branch. [Exact Linux candidate CI](https://github.com/Mady356/threadflo/actions/runs/47282981378) · [Windows build evidence](https://github.com/Mady356/threadflo/actions/runs/47282002390).

Next phase should repeat the metric probe and the three context exercises on an authorized isolated staging target. First measure whether the exact-count SQL remains acceptable for concurrent global queries, then add dependency footprints as cross-system tests produce new evidence.
