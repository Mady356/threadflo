# Threadflo continuous technical health

Phase 3 starts from pilot candidate `d265cbbfb3efe9b21b9862539422238dcb1b06d8`. GitHub showed PR #66 integrated as `ee3c73cf`. The candidate tree differs from the Research-tested PR head `27b7eb3c` only in the two release workflow definitions. Linux pilot CI passed on the exact candidate. Research acceptance passed all 35 suites on the PR head and its Research code and lockfile are identical on the candidate. The twelve capability contracts and their Living Map bindings were checked in the integrated checkout. The specialist reruns below confirmed the reviewed metric, custody, and Bridge behavior. They are targeted checks. [Linux candidate CI](https://github.com/Mady356/threadflo/actions/runs/47456523455) · [Research acceptance](https://github.com/Mady356/threadflo/actions/runs/47450169635) · [Integrated PR](https://github.com/Mady356/threadflo/pull/66).

## Automated repository health

```sh
npm run --silent engineering:context -- health
npm run --silent engineering:context -- health d265cbbfb3efe9b21b9862539422238dcb1b06d8
npm run --silent engineering:context -- coordinate
npm run test:engineering-context
```

`health` writes a versioned JSON report. With no argument it compares tracked staged and unstaged files to HEAD. An explicit full SHA compares both the index and tracked files against that tree, including committed changes. A missing SHA yields an unavailable comparison and no inferred change impact. Untracked files enter the comparison when staged. Paths honor Git’s literal path handling and rename reports include both paths. Change impact lists declared invariants, findings, test contracts and evidence footprints. Dependants are review candidates, and change impact is distinct from a verified defect.

- Invalid graph or engineering contracts, missing tracked source files, invalid references, and forbidden direct imports appear under `defects.architecturalContracts` and make the command exit nonzero.
- Fresh failed verification records and conflicting owned paths are listed explicitly. Historical failed records that have gone stale remain in the evidence list. The report also lists unresolved P0 and P1 findings, including partial and revalidation statuses.
- Evidence with changed inputs is stale. Evidence whose source revision or declared footprint is missing is unavailable. A capability without a verification record is missing verification. The evidence snapshot makes no inference about undeclared dependencies or current reachability of remote links.
- Release evidence carries its own verified SHA. The alignment reports an exact revision, dirty same-revision checkout, ancestor, different history, or unavailable history. A green ancestor run cannot establish an exact release pass. These report states and open manual gates are informational during unrelated PR validation.

| When | Verification |
| --- | --- |
| Before starting an implementation | Read the task context, run coordination against existing ownership and dependencies, then capture health with the agreed base. Review conflicts before editing overlapping files. |
| After source changes | Inspect changed invariant and evidence footprints, then select the reported test contracts. Read the fixture scope before interpreting a pass. |
| During a scoped PR | Run repository health and its negative controls. Avoid browser builds, performance tests and broad acceptance duplicates in this job. |
| Before release approval | Verify exact candidate CI, installation and migration evidence, role and recovery witnesses, and owner acceptance. The existing pilot workflow emits its repository health snapshot after the shared dependency install. |
| Periodic review with approved operational evidence | Reobserve deployed identity, backup recovery, provider permissions, and workload latencies at their recorded scope. Refresh versioned evidence through review. Phase 3 adds no scheduler or hosted access. |

## Control Room contract

`EngineeringHealthSnapshot` in [the report model](../../lib/living-map/engineering-health.ts) defines the minimum exchange. The consumer uses `defects`, `changes`, and `evidence` for structural issues, impact, revisioned verification state and release evidence. `controlRoom` contains sanitized finding disposition, capability verification, read-only investigation references and review states, a synthetic benchmark reference, outstanding approvals, and the existing operator metric coverage contract. Metric coverage is typed from the existing Living Map result and remains empty in repository snapshots. A future internal view would fetch scoped runtime coverage through the existing operator guard, preserve unavailable and partial responses and require its own authorization. Benchmark evidence retains its measured revision and fixture scope. This change adds repository output and no new endpoint.

