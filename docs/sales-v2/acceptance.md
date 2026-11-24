# Sales V2 acceptance ledger

**Not release-ready.** Checked rows below describe only the named tests, not full native screen parity or staging approval. All records are fictional, isolated local fixtures. Current merchant-screen count: 386; reviewer utilities: 10; 396 total. Thirty-seven named merchant states have representative implementation evidence but remain `implemented-deviates`; the other349 remain unverified.

## Demonstrated operational cases

- [x] 093's one-SO/one-PRD limit replaced/backfilled without rewriting original plans; 6+4 and Neha 2 + Priya 3 allocations, stale/replay/overplanning race. `sales-v2-planning-tests.ts` (native + PGlite).
- [x] Saving SO is demand only, required identified customer, original customer snapshot/revisions, no stock/PRD/invoice/implicit reservation. Existing `sales-order-tests.ts`, new fulfilment SQL and real HTTP tests.
- [x] Original reference assets/size, versioned specs, explicit affected-plan acknowledgement, immutable original PRD, durable pending Production review, no deletion of saved originals. `sales-v2-reference-tests.ts`; `sales-v2-order-browser-tests.cjs`.
- [x] Native Make/Source/Later custom request controls, draft-only editing, original same-op recovery. Order browser tests. Current native-action entry limitation is below.
- [x] Actual Purchase receipt/line/physical item required for REF-LH12 → EX-LH48 matching; no Production duplication or implicit hold. `sales-v2-fulfilment-tests.ts`. Purchase inward is real SQL; receipt bridge fixture is explicit, not full Purchase UI E2E.
- [x] Received-item search includes older articles beyond the initial 100. A genuine 205-piece Purchase fixture pages 100/100/5; bound barcode search, eligibility/scope, HTTP cursor validation and browser page-failure retry/no-results have concrete tests (`sales-v2-candidate-paging-tests.ts`, API and aftercare browser suites). No inventory-sized client snapshot or search stock write.
- [x] Together 3/5 blocked, explicit exact holds, partial invoice 3 then 2; source line allocations, unrelated extra merchandise, separate handover, variant/revision/location guards. Native fulfilment tests; component browser flows.
- [x] Actual 3,000 advance applied 2,000+1,000, counted as cash once, remaining liability visible. Native fulfilment tests. Dedicated unapplied refund/transfer remains open.
- [x] Exact barcode conflict between two actors, no duplicate stock sale/SO consumption; original operation retry. Native fulfilment tests.
- [x] Anonymous retail 1,050 UPI invoice through actual browser/API/native PG; dropped committed response → original SI recovery → exact replay; one SI, one UPI receipt and one stock exhaustion. `sales-v2-live-browser-tests.cjs`. This is a real browser write, not an HTTP mock.
- [x] Split actual collections; immutable SI; Meera 32,000 − ADJ100 − 12,000 − Cash8,000 − Bank11,900 = 0; cash31,900. `sales-v2-finance-tests.ts`.
- [x] Issued retail/wholesale and payment-history source projections, actual split event grouping, advance/credit distinct from received cash, original saved gross vs settled bill-discount basis, missing original amount remains unknown, Share/details/history/payment draft no writes. `sales-v2-invoice-display-tests.ts`, `sales-v2-invoice-browser-tests.cjs`. Named native layouts are compared, **not** full Collections parity.
- [x] Paid 2,100 correction → ADJ100, exclusive refund due/store credit/actual verified payout; no stock effect. Native finance tests. Successive corrections use invoice revision order, including equal timestamps/reverse UUIDs.
- [x] Original sold item return, default +Add quantity1, saleable once; unsaleable held and owner-only release. Existing refund/package SQL and updated stronger V2 browser assertions.
- [x] Refund later is a payable, not paid cash; real payout requires method/reference/sent; atomic rollback and idempotent recovery. Finance/refund SQL + browser tests.
- [x] Atomic exchange: 1,050 original credit + 900 real UPI → 1,950 replacement, original invoice unchanged; stock conflict rolls original return back; held original stays held. Native finance tests. Complete replacement UI parity remains open.
- [x] Optional same-customer SC1,050 + UPI900 settles1,950; draft leaves credit intact; two-actor double-redemption conflict. Native finance tests. Final native credit UI comparisons remain open.
- [x] Customer garment intake → explicit worker custody → physical return → reviewed service SAC SI1,200/UPI → separate handover; zero merchant stock/barcode/automatic Production. `sales-v2-custody-tests.ts`, HTTP tests and aftercare browser transitions. Native intake primary hit-tested above navigation and submitted once.
- [x] Default-deny RLS, browser RPC execution denied, private legacy bypass revoked even from service client, immutable source evidence, cross-scope/unauthenticated/role checks, public Sales DTO excludes vendor/worker costs. `sales-v2-security-tests.ts`, finance/fulfilment/native/API tests; original `test:ops-security`.
- [x] No invoice, tax profile, historical SO, receipt or lineage invented for Tally imports. Existing imported source data/paths are unchanged; no inferred Sales backfill added.

