# Shopify — first actual trial

## Setup (29 November 2026)

| Item | Value |
| --- | --- |
| Dev store | `threadflo-test-textiles.myshopify.com`, `gid://shopify/Shop/110839693598`, development store (`partnerDevelopment: true`), USD, America/New_York, organization 250826960 |
| Research app | **Threadflo Research (test)**, client ID `554265a1552d25571e9a587ed38ee7be`, scopes `read_products,read_orders,read_locations,read_inventory`, not embedded, legacy (authorization-code) install flow, app URL `https://research.localhost:8443`, redirect `https://research.localhost:8443/api/internal/research/oauth/callback` (Shopify accepted the `.localhost` host), version `trial-1` |
| Seeding app | **TTT Seeder (test)**, client ID `eef96669f4d7e70fe5c7f6f1c14ffde7`, write scopes for products, inventory, locations, orders and merchant-managed fulfillments, installed only on the dev store. 24-hour client-credentials tokens. Uninstall after the trial. |
| Protected customer data | Seeder: protected customer data, reason "Store management" (development-store draft, no review). The research app reads only `customer { id }` and needs the same level-1 selection before collecting `orders`. |
| Seeded data | 2 TTT locations, 5 products / 9 variants, 6 orders. TTT-1003 partially refunded 1299.00; TTT-1004 cancelled and refunded 999.00; TTT-1005 has two parcels, one without tracking; TTT-1006 is pending with a line that has no SKU. 5 fulfilments. Totals match `expected-results.json` (USD 2396.00, 3248.10, 2297.00, 999.00, 5545.00, 449.00). |
| Seeder fixes found by the real API | Orders adopted by tag after an interrupted run; refunds need `@idempotent(key:)` on API 2026-10; split shipments continue from `IN_PROGRESS` fulfillment orders. |

## Authorization package awaiting owner approval

| Record | Exact values |
| --- | --- |
| Release | commit `3990e2a261087a0164a918e42fe4dc164e684ea5`, build digest `sha256:9389783254d424e66f111b139abb49259be8eddaf311cec0009d476f780aee7f`, worker login `rw_3990e2a26108`, reviewer verification `local-verify:sha256:5607c83911c72c46af5c11f988cb6baf25bf48ed8dc2212f74db0bacbcb821cc` (zero problems; egress allowlist = the shop host only) |
| Deployment | environment `local-mac-ttt`, expires 24 hours after recording |
| Tenant | `Threadflo Test Textiles (Shopify dev store)`, consent reference `owner-chat-2026-11-29-shopify`, consent 7 days, retention until 2026-12-31 |
| Researcher grant | owner (`594d5bb8…`), `read, manage, import` on this tenant, 7 days |
| Provider approval | `shopify.research`, adapter 0.2.0, account `gid://shopify/Shop/110839693598`, origin and token origin `https://threadflo-test-textiles.myshopify.com`, datasets `shop` (full) and `orders` (updated-at window 2026-11-29 to 2026-11-30, exclusive end), enrollment open 30 minutes, expires 24 hours |
| Live reference | `shopify-ttt-2026-11-29`; session with `RESEARCH_LIVE_PROVIDERS=shopify.research` and egress to the shop host only |
| Provider calls admitted | authorization-code token exchange, refresh, `ShopIdentity`, `Shopify_shop`, `Shopify_orders` with `updated_at:>='2026-11-29T00:00:00.000Z' updated_at:<'2026-11-30T00:00:00.000Z'`, and nested pages of those orders. Nothing else. |
| Timing | Enrollment and `shop` right away. The adapter refuses windows that end in the future, so `orders` for 2026-11-29 runs after 00:00 UTC on 30 November (within the 24-hour approval). |
| Expected first dataset | 6 orders, matching the table above |

## Progress (29 November 2026)

