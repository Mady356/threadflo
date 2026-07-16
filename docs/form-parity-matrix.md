# Satvaseekr Form Parity Matrix

Source of truth: the supplied SuccessERP reference screenshots. This document
records the exact reference fields, their order/grouping, and how each maps to
the Satvaseekr data model, so rebuilt forms preserve information architecture
without inventing or silently dropping fields.

> **Reference availability (2026-07-15):** Only the **Purchase Entry** reference
> screenshot (`1.3a erp purchase entry`) plus a supplier **packing slip** photo
> (M.B. Sarees) are currently available in the workspace. The remaining forms
> (Item Master, Purchase Return, Job Issue, Job Receive, Godown
> Transfer, Sales Invoice, Sales Return, Tax Review) will be audited here once
> their reference screenshots are supplied. Nothing below is guessed from an
> absent screenshot.

---

## Purchase Entry — `1.3a erp purchase entry`

Reference: SuccessERP `Entry ▸ Purchase`. Window title **"Purchase"**.

### A. Voucher / Party header

| # | Reference label | Group (reference geometry) | Satvaseekr field | Data-model mapping | Notes |
|---|---|---|---|---|---|
| 1 | Series | Left | `series` | (UI/voucher metadata) | e.g. `ELGIN`. Voucher numbering series. |
| 2 | Vchr No | Left | `voucherPrefix` / `voucherNo` / `voucherYear` | `PurchaseEntry.invoice_number` context | Reference shows 3 parts: `PUR` / `000708` / `26-27` and a combined `PUR/000708/26-27`. Internal voucher, **distinct** from Party Bill No. |
| 3 | Party Bill No | Left | `partyBillNo` | `CreatePurchaseEntryInput.invoice_number` | Supplier's own bill/invoice number. **Distinct** from Vchr No. |
| 4 | Party | Left | `supplierId` | `CreatePurchaseEntryInput.supplier_id` | Supplier/manufacturer party. |
| 5 | Date | Middle | `invoiceDate` | `CreatePurchaseEntryInput.invoice_date` | Voucher/document date. |
| 6 | Accounting Dt | Middle | `accountingDate` | `PurchaseEntry` accounting date (accounting-sync field) | Posting date for books. |
| 7 | Alternative Dt | Middle | `alternativeDate` | voucher metadata | Secondary/reference date. |
| 8 | Godown | Right | `godownId` | line `location_id` default | e.g. `ELGIN`. Default receiving godown for lines. |
| 9 | Inventory A/C | Right | `inventoryAccount` | accounting ledger mapping | e.g. `PURCHASE A/C`. Ledger account. |
| 10 | Agent | Right | `agent` | voucher metadata | Broker/agent. |
| 11 | HSN (context box) | Right | `headerHsn` | line `hsn_code` fallback | Reference shows an HSN context box top-right; per-line HSN also captured. |

Additional accounting-ready header fields captured (not visible as labels in the
low-detail reference, required by the model and the packing slip): **Supplier
GSTIN**, **Buyer GSTIN**, **Receiving entity**. Placed in *Other Details* tab, not
the primary header, so they do not dominate.

### B. Barcode entry

| Reference | Satvaseekr | Notes |
|---|---|---|
| `Barcode [F4]` + entry + scan button | `BarcodeEntryBar` above the grid | Scans/looks up a product and pushes it into the line grid. Manual code entry + item lookup fallback retained. |

### C. Editable purchase-line table

Reference columns (left→right) and mapping to `PurchaseEntryLineInput`:

| # | Reference column | Satvaseekr column | `PurchaseEntryLineInput` | Notes |
|---|---|---|---|---|
| 1 | (row no.) | `#` | — | Row index. |
| 2 | `...` (lookup) | lookup button | — | Opens Master item picker. |
| 3 | App No | `appNo` | (line metadata) | Application/approval number column in reference. |
| 4 | Barcode | `barcode` | `internal_code` | Barcode / business item code. |
| 5 | Item | `description` | `raw_description` + `product_id` | Master item selection; text preserved. |
| 6 | Note | `note` | `supplier_item_description` | Per-line note. |
| 7 | Qty | `quantity` | `quantity` | |
| 8 | Unit | `unit` | `unit` | pcs / mtr etc. |
| 9 | Rate | `rate` | `rate` | |
| 10 | Disc(%) | `discount` | (applied to taxable) | Discount percent. |

