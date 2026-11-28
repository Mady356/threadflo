# 03 Datasets, field dictionary and native identity relationships

## Domain coverage (A–J)

| Domain | Tally | Zoho Books |
|---|---|---|
| **A. Business configuration** | company (GSTIN, books-from, state), groups, voucher_types (custom types), cost_centres, units, godowns: **SV**. Currency, batch and valuation settings are partial (`*` FETCH; UC). Custom fields (UDFs) appear only if returned by `*`: UC. | organization (currency, fiscal year, plan), currencies, taxes, locations: **SV/DO**. Enabled features: no flag confirmed (UC). Custom fields on item and contact detail: SV. |
| **B. Item master** | items: GUID, MasterID, name, aliases (`NAME.LIST`), part number, group, category, base/additional units, HSN and GST details, standard price and cost lists, opening/closing quantity, value and rate: **SV**. No native barcode, size/colour variant or images (UA unless UDFs). | items: item_id, sku, hsn_or_sac, rate, purchase_rate, custom fields (e.g. article code), per-location stock; pricebooks: **SV**. Variants, item groups and images: Inventory/UC. |
| **C. Inventory** | Item opening/closing, batches with godown balances (on hand per batch/location), job-worker godowns (karigar custody as a location), damaged-goods godown: **SV**. Reserved, incoming and outstanding orders: UA in fetched collections (UC). Negative stock is visible as negative closing. Unavailable categories are reported as unavailable, never as zero. | Per-location `stock_on_hand`/`available` on items: **SV/DO**. Transfers, adjustments, batches, reserved and committed stock: Zoho Inventory (AB/UC). |
| **D. Purchase and supplier** | Purchase vouchers with inventory, batch (lot), accounting allocations, freight, discount and tax; supplier ledgers with GSTIN; bills per supplier: **SV**. Purchase orders: only if voucher types exist (UC). | purchaseorders, bills (+original attachment), vendorcredits, vendorpayments with bill allocations: **SV/DO**. Lot identity: UA in Books. |
| **E. Sales and customers** | Sales and online-sales vouchers with reference, narration, cost centre, bill allocations; credit notes; receipts with Agst Ref; customer ledgers: **SV**. Salesperson: UDF only (UC). | salesorders, invoices (salesperson, location, reference, notes), creditnotes (invoices_credited), customerpayments (allocations, bank_charges), contacts: **SV/DO**. |
| **F. Production / job work** | Material Out/In vouchers with order number, job-worker godown, issued fabric, received output; job-work charge journals: **SV**. Manufacturing journals and BOMs: only if configured (UC). | UA in Books (no job-work objects). |
| **G. Operating expenses** | Expense ledgers under Direct/Indirect Expenses, with cost-centre allocations where used; salaries only as aggregated ledgers: **SV**. | expenses (account, location, customer, reporting tags), journals: **SV/DO**. |
| **H. Banking and payments** | Bank and clearing ledgers, receipts/payments with bill allocations, gateway fee and settlement journals: **SV**. Bank account numbers and IFSC are masked. Bank reconciliation dates are not fetched (UC). | bankaccounts, banktransactions, customerpayments.bank_charges, journals: **SV/DO**. No banking credentials are read. |
| **I. Documents and reports** | Native voucher print and report exports enter through authorized files. Collections carry ledger and item closing balances. Keep original supplier files distinct from provider printouts. | Original bill attachments and expense receipts, and provider-generated invoice PDFs: **SV/DO**. Exported reports go through the shared file ingestion with explicit provenance. |
| **J. Historical changes** | GUID stable across edits and renames. AlterID versions. ISCANCELLED and ISOPTIONAL. Backdating via DATE versus MasterID order. **Deletion is not observable**: **SV**. | Stable ids, last_modified_time, `void` status: **SV**. Deletions not observable through lists. Audit trail API: UC. |

## Identity

| Object | Native identity | Scope | Notes |
|---|---|---|---|
| Tally company | `GUID` | Bridge ERP connection plus device | Pinned at connect; the device re-probes before every read |
| Tally master or voucher | `GUID` (+ `MASTERID` sequence, `ALTERID` version) | company | MasterID orders entry; AlterID changes on every edit; GUID survives renames |
| Tally bill | `<ledger GUID>:BILL:<hash(name, parent, date)>` | ledger | Same scheme as the existing Bridge shop import; equal bill names under different parties never collide |
| Tally batch | `<item GUID>:BATCH:<hash(name, godown, batch)>` | stock item | Batch identity is name plus godown within one item |
| Zoho organization | `organization_id` | data centre | The connection's external account |
| Zoho record | `<entity>_id` (numeric string, 16+ digits) | organization | Kept as text; never converted to a JS number |
| Zoho line item | `line_item_id` | parent document | Nested in the payload, not a separate record |

**Cross-provider relationships.** No native shared identity exists between Tally, Zoho, Shopify or Razorpay. Candidate links are text references:

Default masking exempts only exact validated identifier declarations. Some secondary references, including Zoho `vendor_id` and `purchaseorder_ids[]`, remain conservatively masked; native payloads are retained and authorized sensitive inspection is audited. This branch does not claim that every relationship ID is unmasked by default.

- `REFERENCE` / `reference_number` such as "SHOPIFY #1001";
- Razorpay `pay_`/`setl_` ids in narration;
- AWBs in expense or sales text.

These are research candidates for the comparison engine (E08), not links.

## Field dictionary

The authoritative dictionary is the profile generated from collected evidence: Explorer → Profiles, or the `field_profiles` table. It covers every observed path with type, population, null/empty/missing counts, formats and identifier candidates. Key fields:

- **Tally voucher:** `DATE`, `VOUCHERTYPENAME`, `VOUCHERNUMBER`, `PARTYLEDGERNAME`, `REFERENCE`, `NARRATION`, `ISCANCELLED`, `ISOPTIONAL`, `ORDERNUMBER`, plus these nested lists:
  - `ALLLEDGERENTRIES.LIST[]`: LEDGERNAME, AMOUNT (signed text; negative = debit), `BILLALLOCATIONS.LIST` (NAME, BILLTYPE, AMOUNT), `CATEGORYALLOCATIONS.LIST` and `COSTCENTREALLOCATIONS.LIST`;
  - `ALLINVENTORYENTRIES.LIST[]`: STOCKITEMNAME, ISDEEMEDPOSITIVE (Yes = inward), ACTUALQTY/BILLEDQTY ("6 pcs"), RATE ("1500.00/pcs"), AMOUNT, `BATCHALLOCATIONS.LIST` (GODOWNNAME, BATCHNAME, ACTUALQTY), `ACCOUNTINGALLOCATIONS.LIST`;
  - `INVENTORYENTRIESIN/OUT.LIST` for stock and material journals.
- **Zoho invoice (detail):** invoice_id, invoice_number, date, status, customer_id, location_id, reference_number, notes, total, balance, salesperson_name, `line_items[]` (line_item_id, item_id, sku, quantity, rate, item_total, tax_id, location_id), created_time, last_modified_time.
- **Units and precision:** Tally quantities and amounts are kept as Tally's text, with units and signs. Zoho money is kept as JSON numbers with exact source text (`2520.00`).
