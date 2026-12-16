# Minimal Shopify storefront evidence profile

`lib/server/storefront-shopify-profile.ts` prepares a separate, unregistered **read-only** Admin GraphQL profile for product/variant investigation. The existing comprehensive research adapter remains unchanged. Its `read_orders` validation is unsuitable as a prerequisite for investigating a public product page.

## Scope and reusable infrastructure

The new profile requires only **`read_products`**, with the existing `2026-10` API pin. It reuses the research `AdapterManifest`, exact connection-host validation, host-owned guarded HTTP client, persisted named-query allowlist, source-native lossless JSON handling and explicit source versions. The [ProductVariant reference](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/ProductVariant) documents `read_products`; the [products query](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/products) describes product/variant fields and pagination. These official references were opened on 11 December 2026 and redirect to pages labelled `2026-10 latest`.

No order, customer, financial, theme, pixel or application-installation scope is required or queried. No write mutation is included. The profile refuses a credential with non-read grants and rejects ad-hoc GraphQL, cross-host requests and mutations through the existing guards. There is no broadening of the original research adapter or its write guard.

Before a read, a server-owned grant must match the current business, store, provider account and exact `myshopify.com` host and remain unexpired. The provider must confirm the same shop identity. Key presence, a public link or a previous disposable account does not grant merchant access. Missing `read_products` returns an explicit missing-capability result and makes no product request.

## Returned evidence and missing capabilities

One bounded page returns exact Shopify product and variant GIDs, selected options, displayed/native price strings normalized to integer minor units where supported, currency, provider-reported `availableForSale`, public URL references, source `updatedAt`, and the native product payload. Public URLs remain references; they do not authorize the browser to inspect that domain.

- Products are bounded to at most 10 per call; variants to 20 per product and collections to 10. Root and nested truncation are explicit. Unseen variants cannot be declared absent or nonqualifying.
- INR, USD, EUR and GBP use the current exact two-decimal normalization path. Other currencies retain their native code/payload while normalized minor-unit prices stay unavailable until the precision contract is implemented.
- Provider `availableForSale` is not a numeric Threadflo available-to-sell balance. Actual available/reserved quantities stay `null`; a separately approved inventory profile and mapping are needed. Reservations are never subtracted twice.
- Product descriptions, public specifications and media are source claims. They do not become merchant-confirmed measurements, verified material facts or operational authority. Those fields stay unavailable.
- A default shop currency/price is not proof of every market's price, tax treatment or sales-channel publication. Market, channel and canonical product/variant mappings need authorized validation.
- GraphQL field errors refuse the partial result instead of promoting incomplete facts. Rate limiting is explicit. No live fixture silently fills missing fields with guessed zeroes or defaults.

The profile is not registered for live collection and was not given a real merchant token. Existing identity-broker, consent, lease/revocation, retention and release gates must be integrated before a real read. A merchant-approved public read-only browser target can operate separately, without any Shopify API token; the public domain approval and site policies still apply.

## Verified and pending

`node --import tsx scripts/storefront-v2-shopify-tests.ts` exercises the real profile using the existing guarded HTTP with synthetic responses: minimal scopes, missing capability, exact variant values, missing stock/measurement truth, scope/account/host/expiry denial, write-scope rejection, pagination partiality, currency uncertainty and GraphQL errors. **Live Shopify calls: zero.**

Real-store prerequisites: explicit merchant/store consent, exact public origin and account mapping, least-privilege app access, current scope verification, and a protected read-only host/credential owner. No merchant-authorized real storefront was available to this implementation. Real Shopify API compatibility, market-specific prices and live theme behaviour remain unverified.

Theme draft creation, app installation, writes, approval-gated apply/publication, verified restoration and consented outcome instrumentation remain outside this profile. V1 local previews are reconstructed demonstrations, never a faithful copy of a live theme. See the retained [V1 Shopify boundary](../storefront/shopify-boundary.md).
