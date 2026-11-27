# Metrics, aggregate breakdowns and attribution

The adapter preserves native decimal/count strings and action arrays. It does not normalize marketing metrics into operational sales or accounting entries. Field presence means reported; field absence means unavailable/not reported. Explicit `"0"` is different from an absent field. An absent action type, cell or empty report does not establish zero activity, especially with suppression, incompatible attribution or unavailable breakdowns.

## Metric dictionary

| Field or action type | Research interpretation | Aggregation rule |
| --- | --- | --- |
| `spend` | Delivery spend in `account_currency` for this report scope | Sum only disjoint dates/objects of the same currency and compatible configuration; do not add hierarchy totals. |
| `impressions` | Reported ad deliveries | Add only mutually exclusive report slices. |
| `reach` | Estimated deduplicated accounts reached | Non-additive across ads/days/cells. |
| `frequency` | Average exposures for reached population | Non-additive; do not average daily ratios. |
| `clicks` | All reported clicks | Different from link/outbound clicks; preserve definition. |
| `inline_link_clicks`, `outbound_clicks` | Link clicks and outbound-click action stats | Not interchangeable; do not sum with all clicks. |
| `actions:landing_page_view` | Reported landing-page view action | Not equivalent to website session or product view. |
| `actions:post_engagement` | Aggregate engagement action category | May overlap component actions. |
| `video_*_watched_actions`, `video_play_actions` | Native video progression/ThruPlay statistics | Preserve each definition; percentile buckets overlap. |
| `offsite_conversion.fb_pixel_view_content` | Reported offsite product/content view action | Configuration/measurement-dependent; not catalog identity evidence. |
| `offsite_conversion.fb_pixel_add_to_cart` | Reported offsite add-to-cart action | Not an independent inventory event. |
| `offsite_conversion.fb_pixel_initiate_checkout` | Reported offsite checkout action | Not a completed order. |
| `offsite_conversion.fb_pixel_purchase`, `omni_purchase` | Purchase action families with different scopes | Never sum aliases/families as separate purchases. |
| `action_values` | Native value per action type/window | Currency and measurement/attribution must match before comparison. |
| `cpc`, `cpm`, `ctr`, `cost_per_action_type` | Provider cost/rate observations | Non-additive. CPC uses its specific click denominator; CPM is per thousand impressions. |
| `purchase_roas` | Provider-attributed value/spend measure | Non-additive; not verified merchant profitability. |
| `onsite_conversion.messaging_conversation_started_7d`, `onsite_conversion.messaging_first_reply` | Example messaging-ad action names retained if returned | Aggregate campaign outcomes only; no messages, recipients or content. Exact definitions remain account/API dependent. |

