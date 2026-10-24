# Receipts, payments and returns acceptance — 23 October 2026

Bridge 0.4.0. Financial acceptance passed on the existing Azure Windows Server 2025 VM with Threadflo Testing fake → Threadflo Test Textiles. Final-source Windows CI passed at 137b973. The owner confirmed the saved purchase payment/return display. This report accompanies the source update to main.

## Scope

Customer receipts in both directions, customer refunds, supplier payments recorded in Threadflo, sales credit notes and purchase debit notes. Supplier payments record an existing payment; they do not transfer funds. The integration captures canonical postings automatically and shows their saved Tally status without an Export click.

## Local and Windows verification

- 56 Bridge service tests pass: repeated polls, stable financial identities, exact bill allocations, typed/nested Tally XML, duplicate ledger-list aliases, empty bill-allocation placeholders, guarded unreviewed-evidence recovery and uncertain-write reconciliation without another write.
- Actual PostgreSQL migration tests pass: atomic capture, exact bill/customer/ledger receipt matching, no receipt echo, changed/cancelled evidence conflicts, supplier balance/replay/rollback, return replay without duplicate stock, date validation, automation pause and tenant/role fences.
- Application TypeScript passes. Changed TypeScript lint has no errors; PurchaseEntry retains three existing photo/hook warnings.
- Desktop 0.4.0 unit tests and renderer fixtures pass. Financial fixtures cover automatic status, lost-response recovery and reload without a second payment, explicit rejection correction, desktop/mobile layouts and runtime errors. These use simulated APIs, not Tally.
- [Windows installer CI 40059197515](https://github.com/Mady356/threadflo/actions/runs/40059197515) passed at client/native source cfc2e71: 19 native tests, renderer fixtures, Electron/native smoke and NSIS installer packaging. The later source changes touch only server receipt/voucher parsing and service tests; installer inputs are unchanged.
- Installer SHA256: `f62a28133e8bb491c8efe2663ead54a18db1c0d5388dbc799bffcdf6f3551d39`. The downloaded executable matched the CI checksum.
- [Final-source Windows CI 40061321979](https://github.com/Mady356/threadflo/actions/runs/40061321979) passed at source 137b973, completed `2026-10-24T04:33:00Z`.
- Migration 074 was applied by the owner in production. The financial outbox and supplier payment table in the test business were empty afterward; historical records were not backfilled.

## Live acceptance

Target business: `afbefa10-e745-431b-9f24-21090a864803`; connection `a3fc5244-782d-4cad-a414-77e8113533e5`; company GUID `b8bf8f00-fd50-47ae-b192-cba84bdc9f35`. Original sale visit `73a26ce4-16a7-4b94-b936-7548e2fa3d13` and purchase `f3e40d7a-2825-404c-9af1-c410f88575cd` were reused. Both original vouchers remain unchanged at ₹210, with their original quantities and taxable/GST details.

All financial test dates are 1 October 2026 for the VM's Educational Mode. Fixed event identities were saved before writes. A uniquely identified fixture Receipt was inserted into Tally to exercise actual Tally → Bridge → canonical Sales import; this was not a manual Tally GUI entry. The remaining operations used the canonical server commands/RPCs and the actual authenticated Bridge poll worker. No physical print or money transfer was performed.

| Check | Saved outcome |
| --- | --- |
| Tally → Threadflo receipt | ₹50 Cash, imported once as ERP verified, no outbound echo |
| Threadflo → Tally receipt | ₹160 Cash, one canonical payment and one Tally Receipt; round trip acknowledged existing money |
| Sales return | One item; ₹200 taxable + ₹5 CGST + ₹5 SGST = ₹210 Credit Note |
| Customer refund | ₹210 Payment; created only after its Credit Note completed |
| Purchase return | One item; ₹100 taxable + ₹2.50 CGST + ₹2.50 SGST = ₹105 Debit Note |
| Supplier payment | ₹50 Payment against the original purchase bill |
| Replay | Exact customer payment, sales return, supplier payment and purchase return identities reused; no second payment, stock movement or voucher |
| Final balances | Sales returned ₹210, paid ₹0; supplier credit ₹105, payment ₹50, remaining payable ₹55 |
| Final stock | One item in both Threadflo and Tally |
| Duplicate proof | Six unique new vouchers plus the original two; eight completed financial writes, one attempt each, one exact remote-identity match per voucher |

The Credit Note completed at `2026-10-24T04:17:08.140Z`; its refund Payment was created at `04:17:10.410Z` and completed at `04:17:11.471Z`.

The owner installed 0.4.0 on the VM. At `2026-10-24T04:20:11.593Z`, its heartbeat reported 0.4.0 with four seconds uptime, the same paired device and exact company GUID. A VM screenshot also showed v0.4.0 and Bridge connected. Fresh read-only checks completed through that restarted engine; verification at `04:23:47.085Z` confirmed the original invoices, all six new vouchers, quantities, GST, Agst Ref bill allocations, stock and canonical balances. No financial write was resent after upgrade. A final read-only verification at `2026-10-24T04:36:51.852Z` again confirmed six unique new vouchers, eight total financial writes, three canonical receipts, stock one and supplier balance ₹55.

The owner confirmed the actual purchase UI shows payments ₹50, returns ₹105, remaining balance ₹55 and both entries Sent to Tally. The initial “Record not found” report cleared when the exact saved link was reopened and refreshed in the correct branch; the complete server snapshot and actual client record mapping also resolved that purchase. No record was recreated or reposted.

The server read models show the imported receipt as Verified from Tally, the outgoing receipt/refund/return as completed, and supplier payment/return completed with ₹55 remaining. These reads do not queue work or change money/stock. Final deployed server candidate: `dpl_6JDkLjqdWXdRG6dvZQH9QoMze4Jt` on app.threadflo.in.

## Defects found and corrected during acceptance

Detailed voucher reading originally compared regex tag counts with the validated XML tree. Reading nested details directly from the validated tree resolved the live failure. Tally emits both a complete ledger list and a shorter alias list; the complete list must be used once. Cash entries also contain empty bill-allocation blocks, which must not be mistaken for an actual named bill allocation. Recovery can complete a missing payment ledger only on pending, unreviewed evidence when every other fact is unchanged, with a compare-and-set guard. Its required check timestamp is reset to the existing epoch value. The guarded recovery was verified against the real database using a fresh Tally read, after which the normal worker applied the receipt once.

Initial read-only failures and failed CI runs remain in their audit histories. The return test harness also used an unsupported condition once; PostgreSQL rejected it with no committed event, return or stock movement. The corrected UI-supported condition was then accepted and replayed safely.

## Operational behavior and limits

Financial writes use a fresh exact-identity absence check and a persisted single-attempt job. Uncertain writes require identity reconciliation. Imported receipts match only an approved customer, original bill and explicitly mapped payment ledger. Changed or cancelled receipt evidence requires review and does not silently reverse recorded money. Refund payments wait for their Credit Notes. Returns allocate the issued line and GST; unsupported invoice adjustments or ambiguous purchase lines stop for review. Workspace sales cannot be returned through the older stock-only return endpoint.

Signing remains unavailable. The installer is an unsigned development candidate; Windows Server VM evidence does not establish Windows 10/11 or physical-printer acceptance. No public installer release or signed update was published.

Tally format references: [sample XML](https://help.tallysolutions.com/sample-xml/) and [sales returns](https://help.tallysolutions.com/sales-return-tally/).
