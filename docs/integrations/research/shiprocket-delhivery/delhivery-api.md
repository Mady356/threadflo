# Delhivery: provider-compatible reads and authorized report discovery

Official references rechecked 27 November 2026. Executable evidence is **synthetic verified** only. The genuine adapter constructs the documented production request; no merchant account was connected, token submitted to Delhivery, or live-provider permission enabled.

## Implemented adapters and authorization

`delhivery` is `synthetic: false`, using `GET https://track.delhivery.com/api/v1/packages/json/?waybill=...` with `Authorization: Token <token>`. `syntheticDelhivery` has ID `synthetic.delhivery` and uses `delhivery.synthetic.test`. Both variants share request construction, allowlists, provider parsing and provenance behavior. The fixture variant additionally rejects non-fixture tokens and uses faster local retry timing. Fixture transports can emulate genuine-host requests in unit tests without network fallback. The standard review worker uses the separate `.test` variant.

The foundation's provider gate and real HTTPS egress gate keep genuine execution disabled. Before any future live work, the shared environment/store authorization, merchant grants and worker-only credential lifecycle must all be satisfied. An adapter marked genuine is code compatibility, not live verification.

The [official B2C FAQ](https://one.delhivery.com/developer-portal/document/b2c/detail/faq) describes distinct account/environment tokens with no routine expiry, shared across operational API families. No provider-enforced read-only scope/introspection endpoint is verified. The adapter therefore requires an explicit `write_access_exception_reference`, alongside a separately verified `account_authorization_reference`. References are review evidence, not newly invented provider scopes. No refresh-token flow, password storage or unsupported token-revocation API is implemented. A 403 can also be an IP/WAF restriction; it is surfaced for authorization review.

Provider-account ownership and approval of broader token rights require manual evidence review before live authorization. Automated report enrollment checks the recorded tenant consent reference, original tenant/hash and mapped row consistency; the exception reference is required input, not an approval-registry lookup. Successful tracking without native Client does not independently prove account ownership.

Credential inputs are `api_token`, `account_id`, `client_name`, `account_authorization_reference`, `write_access_exception_reference`, and `report_cohort`. `account_id` is the merchant's reviewed native/direct account reference; the adapter never pretends it obtained that ID from an undocumented self-account endpoint. A configured expected client cannot override a contradictory credential declaration. Client and account names are case-sensitive source references.

`Shipment.Client` is optional. If exposed, it must match the authorized client. If absent, validation uses the separately verified account/report authorization plus successful token-bound access to an AWB from that report. This does not prove an API-observed native account identifier. An exposed `ReferenceNo` must also agree with the report's mapped original order reference when that evidence exists. Wrong-token/inaccessible-AWB and contradictory source identity fail closed. An empty report remains inspectable through file intake but cannot establish token/account access, so connection validation fails without inventing a probe endpoint.

## Historical discovery verdict

The [current B2C tracking reference](https://one.delhivery.com/developer-portal/document/b2c/detail/order-tracking) supports tracking known AWBs and original order references; it does not establish merchant-wide historical enumeration. It documents batches of up to 50 AWBs and 750 requests per five-minute/IP interval. Genuine reads use a conservative two requests per second and shared retry handling. No provider count, date cursor, retention period or deletion feed is invented.

Practical supported path: an authorized merchant supplies an existing shipment/order report; shared file intake preserves its bytes and checksum; the provider report interpreter applies an explicit reviewed field mapping; a tenant/account-bound descriptor supplies the AWBs for API enrichment. Tracking never expands the report's cohort. [Official reports documentation](https://help.delhivery.com/docs/reports) describes order and exception reports with payment/shipment/status selection, including forward and reverse categories. [The listing update](https://help.delhivery.com/docs/january) documents filtered listing downloads. Neither publishes a stable complete export-header schema, oldest retrievable date or proof that a specific report includes all statuses.

The report interpreter's native-format compatibility remains `unverified_explicit_mapping`: synthetic headers illustrate documented concepts, not fabricated official columns. Existing merchant reports must be checked for account, period, timezone, filters, exclusions, archived/cancelled records and all forward/reverse/RTO populations before claiming coverage. This phase creates no report schedule, recipient setting or private dashboard request.

`ReportDerivedShipmentCohort` carries tenant/account/client, original document ID/hash/filename, period, timezone, currency, generation time if present, authorization reference, coverage/counts, partition metadata, AWBs and original sheet/row references. The root workflow must rederive it from the stored original after shared tenant/grant checks; a self-declared AWB list is not authorization. The adapter checks internal identity/provenance consistency but cannot independently query the file store or verify an approval reference.

`report_cohort` is limited to 4096 serialized bytes to fit the existing sealed credential field. `partitionDelhiveryReportCohort` emits disjoint bounded selections. Complete each selected partition through the standard worker before reconnecting with the next descriptor. Coverage is `selected_report_partition` or `authorized_report_rows_only`, never complete merchant history. Large-report orchestration remains sequential standard research operations, with report provenance retained across partitions. Exact source headers/rows and original bytes stay in shared file evidence, not copied into credentials.

The resume cursor binds client, canonical descriptor and offset. Changes to AWB order, report hash/document, source rows or provenance reject old checkpoints before transport. No known-AWB possession, aggregator AWB, broad token or pasted cohort alone grants merchant access.

## Endpoint and dataset matrix

| Mechanism | Status | Implemented behavior / limit |
|---|---|---|
| Conventional B2C tracking GET | documented only; parser synthetic verified | Genuine production endpoint, exact path, `waybill` query only; maximum 50 AWBs |
| `known_awb_tracking` dataset | synthetic verified | Scoped AWB identity; partial records; local cohort-offset batching; no provider total or snapshot |
| Report-based AWB discovery | synthetic verified workflow; native export compatibility unverified | Shared original upload → explicit interpretation → authorized cohort/partition → tracking enrichment |
| Complete historical REST enumeration | unavailable in implemented adapter | No verified public account/date enumeration endpoint; no fake importer |
| Scan history/change detection | synthetic verified | Raw `ShipmentData` entry preserved, repeated/out-of-order scans retained, corrections observed through shared versions |
| NDR, RTO, reverse/replacement facts | synthetic verified where source fields exist | Native claims and explicit relationships only; no inference of customer behavior, receipt/QC or saleability |
| B2C cost calculation | documented only, not implemented here | Quote/estimate, not proof of incurred shipment charges |
| B2C document API | catalogue documented only; parameters/access blocked | Exact download method/schema/host not verified; no guessed URL, arbitrary signed-link fetch or generated-label substitution |
| B2B/LRN and enterprise interfaces | documented only; not implemented | Separate family/auth/entitlements; no assumption that known-LRN reads enumerate B2C history |
| Delhivery One MCP | documented only; discovery only | Could add account search; no client, subprocess or operational tool access enabled |

See the [official API catalogue](https://one.delhivery.com/developer-portal/documents/b2c/) and [B2B reference](https://apidocs.delhivery.in/) for product-family distinctions. Enterprise-only history/report mechanisms require the merchant's supported contract/API documentation. Their existence is not inferred from operational dashboards or unrelated WMS/maps products.

For `known_awb_tracking`, identity is account/client plus `Shipment.AWB`, not order ID. Completeness is `partial`, consistency `none`, incremental unsupported, deletion unknown, and merchant-wide history unavailable. A missing requested AWB marks the page truncated and remains an explicit gap. Missing scans are not reconstructed. Native scan timestamps are preserved without silently assigning a timezone; shared retrieval observations are separate.

Native `ReferenceNo` may support channel-order investigation but does not itself prove a Shopify shop/GID mapping. Report links and multiple parcels remain distinct source evidence. The [B2C order documentation](https://help.delhivery.com/docs/domestic-orders) describes multiple shipments per order and return lifecycle states. Explicit post-delivery customer-return references are needed to distinguish those cases from RTO. Courier return delivery never makes stock saleable.

## Financial and original-document collection

| Evidence | Official supported mechanism | API/report limitation |
|---|---|---|
| Actual freight, fees, surcharges, taxes and liabilities | [Invoice Management](https://help.delhivery.com/docs/invoices): invoice PDF and transaction CSV; credit/debit notes; owner entitlement | No historical financial REST collection verified; mapped files retain line/document identities and unsupported fields |
| Wallet recharges, debits, refunds and charge-linked adjustments | [Wallet ledger](https://help.delhivery.com/home/docs/delhivery-miles-wallet): Excel export, including shipment/transaction references | Current wallet balance cannot establish ledger history; funding and costs remain separate |
| Wallet time coverage | [Unified Wallet FAQ](https://help.delhivery.com/docs/unified-wallet-faqs): 90-day dashboard history, older records up to two years through support | Not a tracking retention guarantee; linked service accounts can share a wallet |
| COD collections, pending/processed remittance, bank reference | [COD Remittance](https://help.delhivery.com/home/docs/cod-remittance): batch details and receipts, AWB allocations | Delivered/COD order amount is not collection or bank receipt; UTR is an unmatched source claim until bank evidence is reviewed |
| Declared/assessed/charged weight, dispute evidence and credits | [Weight Mismatch](https://help.delhivery.com/home/docs/weight-dispute): account-specific dashboard records | Exact report columns/units/rounding and financial credit linkage require reviewed source mapping; no dispute action |
| POD/QC/sorter documents | B2C catalogue documents retrieval functionality | Exact endpoint/schema/account access blocked; retain supported authorized originals through shared intake |

The provider-specific report interpreter covers shipment history, freight, COD remittance, wallet transactions, weight discrepancies, billing invoices and credit notes through existing parsed CSV/XLSX/JSON rows. Mapping is explicit; original headers/rows, missing fields, currency/units/timezone and file provenance remain evidence. Malformed/formula/error cells do not establish financial facts. It never creates operational accounting records or guesses unavailable columns. PDF originals are preserved byte-for-byte; no extraction is presented as an exact provider PDF schema.

Estimate/billed/adjustment/credit and aggregator/carrier evidence remain distinct. Invoice totals, their charge rows, wallet deductions and COD deductions can overlap and are not summed as independent expenses. A wallet recharge is funding. Freight estimates and contracted-rate comparisons do not prove final billed cost. Merchant-specific prices, API/report fees, entitlements and terms remain access blocked/unverified.

## MCP discovery

The [official guide updated 25 November 2026](https://help.delhivery.com/docs/delhivery-one-mcp-setup-use-cases-example) documents company OAuth client credentials, account-specific auth/server settings and a local stdio wrapper. Candidate reads include `shipment-search`, `get-shipment-details-by-awb`, `get-awb-transit-history`, `lrn-shipment-search`, `list-client-mappings`, sale-order searches/details, pickup/location reads, exception lists, wallet information, estimates and support-ticket reads. `update-exceptions` changes NDR outcomes and is prohibited.

Public documentation does not establish machine-readable tool argument schemas, page/cursor contracts, maximum history, deletion/consistency guarantees, stable client-mapping identifiers or complete financial ledgers/remittance/invoice reads. These are **access blocked/unverified**, not a reason to execute unrestricted discovery. The older setup article's read-only wording is insufficient assurance given operational tools in the current inventory. Agent 1 and reviewer approval of isolated server/auth hosts, typed immutable read allowlists, account binding and bounded pagination is required before any MCP implementation. No MCP is connected here; Maps MCP is a separate geospatial product.

## Verification and live blockers

`node --import tsx scripts/research/delhivery-tests.ts` runs 17 groups including `runAdapterContract` for genuine and synthetic variants, canonical endpoint/header checks, optional Client parsing, account/tenant/report authorization, explicit write-capable exception, arbitrary-AWB refusal, wrong token/reference mismatch, empty reports, partition/cursor integrity, rate limits/gaps, large lossless IDs, native event order and shared PII masking. Genuine default HTTPS and provider gate refusal is tested without opening a network connection. Standard worker/Explorer/report tests are in the root completion suite.

Live blockers remain: recorded merchant and write-capable credential approvals; actual account/client ownership validation; native export/header/units/period checks; provider retention and accessible counts; complete financial documents; enterprise entitlements if required; and separately approved MCP isolation if pursued. None is silently promoted to live verified. No merchant connection, booking, NDR action, financial payment, stock movement, deployment or merge is performed.
