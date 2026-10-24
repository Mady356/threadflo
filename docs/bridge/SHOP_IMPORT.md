# Existing-shop import and reconciliation

Bridge 0.5.0 development implementation. Live shop read, reconciliation, repeated-scan/master reuse and real-data browser checks passed. Windows installer CI passed. See [the acceptance record](ACCEPTANCE_SHOP_IMPORT_2026-10-24.md).

The owner opens **More → Settings → Threadflo Bridge → Existing Tally shop data**, the Bridge connection’s **Existing shop import and reconciliation** page, or **Existing shop data** in the installed desktop review screen.

A scan reads the pinned company through its existing Bridge device. It preserves company details, account hierarchies, customer/supplier ledger profiles and GSTIN/contact/address fields, bank/cash ledgers, units/conversions, item/group/category/tax details, godowns, cost centres, voucher types, accounting/inventory voucher history, party bills and item batches/location balances. The complete returned native objects preserve nested ledger, GST, bill, bank, batch and cost-centre allocations. Fields absent in the source remain unavailable. Company reads explicitly select business fields rather than account credentials.

MasterID windows, including reserved zero/negative IDs, bound the main collections. Bill and batch parent names are resolved by source GUID rather than interpolated into TDL expressions. Oversized windows split; a single oversized object or parent collection stops the scan. Reconciliation uses bounded 64 MB evidence sets and fails closed if a set exceeds its supported size. The review UI shows bounded samples and searchable source pages rather than returning the full history in one response. Every page is parsed as complete bounded XML and stored with its source identity/version/content hash. Parent identities separate bills and batches with identical names. Repeated requests reuse task and job identities. Durable scan advancement filters work to the paired device’s connections, uses an expiring compare-and-set lease and runs after the agent poll response, so import work does not hold printer or financial job delivery. A second content pass and final collection summaries reject source changes, omissions and count mismatches. Failed/partial scans never replace the published baseline.

Reconciliation resolves nested party groups, shows ledger closing balances, named bill totals and any on-account remainder, and reports item closing quantities and native batch/location rows. Existing Threadflo vouchers are located by external identity and compared against the saved original party, date, quantities, prices, ledger amounts and bill allocations. Missing, cancelled, duplicate or changed originals block snapshot approval. No reconciliation path resends a financial voucher.

Only an owner/admin may publish the reviewed snapshot. A published snapshot is searchable reference history and an opening-data source; historical vouchers are not turned into new operational sales or purchases. Historical stock/payment effects are never replayed. A master may be explicitly linked to an existing canonical record or created once with the original source GUID. Previously reviewed identities and cross-scan links are reused. Similar names require a reviewed link; linked records are not silently overwritten. Existing operational stock and money remain unchanged.

## Boundaries to retain in release communication

- This reads the data available in the selected loaded Tally company as of the chosen date. Split/archived companies require their own explicit connection/import.
- Tally must expose the requested fields. Missing data is not inferred, and custom fields or voucher shapes are not automatically treated as supported operational postings.
- Snapshot balances and inventory are reference/cutover evidence. They do not silently replace current operational stock or create historical payments. Review location/unit mappings and any opening differences before operational cutover.
- The source retains currency/tax/allocation evidence. Unsupported multi-currency or ambiguous financial comparisons stop for review.
- The unsigned development build does not establish customer release readiness; signing, signed update acceptance, Windows 10/11 and physical-printer acceptance remain separate gates.

Native collection and computed-method behavior follows Tally’s [collection reference](https://help.tallysolutions.com/collection-definition-attributes/) and [object hierarchy reference](https://help.tallysolutions.com/developer-reference/tdl-reference/appendix/). The actual VM responses are covered by regression tests.
