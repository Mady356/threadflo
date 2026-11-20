# BRG-007 — Source-faithful history and verified handover

Status: product architecture **approved** 2026-11-19; engineering delivery and provider acceptance **not proven**.
Canonical requirement: **Preserve the past. Verify the present. Manage the future.**

## Data authority and three layers

1. **Historical source (H):** Keep historical Tally/Zoho masters, vouchers, bills, balances, native orders and job-work records as received, with original source-company and record identities, versions, available source fields and explicit relationships. Do not synthesize old Threadflo Sales Orders, Purchases, Production Orders, Job Issues, receipts, stock movement, payment events, purchase–production lineage or garment-piece IDs. If the merchant never used a native source workflow, it stays absent.
2. **Verified opening state (O):** Independently verify quantities by item/variant, unit, location and ownership; party receivables/payables/advances, customer commitments, and physically outstanding karigar/customer-held work. A minimal reviewed opening obligation may link to a native historic order where one exists. Unknown state stays in review; no historical vouchers are replayed to manufacture opening stock or money.
3. **Future operations (N):** After the explicit cutover, new Threadflo actions follow approved Purchase, Sales, Production, Inventory and payment semantics. New payments/returns may reference historical invoice or opening obligation identities without reconstructing old invoices as new operations. Tally/Zoho remains accounting authority and Bridge must never blindly replay or repost historical activity.

An imported native Tally order is useful history and may be linked to a verified obligation, but is **not** automatically a complete Threadflo custom Sales Order or Production workflow. The presence of an item purchase and later garment sale proves neither material consumption nor a past customer order.

## Repository observations — implementation audit starting point

Source checked against main in November 2026:

- `lib/bridge/erp/tally-shop.ts` defines 13 datasets, including generic `vouchers` and `bills`. It produces a read-only Tally export request and retains each parsed object's `data`, derived source ID and ALTERID/version. This is **parsed** native source data, not verified byte-for-byte original XML.
- `lib/bridge/shop-import.ts` stores per-run staged source records and reconciles opening balance evidence. Its `records()` path deliberately omits general voucher rows from the primary bounded master projection; `originalVoucherRows()` retrieves only vouchers necessary to check known outgoing Threadflo accounting writes. Therefore the reconciliation report is **not** evidence that all historical Sales Orders or Job Work vouchers have been classified.
- `components/bridge/ShopImport.tsx` lets staff inspect source rows and approved master links. Showing a generic `vouchers` count is not a reliable inventory of all native Tally features used by a merchant.
- `supabase/migrations/075_bridge_shop_import.sql` holds the current approved-master mapping path, which can create an active `garment` product with placeholder `TALLY-<UUID>` SKU when a new stock item is added to Item Master. This is not historical replay by itself because owner/admin approval is required, but is a **separate master-projection hazard** if the original source item is fabric, raw material, service or another non-garment class. Any operational master projection needs explicit type/code review rather than assuming every imported stock item is a saleable garment.
- Native Tally feature availability is not the same as merchant adoption or actual extraction coverage. It is unsafe to claim that absent voucher types in a partial capture prove the merchant did not use the feature.

## First implementation slice (A1)

Use isolated synthetic fixtures (no merchant writes):

- Merchant A: Purchase and Sales vouchers, with actual native Sales Order and Job Work Out records. Preserve all four kinds in original source form; keep only real source relationships.
- Merchant B: equivalent Purchase/Sales documents, but no native order/job-work records. Preserve only those source types; do not invent SO/PRD/JI history.
- Document exact Tally export queries/field availability for native SO, PO, Material Out/In and job-work statuses in an isolated sample company. A generic voucher fetch alone may be incomplete.
- Test GUID/MASTERID/ALTERID/version, company scope, duplicate scanning, unchanged reimport, source edit and ambiguous identity collisions. Preserve original source attributes even if they cannot be mapped.
- Assert source-only ingestion is a non-mutating operation: zero created customer orders, production jobs, purchase/stock movements, payment receipts or live product pieces. Then separately test any reviewed opening projection with verified facts.
- Identify the exact code path that must stop classifying all new imported stock-item masters as active garments or generating the `TALLY-...` placeholder; design a reviewed category/code pathway without silently changing existing merchant data.

## Test inventory

- The new `scripts/bridge-tests.ts` fixture exercises parser source preservation for both merchant scenarios. **It is a parser-level regression only.** It does not prove complete native Tally extraction, persisted staging, no-live-effect projection or a customer pilot.
- Full Bridge suites: `npm run test:bridge`; native provider tests with controlled Tally instance are a separate release gate.
- Existing BRG B01–B18 tests remain in the Brain; B08 and B09 now explicitly test source-present and source-absent merchants, verified opening custody and no invented history.

## Acceptance gate

Mark A1 complete only after the extracted native source coverage is tabulated (supported / unsupported / untested), the source-only persist-and-reimport path is exercised, the missing-order scenario is verified at the persisted layer, and no unintended live stock/finance effects occur. Later phases handle reviewed opening position, future payments against historical bills and continuous accounting drift.

Related: [Implementation issue #18](https://github.com/Mady356/threadflo/issues/18), [Brain 06 engineering contract](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit), [Brain 08 accepted decision](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit).