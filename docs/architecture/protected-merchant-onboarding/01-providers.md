# Provider approval requirements

Checked against provider documentation on 30 Nov 2026. Nothing here is a production approval, and no provider was contacted.

## Shopify

Sources: [Shopify access scopes](https://shopify.dev/docs/api/usage/access-scopes) and the Admin GraphQL endpoint `2026-10` already used by the adapter.

The pilot may request only `read_products`, `read_orders`, `read_locations`, and `read_inventory`. `read_products` covers products and variants. `read_locations` is required for Location fields from API version 2024-07 and itself requires `read_inventory`. `read_orders` covers orders created in the last 60 days. Older history needs `read_all_orders` as well, and a Partner-created app needs Shopify's approval before that scope can be declared. A merchant-created custom app is the documented exception to that approval. Write scopes are refused. The shop id must be a `gid://shopify/Shop/` value and the host must be that shop's `myshopify.com` domain. OAuth callback state stays the existing single-use check. Token expiry uses the existing refresh grant. Customer data and `read_all_orders` are not in the default enrollment.

## Razorpay

Source: [Razorpay technology-partner OAuth](https://razorpay.com/docs/partners/technology-partners/onboard-businesses/integrate-oauth/integration-steps).

`read_only` is the documented scope for GET requests. `read_write` is refused. The development client is for sandbox. The production client is live data only and is not part of this change. Ordinary API keys stay refused by the existing adapter.

## Shiprocket

Sources: [Shiprocket authentication](https://apidocs.shiprocket.in/) and the API-user setup in Settings, API. The token is a JWT from `POST /v1/external/auth/login`, valid about 10 days. Access is chosen per API user as modules, not as an OAuth read scope. The docs say a valid credential affects live account data. There is no documented read-only credential. `pilotDecision` therefore returns `read_only_unproven` and does not admit a Shiprocket collection.

## Other providers

Tally, Zoho, Delhivery, and Meta stay on their existing gates. They are not pilot providers.