Field names and action structures are documented by [Ad-account Insights](https://developers.facebook.com/docs/graph-api/reference/adaccount/insights/) and [Ads Action Stats](https://developers.facebook.com/docs/marketing-api/reference/ads-action-stats/). The list is a requested coverage map, not a claim that all campaigns emit every action. Preserve unknown source action types without mapping them to purchases.

## Requested and effective attribution are separate

Since June 10, 2025, Meta's [Insights best practices](https://developers.facebook.com/docs/marketing-api/insights/best-practices/v2.9/) state that `action_report_time` and `use_unified_attribution_setting` are ignored. The effective `value` follows ad-set attribution; action time is mixed: on-Meta actions use impression time, off-Meta actions use conversion time. The adapter does not pretend it can force impression-time reporting by sending an ignored parameter.

Requested `action_attribution_windows` expose named window keys where supported. Preserve those keys alongside `value` and the returned `attribution_setting`. A `1d_click` request is not proof that every `value` in that response was recomputed under one-day click attribution. Fixture totals follow a declared synthetic ad-set setting; they do not predict live values.

One-day click is nested within seven-day and 28-day click windows; multiple window values are alternative views of attribution. Do not add them. View-through attribution does not prove a click. Conversion configuration, cross-device/modelled reporting, source deduplication, delayed conversions, refunds, purchase-family definitions and the merchant's own attribution policy all affect comparisons.

Meta's generated schema still enumerates long view windows. This adapter intentionally omits `7d_view` and `28d_view`; the linked removal announcement could not be fetched directly during this run. Historical reports with different availability/semantics must remain distinguishable. Unavailable window keys are not filled with zero. No claim is made that a Meta-attributed purchase uniquely matches a paid Shopify order.

## Supported local breakdown policy

| Requested combination | Local policy and caveat |
| --- | --- |
| No breakdown | Account/campaign/ad-set/ad daily definitions. |
| `age`; `gender`; `age,gender` | Aggregate ranges/categories only. No individual inference. |
| `country`; `region` separately | Region has off-Meta conversion limitations. |
| `publisher_platform`; `publisher_platform,platform_position` | Supported by the local compatibility allowlist; fixed reports request the declared combinations. |
| `publisher_platform,platform_position,impression_device` | Fixed placement report; some accounts require enablement and may return no rows. |
| `device_platform` | Separate device-platform report. |
| `hourly_stats_aggregated_by_advertiser_time_zone` | Separate hourly report; no reach/frequency/video fields requested; 13-month local/source limit. |
| `product_id` | Separate dynamic-product report; offsite conversion dimension can be absent. |
| Arbitrary age × geography × device permutations; standalone impression device | Refused by the local allowlist; refusal does not claim Meta universally forbids the combination. |
| Dynamic asset combinations, audience-time-zone hours, frequency distribution, creator handles | Documented possibilities outside the implemented dataset set. |

The [breakdown guide](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/breakdowns) marks breakdown values estimated. Region/hourly Type-1 combinations omit unsupported off-Meta metrics; product Type-2 reporting may return offsite web totals without the product dimension. Hourly unique fields are unsupported and can return placeholder zero, so the adapter does not request them.

The [2026 out-of-cycle notice](https://developers.facebook.com/documentation/ads-commerce/marketing-api/out-of-cycle-changes/occ-2026) adds a separate access concern: since August 6, some accounts need enablement for impression-device combinations, audience-time-zone hours and frequency distribution. Without enablement, both sync and async can return no results. After enablement, async supplies older history. An empty placement report is therefore an availability investigation, not a finding that a placement had no delivery. The adapter does not enable anything.

Suppression may omit entire small cells. This fixture simulates omission to verify preservation; its numeric threshold is synthetic and is **not** a claimed Meta privacy threshold. Never reconstruct omitted individuals or smaller cells by subtracting reports. Do not add a per-person table, follower collection, customer demographic inference or private-message route.

## Historical bounds and revisions

The [Insights reference](https://developers.facebook.com/docs/graph-api/reference/adaccount/insights/) limits maximum history to 37 months. Provider documentation describes 13-month reach/frequency restrictions for old breakdown requests and separately 13-month hourly history; absence is not zero. Meta's best practices describe frequent refreshes and a 28-day revision period, with post-campaign updates. Retain earlier observations instead of assuming immutability.

The adapter's maximum run is 93 inclusive dates; split larger retrieval into separate explicit bounded runs. Each run is a period report with the account's reporting dates/time zone retained. Future dates are refused locally; an explicit range including today can be incomplete. Full-mode defaults use the last 28 completed dates in the validated account time zone, falling back explicitly to UTC only if no zone is supplied. Activities have a separate UTC-calendar local range policy. These defaults are adapter policies, not a guarantee that the provider has finished processing the selected dates.

## Async Insights investigation and shared-contract issue

Meta's [asynchronous guidance](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/best-practices#asynchronous) creates a report with `POST /act_<id>/insights`, polls its report-run object, then reads/paginates `GET /<report_run_id>/insights`. Report generation is a provider action even though its output is analytic. **No POST is declared by this adapter.** A too-large synchronous report fails clearly and must be split; it does not fall back through an undeclared call.

A future narrow proposal to Agent 1 should define an exact report-submission endpoint, fixed body schema/fields/ranges, no campaign-write parameters, account-bound job identity, idempotency/retry behavior, bounded polling and cancellation/timeout semantics. Reuse the shared pending contract only after review. This report proposes no generic POST exemption and changes no shared guard.
