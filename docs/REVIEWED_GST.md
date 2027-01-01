# Reviewed GST and invoice rollout

Regulatory review date: 7 November 2026. Scope: the connected domestic goods checkout, Purchase tax comparison, and the existing accounting and sharing flows.

## Implementation and data

- [087_reviewed_gst.sql](../supabase/migrations/087_reviewed_gst.sql) adds service-only, append-only `item_tax_profiles` revisions. A revision has a business group, existing catalogue identity, effective date, reviewer, decision, tariff heading, physical classification, legal reference and evidence. An existing linked Item Master is the identity when present. A modern catalogue product acts as its own Item Master identity when it has no separate master link. The latest revision effective on the transaction date governs. An unapproved revision intentionally suspends issuance from its effective date. Updating the display title does not change the identity. A separate production output starts unreviewed.
- [Classification](../lib/tax/classification.ts), [calculation](../lib/tax/gst.ts), [sale mapping](../lib/tax/sales.ts) and [compliance](../lib/tax/compliance.ts) hold the domain logic. Approved fixed rates require a source reference and evidence. An approved apparel profile selects the dated schedule, then the invoice value selects its rate. The calculation uses integer paise and deterministic cumulative allocation of eligible, invoice-disclosed discounts and incidental charges across post-line-discount consideration. The quote basis applies to both those adjustments and the entered item prices. Whole-rupee rounding is recorded separately. Mixed baskets retain their item-level components and HSN/rate summaries.
- [Sales verification](../lib/server/sales-tax.ts) reloads the seller, buyer and exact date-effective profiles and uses the authorised stock unit. The staff supply declaration, registered recipient and delivery address inform place of supply. Domestic checkout supports counter collection and a single delivery destination. For B2C goods from 1 October 2023, use the delivery address on the invoice, otherwise the recorded recipient address if available, then the supplier location. Mixed supply destinations, bill-to/ship-to or SEZ structures require review. A prior Purchase/Sales rate cannot determine a new rate. A manager can refresh a saved draft's profiles from GST details.
- Sales confirmation saves the full `gst-in-v1` snapshot on `sales_visits.document.document.taxSnapshot`, including seller/recipient registration, rule date, per-line paise, breakdown, total and round-off. The existing transaction posts stock, sale, accounting and automatic Bridge capture together. The new series is `TF/YYZZ/NNNNNNN`, sequential per seller GSTIN and April–March financial year. Failed transactions roll back sequence allocations. The database prevents replacement of the confirmed document, tax total or sale link and serialises confirmation against profile review. Historical visits keep their existing documents and numbers.
- The existing PDF and page-image renderers print the issued seller and buyer facts, place of supply, HSN, taxable amounts, tax components, round-off and payable from the confirmed record. Payment and return history remains in the Sales record. `sales_return_resolutions.tax_snapshot` allocates the original issued taxable and tax amounts cumulatively, with rounding and original invoice/line references. Automatic Credit Note export consumes that record. General amount-only adjustments and statutory debit-note issuance still need separate implementation/review.
- [Purchase comparison](../app/api/purchase-invoices/tax-review/route.ts) compares matched supplier lines to reviewed profiles. It is advisory. Corrections are separate Item Master revisions with reviewer reason/evidence. Supplier documents, OCR fields, financial quantities and physical receipts keep their original workflow. Unclear supplier place of supply or adjustments around a threshold require a source check. Existing Purchase reconciliation and posted-purchase Tally export continue to use supplier-recorded amounts and existing accounting review guards.
- [Bridge Sales mapping](../lib/bridge/sale-voucher.ts) uses the saved taxable lines, HSN, GST rates, registration context and exact total through the existing outbox and Tally transport. Credit Notes use original invoice evidence. The company fence, identity approvals and uncertain-write reconciliation remain the gate for financial writes. UTGST export needs an approved ledger mapping and currently stops for review. Validate the new Tally XML fields in the target TallyPrime release against the invoice and GST Analysis read-back before live enablement. [TallyPrime XML schema](https://help.tallysolutions.com/developer-reference/release-3-tdl-enhancements-tally-prime/what-are-the-changes-in-xml-tags/)

## Rate and compliance sources

| Rule | Application |
| --- | --- |
| [Notification 09/2025–Central Tax (Rate), G.S.R. 641(E)](https://taxinformation.cbic.gov.in/view-pdf/1010436/ENG/Notifications) and [consolidated notification text](https://d348t3gez84jj8.cloudfront.net/download/gstlaw/NOTIFICATION%20NO.%209_2025-CENTRAL%20TAX%20%28RATE%291793189958.pdf) | From 22 September 2025, qualifying Chapter 61 and 62 apparel and accessories use 5% up to and including ₹2,500 taxable per piece and 18% above. Central Schedule I entries 388–389 and Schedule II entries 197–198, with corresponding integrated and local tax provisions. |
| [18 September 2025 corrigendum, G.S.R. 676(E)](https://avantiscdnprodstorage.blob.core.windows.net/legalupdatedocs/46745/MoF-issued-a-corrigenda-regarding-an-older-notification-related-to-GST-Rates-September192025.pdf), [19/2025](https://egazette.gov.in/WriteReadData/2025/268978.pdf), [01/2026](https://taxinformation.cbic.gov.in/view-pdf/1010641/ENG/Notifications), [02/2026, G.S.R. 921(E)](https://egazette.servantsofknowledge.in/details/in.gazette.central.e.2026-10-27.277454/pdf/) | The corrections and amendments reviewed through 7 November 2026 leave the encoded apparel entries in place. The 6 May 2026 corrigendum is reflected in the consolidated text. |
| [CBIC garment FAQ](https://cbic-gst.gov.in/hindi/sectoral-faq.html), [CGST Act §15](https://cbic-gst.gov.in/hindi/CGST-bill-e.html), [CGST Rule 35](https://gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/Valution_in_GST_new.pdf) | Before 22 September 2025, ordinary qualifying apparel used 5% through ₹1,000 per piece and 12% above. The threshold uses transaction value. At the current threshold, an inclusive ₹2,625 is exactly ₹2,500 taxable at 5%. Inclusive prices above ₹2,625 through ₹2,950 have no self-consistent rate for an unadjusted single piece. Checkout requests a revised quote or reviewed exclusive price. |
| [IGST Act §§7–10](https://cbic-gst.gov.in/hindi/IGST-bill-e.html) and [Circular 209/3/2024](https://gstcouncil.gov.in/sites/default/files/2024-09/circular-no-209-03-2024.pdf) | Determine intra/interstate treatment from seller registration and applicable place of supply, with delivery-address treatment for the covered B2C cases. |
| [Rule 46](https://taxinformation.cbic.gov.in/content-page/explore-rules/1000136/1000001) and [Notification 78/2020](https://gstcouncil.gov.in/node/4253) | Use legal invoice particulars and assess required HSN length from preceding-year AATO. Unknown AATO requires at least six digits in this rollout. The system does not guess a longer tariff code. |
| [Notification 10/2023](https://gstcouncil.gov.in/sites/default/files/2024-05/10ct_eng.pdf) and [IRP 30-day advisory](https://einvoice6.gst.gov.in/content/revised-time-limit-for-e-invoice-reporting-for-businesses-with-aato-of-%E2%82%B910-crores-above/) | For covered supplies, the current mandate is PAN-wide turnover exceeding ₹5 crore in any preceding FY from 2017–18, subject to registered-person and exemption rules. From 1 April 2025 the IRP reporting restriction applies at AATO ₹10 crore or above. Keep these two tests separate. |
| [CBIC Rule 138 implementation guidance](https://taxinformation.cbic.gov.in/view-pdf/1000402/ENG/Instructions) | Ordinary interstate movement over ₹50,000 consignment value is flagged. State rules, mandatory exceptions and exempt movements require the applicable checks. E-way and IRP are separate processes. |

## GST for many items at once (26 December 2026, off by default)

Before this, each item needed its own form before it could go on a GST bill, and yearly turnover could not be recorded anywhere, so a bill to a buyer with a GSTIN always stayed a draft. With `NEXT_PUBLIC_THREADFLO_GST_SETUP=1` and [20261226110000_gst_for_many_items.sql](../supabase/migrations/20261226110000_gst_for_many_items.sql) applied:

- **More > Items > GST on your items** lists the branch's items by category and HSN. The HSN comes from the item itself (the shop's own list, or what staff typed when [adding it by barcode](ITEM_BARCODES.md)), else from what the shop already confirmed for the same design, else from the supplier's bill. It never comes from an item's name. A code written shorter by some suppliers (5007 and 50072010) joins the longer one, unless it could mean two.
- An owner, admin or manager confirms a group once: the code, what the articles are, the rate where the heading has one rate, and where the answer is from (the CA, the shop's own bills, or the rate list). Suppliers' rates are shown as a hint and never filled in. Items can be left out, or only some chosen.
- Every design, colour and size gets its own `item_tax_profiles` record, the same as from the one-item form: dated, append only, with who confirmed it and on what basis. One step writes up to 500, under the same lock as a sale being confirmed. Sending a step again adds nothing. An item that changed meanwhile is read afresh.
- New items like a confirmed group start with that group's answer and need one tap. The record then says it follows the earlier one (`approved rule suggestion`). The server checks that such an answer exists and is the same.
- **Business details** asks one question of a regular registration: "Has yearly turnover ever been above ₹5 crore?", naming the years it covers. The answer is stored as one fact (`gst_registration_review.turnover`), never as yearly figures. "No" means no e-invoice and 4-digit codes until the next financial year is over; then it is asked again. "Yes" keeps bills to buyers with a GSTIN as drafts, because threadflo cannot make e-invoices. Figures already recorded in `turnoverByYear` decide first.

One change is **not** behind the switch and applies as soon as this is released: the per-piece rule now also covers headings 63 and 64, on the one-item form too. A single rate for a group of shoes would be wrong whenever some pairs cost more than ₹2,500, so a fixed rate is refused there, as it already was for 61 and 62. An item already confirmed with a fixed rate under 63 or 64 has to be confirmed again. On 26 December 2026 no live shop had one.

| For the CA to confirm | Source used |
| --- | --- |
| 63 (made-up articles, except 6305 32, 6305 33, 6309 and 6310) and 64 (shoes, by the pair, except parts under 6406): 5% up to ₹2,500 before GST, 18% above, from 22 September 2025 | [Notification 9/2025, integrated tax text](https://courier.cbic.gov.in/advisory/2025/NOTIFICATION%20NO.%209_2025-INTEGRATED%20TAX%20(RATE)%20-1759486719.pdf), Schedule I entries 390 and 392, Schedule II entries 199 and 202 to 207. Read 26 December 2026. |
| One answer about ₹5 crore settles both the e-invoice and the 4 or 6 digit HSN | Notifications 10/2023 and 78/2020. The ₹5 crore limit is unchanged by [Notification 4/2026](https://taxguru.in/goods-and-service-tax/gst-invoicing-impact-notification-no-04-2026-central-tax-dated-26-10-2026.html), which adds two kinds of purchase from 1 January 2027 for businesses above it. |
| A price with GST from ₹2,625.01 to ₹2,950 fits neither rate. The screen warns before the item reaches the counter | The arithmetic of the rule itself |

Not covered: items with no GST and other treatments than standard, which still use the one-item form; exports; and composition and unregistered shops, which cannot issue a bill here.

Checked with `npm run test:item-gst`.

## Accounts and release gates

1. Apply migration 087 on an isolated staging clone after migrations through 086. Use a clean clone to check triggers, grants, rollback on validation failure and the new series. Roll out the database and server together because the confirmation trigger requires the reviewed snapshot for new confirmations. Reserve the `TF` series for each registration before live use. Historical invoices need no reissue or rewrite.
2. Confirm the seller’s regular registration, GSTIN and legal address. Populate `company_entities.gst_registration_review` with the matching `gstin`, `kind`, `reviewedOn`, PAN-wide `turnoverByYear` in crore keyed by financial-year starting year, verified `reportingAatoCrore`, and an exemption reference only where documented. Review the applicable signing or digital-issuance procedure for printed and shared PDFs.
3. Accounts approves product profiles and evidence before using the reviewed checkout. Cases needing specific review include partially stitched apparel, unstitched fabric bundles, mixed garment/accessory sets, embroidered sarees, separately sold dupattas, composite or separately supplied paid alterations, exports, SEZ, cess, reverse charge, bills of supply and time-of-supply transitions. Standard checkout blocks unsupported tax document types. The engine distinguishes nil, exempt, zero-rated and reverse-charge obligations for reviewed use.
4. IRP-required sales and unknown applicability are retained as drafts for Accounts. There is no live IRP adapter or verified IRN import in this branch. The integration contract is a frozen payload and reserved invoice identity, verified signed invoice/QR and acknowledgement, idempotent submission and read-back, plus rejected/cancelled correction handling before issuance. A text reference or locally created QR cannot release an IRP hold. The manual interim path is to use the business’s authorised portal procedure outside Threadflo and reconcile with Accounts without posting the draft a second time.
5. A manager can record a portal-generated e-way reference, date and evidence on an issued delivery invoice. The status identifies a staff-recorded reference. Validate portal evidence, consignment details and state/exception rules before dispatch. There is no portal submission in this branch.
6. Test automatic Purchase/Sales and Credit Note imports in a separate Tally company through the existing Windows Electron/Rust Bridge. Verify GST/HSN Analysis, ledgers, allocations, receipt/return amounts, pinned company and reconciliation after a dropped response. Test on supported native share devices and browsers using fictional photos.

## Questionnaire alignment proposed for the shared document

- Main decision tab, after the compliance requirement: preserve supplier OCR and source pages, compare matched lines to the reviewed profile, keep a classification correction separate from receipt posting, and hold IRP-required issuance until verified registration. Keep e-way references separate.
- Sales build contract, after D29: add the approved, effective-dated classification, ₹2,500 taxable per-piece rule from 22 September 2025, deterministic per-line adjustments in paise, inclusive-price review band and frozen invoice/return calculation.
- More, Masters & Business Rules, after I05: record the physical classification, supporting evidence, source and reviewer on the existing identity. Review transformed outputs independently.
- Sharing & Tally, after SH04: add Share selected, canonical code by default, permitted prices and one-time quotes, individual labelled copies and downloads, with original media and business data preserved.

## Isolated checks

- `node --import tsx scripts/reviewed-gst-tests.ts` covers the calculator, migration and transaction in PostgreSQL WASM, snapshot/credit and Bridge mapping, long invoice PDF/raster, and photo label policy.
- `THREADFLO_SALES_TEST_DATABASE_URL=postgresql://127.0.0.1:55442/threadflo_sales_20261001 node --import tsx scripts/reviewed-gst-connected-tests.ts` uses a new disposable Postgres schema for the real Sales services.
- `scripts/reviewed-gst-browser-tests.cjs` runs the actual UI with intercepted fictional APIs. Start a loopback dev server with `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase` and blank Supabase credentials, then set `GST_TEST_URL`, `GST_TEST_OUTPUT` and `CHROMIUM_PATH` for the test.
- `scripts/product-share-access-tests.ts` exercises real manifest and private photo endpoints with the existing passport fixture and a new `threadflo_passport_test_reviewed_gst` database. Set `THREADFLO_PASSPORT_TEST_DATABASE_URL` for the fixture/server/script and use the documented local passport token.

## Changed files

- `app/api/products/[id]/tax-profile/route.ts`
- `app/api/purchase-invoices/tax-review/route.ts`
- `app/api/sales/catalogue/route.ts`
- `app/api/sales/visits/[id]/eway/route.ts`
- `app/api/sales/visits/[id]/invoice/pages/route.ts`
- `app/api/sales/visits/[id]/invoice/route.ts`
- `app/api/share/products/route.ts`
- `app/inventory/items/[id]/page.tsx`
- `components/master/InventoryWorkspace.tsx`
- `components/master/ItemTaxProfile.tsx`
- `components/os/BulkActionBar.tsx`
- `components/passport/PassportOverview.tsx`
- `components/passport/item-master.css`
- `components/share/InventoryShareSelection.tsx`
- `components/share/ProductShareSheet.tsx`
- `components/share/ShareSheet.tsx`
- `components/share/share.css`
- `components/threadflo/ColourInventory.tsx`
- `components/threadflo/ItemMasterV2.tsx`
- `components/threadflo/colour-inventory.css`
- `components/threadflo/purchase-entry/PurchaseEntry.tsx`
- `components/threadflo/retail/PurchaseReview.tsx`
- `components/threadflo/sales/SalesReturns.tsx`
- `components/threadflo/sales/SalesTransportEvidence.tsx`
- `components/threadflo/sales/SalesWorkspace.tsx`
- `components/threadflo/sales/useSalesCatalogue.ts`
- `docs/PURCHASE_INVENTORY_SUPABASE_HANDOFF.md`
- `docs/PURCHASE_INVOICE_IMPLEMENTATION.md`
- `docs/REVIEWED_GST.md`
- `docs/SALES_CONNECTED_VISIT.md`
- `docs/sharing/README.md`
- `lib/bridge/erp/connector.ts`
- `lib/bridge/erp/tally.ts`
- `lib/bridge/financial-automation.ts`
- `lib/bridge/financial-vouchers.ts`
- `lib/bridge/sale-voucher.ts`
- `lib/server/item-tax-profiles.ts`
- `lib/server/operational/mutations.ts`
- `lib/server/sales-catalogue.ts`
- `lib/server/sales-database.ts`
- `lib/server/sales-tax.ts`
- `lib/server/sales-workspace.ts`
- `lib/server/share/access.ts`
- `lib/server/share/sales-invoice.ts`
- `lib/share/adapters/product.ts`
- `lib/share/policy.ts`
- `lib/share/product-photos.ts`
- `lib/share/types.ts`
- `lib/tax/classification.ts`
- `lib/tax/compliance.ts`
- `lib/tax/gst.ts`
- `lib/tax/purchase.ts`
- `lib/tax/sales.ts`
- `lib/tax/states.ts`
- `lib/threadflo/data.ts`
- `lib/threadflo/voucher-config.ts`
- `scripts/product-share-access-tests.ts`
- `scripts/reviewed-gst-browser-tests.cjs`
- `scripts/reviewed-gst-connected-tests.ts`
- `scripts/reviewed-gst-tests.ts`
- `scripts/sales-catalogue-tests.ts`
- `scripts/sales-connected-tests.ts`
- `supabase/migrations/087_reviewed_gst.sql`
