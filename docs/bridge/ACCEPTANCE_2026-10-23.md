# Receipts, payments and returns acceptance — 23 October 2026

Candidate: Bridge 0.4.0. Scope: customer receipts in both directions, customer refunds, supplier payments recorded in Threadflo, sales credit notes and purchase debit notes. Recording a supplier payment records an existing payment; it does not transfer funds.

## Local verification

- 55 Bridge service tests pass, including repeated polls, stable financial identities and uncertain-write reconciliation without a second write.
- Actual PostgreSQL migration tests pass: atomic capture, exact bill/customer/ledger receipt matching, no receipt echo, changed/cancelled evidence conflicts, supplier balance/replay/rollback, return replay without duplicate stock, date validation, automation pause and tenant/role fences.
- Application TypeScript passes. Changed TypeScript lint has no errors; PurchaseEntry retains three pre-existing photo/hook warnings.
- Desktop 0.4.0 unit tests and all renderer fixtures pass. Financial fixtures exercise automatic status, lost-response recovery and reload without a second payment, explicit rejection correction, desktop/mobile layouts and runtime errors. These use simulated APIs, not Tally.
- Migration 074 was applied by the owner in production. The test business financial outbox and supplier payment table were empty afterward; historical records were not backfilled.

## Live acceptance still required

Windows CI, the 0.4.0 installer, candidate server deployment and scoped VM acceptance remain pending. Do not treat the local fixtures as production acceptance. Main has not been updated by this candidate.

Target: Threadflo Testing fake → Threadflo Test Textiles on the existing Azure Windows Server 2025 VM. Reuse the original sales and purchase vouchers and stable event identities. No duplicate invoice, blind resend, physical print or money transfer is authorised by this test plan.

## Operational behavior

Financial writes use a fresh exact-identity absence check and a persisted single-attempt job. Uncertain writes require identity reconciliation. Imported customer receipts match only an approved customer, original bill and explicitly mapped payment ledger; imported receipts never echo back out. Changed or cancelled receipt evidence requires review and does not silently reverse recorded money. Refund payments wait for their credit notes. Returns allocate the issued line and GST; unsupported invoice adjustments or ambiguous purchase lines stop for review. Workspace sales cannot be returned through the older stock-only return endpoint.

Signing remains unavailable. The installer is an unsigned development candidate; Windows Server VM evidence does not establish Windows 10/11 or physical-printer acceptance.

Tally format references: [sample XML](https://help.tallysolutions.com/sample-xml/) and [sales returns](https://help.tallysolutions.com/sales-return-tally/).
