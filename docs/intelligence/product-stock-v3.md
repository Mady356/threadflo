# Product & Stock V3 hardening

V3 is stacked on the reviewed [V2 draft](https://github.com/Mady356/threadflo/pull/87) at `8151be36770eda5980650332e5286fb03db73f53`. It follows approved INT-AGT-002 and INT-AGT-007. The scope is product and stock hardening for a controlled pilot.

## Review findings

| Finding | Disposition |
| --- | --- |
| Intelligence writes in Inventory and Sales posting | The new migration removes both V2 triggers, their functions, and the Intelligence-only index on the stock table. Existing native activity, Sales, Purchase, reservation and production records remain the authoritative writes. Review, storage, leases and retention run in a separate transaction. Existing audit and activity records lack a complete commit-ordered stream of sellable balances, so V3 does not treat them as one. |
| Unsafe reconstruction from write timestamps | Native stock, invoice audit, ready-order demand, receipts and returns are read in one PostgreSQL statement snapshot. V3 retains the observation time, recording time, scope, source IDs and the native snapshot identity. A committed point can establish a balance or a zero observation at one instant. It cannot establish continuity. V2 reconstructed days stay available in saved decision evidence and are excluded from new forecast inputs. An independently reviewed daily history can still support a forecast. |
| Unused outbound commitments and misleading coverage | V3 reads open native Ready lines with authoritative dates and scoped product and unit identity. The native order model records branch, and the unheld residual is attributed to a location only for a single-location branch at product and unit grain. Ambiguous location, SKU or due date makes outbound coverage incomplete. Already-held stock is deducted once. A full projection uses known dated inbound and outbound commitments. Incomplete, overdue or undated inputs produce a stock-only scenario. Zero balance and unmet demand are separate. |
| Automatic variant comparisons missing | The worker loads up to four exact siblings for the same product, location, unit, sales window, source authority and consent. Native sibling discovery is scoped by the exact product key. Canonical comparisons require each sibling's reviewed mapping and comparable sales coverage. Original peer evidence cannot be shown after its mapping or consent is withdrawn. Peer loss holds the condition. Group discovery and review avoid automatic root-product and variant duplication. |
| Missing commercial evidence | Scoped posted return outcomes now surface allowlisted reason or condition classes tied to the exact invoice line. Free-text reasons and customer identifiers stay at the protected source. Existing customer observations, available approved line amounts and exact physical receipts are retained. There is no approved product-level Meta exposure or conversion join in the existing projection. Historical margin and contribution remain unavailable without reconciled monetary return, tax, cost and expense attribution. |

The native read operates at PostgreSQL's statement MVCC boundary. Two endpoints with the same stock count cannot prove that no temporary shortage occurred between them. The disposable database tests keep a stock edit open across a read, commit multiple changes, verify repeatable-read visibility, and roll back a later change. A backdated write cannot become a whole historical day. A point zero is evidence of unavailability at an instant and carries no duration claim. Incomplete or truncated native Sales evidence cannot turn into a zero daily sales value. Forecast outcomes require a matched, fully available horizon. The existing UTC day convention is preserved. Any future switch to merchant-local days needs an explicit data migration, conversion of authoritative event times, and a fresh historical comparison. [PostgreSQL transaction isolation](https://www.postgresql.org/docs/17/transaction-iso.html)

The Shopify collector already records normalized point stock. Shopify documents adjustment groups and an event-level adjustment-history schema, but the current authorized collector does not have a demonstrated complete all-change feed with opening balances, location coverage, ordering and correction semantics. V3 therefore keeps Shopify point-only and accepts separately reviewed whole-day evidence of known completeness. No paid or live integration was used. [Shopify inventory adjustment history](https://shopify.dev/docs/api/shopifyql/latest/schemas/inventory/inventory_adjustment_history)

## Projection and case examples

An isolated native order for 8 units already has 1 invoiced, 1 cancelled, and 3 currently held. The next dated balance includes **3 additional units**, rather than another subtraction for the 3 held units. If the due date is removed or the remaining units cannot be assigned to an exact location or variant, the projection identifies incomplete coverage. Cancelling the order removes the demand. A confirmed shipment can appear in a dated expected trajectory. An uncertain arrival is omitted from the adverse trajectory, and a planned, cancelled, overdue or undated arrival is excluded from dated additions. When a reviewed lot matches a physical receipt, its remaining quantity must be independently reconciled before the projection credits it again. Receipt evidence and stock are read together.

A synthetic projection begins with 7 units and estimates demand of 2 units a day. A separate obligation of 3 on day two reaches zero with no unmet demand that day. On day three the trajectory has a shortage. The numeric purchase calculation uses the same dated expected and adverse trajectories, only accounts for shortfalls a reviewed lead time could cover, and keeps quantity review behind the existing purchasing constraints. A purchase arriving after the projected shortage is shown as too late for prevention.

The catalogue fixture detects low stock on a faster-selling exact variant and higher available stock on its sibling. Reducing the peer balance clears the comparison on current evidence. Removing the peer preserves the case and puts it on hold. Older observations cannot overwrite the newer observation watermark. A missing forecast does not clear an excess-stock case with positive stock. An Intelligence outage leaves the authoritative operation independent and the review coverage incomplete. When review resumes, a fresh native point is collected through the normal queue.

## Local posting and contention comparison

The harness loads reviewed V2 and then V3 in separate disposable PostgreSQL 17 clusters. Six concurrent clients each attempted 15 cycles of seven existing database posting functions for sale, purchase inward, transfer, reservation, return, production issue and production receipt. Several clients shared products to exercise core locking. The test includes legacy-compatible native posting functions for most operations and the current Sales reservation function. It measures SQL through loopback, including commit. It does not measure browser, hosted gateway or merchant workload. Five-millisecond sampling observes lock waits and can miss short waits.

| Normal workload | Transactions | p50 ms | p95 ms | p99 ms | Transactions/s | Failures | Deadlocks | Sampled blocked sessions / polls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Reviewed V2 | 630 | 2.84 | 19.05 | 40.02 | 1,019.9 | 0 | 0 | 41 / 104 |
| V3 | 630 | 1.02 | 19.33 | 29.16 | 1,336.7 | 0 | 0 | 23 / 82 |

Peak sampled blocking was 3 sessions in each schema. V3's aggregate p95 was slightly higher in this run. With a deliberately locked Intelligence table, V2's sale timed out and the stock write rolled back. A rejecting Intelligence constraint also rolled back a valid V2 sale. The same two operations committed in V3 while the faults were present. These fault transactions are excluded from the normal performance table. The benchmark prints per-operation percentiles, throughput and fault status. Core native lock contention still exists. Local timings do not establish production-performance gains.

The same run discovered 5,012 scopes over 51 keyset queries using pages of 100 in 2.91 seconds. Discovery query p50, p95 and p99 were 33.12, 61.31 and 81.75 ms. The actual CLI observed a six-scope page in 0.96 seconds including process startup. These are separate discovery and observation measurements. A 5,000-point insert used about 737 bytes per point with indexes at this fixture size. One point per day across 5,000 scopes would use roughly 3.7 MB/day or 700 MB over 190 days for point storage alone, before case snapshots, day revisions, retained V2 evidence, database vacuum and backups.

## Pilot data and held-out scoring

Run the offline scorer on a minimized authorized export. It reports source coverage, mapped scopes, full-day availability, reconciled sales, complete commitments, forecast eligibility, abstention, MAE, signed bias, interval coverage, stockout precision/recall, false alarms, missed shortages, warning lead and merchant review effort. Forecast and stockout scoring use disjoint windows per exact scope. The forward projection and three baselines run on identical eligible stockout cases. The all-window report separately shows abstention. Existing V2 synthetic precision/recall on 11 common windows stays 66.7%/80% versus 50%/80% for V1. This is no evidence of improved recall or merchant accuracy.

Supply a frozen `product-stock-pilot-v1` JSON file. Choose the actual merchant's authorized operational, Shopify, or mixed source and use one canonical source for each measure. Keep exact mapping decisions and raw evidence in the authorized source. The evaluator needs the following minimized data.

- Bundle keys `version`, `classification` as `authorized_merchant_export` or `synthetic`, UTC ISO `freezeAt`, and `rows`.
- Each row has `source` as `threadflo`, `shopify` or `mixed`. Use `exactKey` as a stable lowercase SHA-256 pseudonym of merchant/branch/location/product/variant/unit. Include `mapped`, the original UTC `origin` day, original timestamp `issuedAt`, latest feature receipt `knownAt` at or before issuance, and integer horizon from 1 to 30. Do not reconstruct these metadata after looking at test outcomes.
- Include native or canonical `salesReconciled`, `commitmentsComplete`, `opening`, `demand` and `interval` from the frozen decision. Use JSON null for unavailable values. `incoming` is null when the list is incomplete. Otherwise provide exact pseudonymous `id`, `quantity`, `arrivesOn`, and optional `latestOn` and `certainty`. Each `commitments` row has stable pseudonymous `id`, `quantity`, `on` and `alreadyReserved`. Empty means verified empty only when coverage is complete.
- Provide one adjudicated `observed` record per original day with `date`, `availability`, `sold` and `verifiedStockout`. Use null for unknown demand or labels. Use true/false stockout labels only when the evidence supports the entire labelled window or exact event. Partial availability never supplies unrestricted realised demand. Sparse snapshots are insufficient to establish a whole-day negative label.
- Optionally record `review.minutes` and `review.judgement` as `useful`, `needs_evidence`, or `incorrect`. Record reviewer time against the real case. Leave names, costs, personal data, source tokens and customer text out of the evaluation file.

Run `node --import tsx scripts/product-stock-pilot-evaluate.ts /absolute/path/to/authorized-bundle.json`. The tool fingerprints the input and prints aggregate results only. The synthetic example under `docs/intelligence/examples` exercises the command. Lock the feature rules, scope mapping, labels, policies and holdout manifest before scoring actual outcomes. No real merchant export was available in this workstream.

## Hosted monitoring and recovery

- Use the existing worker pattern on an isolated authorized server. Only the application server or worker uses service-only credentials. Scheduling is private worker code, with the latest opted-in branch owner or administrator as accountable principal. The worker rechecks the actor, branch, domain grants, monitoring opt-in and lease before writing. There is no public scheduler webhook in this PR.
- Local entry point is `node --import tsx scripts/product-stock-worker.ts --schedule --batches=6` with the isolated loopback fixture URL configured. Omit `--schedule` to drain existing claims. The existing local CLI caps a process at 30 batches and 120 seconds. Up to six scopes are normally observed in a batch, and the service clamps caller sizes to 12. Scheduler insertion is capped at 50 locations and two active automatic runs per merchant. Current scheduling uses daily full read-only reconciliation. Interrupted claims expire after 90 seconds. Retries back off and eventually pause. Fairness is based on due order and bounded pages.
- Measure posting waits plus worker queue age, cursor progress, paused and storage-failure counts, lease expirations, points collected, unknown coverage, and per-merchant work and storage. The CLI emits bounded structured run results. Hosted alert routing, retention cadence, secret vault, workload limit and incident owner require founder approval.
- Emergency pause uses `PRODUCT_STOCK_MONITOR_PAUSED=1` on running worker environments or stopping the worker process. Revoking branch opt-in also fences automatic writes through the database. Existing manual case history stays readable subject to permissions. Resume by restoring the approved worker configuration and letting expired claims recover. Reconciliation and backfill create new points and preserve as-known versions. Keep unproven historical intervals unknown. There is a separately callable bounded point/day prune with a 190-day minimum; it has no active schedule. Saved case evidence and legacy audit ledgers need approved retention and deletion policy.
- Before any migration, stop any old worker and use an approved maintenance window. The migration caps its initial lock wait at two seconds. Restart V3 workers separately after applying and verifying it in the designated environment. Staging replay on representative native tenant data and cross-tenant permissions remain approval gates.

## Shared contracts

All routes continue under `/api/intelligence/product-stock`, with service-side tenant/business, branch, location, Inventory and Sales access checks, private no-store HTTP responses, and current canonical consent where channel evidence participates.

| View or action | Required scoped request | Existing response boundary |
| --- | --- | --- |
| Order Operations `GET view=order-review` | `entity`, `location`, `subject`, `unit`. Subject is the exact product UUID, UUID and SKU, or approved online subject. | `contract` is `product-stock-order-review-v2`. Returns `scope`, `asOf`, `available`, `projectedShortageOn`, `nextArrival`, `verifiedAllocationConflicts[]` with order/line/stock/reservation IDs and held quantity, `coverage`, `projectionCoverage`, `overdueUnreserved` and empty `authorizedActions`. Available units already exclude native holds, and a held mismatch stays a conflict. Online allocation coverage is unavailable. |
| Advertising `GET view=advertising-handoff` and `POST action=handoff-response` | `entity`, `location`, case `id`. Response action adds `request`, `revision`, and `state` from acknowledged, rejected, or reviewed. Requires manager access and current reviewed recommendation. | `product-stock-advertising-v2`, exact `scope` and `product`, `available`, `shortageOn`, `review`, `request`, `caseId`, `revision`, `recipient`, `projectionCoverage`, `overdueUnreserved` and empty `authorizedActions`. Response is an event ID and empty authority. Stale, revoked or superseded handoffs are withheld. |
| Customer Assistance `GET view=availability` | `entity`, `location`, `subject`, `unit` with current scoped product and passport permissions. | `product` with id, title and variant, `available`, `unit`, `asOf` and `reviewedProductEvidence` wherever approved. Conflicting availability is null. Private costs, unrelated customer data and purchasing authority are absent. |

For both producer handoffs, `available` is the observed sellable balance. `projectionCoverage` is `verified` or `incomplete`. When coverage is incomplete, the forward shortage and arrival fields are null. `overdueUnreserved` reports the known quantity in the scoped unit. A zero quantity needs to be read together with coverage.

Native freshness is the current committed read, while channel stock retains the existing exact mapped source and snapshot freshness limit. The daily projection retains UTC dates and explicit coverage limits. Internal worker changes do not require Order Operations, Advertising, or Customer Assistance execution changes.

## Reproduce local verification

```sh
node --import tsx scripts/product-stock-forecast-tests.ts
node --import tsx scripts/product-stock-v2-tests.ts
node --import tsx scripts/product-stock-v3-tests.ts
node --import tsx scripts/product-stock-pilot-evaluate.ts docs/intelligence/examples/product-stock-pilot.synthetic.json
env PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" node --import tsx scripts/product-stock-v3-db-tests.mts
env PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" node --import tsx scripts/product-stock-v3-benchmark.mts
env PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" node --import tsx scripts/product-stock-db-tests.mts --browser --regressions
node --import tsx scripts/intelligence-tests.ts
npm run test:intelligence:v4
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false
npm run lint
npm run build
```

The extended `--v2` database test is a historical baseline and should be run from the exact reviewed V2 worktree. Its synthetic native-learning assertion that forecast error is numeric failed on the unchanged baseline during V3 review when the original horizon lost V2 reconciliation. V3 deliberately keeps this type of write-timestamp history uncertified. Its separate concurrency and point-history tests verify the safer behavior; the V1 workflow, case closure and permission checks still run against V3.

The founder decisions are hosted migration and scheduler activation, approval of pilot tenants and authorized export scope, approved retention and incident owner, and any future continuous commit-ordered availability stream. Also confirm the review cadence, review-time labour limits and inspection process for false alarms and missed stockouts. Real historical sales, supplier commitments, and independent labels remain prerequisites to commercial-readiness claims.
