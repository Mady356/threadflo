# Delhivery: read API prototype and access research

Verified against public official documentation on 27 November 2026. All executable results are **synthetic verified**. No real account was connected, no provider request was sent, and no capability is live verified. This adapter is intentionally narrower than Delhivery's product catalogue.

## Authentication, authorization and identity

The [official B2C FAQ](https://one.delhivery.com/developer-portal/document/b2c/detail/faq) describes static, non-expiring client tokens, distinct across accounts and staging/production. The same token is used across several operational APIs. A provider-enforced read-only B2C scope/introspection endpoint was not verified. A rejected token requires authorized replacement; there is no invented refresh exchange. Account/IP restrictions can also cause 403 responses, so an authorization error does not prove token expiration.

Merchant authorization must identify the actual direct client account. An aggregator's AWB does not authorize using a merchant's unrelated direct token. The fixture adapter requires an expected synthetic client, an accessible validation AWB and matching `Shipment.Client`. That field is an explicit **synthetic fixture assumption**, not a claim that live tracking always exposes a stable client identifier. Missing/mismatched client evidence fails closed. Before live implementation, obtain an officially supported client-identity check or another reviewed, independently evidenced account-binding method. Declared client input alone is insufficient evidence.

The adapter's synthetic token marker rejects ordinary credentials before transport. Its only reachable host is `delhivery.synthetic.test`; `track.delhivery.com`, staging and arbitrary connection hosts are blocked. No OAuth, MCP, renewal, logout/revoke or password retention is implemented. The foundation credential-isolation proposal remains a prerequisite to any live credentials.

## Endpoint matrix

| Official interface | Method/path or scope | Classification | Executable coverage |
|---|---|---|---|
| B2C tracking | `GET https://track.delhivery.com/api/v1/packages/json/`, `waybill`, optionally `ref_ids` | documented only; prototype synthetic verified | Same exact path on fixture host; only `waybill` allowlisted |
| Staging tracking | Same path on `staging-express.delhivery.com` | documented only | Not allowlisted, no staging connection authorized |
| B2C history discovery by account/date | No conventional enumeration endpoint established in reviewed public B2C reference | unavailable in this adapter | Supplied cohort is explicitly not historical discovery |
| B2C rates/serviceability | Catalogue exposes rate calculation and pincode serviceability | documented only | Not implemented; a quote does not establish actual billed expense |
| Download Document API | Listed in official B2C directory; exact method, parameter and authorized download-host behavior not verified here | documented only; access blocked for executable coverage | No guessed endpoint or document URL fetching |
| Label generation | Separate generated shipping-label interface | documented only | Not implemented; generated labels are not freight invoices or original PODs |
| Manifest, edit/cancel, warehouse write, pickup request, RVP creation and NDR action | Operational catalogue APIs | documented only; prohibited in phase | No endpoint rules; tests verify mutation attempts cannot reach fixture transport |
| B2B/LRN tracking and POD | Separate B2B API family and auth | documented only | No B2C-to-B2B identity/auth equivalence assumed; deferred |
| Delhivery One MCP | Account-dependent stdio/OAuth client-credential interface | documented only; discovery only | No server started, secrets copied or tools invoked |

The [current tracking reference](https://one.delhivery.com/developer-portal/document/b2c/detail/order-tracking) documents up to 50 AWBs per request and 750 requests per five minutes per IP. The adapter uses at most 50 per batch and a conservative two requests/second plus the shared retry mechanism. It rejects unsupported dataset, date-range and incremental requests. No provider total is invented. See the [B2C API catalogue](https://one.delhivery.com/developer-portal/documents/b2c/) for discovery beyond the implemented endpoint.

## Dataset dictionary and semantics

| Dataset/field | Identity and meaning | Limits |
|---|---|---|
| `known_awb_tracking` | One native `ShipmentData[]` entry, external ID `Shipment.AWB`, scoped by tenant/provider/connection/client/dataset | Partial completeness; no merchant enumeration or historical coverage guarantee |
| `Shipment.AWB` | Parcel tracking identity, preserved as text, including large numeric source tokens | Does not use order reference as universal shipment ID |
| `Shipment.ReferenceNo` | Original merchant/channel order reference when supplied | Not sufficient to identify Shopify account, order GID or parcel multiplicity alone |
| `Shipment.Client` | Expected synthetic client binding | Live field presence and strength unverified; absent evidence blocks validation |
| `Shipment.Status`, `NSLCode`/scan status codes | Provider-reported status and courier reason claims | Native values retained; no independently verified customer behavior inferred |
| `Shipment.Scans[]` | Native ordered scan array, including duplicates and out-of-order timestamps | No synthetic intermediate scans, event IDs or timezone normalization invented |
| `Shipment.OrderType`, `CODAmount` | Package/payment facts if returned | Delivered/COD amount does not establish collection, remittance or bank receipt |
| Reverse/RTO relationship fields | Retain explicit source references, if any | Fixture `OriginalForwardAWB`/`SyntheticRelationshipEvidence` are marked synthetic; not asserted as live API fields |
| Region/service | Authorized broad regional/service evidence for sample grouping | Fixture `Region` and `Service` are synthetic analytical inputs, not guaranteed live tracking fields |
| Address/contact/free text/location | Declared sensitive paths, masked by existing shared presentation controls | Fixture personal data is invented; real intake requires minimization and consent |

Pagination is local offset batching over the explicitly supplied AWB cohort. The cursor contains client, the exact ordered comma-separated AWB cohort, and offset. Changed, added, removed or reordered AWBs require a new full run; an old checkpoint fails before transport. The cursor cannot be reused under another client. Factory configuration is copied, and a configured expected client cannot override a conflicting credential client declaration. A missing requested AWB sets `truncated: true`; absence can mean missing manifestation, account restriction or unavailable evidence and never proves deletion. Records have `partial` completeness, `consistency: none`, no incremental declaration, no deletion/tombstone guarantee, and `history.available: false` for merchant-wide historical discovery. Native scan timestamps and retrieval observations remain distinct. Core source-version history observes changes to fetched AWBs without discovering unprovided shipments.

Forward/reverse status markers alone do not distinguish every RTO from a post-delivery customer return. The fixture has both and explicit relationship evidence; production interpretation requires that evidence. A reported reverse delivery never makes returned stock saleable; physical receipt and QC remain authoritative. No operational or financial records are created by this adapter.

## Financial and original-document coverage

| Evidence required | Official availability reviewed | Classification and safe fallback |
|---|---|---|
| Forward/reverse/RTO actual freight, taxes, surcharge, adjustments | [Invoice Management](https://help.delhivery.com/docs/invoices) offers invoice PDFs, invoice transactions CSV and credit/debit-note downloads; invoice visibility is owner-only | documented only; merchant access blocked. Request authorized originals and transaction exports through shared file intake; no guessed finance API |
| Wallet recharge, deduction and refund | [Wallet documentation](https://help.delhivery.com/home/docs/delhivery-miles-wallet) describes ledger Excel exports with transaction references/AWB and estimated-versus-final deductions | documented only. Reconcile transaction types separately; recharge is wallet funding, not automatically shipping expense |
| Wallet history limits | [Unified Wallet FAQ](https://help.delhivery.com/docs/unified-wallet-faqs) says dashboard transactions cover 90 days and older records, up to two years, can be requested through support/account manager | documented only; neither range is asserted for tracking scans. Linked accounts may share a wallet, requiring wallet/account/service scope to avoid duplicate balances |
| COD collected/outstanding/remitted, remittance batch and bank reference | [COD Remittance](https://help.delhivery.com/home/docs/cod-remittance) documents remittance detail and receipt downloads | documented only; static tracking cannot prove remittance. Obtain AWB allocations, deductions and bank evidence independently |
| Weight adjustments/dispute evidence and resolution | [Weight Mismatch](https://help.delhivery.com/home/docs/weight-dispute) describes declared/assessed weight and dashboard claim workflows | documented only; financial adjustment linkage and export columns require authorized samples. No dispute action executed |
| POD, QC/sorter images and other shipment documents | Public B2C catalogue lists document retrieval; exact access and download response were not verified | documented only; access blocked. Request supported authorized originals; do not turn tracking JSON or generated labels into a claimed POD |
| Price/plan and report costs | No applicable merchant contract/API commercial terms supplied | access blocked/unverified; no free/unlimited API or fixed shipping-price claim |

When authorized files become available, use existing research file ingestion and original binary storage/checksum verification. Keep document bytes unchanged; relate invoice lines, wallet entries and remittance allocations through explicit account/AWB/document identifiers. An invoice total plus its wallet deduction is overlapping expense evidence, not two expenses. Financial fixture analyses elsewhere in this package test those distinctions without claiming native B2C finance API coverage.

## MCP discovery and separate historical opportunity

The [newer official MCP guide](https://help.delhivery.com/docs/delhivery-one-mcp-setup-use-cases-example), updated 25 November 2026, lists shipment search, scan history, sale orders, pickup locations, wallet and client mappings. It also exposes `update-exceptions` for reattempt/RTO operations. Auth uses company client credentials and account-specific auth/server URLs. This could add historical discovery beyond known-AWB B2C tracking, but retention, completeness, pagination and field access remain unverified. No unrestricted MCP client is granted access. Shared contract support for reviewed tool-specific request schemas, exact server/auth hosts and immutable read allowlists must precede implementation.

The [older setup article](https://help.delhivery.com/home/docs/delhivery-one-mcp-setup) calls the service read-only while listing an exception action. That wording is not adequate proof of an enforced read-only boundary; use the newer tool inventory and treat mutation tools as prohibited. The separate [Delhivery Maps MCP](https://www.delhivery.com/maps/developer) is a geography tool family, not proof of merchant shipment or financial enumeration.

## Verification and unresolved access

Run `node --import tsx scripts/research/delhivery-tests.ts`. Thirteen executable groups include `runAdapterContract`, two accounts with the same AWB, exact-cohort cursor recovery, refusal of changed/reordered cohorts and configured-client mismatch, duplicate/out-of-order events, split parcels/RTO/customer returns, refusal of historical/incremental claims, endpoint/query mutation attempts, ordinary-credential rejection, token invalidation/manual replacement semantics, 429/transient handling, incomplete responses, exact large IDs and shared masking. No independent storage/authentication/collection system was added.

Remaining live gates: merchant consent, client identity/scope proof, account-specific token and API rights, complete historical discovery/retention evidence, native relationship/financial field samples, supported original-document retrieval and exact download-host rules, shared credential isolation, and any reviewed MCP contract extension. These are **access blocked**, not live verified. No new carrier adapter, predictive recommendation or operational automation is included.
