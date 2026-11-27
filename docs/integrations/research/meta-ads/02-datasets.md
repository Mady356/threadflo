# Dataset dictionary and native relationships

The source hierarchy is owning business → ad account → campaign → ad set → ad → creative. Creatives also refer to Pages, Instagram identities, images/videos, destinations, catalogs and product sets. Those references are edges, not proof of ownership, delivered impressions or product-level spend. Numeric source IDs remain text, including IDs larger than JavaScript's safe integer range.

Advertiser identity is the account buying delivery; merchant identity is the separately consented Threadflo research tenant; billing identity is the legal entity/credit line paying invoices. Equal names do not establish equality. `business_id` must match the returned account's owning business. An agency with delegated access is not automatically the merchant or bill payer.

## Implemented datasets

| Key | Native object/identity | Evidence and relationships |
| --- | --- | --- |
| `ad_account` | `act_<id>` | Account/business identity, status and disable reason, currency, time zone, balance, spend cap, amount spent, prepay/funding metadata. Cumulative financial fields are not period expenses. |
| `promote_pages` | Page `id` | Promotable Page name/category/link; does not enumerate all business assets or organic posts. |
| `pixels` | Pixel/dataset `id` from `adspixels` | Existing name/configuration/last-fired metadata; no event payloads, event submission or tracking deployment. |
| `campaigns` | Campaign `id`, `account_id` | Objective, statuses, buying/bid strategy, budgets/caps and schedules. |
| `adsets` | Ad-set `id`, campaign parent | Budgets/bids, billing/optimization/destination, promoted object, attribution spec, targeting configuration, schedules. Audience IDs may be present in configuration; membership is never requested. |
| `ads` | Ad `id`, campaign/ad-set parents | Status, creative reference, conversion/tracking configuration. |
| `adcreatives` | Creative `id` | Body/title/CTA, image/video IDs, links, URL tags, story spec/carousel children, asset-feed alternatives, product-set reference and existing-post identity. Definition only. |
| `adimages` | Account-scoped image `hash` | Metadata/dimensions/URL and shared original-byte document retrieval within the narrow declared CDN rule. |
| `advideos` | Video `id` | Title/length/timestamps/picture; no original video bytes. |
| `activities` | Event-time/type/object plus hash of actor/app/object type/extra data | Provider change events/extra data, with actor identity masked. Indistinguishable duplicate native events cannot be separated. Provider retention/completeness are not guaranteed. Synthetic billing events exercise evidence handling; they do not prove a reliable financial ledger API. |
| `insights_account_daily` | Composite report-row identity | Account × day spend/delivery/actions. |
| `insights_campaign_daily` | Composite report-row identity | Campaign × day. |
| `insights_adset_daily` | Composite report-row identity | Ad set × day. |
| `insights_ad_daily` | Composite report-row identity | Ad × day; requested `7d_click`, `1d_view` keys. |
| `insights_ad_daily_1d_click` | Composite report-row identity | Ad × day; requested `1d_click` key. `value` still follows the returned effective ad-set setting. |
| `insights_ad_daily_by_window` | Composite report-row identity | Ad × day with separate `1d_click`, `7d_click`, `28d_click`, `1d_view` keys where returned; never sum overlapping windows. |
| `insights_ad_age_gender` | Composite report-row identity | Aggregate ad × day × age range × gender. |
| `insights_ad_country`, `insights_ad_region` | Composite report-row identities | Country and region are separate datasets; different conversion availability. |
| `insights_ad_placement` | Composite report-row identity | Platform × placement × impression device; enablement can affect availability. |
| `insights_ad_device_platform` | Composite report-row identity | Mobile/desktop device platform. |
| `insights_ad_hourly` | Composite report-row identity | Advertiser-time-zone hour; no reach/frequency requests. |
| `insights_ad_product` | Composite report-row identity | Product breakdown for supported dynamic catalog reporting; offsite rows may lack product dimension. |

The [official reference](https://developers.facebook.com/docs/marketing-api/reference/v27.0/) describes the ad-account/campaign/ad-set/ad/creative objects. Exact requested fields live in `META_EDGES`, `ACCOUNT_FIELDS` and `META_REPORTS` in the adapter; payloads remain native JSON. Fields absent from a response are not synthesized.

## Collection declarations

Configuration lists are current-state reads, with no verified incremental filter or snapshot guarantee. Re-fetch full lists. Explicit `DELETED` statuses become tombstone state; archive stays present. Disappearance alone never proves deletion. Account closure is retained as cancellation state. List responses may omit unsupported fields or inaccessible nested assets; local provenance indicates response limitations without filling fields.

All lists use provider cursor pagination; no invented total. A continuation must carry a usable provider cursor, and the adapter reconstructs an allowed URL rather than following an arbitrary provider `next` link. Resume cursors bind the connection account, dataset and report configuration. Source errors remain errors rather than empty successful pages.

Insights use bounded explicit range runs, at most 93 inclusive days. Full runs use the adapter's rolling 28-day completed-date policy, frozen in the cursor for reliable resume. These are adapter policies, not claims about Meta's maximum per-request day count. Reports have no snapshot consistency, deletion feed or trustworthy incremental high-water mark. Earlier values remain native versions/observations.

Sensitive paths include activity actors, owner/funding details, custom-audience references and measurement settings. No viewer/person record is imported. Native targeting configuration is not an inference about the actual purchasers of a product.

## Investigated but unimplemented

Business portfolio/all-account discovery, connected Instagram enumeration, catalog and product-set membership, catalog retailer/SKU fields, invoices/credits/refunds/tax documents, actual delivered creative asset combinations, original video bytes and organic insights remain documented-only/access-blocked/unavailable as classified in the main matrix. Missing capability is not presented as an empty merchant dataset. They require separate permission/access decisions, not silent elevation to broader scopes.
