# 05 History, incremental, reports and documents

## Historical and incremental coverage

| | Tally | Zoho Books |
|---|---|---|
| Historical depth | Everything in the loaded company as of `as_of` (`SVTODATE`). Split or archived companies need their own connection. | Everything the plan retains (plan-dependent; UC). Daily API limits bound the volume per day. |
| Full scans | Yes, with a fingerprinted before/after summary | Yes, with `page_context` pagination |
| Date range | No (`as_of` only) | `date_start` / `date_end` on documents and payments (SV; DO for invoices and bills) |
| Incremental | **Not supported.** AlterID windows would need a new builder query; not done, to avoid changing operational code. | **Not supported.** A last-modified filter could not be confirmed. |
| Edits | New version when AlterID or content changes | New version when content or `last_modified_time` changes |
| Cancellations | `ISCANCELLED=Yes` → source state cancelled. `ISOPTIONAL` vouchers stay present but are excluded from books by the experiments. | `status=void` → source state cancelled |
| Deletions | **Not observable**: the object disappears | **Not observable** through lists |
| Event vs retrieval time | Voucher `DATE` (event) and MasterID (entry order) are kept in the payload; retrieval time is `first_observed_at` and the observations. There is no native modified timestamp in the FETCH list. | `created_time` / `last_modified_time` become source timestamps; retrieval time is separate |
| Backdating | Detected: DATE earlier than the latest DATE among vouchers with a lower MasterID (E09) | Inferred only by comparing `date` with `created_time` (not built) |

## Native reports

| Report | Tally | Zoho Books |
|---|---|---|
| Trial balance / P&L / balance sheet | Report export (`TYPE Data`, report ID) **not built**: report IDs unverified. Ledger `CLOSINGBALANCE` (Tally's own computed balance) is collected and reconciled instead (E10). | **No reports API confirmed.** Merchant exports go through file ingestion (CSV/XLSX). |
| Stock summary / valuation | Item `CLOSINGBALANCE`/`CLOSINGVALUE`/`CLOSINGRATE` and batch balances collected (native computed values) | Per-location stock on items; valuation needs Inventory or exports |
| Receivable/payable aging | Bill-wise `bills` per ledger (outstanding per bill with dates) | Invoice/bill `balance`, contact outstanding fields; aging report: exports |

## Documents

| Document | Origin | Status |
|---|---|---|
| Zoho bill attachment (`GET /bills/{id}/attachment`) | **Original uploaded evidence** (scan or photo of the supplier bill) | SV; filename suffix `-original-attachment` |
| Zoho invoice PDF (`GET /invoices/{id}?accept=pdf`) | **Provider-generated rendering** | SV; endpoint form UC; filename suffix `-provider-generated` |
| Zoho invoice/expense attachments and `documents[]` | Original uploads | DO, not built (same pattern as bills) |
| Tally | Tally keeps no attachments | UA. Merchants can upload purchase documents through the shared file ingestion. |

All documents are stored byte-for-byte with sha256. A provider checksum is verified when present. The size limit is 25 MB.