Derived / model-required columns appended after the reference set (not
replacements): **HSN** (`hsn_code`), **GST %** (`gst_rate`), **Godown**
(`location_id`), **Amount** (derived `qty×rate` less disc, + tax). Justified by
the data model and the packing slip's per-line HSN/UOM/Rate/Disc/Taxable/CGST/
SGST/IGST.

Grid supports: multiple lines, Add/Remove/Copy row, barcode scan into new row,
Master selection, Enter-to-advance keyboard nav, horizontal scroll, compact
density, calculated amounts.

### D. Totals row

| Reference | Satvaseekr | Calculation |
|---|---|---|
| Total Qty | Total Qty | Σ line qty (all units) |
| PCS | PCS | Σ qty where unit ∈ {pcs, pc, piece} |
| MTR | MTR | Σ qty where unit ∈ {mtr, m, meter, metre} |
| Gross Total | Gross Total | Σ (qty × rate) |

### E. Secondary detail tabs

| Reference tab | Satvaseekr tab | Content |
|---|---|---|
| Billing Terms `[Ctrl+1]` | Billing Terms | Reverse Charge Applicable, Ignore GST Calculation, Manual GST in Billing Terms, Auto Fill + charges/particulars table + Net Amt. |
| Adj Details `[Ctrl+2]` | Adjustment Details | Round-off and adjustment entries. |
| LR Details `[Ctrl+3]` | LR Details | Transport, LR No, LR Date, Waybill, Parcels, Weight. |
| Other Details `[Ctrl+4]` | Other Details | Supplier/Buyer GSTIN, receiving entity, remarks/terms. |
| Attachment `[Ctrl+5]` | Attachment | Invoice / e-way bill attachments. |

### F. Charges / particulars table (inside Billing Terms)

| Reference column | Satvaseekr | Use |
|---|---|---|
| Particulars | `particulars` | freight, packing, handling, discount, tax, round-off |
| Note | `note` | free text |
| % | `percent` | percent of taxable base |
| Amt | `amount` | absolute amount (auto from % when % entered) |

### G. Net amount

Net Amt = Gross taxable (after line discounts) + line tax + charges/adjustments +
round-off. Same calculation source intended for later Zoho/Tally sync.

### H. Transaction actions (footer)

Reference: Add · Save · Cancel · Edit · Delete · Copy · Print · GST ▾ · Sticker ·
Find · Log.

Implemented in this pass (no fake actions): **New**, **Save & New**, **Save**,
**Cancel/Reset**, **Print** (enabled after a successful post, links to
`/print/purchase-entry/[id]`). Not-yet-implemented reference actions (Edit of a
posted voucher, Delete, Copy from existing, GST report, Sticker, Find, Log) are
**omitted** rather than shown as dead controls, per the "no fake actions" rule.

### Parity checklist — Purchase Entry

- [x] Every reference header field mapped (Series, Vchr No, Party Bill No, Party, Date, Accounting Dt, Alternative Dt, Godown, Inventory A/C, Agent, HSN).
- [x] Voucher Number and Party Bill Number are distinct fields.
- [x] Barcode entry sits above the line grid.
- [x] Editable multi-row grid with reference columns in reference order.
- [x] Total Qty / PCS / MTR / Gross Total summaries.
- [x] Billing Terms, Adjustment Details, LR Details, Other Details, Attachment tabs.
- [x] Charges/particulars table with % and amount.
- [x] Net Amount reconciles (lines + tax + charges).
- [x] Sticky footer; only implemented actions exposed.
- [x] Posts through `submitOperationalForm("purchase_entry", …)` → `createPurchaseEntryFromInvoice` (real persistence + analytics).

**Fields added (beyond reference):** HSN, GST %, Godown, Amount (per-line);
Supplier GSTIN, Buyer GSTIN, Receiving entity (Other Details tab). All required
by the data model / packing slip; none replace a reference field.

**Fields renamed:** none (reference labels preserved).

**Fields removed / excluded:** none from the reference.

**Known limitation:** charges/particulars currently affect the displayed Net
Amount and are persisted into the purchase `ocr_payload`/notes metadata; the
canonical accounting total in the store is still line-based. Extending
`CreatePurchaseEntryInput` to persist structured charge lines is the next step
(tracked for the store pass, not part of design verification).

---

## Worker OS operational forms (rebuilt to shared ERP grammar)

