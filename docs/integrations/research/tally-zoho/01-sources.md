# 01 Sources, versions and verification status

Reviewed 2026-11-27. The Threadflo Brain Google Docs (00 Start Here, 06 Engineering, 08 Decisions) and the INT-CORE-001/002, INT-RESEARCH-01–04 and BRG-001–007 entries were **not accessible** from this session (no Google Drive access). The repository's BRG-001–007 restatement (`docs/sales-v2/source-authority.md`) and the approved scope in this task were used instead.

## Status labels

| Label | Meaning |
|---|---|
| **SV** | synthetic verified: exercised end to end against fixtures in `test:research:tally-zoho` |
| **DO** | documented only: stated in provider documentation, not exercised live |
| **UC** | unconfirmed: the documentation was ambiguous or could not be read, so this is an assumption |
| **UA** | unavailable: the provider does not offer it |
| **AB** | access blocked: needs a plan, feature or permission |
| **LV** | live verified. **Count: 0.** |

## Official references

| Source | URL | Read | What it confirmed |
|---|---|---|---|
| Zoho Books API v3 OAuth | https://www.zoho.com/books/api/v3/oauth/ | 2026-11-27, extracted summary | Scope format `ZohoBooks.<module>.<OP>` (CREATE/READ/UPDATE/DELETE/ALL). Module list: contacts, settings, estimates, invoices, customerpayments, creditnotes, projects, expenses, salesorders, purchaseorders, bills, debitnotes, vendorpayments, banking, accountants. `access_type=offline` returns a refresh token; refresh tokens can be revoked by provider, application or user controls. `ZohoBooks.fullaccess.all` not listed (UC). |
| Zoho Books API v3 introduction | https://www.zoho.com/books/api/v3/introduction/ | same | Base `https://www.zohoapis.<dc>/books/v3`. `organization_id` required on every call. Rate limits: 100 requests per minute per organization. Daily limits: Free 1,000; Standard 2,000; Professional 5,000; Premium, Elite and Ultimate 10,000. Concurrency: 5 on Free, 10 on paid (soft). Error codes: 44 per-minute, 45 daily, 1070 concurrency. |
| Zoho Books pagination | https://www.zoho.com/books/api/v3/pagination/ | same | `page`, `per_page` (default 200), and `page_context.has_more_page`. |
| Zoho Books items | https://www.zoho.com/books/api/v3/items/ | same, partial | `item_id`, `sku` (uniqueness advised), `hsn_or_sac`, `rate`, `custom_fields`. Per-location stock: `location_stock_on_hand`, `location_available_stock`. `purchase_rate` is input-only in the example. No EAN/UPC field, except `item_code.gtin` in the UAE edition. No `last_modified_time` filter found. |
| Zoho Books invoices | https://www.zoho.com/books/api/v3/invoices/ | same, partial | Filters `date`/`due_date` with `_start`/`_end`/`_before`/`_after`. Attachment and documents endpoints exist. Bulk `/invoices/pdf` exists. The bulk PDF endpoint accepts a single invoice ID. The list API now documents a `last_modified_time` lower-bound filter. |
| Zoho Books bills | https://www.zoho.com/books/api/v3/bills/ | same, partial | `GET /bills/{id}/attachment`. Fields include `bill_number`, `documents[]`, `purchaseorder_ids`. |
| Zoho Books organizations | https://www.zoho.com/books/api/v3/organizations/ | same | `organization_id`, `name`, `currency_code`, `fiscal_year_start_month`, `plan_name`. No inventory flag in the example. |
| Zoho Books reports | https://www.zoho.com/books/api/v3/reports/ | redirected to the introduction | **No reports API confirmed** (UA/UC). |
| Zoho Inventory API v1 | https://www.zoho.com/inventory/api/v1/introduction/, …/oauth/, …/transferorders/, …/inventoryadjustments/ | same | Separate API (`/inventory/v1`; the page also shows `/v3` in examples, UC). Scopes `ZohoInventory.<family>.<OP>`. Transfer orders, inventory adjustments, locations, packages, shipments, purchase receives. Same rate-limit structure. |
| TallyPrime XML integration | https://help.tallysolutions.com/xml-integration/ (updated 2025-08-25) | verbatim | HTTP server on port 9000. Envelope HEADER/BODY. `TALLYREQUEST` can be Import, Export or Execute; `TYPE` can be Data, Collection, Object, Function or Action. Import creates vouchers, so **anything other than Export must be refused**. |
| TallyPrime collection attributes | https://help.tallysolutions.com/collection-definition-attributes/ | partly verbatim | FETCH, FILTER and CHILD OF semantics (summary). |
| Threadflo Bridge (repository) | `lib/bridge/erp/tally-shop.ts`, `docs/bridge/SHOP_IMPORT.md`, `docs/bridge/ACCEPTANCE_SHOP_IMPORT_2026-10-24.md` | code | The Export collection builder (MasterID windows, GUID-resolved parents, company GUID filter, summaries) and the bounded parser were accepted against a live Tally VM on 2026-10-24 for operational shop import. That is the research path's strongest real-provider evidence, but it is **not** LV for this research path. |
| Threadflo Zoho connector (repository) | `lib/integrations/accounting/providers/zoho-books/*`, `lib/bridge/zoho/*` | code | Data-centre host table, `Zoho-oauthtoken` header, `page_context` handling, 429 retry. Its CREATE/UPDATE scope list is **not** reused. |

Remaining verification:

- Tally report IDs for Trial Balance, Balance Sheet, P&L and Stock Summary (UC). The "Understanding Tally XML tags" and "Sample XML" pages were not fetched.
- Zoho Books `last_modified_time` outside invoices, exact inclusive/exclusive boundaries and snapshot behaviour (UC).
- Authorized token grant proof. Books and Accounts examples omit `scope`, and no documented Books introspection endpoint was found.
- Connected Books and Inventory share the organization ID as documented. Object ID equality and overlap still require comparison. See [08](08-zoho-inventory-discovery.md).
