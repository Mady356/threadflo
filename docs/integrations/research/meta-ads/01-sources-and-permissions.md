# Official sources, version pin and permissions

Reviewed 2026-11-27. Links below are official Meta documentation. Meta moved many `/docs/` routes to `/documentation/`; reference schemas and prose can disagree. An enum's presence is not proof that a metric is available for every account/date.

## Version matrix

| API version | Official Marketing changelog | Adapter policy |
| --- | --- | --- |
| v27.0 | Released November 4, 2026; available-until TBD | Explicit pin in every Graph request and report definition |
| v26.0 | Released July 29, 2026; available-until TBD | No implicit fallback |
| v25.0 | Released February 18, 2026; available until February 23, 2027 | Not used |

Source: [Marketing API changelog](https://developers.facebook.com/documentation/ads-commerce/marketing-api/marketing-api-changelog). The general Graph-version table displayed different older-version expiry information; use the Marketing-specific changelog for this integration. Pinning a version does not freeze out-of-cycle semantics.

## Permission-to-dataset matrix

| Permission or role | Dataset or purpose | Current adapter |
| --- | --- | --- |
| `ads_read` plus authorized access to the ad account | Ads Insights; account and ad-object read edges subject to provider access | Only required permission; every implemented field/edge still needs live validation |
| `public_profile` | Incidental Facebook Login default | Accepted; no person profile dataset fetched |
| `business_management` | Business Manager portfolio/asset APIs; business invoice route | Refused: broad read/write business authority; no business enumeration or invoice calls |
| `catalog_management` (dependent on business access) | Catalog item/product-set reads through Catalog APIs | Refused: includes catalog writes; ad-side references are preserved instead |
| Finance role and eligible credit-line/monthly billing arrangement | Business invoices | Access blocked; not supplied by `ads_read` alone |
| `read_insights`, `pages_read_engagement`, Page ANALYZE task | Organic Facebook Page/post insights | Discovery only; not accepted for this paid-ad adapter |
| `instagram_basic`, `instagram_manage_insights` (Facebook/Unified Login routes) | Organic professional-account/media insights | Discovery only; not accepted here |
| `instagram_business_basic`, `instagram_business_manage_insights` (Instagram Login route) | Organic professional-account/media insights on Instagram route | Discovery only; no `graph.instagram.com` endpoint allowed |
| `ads_management`, `ads_mcp_management`, Page/Instagram publishing, messaging and lead permissions | Campaign/business writes, messages or leads | Refused; unknown extra grants are also refused |

The [permissions reference](https://developers.facebook.com/documentation/development/permissions) describes `ads_read` as enabling reporting and also Server-Side API access. Accordingly, scope naming alone does **not** prove a token incapable of submitting events. The exact endpoint/method guard is the enforcement boundary: no event, audience or advertising mutation endpoint is declared. The same reference describes `business_management` and `catalog_management` as write-capable. This phase adds neither.

## App review and access tiers

The [Marketing authorization guide](https://developers.facebook.com/documentation/ads-commerce/marketing-api/get-started/authorization) distinguishes permission access levels from rate-limit tiers. Other advertisers' accounts need advanced permission access through App Review. Marketing API tiers are now Limited and Full access; Limited is for development. Current Full-access qualification includes 500 successful calls in 15 days and an error rate below 15% over the last 500 calls. These are provider requirements, **not a reason to generate live calls during fixture work**.

Advanced access requires Business Verification; data handling questions and annual Data Use Checkup may apply. Prepare a permission-specific use case and a working review demonstration, privacy policy, deletion process and test instructions. Do not request `ads_management` to make a reporting review easier. Exact app status, approved permissions and review outcomes remain access blocked because no app dashboard was connected.

## Official reference ledger

| Reference | Evidence used |
| --- | --- |
| [Marketing API reference](https://developers.facebook.com/docs/marketing-api/reference/v27.0/) | Versioned root nodes and hierarchy |
| [Ads Insights overview](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights) | `ads_read`, object levels, synchronous reads |
| [Ad-account Insights reference](https://developers.facebook.com/docs/graph-api/reference/adaccount/insights/) | Reporting fields/parameters, 37-month maximum, report-run response |
| [Insights limits/best practices](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/best-practices) | Rate/load limits, asynchronous reports, historical reach, revisions and action-time changes |
| [Insights breakdowns](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/breakdowns) | Combinations, estimates, hourly and off-Meta limits |
| [2026 out-of-cycle changes](https://developers.facebook.com/documentation/ads-commerce/marketing-api/out-of-cycle-changes/occ-2026) | Account enablement for selected breakdowns; new creator breakdown |
| [Business Manager get started](https://developers.facebook.com/docs/business-management-apis/business-manager/get-started/) | Monthly invoice arrangement, finance role and business invoice read route |
| [Business asset management](https://developers.facebook.com/docs/business-management-apis/business-asset-management/overview) | Business-asset permissions are broader than ad reporting |
| [Instagram insights](https://developers.facebook.com/documentation/instagram-platform/insights) | Organic account/media insights, login-specific permissions and restrictions |
| [Page insights](https://developers.facebook.com/docs/graph-api/reference/insights/) | Page insights requirements, history, aggregation restrictions and metric deprecations |

Some individual version/detail routes returned Meta rate limits or inaccessible responses during research. The [October 16, 2025 metric-availability announcement](https://developers.facebook.com/blog/post/2025/10/16/ads-insights-api-metric-availability-updates/) could not be fetched directly (429); its precise January 12, 2026 removal notice therefore remains an official-reference access limitation. The adapter conservatively does not request `7d_view` or `28d_view`. The current generated reference still lists them; no live support claim is made from that enum.

## Costs

No per-request price was established from the reviewed official reporting documentation. Do not read that absence as a contractual free-service guarantee. This phase costs only local compute/storage and research effort; no ads or paid provider services were purchased. Future operating costs include worker/network/storage, source retention/backfills, access-review maintenance, signed-asset handling and staff reconciliation. Ad delivery spend, taxes, WhatsApp business messaging charges and optional connector fees are separate categories; fetching aggregate messaging-ad metrics does not send a WhatsApp message.