- Owner approved the package as written. The research app's protected customer data was selected (reason "Store management", no name, email, phone or address fields; development-store draft). Recorded: tenant `ab28fc85…`, grant, deployment for `3990e2a2`, approval `82e8a75b…`, live reference `shopify-ttt-2026-11-29`.
- **Enrollment (19:17 UTC):** `oauth_connect` succeeded. Connection `cd93ba36…` = `gid://shopify/Shop/110839693598`, host `threadflo-test-textiles.myshopify.com`, granted exactly `read_products, read_orders, read_locations, read_inventory`. Two egress connections, both to the shop host. Bound by the owner.
- **`shop` collected (19:19 UTC):** 1 record, matching the dev store (USD, America/New_York, taxes not included). Collected three times (repeated clicks): the second and third runs created **0 new versions**, so deduplication holds on the real Shopify API. 8 egress connections in total, all to the shop host, none refused.
- The collector and proxy were stopped until `orders` can run. The adapter refuses windows ending in the future, so the 2026-11-29 window runs after 00:00 UTC on 30 November, within the 24-hour approval.

## First actual trial — results (30 November 2026, 00:17–00:20 UTC)

**Outcome: passed, with one adapter finding.** Release `3990e2a2` re-verified with zero problems at 00:03 UTC (`local-verify:sha256:f6333520…`).

| Check | Result |
| --- | --- |
| `orders` range 2026-11-29..2026-11-30 | Run `16bb51f5…`: 2 pages, **6 records**, 6 new versions. TTT-1001…1006 match `expected-results.json`: current totals 2396.00, 3248.10, 998.00 (2297.00 less 1299.00 refund), 0.00 (cancelled, refunded), 5545.00, 449.00 USD; 5 fulfilments; TTT-1005 has one parcel without tracking; TTT-1006 line has no SKU; TTT-1004 stored as `cancelled`. |
| Status | `partially_completed`, 4 `provider_truncated` gaps (finding 1). No nested connection reported `hasNextPage: true`. |
| Egress | 8 connections, all to the shop host, all during the orders run. None after any refusal. |
| Out-of-window range (2026-11-28..29) | Refused before any provider call ("collection window or operation is outside the trial approval") |
| Out-of-scope dataset (`locations`) | Refused before any provider call ("dataset or credential epoch is outside the trial approval") |
| Provider approval revoked (00:19:39) | Next `shop` collection refused ("no current account-specific approval") with no egress |
| Emergency stop | Collector and proxy stopped; 0 active approvals. Evidence retained (7 versions: 1 shop, 6 orders). |
| Operator error | A session started with idle timeout 900 s crashed at start-up (limit 300 s); no effect on data. |

### Findings

1. **`customer { id }` makes every orders page a partial GraphQL response.** Each order's `customer` is null although the seeder attached customers, so Shopify returned a field-level error (most likely access denied without `read_customers`, which this trial deliberately excludes). The adapter then marks every order `partial` and the run `partially_completed`, and stops paging nested connections on partial roots. Here no nested page was missing, but on real stores line items beyond the first page would be silently skipped. Fix: drop `customer { id }` when `read_customers` is not granted (or treat a known access-denied path as a declared omission), and record the GraphQL error codes and paths in run issues — they are not persisted today, so the cause above is inferred.

**Finding 1 fix (after the trial, not yet exercised live):** `customer { id }` on orders, draft orders and abandoned checkouts is now `customer @include(if: $withCustomer) { id }`, with `withCustomer` true only when the install holds `read_customers`; withheld records carry provenance `customerWithheld: true`. A truncated page now reports `Shopify GraphQL errors: <CODE> at <path>` (codes and index-free paths only, never messages) as the run-issue detail. Regression checks in `commerce-tests.ts` (fixture flags `noCustomers`, `customerDenied`). The adapter stays 0.2.0; a new release digest is needed before any further Shopify trial, and the `@include` query has not been validated against Shopify's live schema.

### Owner clean-up

- Uninstall **TTT Seeder (test)** and **Threadflo Research (test)** from the dev store.
