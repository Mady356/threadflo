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
