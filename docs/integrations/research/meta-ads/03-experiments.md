# E01–E15 research and experiment matrix

All advertiser names, tokens, campaign data, financial events, product candidates and delivery metrics in executable experiments are generated fixtures. A successful fixture assertion establishes implementation behavior, not merchant results or Meta production endpoint compatibility. Generated evidence under `evidence/` and the provider test output record the actual checks run. No experiment is live verified.

| ID | Question and fixture experiment | Research disposition | Live experiment blocker |
| --- | --- | --- | --- |
| E01 | Connect two ad accounts under one business and a third under another; validate business/account/time-zone/currency isolation and inaccessible-account refusal; fetch Page/pixel metadata | Synthetic verified for account/configuration path. Full portfolios, all connected Instagram assets and catalogs remain access blocked | No real account consent, app/access review or authorized credential; broader discovery not enabled |
| E02 | Fetch/paginate campaigns, ad sets and ads; preserve IDs/statuses/parents, budgets/bids/schedules/targeting and deleted status | Synthetic verified. Activities provide possible changes, not a complete historical snapshot | Authorized ad hierarchy/history unavailable |
| E03 | Fetch creative copy, CTAs, destinations, carousel and dynamic asset/product references; retrieve image bytes through shared documents | Synthetic verified for definitions and image transport. Delivered combinations/video originals unavailable | Live asset permission/CDN coverage and source creative variants unverified |
| E04 | Test product destination candidate matching, ambiguous/unmatched cases, dynamic product-set and multi-product preservation | Synthetic verified candidate logic; actual catalog items/retailer IDs/membership access blocked | Authorized catalog/Shopify exports and identifier conventions absent |
| E05 | Retrieve four daily hierarchy levels with bounded date ranges, cursor resume and old-history checks | Synthetic verified retrieval. Provider history limits documented only | No authorized history; synchronous source capacity not established |
| E06 | Inspect delivery, engagement, video, view-content, add-to-cart, checkout, purchase/value/cost arrays and absent metrics | Synthetic verified preservation and absence semantics. Campaign-dependent availability remains uncertain | No source measurement configuration or actual campaign metric coverage |
| E07 | Exercise allowed age/gender/geography reports, incompatible combinations, estimates and omitted small cells | Synthetic verified aggregate handling. Suppression threshold is synthetic; source limits documented only | Account/date-specific suppression and availability cannot be tested |
| E08 | Retrieve placement/platform/device/hourly report definitions; ensure hourly unique metrics omitted | Synthetic verified. Impression-device account enablement is documented only | Source breakdown enablement/retained history unavailable |
| E09 | Compare different requested attribution windows/periods; preserve distinct IDs, requested keys and effective setting/time/currency | Synthetic verified identity and metadata. Different marketing/sales totals are not claimed as merchant discrepancies | Matched authorized Ads Manager/Shopify periods/configuration absent |
| E10 | Re-fetch identical report after fixture delayed-conversion change; verify earlier native versions/observations survive | Synthetic verified revision behavior | Actual Meta revision timestamps/values not observed |
| E11 | Inspect campaign/UTM candidate references against fixture campaign/product evidence; refuse verified-sale inference | Synthetic verified reference analysis; real sales comparison access blocked | No same-tenant authorized Shopify orders/source references or cross-agent merchant dataset |
| E12 | Compare synthetic daily spend with overlapping billing evidence; flag duplicate-cost risk; retain currencies/tax/credit unknowns | Synthetic verified risk analysis. Invoice/tax/credit/refund APIs and exports documented only/access blocked | Eligible monthly invoice/finance role, original billing documents and accounting/payment evidence absent |
| E13 | Preserve messaging-conversation/first-reply aggregate action types; deny conversation/message endpoints | Synthetic verified aggregate path. No individual recipients or messages | Live campaign metric availability unverified; messages excluded regardless of access |
| E14 | Assess organic account/media/post/reel insights, growth, product references and overlap with advertising | Documented only in [organic discovery](07-organic-discovery.md); no organic adapter | Separate scope/permissions/authorization and current per-metric verification required |
| E15 | Validate minimum-grant policy, permission rejection, endpoint/query guards, expiry/revocation errors, rate limits; research history, tiers/review and costs | Synthetic verified local guards/errors; official platform requirements documented only | App review, business verification, actual token/app/account status and quotas uninspected |

## Acceptance evidence map

The provider suite must assert the following through the real adapter/guard, and shared-engine end-to-end paths where applicable:

- Two-business/three-account isolation; unauthorized account and business mismatch; foreign-row/identity and cursor rejection.
- Missing or excessive permissions, including campaign-write grants; undeclared POST/budget/event/audience/message operations; undeclared query names and paths; no provider/business-data writes.
- Expired/revoked token, rate limits/transient errors, bounded windows, calendar validity and reliable pagination; no arbitrary `paging.next` URL following.
- Missing metrics versus explicit zero, estimated/suppression uncertainty, unsupported breakdown combinations and non-additive metrics.
- Attribution window, effective setting, requested interval, row interval, currency/time-zone and semantic-definition identity separation; repeated identical-scope history with metric revisions.
- Dynamic product-set and carousel relationships without automatic merge or spend allocation; original image bytes/checksums and no bearer token sent to CDN.
- Billing/spend overlap evidence and no automatic expense addition; aggregate messaging with no conversations; documented-only organic discovery.
- Existing shared collection, native versions/observations, profiling, comparisons and Explorer exercised without provider-specific changes to the core.

Run `runAdapterContract` as part of the provider suite, the provider end-to-end test against a throwaway local database, and `npm run test:research`. Actual commands/counts/exit status, generated experiment JSON and screenshots are recorded in the delivery evidence. Blocked/documentation-only items are excluded from any claim that fixture tests verified live capabilities.

## Reproducibility and boundaries

Fixtures use synthetic `SYN-*` markers, generated accounts and deterministic product/metric cases. Relative reporting dates permit bounded-window tests around the execution date; this means fixture values are test inputs rather than a frozen merchant time series. Use exact saved observations to compare runs; do not extrapolate performance from generated values. Temporary test database/server configuration is local test infrastructure only. No live Meta transport, OAuth credential, ad account, operational sales record or accounting record is needed.
