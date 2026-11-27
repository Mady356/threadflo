# 02 Endpoint and permission matrix

## Zoho Books (`zoho.books.<dc>`)

Data centres: `in` (zohoapis.in / accounts.zoho.in), `com`, `eu`, `au` (.com.au), `jp`, `ca` (zohoapis.ca / accounts.zohocloud.ca), `sa`, `ae`. Each one is a separate adapter registration, so the shared guard refuses any host of another data centre (test TZ08). The organization is the connection's external account. Every record request carries exactly that `organization_id`. Multi-organization grants require choosing one provider-authorized organization through the shared worker.

**Requested scopes (READ only):** `ZohoBooks.{settings,contacts,invoices,customerpayments,creditnotes,salesorders,purchaseorders,bills,debitnotes,vendorpayments,expenses,banking,accountants}.READ`.

**Refused if granted:** any `ZohoBooks.<module>.{CREATE,UPDATE,DELETE,ALL}`, `ZohoBooks.fullaccess.all`, `ZohoInventory.FullAccess.all`. This check works only when Zoho reports the granted scopes in the token response, which is UC. If Zoho does not report them, the requested scopes plus the GET-only endpoint allowlist are the boundary.

| Dataset | Endpoint(s) (GET under `/books/v3`) | Query names | Scope (module) | List tier | Detail | Range | Document | Status |
|---|---|---|---|---|---|---|---|---|
| organization | `/organizations` | — | settings (UC) | detail | — | — | — | SV, DO |
| currencies | `/settings/currencies` | org, page, per_page | settings | detail | — | — | — | SV, DO |
| taxes | `/settings/taxes` | " | settings | detail | — | — | — | SV, DO |
| locations | `/locations` | " | settings | detail | — | — | — | SV, DO |
| chart_of_accounts | `/chartofaccounts`, `/{id}` | " | accountants | summary | yes | — | — | SV, DO |
| items | `/items`, `/{id}` | " | settings (UC) | summary | yes (custom fields, locations) | — | — | SV, DO |
| pricebooks | `/pricebooks` | " | settings | detail | — | — | — | SV, DO |
| contacts | `/contacts`, `/{id}` | " | contacts | summary | yes | — | — | SV, DO |
| salesorders | `/salesorders`, `/{id}` | + date_start, date_end | salesorders | summary | yes | yes | — | SV, DO |
| invoices | `/invoices`, `/{id}`, `/pdf` | + date_start, date_end for list; invoice_ids on PDF | invoices | summary | yes | yes | provider-generated PDF | SV, DO |
| creditnotes | `/creditnotes`, `/{id}` | + date | creditnotes | summary | yes (invoices_credited) | yes | — | SV, DO |
| customerpayments | `/customerpayments`, `/{id}` | + date | customerpayments | summary | yes (invoice allocations, bank_charges) | yes | — | SV, DO |
| purchaseorders | `/purchaseorders`, `/{id}` | + date | purchaseorders | summary | yes | yes | — | SV, DO |
| bills | `/bills`, `/{id}`, `/{id}/attachment` | + date | bills | summary | yes | yes | **original uploaded attachment** | SV, DO |
| vendorcredits | `/vendorcredits`, `/{id}` | + date | debitnotes | summary | yes | yes | — | SV, UC (detail key) |
| vendorpayments | `/vendorpayments`, `/{id}` | + date | vendorpayments | summary | yes (bill allocations) | yes | — | SV, DO |
| expenses | `/expenses`, `/{id}`, `/{id}/receipt` | + date | expenses | summary | yes | yes | original receipt | SV, DO |
| journals | `/journals`, `/{id}` | + date | accountants | summary | yes | yes | — | SV, DO |
| bankaccounts | `/bankaccounts` | org, page, per_page | banking | detail | — | — | — | SV, DO |
| banktransactions | `/banktransactions` | + date | banking | detail | — | yes | — | SV, DO |

**Auth endpoints** (POST, purpose `auth`): `accounts.<dc>/oauth/v2/token` and `/oauth/v2/token/revoke` (`token` query).

Everything else is unreachable. That includes every POST, PUT and DELETE, `/email`, `/status/*`, `/approve` and other bulk endpoints, plus any query name not listed above (TZ08).

**Not built, and why:**

| Dataset | Reason |
|---|---|
| estimates, recurring invoices/bills, retainer invoices, debit notes, purchase returns, delivery challans, projects/time, fixed assets, reporting tags, opening balances, users | Not needed for INT-RESEARCH-04 domains, or path/scope unconfirmed. Each can be added as a declared dataset. |
| Reports | No confirmed API (UA/UC). Merchant-exported reports are ingested as files instead. |

## TallyPrime (`tally.bridge`)

No network endpoints. Three local read task kinds, accepted only by the host client:

| Task | Payload (allowlisted fields) | Becomes | Status |
|---|---|---|---|
| `tally.company_info` | erpConnectionId, deviceId, companyGuid, asOf | `shopRequest({dataset:"company"})` with the company-GUID filter | SV; builder live-accepted for Bridge |
| `tally.read_summary` | + dataset | `shopRequest({mode:"summary"})`: count, highest MasterID, sum of AlterIDs | SV |
| `tally.read_collection` | + dataset, from, to (≤ 500) or parent + parentId (GUID) | `shopRequest({mode:"page"})`, a MasterID window or one parent's children | SV |

These are refused before reaching Bridge (TZ05):

- other task kinds;
- unknown fields, including any `xml` field;
- unknown datasets;
- non-GUID parents;
- invalid dates;
- windows over 500 MasterIDs;
- any plan that is not `get_shop_data` / pull / `TALLYREQUEST Export` pinned to the company GUID.

**Permissions:** none on Tally's side; the HTTP server has no authentication model. The boundary is:

- the paired Bridge device;
- the device's own address allowlist (`erp_targets`);
- the device's company-GUID probe before each request;
- the host client's business/device/GUID fence;
- Export-only request construction.