## Still incomplete — not reported as implemented

- [x] Native I01–I03 invoice index and I05 details implemented on operational routes. Manrope loaded-font/heading/spacing/native asset assertions; real PostgreSQL confirms invoice-only server filtering before paging, source history retained separately, scope/default-deny and no read-side writes. Latest owner instruction removes the proposed Other actions entry entirely. This is representative evidence, not full-system approval.
- [x] Native I07–I09/I11–I13 Collections and I15–I17 linked receipt screens on the operational route, with explicit review, split/reference draft recovery, lost-commit reload recovery, immutable RC snapshots and protected PDF. `sales-v2-collection-browser-tests.cjs` is mocked HTTP; `sales-v2-collection-live-browser-tests.cjs` exercises real browser/API/native PG. Original invoice/stock unaffected by collection. These nine states remain `implemented-deviates`, not certified parity.
- [ ] Full396-state native visual/interaction verification; issued-invoice action entry, exchange/replacement, correction/history exceptions, larger Collections/split/error/role states, actual device share and paired Bridge printing. Thirty-seven merchant representatives /349 unverified; no blanket completion.
- [ ] Owner-approved entry to Order actions. The approved destination exists, but the earlier explicit refusal to add a header overflow is honored.
- [ ] Production-impact resolution UI/commands and actual issued-JI reconciliation; current revision is flagged and original issued snapshots remain unchanged.
- [ ] Two-SO batch through actual Job Issue/Job Receive UI and both resulting customer invoices. Allocation SQL and separate Production receipt suites are not equivalent evidence.
- [x] Price correction/return retained-unit basis implemented and tested in both directions: successive corrections, later physical returns at corrected values, full zero-value physical returns, tax/paise/classification preservation, race/replay and original SI unchanged. Actual browser/API/native PostgreSQL verifies correction review/eligibility, dropped committed response/reload recovery and two fully credited units returned with no new payment/payable or result-screen crash. This does not certify all34 correction frames or mixed partially paid return allocation.
- [ ] Dedicated unapplied-advance refund/transfer; partial-lot reservation splitting; per-event configurable numbering beyond current entity/FY sequence. Received-item paging/search is implemented/tested; production-scale load verification is not.
- [ ] Custody photo hosted-storage integration, printable worker-custody slip/reference, partial garment returns and all service review/issued-document states. Representative native review/issued screens have separate 390/320px interaction evidence, not full-family approval.
- [ ] Full role-by-route browser matrix, restored real-schema migration/backfill rehearsal, staging history/schema reconciliation, performance/load verification and final owner visual approval.
- [ ] App-wide `implementation:acceptance`: pre-existing ledger still 606 unverified / 22 missing / 2 partial out of 630 app states. No status laundering.
- [x] App-wide lint errors fixed without suppressing checks: React18 createRoot, preserved CommonJS module loading, notification-current default props in `design_handoff_purchase_invoice/support.js`. `npm run lint` exits0 with0 errors /134 remaining warnings. Separate network-isolated browser runtime regression passes.
- [ ] Existing implementation browser test stops at its pre-existing Purchase-heading expectation before Sales; broad parity acceptance remains open.

## Owner review paths

1. Sales → Sell → + → Cart → quantity/remove → checkout → exact piece → actual payment → review/issue. Anonymous retail is supported; no add-to-cart modal.
2. Cart → Create Sales Order → identified customer → custom Make/Source/Later → save demand. Open saved order → one next primary action.
3. Production → select open source lines → partial 6 then4 or batch2+3. Review immutable allocations; do not equate plan with Issue/Receive.
4. Saved order → fulfilment → explicit together/partial/hold; sourced item → actual received Purchase article; advance ledger/application; invoice and separate handover.
5. More → Sales invoices → issued invoice / Collections / customer account. Reconcile actual receipts separately from ADJ and prior advances.
6. Issued merchandise invoice → Return goods → one original piece/condition → refund later, actual refund, credit or atomic exchange. Service garments do not enter merchandise return.
7. More → Alteration services → New → customer-owned garment → worker → received → reviewed service invoice → handover. Corrupt/uncertain writes must retain and reconcile the original operation.

Local test mode is not a production deployment or a substitute for staging approval. Never apply all historical migrations merely because staging's migration history is empty.

Continuation evidence:62 Sell/checkout states have fresh operational-route captures and browser regressions; native O05 private evidence and O07/O08/O10–12/O23 details have additional source-safe state tests. O25/O26/O27/O28/O30/O31 now execute actual planning selection/partial quantities/review/creation/draft recovery controls. Their frontend fixtures, native allocation tests and cross-module real HTTP tests remain distinct. Direct O09 assignment/date layout, identical-spec aggregate batch presentation, other Order states and all still-open acceptance rows remain unfinished. The registry's37 curated representative mappings are not an up-to-date count of executed assertions or a full-state certification.
