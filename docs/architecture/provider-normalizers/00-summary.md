# Provider normalization and canonical projection

Branch `feature/provider-normalizers-projection`. Base: Agent 2's canonical checkpoint `2aae4e0d` (PR 56), with Agent 1's Connect checkpoint `647ff7a7` (PR 55) merged in unchanged so the worker can use the Connect 1.2 envelope and validator. Neither agent's files were edited.

This branch connects collection to intelligence:

```text
provider adapter (Agent 1, unchanged)
  -> Connect evidence: immutable versions, observations, outbox (Connect 1.2)
  -> evidence_source payload read
  -> versioned normalizer (this branch)          lib/provider-normalizers/{shopify,razorpay,shiprocket}.ts
  -> NormalizedRecord, validated by Agent 2      lib/canonical/normalize.ts
  -> identity + projection receipts (Agent 2)    lib/canonical/{identity,projection}.ts
  -> projection worker (this branch)             lib/provider-normalizers/projection-worker.ts
  -> relationships (Agent 2 links contract)      lib/provider-normalizers/reconciliation.ts
  -> report data for Agent 6 (this branch)       lib/provider-normalizers/reports.ts
```

Everything ran on synthetic fixtures through the real adapters. Nothing was collected from a merchant. No provider writes were made, no hosted migrations were run, nothing was deployed, and nothing was merged into `main`.

## Completion status

| Provider | Status | What exists | What does not |
| --- | --- | --- | --- |
| **Shopify** | **Vertical slice complete (fixture-backed)** | Orders, lines, discounts, taxes, financial status, cancellation, refunds, products, variants, SKU aliases, inventory items, quantities by location, image references. Root and nested pagination run through the real adapter. Reports: sales by variant, best sellers, velocity, reported inventory, days of cover, slow movers, missing inventory | No canonical kind for locations or discount definitions (C5). Variant price has no currency in its payload, so it is kept as source text. Fulfilments, returns, transactions and journeys are not mapped. The persistent destination is waiting on Agent 2's DDL |
| **Razorpay** | **Vertical slice complete (fixture-backed)** | Payments (authorized, captured, failed, refunded stages), QR payments, refunds, settlements, settlement reconciliation entries with fees and fee tax. Reports: order-to-payment, unmatched payments, refund checks, gateway settlement discrepancy | Razorpay orders, disputes, payment links, invoices and subscriptions have no canonical kind. Bank receipt is never proven (no bank evidence) |
| **Shiprocket** | **Vertical slice complete (fixture-backed)** | Shipping orders, shipments, AWB and courier, delivery stages (booked, dispatched, attempted, delivered, RTO, return, cancelled), tracking scans, NDR attempts, RTO records, COD amounts, freight/COD/RTO charges where stated. Reports: delivery performance, courier RTO, unresolved shipments, COD exposure, shipping cost | COD remittance is not in Shiprocket's API, so separately authorized export evidence is needed. Currency is not sent by Shiprocket (C3). Weight discrepancies, wallet and channels have no kind |
| Delhivery | Not started | Adapter exists (Agent 1) | Normalizer. Planned next: same `shipment` / `tracking_event` mapping as Shiprocket, AWB as identity |
| Tally | Not started | Adapter exists | `accounting_voucher` normalizer. Blocked on the parent-prefixed native id (Connect 12, gap 3) |
| Meta Ads | Not started | Adapter exists | `ad_daily` normalizer with required `attribution` |
| Zoho Books | Not started | Adapter exists | `accounting_voucher` / `purchase_document` normalizers |
| CSV / Excel uploads | Not started | `file.upload` adapter and logistics report ingestion exist | `file` provider normalizers per attested report type |

## Verification

| Suite | Result |
| --- | --- |
| `scripts/provider-normalizers/normalizer-tests.mts` | 11 passed |
| `scripts/provider-normalizers/acceptance.mts` | 23 passed. All golden figures match |
| `scripts/canonical/architecture-verification.ts` (Agent 2) | 29 passed, unchanged |
| `scripts/research/shiprocket-tests.ts`, `delhivery-tests.ts`, `logistics-report-tests.ts`, `commerce-tests.ts` | All passed |
| ESLint on new files | Clean |
| `tsc --noEmit` | 77 errors, all pre-existing in `lib/canonical`, `scripts/canonical` and `lib/research/files/ingest.ts` (BigInt literals under target es2017). New files add none |

Raw output: [evidence/test-output.txt](evidence/test-output.txt). Report outputs: [evidence/report-fixtures.json](evidence/report-fixtures.json).

```bash
npm run test:provider-normalizers
```

## Read next

1. [Normalization architecture](01-normalization-architecture.md)
2. Mappings and field provenance: [Shopify](02-shopify-mapping.md), [Razorpay](03-razorpay-mapping.md), [Shiprocket](04-shiprocket-mapping.md)
3. [Canonical projection](05-canonical-projection.md)
4. [Reconciliation scenarios](06-reconciliation-scenarios.md)
5. [Intelligence data interfaces](07-intelligence-interfaces.md)
6. [Golden fixture results](08-golden-results.md)
7. [Security and lifecycle verification](09-security-lifecycle.md)
8. [Remaining work and coordination items](10-remaining-work.md)
9. [Agent 6 handoff](11-agent6-handoff.md)