All eight Worker OS forms now share one grammar: compact record toolbar →
strict 12-column header grid → barcode/lookup row (where relevant) →
full-width editable line table → right-docked context panel → secondary detail
tabs → totals inside the relevant tab → sticky action footer. Autofill source
badges are removed from the main surface (warnings only). Identity columns are
de-duplicated to a single visible **Product Code**; barcode / supplier item code
live in the context panel or row metadata.

| Form | Reference | Header (visible) | Line table | Context panel | Backend handler |
|---|---|---|---|---|---|
| Purchase Entry | `1.3a` | Opens with an **attach-invoice / fill-manually** gate; both paths land on the same form. Header unchanged from prior pass. Every line must map to an existing Item Master product to post. | Product Code · Supplier Item Code · Qty · Unit · Rate · Disc% · GST% · Amount | Item / Supplier | `createPurchaseEntryFromInvoice` |
| Purchase Return | `1.4` | Series · Original Invoice No · Accounting Date · Godown · Party/Supplier · Inventory A/C | Visual · Product Code · Return Qty · Unit · Rate · Disc% · GST% · Amount | Original Invoice / Item | `createPurchaseReturnEntry` (per line) |
| Job Issue | `2.1b` | Series · Issue No · Issue Date · Jobber · Godown · Inventory A/C · Expected Return | Visual · Product Code · Type · Category · Design/Job · Qty · Unit · Job Rate · Dlv | Jobber / Product | `createJobIssueEntry` (lines) |
| Job Receive | `2.2a` | Series · Receive No · Accounting Date · Linked Job Issue · Jobber · Destination Godown · Job A/C | Issued Item · Issued · Unit · Received · Cut · Rate · Amount · Balance | Job Issue / Jobber | `createJobReceiveEntry` |
| Godown Transfer | `2.3` | Series · Transfer No · Transfer Date · Source Godown · Destination Godown | Visual · Product Code · Qty · Unit · Rate · Amount | Stock / Location | `createGodownTransferEntry` (per line) |
| Sales Invoice | `3` invoice | Series · Invoice No · Accounting Date · Customer · Mobile · Godown · Sales A/C | Visual · Product Code · Qty · Unit · Sale Rate · Disc% · GST% · Amount | Customer / Product | `createSaleEntry` (lines) |
| Sales Return | `3` return | Series · Return No · Accounting Date · Original Sales Invoice · Customer · Destination Godown · Inventory A/C | Visual · Product Code · Sold · Return Qty · Unit · Rate · GST% · Amount | Original Sale / Product | `createSalesReturnEntry` (per line) |

**Fields moved to secondary tabs:** Agent, HSN header, Alternative Date, LR /
Courier, Company Despatch, Attachment (Purchase Return); Opening Entry, No IE,
Cost Rate, Given/Packed/Checked By, Sale Order, Remarks (Job Issue); Allow On
A/C, Plain Material Rcv, Update Rates, Party Chl No, TDS/job charges (Job
Receive); Remarks, Sender, Receiver, Linked Order (Godown Transfer); Agent,
Shipping State, Payment, E-Way Bill, Attachment (Sales Invoice); Reason,
Condition, Refund/Credit (Sales Return).

**Forms deliberately not built as main forms:** Invoice Upload (folded into the
Purchase Entry attach-invoice gate), Barcode Printing, Supplier Item
Mapping, Product Intake, Assign External Worker, QC Check, Correction / Rework,
Finished Good Creation, Stock Adjustment, Alteration Entry, standalone Checkout,
Tax Review / Return / Sync. Their capabilities live inside the eight forms or
Product Passport actions (e.g. external-worker assignment inside Job Issue, QC
result inside Job Receive, checkout inside Sales Invoice).

**Known limitations:**
- Purchase Return / Godown Transfer / Sales Return submit one canonical record
  per returned/transferred line by calling the existing single-line handler in a
  loop (no backend change). Multi-line handlers (`lines[]`) are used natively for
  Purchase Entry / Job Issue / Sales Invoice.
- Job Receive posts one aggregate `job_receive` record (summed received / cut)
  against the linked Job Issue; per-line `line_receives` persistence is a store
  follow-up.
- Workspace tabs preserve state (kept mounted) but do not yet show a per-tab
  unsaved-changes dot or Save/Discard prompt on close.
| Tax Review / Return | — | Not built this pass (excluded by request) |
