# 10 — Agent handoff

## Agent 3 — product variants, tracking modes, category attributes

Aligned with Agent 3's registry `lib/products/attribute-schemas.ts` at product-ops `8855e7e2` (not yet pushed), received by session message. Protocols are keyed on `products.attribute_schema_id`. The test suite pins a snapshot of `apparel.saree.v1` and `headwear.cap.v1` and checks that every promotion target exists at the right level with a compatible type; Agent 3's branch is draft PR #58; by the user's decision #57 is not stacked on it, so the snapshot stays until #58 merges, then becomes an import.

What vision needs from you:

| Vision attribute | Agent 3 target | Mapping |
|---|---|---|
| `cap.panel_count` | product `panels` (number) | `"5"`–`"8"` → 5–8; `other` not promotable |
| `cap.closure` | product `closure` (enum snapback, strapback, velcro, buckle, fitted, elastic, none) | snapback → snapback; strapback_fabric / strapback_leather → strapback; hook_and_loop → velcro; buckle → buckle; none → none; fitted_elastic not promotable (merchant states fitted vs elastic) |
| `cap.material` | product `material` | metadata only, never from images |
| `cap.size` | variant `size` | metadata only |
| `cap.silhouette` | none | vision-only until a `style` field exists |
| photographic colour | none | stays an observation; variant `colour` is the merchant's name |
| `brand` | product `brand` | vision never fills it (brand identity excluded) |
| saree `motif.family`, `pattern.family` | none in `apparel.saree.v1` | promoted into the Product Passport by Phase 6B, unchanged |

Agreed with Agent 3: `buckle` and `none` added to `closure`; no `style` field for now (founder's taxonomy choice, candidate if Palitu needs style filtering), so silhouette stays vision-only; fitted vs elastic is merchant-stated.

Vision will not add a component CHECK, a category table or variant logic.

## Agent 1 — Connect transport and consent

- Consumed: `DocumentResult` from `lib/research/contract.ts` (`feature/connect-infrastructure` `647ff7a7`). The type is restated in `product-images.ts`; replace with an import once both branches meet.
- Needed: `fetchDocument` for Shopify `MediaImage`; `cdn.shopify.com` as a document egress rule; consent purpose `catalogue_image_intelligence` with `modelTraining: false`, `crossTenant: false`, retention; the egress host and consent id delivered alongside the bytes.
- Vision repeats the purpose, host, type, size and checksum checks defensively. Connect remains the enforcement point.

## Agent 5 — normalization and product-image relationships

- Vision passes `productExternalId`, `variantExternalId`, `mediaExternalId` through untouched and associates many occurrences with one `sha256`.
- Needed: the canonical relationship from a media external identity to product/variant, and a decision on whether a `resembles` candidate relation should exist (07). Vision will not create links.

## Founder / design

- No capture screen was changed. A cap capture flow, if wanted, needs founder review of the approved merchant capture screens.

## Next vision steps, in order

1. On approval: number and apply the draft SQL on the disposable Supabase project with the full 105–117 chain; then snapshot and generalize the two 105 RPCs.
2. Wire `admitProductImage` to Connect's document delivery behind a flag, writing `ProductImageRecord`s for the pilot merchant only.
3. Show the coverage report (read-only) — the audit's P2 item.
4. Collect labels per 08 and run the first real evaluation. Only then decide whether cap attributes are shown to anyone.
