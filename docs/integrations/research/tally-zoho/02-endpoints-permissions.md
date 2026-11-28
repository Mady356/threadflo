# 02 Endpoint and permission matrix

## Zoho Books (`zoho.books.<dc>`)

Data centres: `in` (zohoapis.in / accounts.zoho.in), `com`, `eu`, `au` (.com.au), `jp`, `ca` (zohoapis.ca / accounts.zohocloud.ca), `sa`, `ae`. The eight registered hosts match the [Books API region table](https://www.zoho.com/books/api/v3/introduction/) and [Zoho Accounts domain table](https://help.zoho.com/portal/en/kb/accounts/manage-your-zoho-account/articles/data-center-for-zoho-account); this is a bounded supported subset, not a claim to support every Zoho data centre. Each one is a separate adapter registration, so the shared guard refuses any host of another data centre (test TZ08). The organization is the connection's external account. Every record request carries exactly that `organization_id`. Multi-organization grants require choosing one provider-authorized organization through the shared worker.

**Requested scopes (READ only):** `ZohoBooks.{settings,contacts,invoices,customerpayments,creditnotes,salesorders,purchaseorders,bills,debitnotes,vendorpayments,expenses,banking,accountants}.READ`.

**Required authorization proof:** connect requires the token endpoint to report the complete granted scope set and verifies that it is exactly the research READ allowlist. Missing, incomplete, unknown, CREATE/UPDATE/DELETE/ALL, or full-access grants are refused. The requested scope string is never evidence of granted permission. The [current Books OAuth examples](https://www.zoho.com/books/api/v3/oauth/) omit `scope` from both initial and refresh responses. No supported independent grant-inspection contract has been verified. Consequently real initial consent remains blocked unless provider-reported effective permission proof is available; fixtures model that proof and do not establish live availability.

**Refresh and regional binding:** an access-token refresh may reuse previously verified permissions only when its original refresh grant is unchanged. Replacement refresh tokens require fresh provider-reported permission proof. The worker revalidates access to the permanently selected organization and refuses a changed `api_domain`. Reconsent produces a new refresh grant and is subject to the same permission and account checks. The US adapter suffix `com` expects the protocol callback hint `location=us`, as shown by [Zoho Accounts authentication](https://www.zoho.com/accounts/help/user-authentication.html); a callback hint is checked against the fixed regional registration and never selects an arbitrary token host. These are modeled assertions, with no live token exchange performed. [Books OAuth documents](https://www.zoho.com/books/api/v3/oauth/) access expiry, reuse of an existing refresh token, reconsent, and the regional `location` / `accounts-server` callback values.

| Dataset | Endpoint(s) (GET under `/books/v3`) | Query names | Scope (module) | List tier | Detail | Range | Document | Status |
|---|---|---|---|---|---|---|---|---|
| organization | `/organizations` for consent choices; `/organizations/{id}` for profile | organization ID in profile path | settings | detail (profile endpoint) | yes | — | — | SV, DO |
| currencies | `/settings/currencies` | org, page, per_page | settings | detail | — | — | — | SV; termination metadata UC (see below) |
| taxes | `/settings/taxes` | org, page, per_page | settings | detail | — | — | — | SV, DO |
| locations | `/locations` | org only; unpaged | settings | detail | — | — | — | SV, DO |
| chart_of_accounts | `/chartofaccounts`, `/{id}` | " | accountants | summary | yes | — | — | SV, DO |
| items | `/items`, `/{id}` | " | settings (UC) | summary | yes (custom fields, locations) | — | — | SV, DO |
| pricebooks | `/pricebooks` | " | settings | detail | — | — | — | SV, DO |
| contacts | `/contacts`, `/{id}` | " | contacts | summary | yes | — | — | SV, DO |
| salesorders | `/salesorders`, `/{id}` | + date_start, date_end | salesorders | summary | yes | yes | — | SV, DO |
| invoices | `/invoices`, `/{id}`, `/pdf` | + date_start, date_end for list; invoice_ids on PDF | invoices | summary | yes | yes | provider-generated PDF | SV, DO |
| creditnotes | `/creditnotes`, `/{id}` | + date | creditnotes | summary | yes (invoices_credited) | yes | — | SV, DO |
| customerpayments | `/customerpayments`, `/{id}` | org, page, per_page | customerpayments | summary | yes (invoice allocations, bank_charges) | unsupported (range variants unconfirmed) | — | SV, DO |
| purchaseorders | `/purchaseorders`, `/{id}` | + date | purchaseorders | summary | yes | yes | — | SV, DO |
| bills | `/bills`, `/{id}`, `/{id}/attachment` | + date | bills | summary | yes | yes | **original uploaded attachment** | SV, DO |
| vendorcredits | `/vendorcredits`, `/{id}` | + date | debitnotes | summary | yes | yes | — | SV, DO |
| vendorpayments | `/vendorpayments`, `/{id}` | + date | vendorpayments | summary | yes (bill allocations) | yes | — | SV, DO |
| expenses | `/expenses`, `/{id}`, `/{id}/receipt` | + date | expenses | summary | yes | yes | original receipt | SV, DO |
| journals | `/journals`, `/{id}` | + date | accountants | summary | yes | yes | — | SV, DO |
| bankaccounts | `/bankaccounts` | org, page, per_page | banking | detail | — | — | — | SV, DO |
| banktransactions | `/banktransactions` | + date | banking | detail | — | yes | — | SV, DO |

**Pagination and native response keys (official documentation checked 2026-11-27):**

- [Locations](https://www.zoho.com/books/api/v3/locations/) and its official OpenAPI schema declare only the organization selector and a complete `locations[]` response, with no paging controls. That dataset is explicitly unpaged and sends no invented `page` / `per_page`; unexpected pagination metadata requires re-verification.
- [Currency HTML](https://www.zoho.com/books/api/v3/currency/) shows no pagination context, while the [official full OpenAPI archive](https://www.zoho.com/books/api/v3/openapi-all.zip) declares `page` and `per_page` for currencies. Those sources do not establish safe list termination. Currency remains paged and fails closed without a boolean `page_context.has_more_page`; it does not infer completeness from one response.
- Every other paged dataset also requires verified termination metadata. Several official list examples omit that metadata or show it as null; fixtures model valid metadata and do not prove those live responses. A missing context produces a failed run rather than a truncated run marked complete.
- [Organization profile retrieval](https://www.zoho.com/books/api/v3/organizations/) uses `GET /organizations/{organization_id}` with `ZohoBooks.settings.READ`. A profile is detail evidence only after its returned ID exactly matches the permanently bound account; consent's organization-list entry is not relabeled as a full profile. This does not claim every plan-specific setting appears in that profile.
- Customer Payments documents an exact `date` filter without confirming range variants; `date_start` / `date_end` range reads are therefore disabled for that dataset. Full scans and detail retrieval remain supported.
- The native response keys are [`customer_payments[]`](https://www.zoho.com/books/api/v3/customer-payments/) and [`vendorcredits[]`](https://www.zoho.com/books/api/v3/vendor-credits/). Dataset names stay `customerpayments` and `vendorcredits`.
- Provider `Retry-After` delta seconds or HTTP dates are validated and preserved in full. Shared workers release the lease for durable long delays and refuse delays beyond their supported bound; they never shorten a two-hour provider wait to one minute. A daily quota response without reset timing uses bounded retries and can interrupt the scan; it does not claim to know the provider's reset instant.

**Auth endpoints** (POST, purpose `auth`): `accounts.<dc>/oauth/v2/token` and `/oauth/v2/token/revoke` (`token` query).

The [Books OAuth page](https://www.zoho.com/books/api/v3/oauth/) documents this legacy revocation route. The [current general OAuth revoke documentation](https://www.zoho.com/developer/oauth/revoke-oauth-token.html) instead describes `/oauth/v2/revoke/token` with Basic client credentials and form parameters. Product support for the chosen legacy route and its acknowledgement semantics must be confirmed before live approval; fixtures only model that route. Refresh-token revocation must invalidate its issued access tokens as well, which the simulator now exercises.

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
