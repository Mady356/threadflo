# Historical collection, reports and documents

| Area | TallyPrime | Zoho Books |
|---|---|---|
| Full collection | Verify company around each Export. Use a fixed as-of date, bounded MasterID windows and before/after fingerprints. Read one parent at a time for bills and batches. Split or archived companies require their own connection. | Use organization-scoped pages and record `page_context`. Collect detail for records that need allocations, balances or custom fields. Run quiet-period repeats to check overlap and counts. Offset pagination can drift. |
| Change evidence | Retain GUID, MasterID, AlterID, content versions and observations. Tally documents AlterID changes on re-acceptance or alteration, including backdated vouchers. Its native synchronisation feature does not establish a portable read-only feed across companies, restores or splits. | Retain content versions and the provider's creation/modification fields when present. Zoho documents an invoice `last_modified_time` lower-bound filter. Stable tie ordering, an upper bound, page snapshot and durable watermark behaviour are unverified. Transaction dates remain business dates. |
| Missing records | Absence in a later complete scan is an observation. Cancelled vouchers can remain present with `ISCANCELLED`. | Absence in a later complete scan is an observation. Void invoices and bills can remain present with their status. |

No dataset advances a modification watermark. Reconcile Zoho invoices periodically with full scans even if a later test verifies overlapping modification windows. Tally freezes its as-of date when the connection is validated. Flat scan cost is two summaries plus at least `ceil(max MasterID / window width)` collection calls per nonempty dataset. Each Bridge task adds two company checks; sparse IDs and window splits can add requests. Bills/batches now use two bounded parent passes, two child reads per parent, and three parent summaries. Rolling content hashes detect child drift even when parent counts/AlterID totals stay equal. Repeated reads remain best-effort, not an atomic snapshot. Zoho cost is at least one call per listed module, roughly `ceil(rows / supported page size)` calls per paged module, an exact organization-profile read, one request per detail record, plus an identity check and binary request per document. Currency pagination termination still needs provider proof; Customer Payments supports full reads without an undocumented range filter. Include authorization, retries and quota errors in measured usage.

## Native reports and manual evidence

| Report | TallyPrime | Zoho Books |
|---|---|---|
| Trial balance, P&L, balance sheet, cash flow | Native report exports through Tally. The channel currently reads ledger balances and voucher allocations. | Native reports available in the Books UI where entitled. No supported public Reports API verified for this read path. |
| Closing stock, godowns, stock valuation | Item and batch closing values and godown references from collections. Export Stock Summary, godown and valuation reports separately when required. | Item stock and locations where populated. Export Inventory Valuation Summary and FIFO Cost Lot Tracking where entitled. |
| Receivable/payable aging | Bill-wise native balances and dates. Export separate receivables/payables aging reports when bucket definitions matter. | Invoice and bill balances plus payment allocations. Export Aging Summary or Aging Details. |
| Job work, voucher relationships and merchant fields | Native voucher types and Material Out/In evidence. Use a UI export for job-work reports, configurations and explicitly authorized UDFs whose collection exposure is unverified. | Job-work evidence requires another authorized source. Preserve native item, invoice and bill fields in detail. |

Use the existing Research Explorer **Documents** upload for authorized CSV or XLSX exports. Upload the original export plus a companion JSON manifest under the same research tenant. Record the export filename and SHA-256, provider, exact company GUID or organization ID and data centre, report title, as-of or period, currency, basis, location, stock valuation method or aging basis when relevant, filters, exporting role and generation time. Use the file and manifest checksums to identify the comparison evidence. Document totals remain source assertions. Keep different report bases and periods distinct. The importer preserves workbook, sheet, row and file provenance. Report-to-connection linking and automatic interpretation remain manual.

Tally supports UI export of a voucher, invoice or report, including PDF or Excel. An exported voucher print is a provider rendering. An original supplier scan needs its own authorized file and provenance. The existing file importer keeps PDF bytes when disclosed as document evidence.

## Zoho document retrieval

| Source | Approved GET | Evidence |
|---|---|---|
| Invoice | `/invoices/pdf?organization_id=…&invoice_ids=…` with one invoice ID | Provider-generated PDF |
| Bill | `/bills/{id}/attachment` | Original uploaded attachment |
| Expense | `/expenses/{id}/receipt` | Original uploaded receipt |

Each route is organization-scoped and preceded by a detail identity check. If the provider supplies a differing resource or organization ID, the adapter rejects it. It preserves bytes and verifies a checksum when the provider supplies one. The shared contract supports one document per source record request. Last invoice attachment and named document lists are documented, pending a shared document selector and isolated verification.

Sources [Tally export formats and reports](https://help.tallysolutions.com/data-management/export-data-in-tally/), [Tally synchronisation and AlterID](https://help.tallysolutions.com/synchronisation-faq-tally/), [Zoho invoices and modification filter](https://www.zoho.com/books/api/v3/invoices/), [Zoho expense receipts](https://www.zoho.com/books/api/v3/expenses/), [Zoho report catalogue](https://www.zoho.com/in/books/help/reports/), [Zoho valuation and cost lots](https://www.zoho.com/us/books/help/reports/inventory.html).