## Synthetic performance benchmark

Install the locked Node dependencies and put local PostgreSQL 17 binaries on PATH. Run the harness from the repository root. It uses the existing disposable cluster harness, starts a new database on loopback, loads generated records, and stops the cluster on completion.

```sh
node --import tsx scripts/performance/threadflo-benchmark.mts > /tmp/threadflo-performance.json
```

The profiles generate 5,000 and 120,000 rows per major source table across four businesses. Each workload measures the first request on a new connection and reports connection time separately. The database is already populated and analyzed, so the first sample may use database or filesystem cache. Warm runs take 40 operations at one and four clients. JSON records p50, p95, p99 and maximum per-request latency, completed and failed operations, operations and rows or effects per second, client peak RSS, relation sizes and query-plan buffers, temp blocks and memory where the planner reports it. At 40 observations the p99 effectively reports the maximum. Warm measurements include network loopback and PostgreSQL work. EXPLAIN samples isolate representative SQL statements, roll back any probe writes, and omit response transfer. [PostgreSQL EXPLAIN](https://www.postgresql.org/docs/17/using-explain.html).

The nine profiles model Purchase with inventory, scoped Sales payment posting, Production worker workspace, Accounting reconciliation, an Intelligence period report, Canonical projection, worker claim, integration checkpoint synchronization, and internal metric reads. The harness follows checked-in query and authority shapes in a simplified schema. It does not execute merchant routes, provider calls, hosted PostgREST or browser rendering. The changes performed in write tests are generated fixture transactions. Controls verify payment replay and one journal entry, projection replay suppression, distinct claimed worker jobs and checkpoint progress. The observability fixture reports a coverage refusal above the read limit as zero completed rows, while retaining query timing for the count. See [harness and source mappings](../../scripts/performance/threadflo-benchmark.mts) and [recorded results](threadflo-performance-phase-3.json).

The measured harness revision is `a2a7f3ed47d65965cce9d255bf58a9305d338418`, on local PostgreSQL 17.11, Node 22.22.0 and macOS arm64. All 1,440 warm operations completed with zero unexpected failures. The large fixture occupied about 128 MiB across its tables and indexes. Node peak RSS was 84.6 MiB. No measured statement reported temporary blocks.

| Workload | Small p95, 1 client (ms) | Large p95, 1 client (ms) | Large p95, 4 clients (ms) | Large plan shared buffer hits |
| --- | ---: | ---: | ---: | ---: |
| Purchase and inventory | 0.342 | 0.268 | 0.661 | 208 |
| Sales payment posting | 0.228 | 0.252 | 0.381 | 22 |
| Production workspace | 0.202 | 0.416 | 0.924 | 780 |
| Accounting reconciliation | 0.181 | 0.228 | 0.405 | 156 |
| Intelligence report | 0.149 | 0.746 | 1.117 | 445 |
| Canonical projection | 0.197 | 0.311 | 0.429 | 104 |
| Background worker claim | 0.419 | 0.283 | 0.804 | 275 |
| Integration synchronization | 0.521 | 0.555 | 1.730 | 118 |
| Observability coverage | 1.077 | 1.486 | 1.962 | 686 |

The large observability scope contained 30,000 matching rows and all measured aggregate requests withheld their value. The count plan still touched 686 shared buffers. The internal client crossed the 10,000-row ceiling without returning partial values. The bounded Purchase and Accounting fixture pages remained under 0.7 ms p95 at four clients, while the Production balance and date-range report read many more rows in the large profile. The synchronization fixture stressed a single checkpoint and reached 1.73 ms p95 at four clients versus 0.555 ms at one client. No server lock-wait instrumentation was collected, so checkpoint contention is a hypothesis based on the known shared row and observed concurrency shape.

### Bottleneck priorities

1. **Living Map exact-count and page traversal.** Prior isolated PostgREST confirmed 21 requests and a 193.65 ms warm median for 10,000 events. An oversized result returned insufficient data after one request, while PostgreSQL still read approximately 2,070 shared buffers for its count plan. Page bounds protect client work. Compare exact-count buffers, request fan-out, and both scoped and global costs on authorized managed staging before considering a query change. Preserve unavailable and denominator behavior. [Phase 2 cost probe](engineering-knowledge-phase-2.md#investigation-eng-001).
2. **Worker balance first screen.** The separately reported exact-candidate local acceptance measured 933–935 ms for concurrent financial UI readiness and about 15.6 seconds for a distinct full-browser-load scenario. A single SQL query does not explain those timings. Repeat first navigation, document readiness and financial controls separately on protected staging before attributing cost to a query or setting a tolerance.
3. **Scoped date-range reports and checkpointed synchronization.** The report plan read 445 shared buffers on the larger profile versus 19 on the smaller one. Synchronization p95 increased with contention from four callers sharing one checkpoint. Inspect the date predicates, target row distributions and lock waits in authorized fixtures before changing a query or retry policy. The bounded reconciliation read stayed near its small-profile latency.

## Specialist diagnostic demonstrations

Each specialist used the existing diagnostic and context interface from the pinned checkout. The review state remains pending human review. Context comparison counts measure metadata discovery only. All specialists separately inspected source and fixture assertions. The comparators differ by investigation and do not support a wall-clock savings estimate.

### Investigation ENG-001

**Performance.** Retrieve `diagnostic ENG-001` to trace full read coverage and scope. The hypothesis that clipped events bias denominators is supported by the prior failed witness and exact local 1,500-event control. The hypothesis that matching counts prove a shared snapshot was rejected. The specialist reran `test:living-map-metric-reads` and `test:living-map-db` with an empty environment at `d265cbbf`. The 1,500-event case returned one-third failures in four requests. The 10,000-event case used 21 requests and the 120,000 case withheld the result after one request. The twelve proposed checklist fields were present. The explicit two-stage direct comparison made nine selections from five files, four repeats. The embedded context matched the standalone export. Managed gateway latency and same-cardinality changes between pages remain unverified. [Traffic and scope fixture](../../scripts/living-map-metric-reads-tests.ts).

### Investigation ENG-002

**Security and data integrity.** Retrieve `diagnostic ENG-002` and `context authz`. The inventory fixture supported custody conservation and rejected receipt after the issued balance was exhausted. An authorization hypothesis was that every tenant path shared the same role rules. The source showed that Sales and Production share the branch and grant lookup shape while using different role, denial and financial-ledger policies. The offline inventory and session fixtures passed on `d265cbbf`. Existing disposable PostgreSQL evidence recorded effective stock-helper denial to client roles and authorized service access in its historical scope. The same-account connected switch witness remains stale after lockfile changes. The diagnostic and auth context returned 8/8 and 6/6 checked fields. The direct comparison selected eight references from five files, three repeats. No hosted ACL or live switch was observed. [Inventory fixture](../../scripts/inventory-integrity-tests.ts) · [Stock grants](../../supabase/migrations/20261124064921_production_stock_security_remediation.sql) · [Scoped SQL evidence](../security/evidence/native-stock-security.log).

### Investigation ENG-003

**Reliability.** Retrieve `diagnostic ENG-003` to distinguish temporary provider outage from ambiguous writes. The exact offline Bridge suite passed all 66 service cases and its migration, desktop-print, bootstrap and Shop SQL checks. Fixtures show that a Tally outage holds eligible reads, leaves printing claimable and does not revive an ambiguous write. Read-back reconciles a stable receipt identity without automatic resend. A follow-up fixture fails each claim in turn after the other claim commits. The successful claim is delivered in that poll and appears only once. A poll with no successful claim still reports the failure. The diagnostic returned all ten checklist fields in one lookup. Its embedded context matched the independent context call, which added zero fields. The direct metadata comparison selected the registry, findings register and evidence report. The shared custody dependency remains pending acceptance. [Bridge fixture](../../scripts/bridge-tests.ts) · [Bridge service](../../lib/bridge/service.ts) · [Accounting claim fixture](../../scripts/accounting-claim-db-tests.mts).

## Shared infrastructure candidates

| Area | Existing authorities and boundaries |
| --- | --- |
| Authorization and scope | [Sales](../../lib/server/sales-workspace.ts) and [Production](../../lib/server/production-workspace.ts) derive branch access from workspace facts. [Native operational guards](../../lib/server/operational/authz.ts) and [operator access](../../lib/observability/access.ts) grant different powers. |
| Durable workers and retries | [Invoice dispatch](../../lib/server/invoice-dispatch.ts) advances a scoped SQL lease, [Bridge](../../lib/bridge/service.ts) binds device attempts and provider recovery, and [Accounting](../../lib/integrations/accounting/repository.ts) claims outbox work. |
| Idempotency | [Native operations](../../lib/operational/commit.ts) bind a request identity to a transaction. [Canonical delivery](../../lib/canonical/connect-delivery.ts) uses an independent projection delivery identity. |
| Reconciliation | Accounting resolves external acknowledgement and link state. Bridge also reconciles ambiguous provider outcomes by scoped stable identity. Neither can infer success from an unrelated retry. |
| Evidence ingestion | [Invoice ingestion](../../lib/server/invoice-ingestion.ts) owns original and review evidence. [Research connections](../../lib/research/connections.ts) and [worker orchestration](../../lib/research/engine.ts) admit provider evidence under separate approval and provenance. |
| Model execution | Invoice extraction and the [Intelligence planner](../../lib/server/intelligence-workspace.ts) already share the [provider wrapper](../../lib/server/vision-provider.ts). Invoice persists extraction before review, while Intelligence uses a private scoped plan and labels fallback responses. Proposal review and native execution remain separate from model output. |
| Operational events | [Observability recording](../../lib/observability/record.ts) is diagnostic. [Native commit](../../lib/operational/commit.ts) and the accounting outbox own durable operational or financial effects. |

1. **Share a branch/grant facts loader.** Sales and Production duplicate a read of business-group branches plus actor grants and their intersection. A shared, read-only loader can reduce duplicated error, completeness and fail-closed handling. Keep Sales owner/admin/manager and product flags, Production branch denials and action gates, worker ledger grants, and service-only SQL ACLs with their present authorities. Main migration risk is accidentally treating missing branch grants as broader authorization or ignoring an explicit deny. Require authorized and denied role matrices, an account switch, cross-branch and cross-business rejection and a fixture failure or incomplete read before moving callers.
2. **Share recovery conformance cases and reason meanings.** Invoice leases, Bridge device attempts and Accounting claims solve comparable retry questions with different durable effects. A shared test matrix and documented meanings for held, retryable and ambiguous outcomes would reduce duplicated test discovery while preserving each runtime state machine. The isolated Accounting fixture rejects completions from a replaced claim and records the winning attempt once. The Bridge fixture verifies delivery during a one-queue claim failure. Use these cases as the start of the shared test matrix. Verify stale/replaced attempt fencing, duplicate claims, lost acknowledgement, read-back and no blind replay. Do not introduce a universal worker or reconcile money based on another system’s lease.

## Remaining manual acceptance

The benchmark, architecture checks and fixture reruns establish source-scoped evidence. Protected staging, managed migration and recovery authorization, physical acceptance, signed distribution, and provider approvals remain with release operators. An exact Linux run does not verify the Windows artifact or a production promotion. The next work is to remeasure worker loading and scoped/global metric query pressure in protected staging, then extend the targeted failure cases before selecting either consolidation.
