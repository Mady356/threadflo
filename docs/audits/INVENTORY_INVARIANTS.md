# Inventory invariants (Milestone A)

Canonical math lives in `lib/inventory/domain.ts`. All Worker/Owner mutation paths must call these helpers — not reimplement stock arithmetic in UI or store branches.

## Entity distinctions

| Concept | Meaning |
|---|---|
| Item Master | Reusable product definition (SKU, supplier codes, rates). |
| Product Passport / physical batch | Stock-bearing instance with identity and lifecycle history. |
| Purchase transaction | Records newly acquired quantity against an Item Master / passport. |

## Stock invariants

1. **Owned quantity** = sum of unit quantities where `status ∈ {in_stock, reserved, in_production}`.
2. Every quantity change emits a matching `InventoryMovement` (same product, quantity, movement type).
3. Sales, transfers, returns, and job issues never leave owned quantity negative.
4. Job receive consumes `in_production` before adding `in_stock` — never double-counts.
5. Repurchase of an existing passport at the same location increments that unit (or same-rate batch) unless `newBatch` is requested.
6. Duplicate finalized purchase keys (`idempotencyKey` / supplier+invoice / OCR extraction id) must no-op / reject.
7. Returns reference the original transaction and cannot exceed remaining returnable quantity.
8. Job issue only moves the **issued** quantity into `in_production`; remaining on-hand stays saleable.
9. Confirming an already-confirmed purchase must not create additional stock.

## Mutation entry points (must use domain helpers)

- `createPurchaseEntryFromInvoice` → `applyPurchaseInward` + `isDuplicatePurchaseKey`
- `confirmPurchase` → `applyPurchaseInward` (skipped if already confirmed)
- `createGodownTransferEntry` → `applyGodownTransfer`
- `createJobIssueEntry` → `applyJobIssue`
- `createJobReceiveEntry` / `receiveJob` → `applyJobReceive` (legacy `receiveJob` delegates)
- `createSaleEntry` → `applySale`
- `createPurchaseReturnEntry` / `addPurchaseReturnToVersion` → `applyPurchaseReturn` + `remainingReturnableQuantity`
- `createSalesReturnEntry` → `applySalesReturn` + `remainingReturnableQuantity`

## Accounting enqueue

Return handlers expose `returnId`. Accounting outbox must use `primary.returnId || primary.id` for sales_return and purchase_return.
