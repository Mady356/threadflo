# Order Operations Agent V1

Order Operations lives in **Intelligence → Orders**. It reviews authorised branch orders, opens persistent exceptions and guides staff through investigation and follow-up. An exception stays open through a lost response or an acknowledged request. Only qualifying outcome evidence closes it.

Native order monitoring depends on the server reader and migrations from [Product & Stock PR #89](https://github.com/Mady356/threadflo/pull/89), producer revision `625e7d1f` or a compatible successor. Order Operations PR #90 is stacked on the Product & Stock review branch so a checkout of the published Order Operations commit includes the reader, migrations and test fixtures. The reader is called in-process using the monitor actor's existing Sales and Inventory grants.

The workstream starts from `codex/merchant-agent-phase1` at `05a88e5cfe4a776b8d59ba3776d6beea622a35cf`, [PR #79](https://github.com/Mady356/threadflo/pull/79). That base carries the shared staff-first Intelligence foundation and precedes Advertising-specific infrastructure in PR #84. [Product & Stock V2](https://github.com/Mady356/threadflo/pull/87) remains independent. The work implements the reviewed INT-AGT-003 and INT-AGT-007 scope. [Brain decisions](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit)

Build-for-review additions (INT-AGT-008), RTO risk before dispatch and the alteration and stitching tracker, are described in [Order and cash capabilities](../agents/order-cash-capabilities.md).

## Evidence and authority

| Source or boundary | Coverage in this branch |
| --- | --- |
| Sales orders | Reads exact existing business-group and branch order IDs, order references, Sales revisions, creation time, demand lines and open, closed or cancelled commercial state. Saved demand alone leaves merchant acceptance time and payment eligibility unverified. Opens the exact Sales order. |
| Held Sales reservations | Reads the existing held-reservation records and their per-line quantities under current inventory authority. Remaining demand follows Sales and deducts invoiced and cancelled quantities. The held balance deducts invoiced reservation quantities. A verified allocation conflict takes precedence over a full hold. Once a case records a line-specific conflict, it requires a current, consistent check of that line to close. Every affected reservation and lot pair stays on the case until a fresh, complete read verifies all pairs. An omitted or older observation leaves the affected pair unverified. Product-wide availability can resolve ordinary shortages. Excessively large or restricted reads leave the quantity unknown. |
| Product & Stock V2 | The availability input uses the V2 metric envelope for a scoped product, variant, location and unit. It consumes observed or derived current availability, reservation/allocation conflicts and evidence-backed incoming commitments separately. An estimate or unverified identity cannot establish available stock. The normal monitor reads the authorized `product-stock-order-review-v2` response in-process. Product-wide observed availability, projection coverage, and exact allocation checks stay separate. The fixture supplement continues to exercise the broader synthetic commerce scenarios. |
| Shopify, Shiprocket, Delhivery and Razorpay | The base contains research collectors and canonical normalizers for selected Shopify, Razorpay and Shiprocket observations. Delhivery collection is present on the base. The branch verifies the Order Operations projection with exact synthetic provider identities and source observations. It does not treat research consent or a copied merchant order ID as authority for operational use. Real connected reads need an approved branch-scoped reader and exact order and shipment mappings. |
| Address | The profile consumes a reviewed address or destination finding with proof and shows missing or conflicting evidence. The existing sales geography helper resolves analytical place labels. It does not establish dispatch suitability. Raw addresses and customer contact details stay in the owning order workflow. Staff can review the source or prepare a confirmation follow-up. |
| Courier permissions | Shiprocket documents reattempt and RTO options for NDR shipments. Shopify documents fulfillment permissions and state-dependent requests. No authorised merchant mutation boundary was established on this base. Merchant pickup, reattempt, escalation, cancellation and return coordination produce staff follow-up. Only a specifically eligible local fixture can submit a synthetic reattempt. [Shiprocket API](https://apidocs.shiprocket.in/) · [Shopify fulfillment solutions](https://shopify.dev/docs/apps/build/orders-fulfillment/order-management-apps/build-fulfillment-solutions) |
| Deployment and evidence | Local PostgreSQL and browser fixtures exercise the workflow. Live merchant collection, external actions and hosted migration application remain unverified. |

Every lifecycle observation carries a source account, record and version, observation time, retrieval time, coverage and trust classification. An explicit expiry governs freshness when supplied. Time windows without a reviewed policy or a source commitment produce no lateness finding. Duplicate observations are folded, older events from the same source remain visible as history, and disagreement between current sources blocks automatic resolution. An inaccessible connected source hides its current detail in the response and leaves unresolved cases actionable for source review.

Order commercial state, payment eligibility and capture, per-line inventory, packing, label, booking, pickup, handover, tracking, delivery, cancellation, physical return, inspection, inventory disposition, refund and settlement remain distinct. One order can have multiple shipments, separate coverage and multiple tracking identifiers. The visible reasons are attributed to their source. A label alone implies neither dispatch nor delivery. Physical receipt leaves inspection and financial outcomes outstanding until each is evidenced.

## Cases and actions

The worker uses stable `updated_at, id` pagination and a fixed high-water mark for Sales changes. It leases one bounded batch, rotates among pending branches and resumes from durable progress after an interruption. Full reconciliation revisits tracked and open orders when contextual evidence changed without a Sales change. Current actor and branch authority are checked per batch and per order. The CLI can schedule overdue reconciliation work when explicitly invoked on the isolated database. No hosted schedule is configured.

| Exception | Example next step |
| --- | --- |
| Payment or stock blocker, missing line mapping | Verify payment eligibility with Cash or review exact Product & Stock evidence and the reservation. |
| Address, destination, packing or policy concern | Open the Sales record, review the specific missing evidence and assign a named staff workflow. |
| Preparation, pickup, fulfillment or delivery overdue, or stale tracking | Apply the documented commitment or selected policy and record the next check or escalation. |
| Failed delivery or conflicting observations | Review attempt and tracking history, retain the carrier explanation as attributed, and confirm the address or investigate incompatible observations. |
| Dispatched cancellation, return awaiting receipt or inspection, or refund coordination | Retain separate cancellation, physical and financial steps and use the existing owning workflows. |

Cases deduplicate on business, branch, order, exception and exact shipment or line subject. Case revisions preserve detection, evidence changes, merchant decisions, action events and verified outcomes. Dismissal records a decision. A new episode after verified resolution increments recurrence. Staff can review the recommendation, assign follow-up, escalate or dismiss. The original recommendation and decision stay available in saved history.

A synthetic reattempt is available when a verified order-to-shipment link, current reported failure, verified address and payment eligibility, reviewed fixture policy and manager authority all agree. Approval binds that proposal to its Sales revision and evidence fingerprint. The execution step rechecks them and atomically moves the action to sending. The persisted action ID is a correlation key. Recovery checks the isolated provider's persisted receipt for that same action before any further decision. A lost or unconfirmed acknowledgement leaves the action uncertain. Repeated recovery never submits a replacement. Independently verified delivery closes the operational case and retains the action and acknowledgement.

Every handoff includes business, branch, exact order, available shipment, case and action reference, and an empty execution-authority list. Product & Stock receives a scoped shortage or reservation conflict and the relevant evidence. Cash & Reconciliation receives payment, COD settlement or refund work with a stable shared refund case/action reference. The staff-first assistance surface shows a prepared explanation with uncertainties and the next step. Staff can copy it for review in their existing workflow. Advertising has no direct case data feed in this revision. Any future aggregate must respect reviewed comparable cohorts and operational evidence ownership.

Learning retrieves earlier verified reattempt histories for the same branch, courier account, service, destination group and payment method. It shows that the reattempt was acknowledged and delivery was subsequently observed. It keeps causal attribution open. Action identity, evidence, recurrence and elapsed resolution time are retained. Verified incremental cost is unavailable in the current fixture.

## Reproduce locally

Use the existing isolated loopback setup and a disposable PostgreSQL 17 cluster. Use a fresh cluster for each complete schema installation because some base migrations create cluster-level roles. Browser acceptance uses a separate fresh cluster and the standard local sign-in.

```sh
export THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:56478/threadflo_intelligence_20261001
export THREADFLO_ORDER_OPERATIONS_FIXTURES=1
node --import tsx scripts/intelligence-local-db.ts
node --import tsx scripts/order-operations-tests.ts --seed-only
PORT=3198 npm run dev:intelligence-test
# From another shell using the same loopback database
node --import tsx scripts/order-operations-browser.ts
# Optionally run up to 10 pending local batches and queue full reconciliation for jobs older than a reviewed interval.
node --import tsx scripts/order-operations-worker.ts 10 60
```

For the isolated database suite, omit `--seed-only` on a fresh database. It covers normal prepaid multi-shipment flow, unsuccessful delivery with lost acknowledgement, concurrent lease and resumed monitoring, shortage and allocation conflict, separate COD/return/refund states, conflicting observations, source revocation and approval made stale by cancellation. Automated verifications also cover scope, omission of raw customer information, evidence deduplication and reuse of reviewed outcomes.

Before a real pilot, review the merchant and branch source grants, provider account permissions, exact cross-provider mappings, carrier and return policy, authorized customer data surface, approval limits and owner, scope of any external action executor, reconciliation and retention intervals, and staffed exception queue. Separate approval is needed for hosted migration application, scheduling, merchant access and real external actions.

## Native Product & Stock acceptance

Run these from a fresh checkout of the published Order Operations commit. Use Node.js 22 and PostgreSQL 17 on `PATH`. The native regression starts its own disposable cluster, leaves the Order Operations fixture supplement disabled, and prints the recorded case ID, unresolved lots, revision and resolution count after each monitor run.

```sh
npm ci
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false
node --import tsx scripts/order-operations-native-stock-tests.ts
node --import tsx scripts/product-stock-order-allocation-tests.mts
```

For the existing Order Operations database regressions, use the separate isolated database setup above and run `node --import tsx scripts/order-operations-tests.ts` with its fixture supplement enabled. The protected native reader runs only with the fixture supplement disabled. The native acceptance calls the same queue and worker functions used by **Intelligence → Orders**.
