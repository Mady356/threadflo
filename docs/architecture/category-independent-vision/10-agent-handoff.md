# 10 — Agent handoff

## Agent 3 — product variants, tracking modes, category attributes

Published state at the time of writing: no commits beyond the canonical checkpoint (`feature/product-operations-generalization` at `2aae4e0d`). Vision therefore references, and does not define, product attributes.

What vision needs from you:

| Item | Vision's assumption | Please confirm or correct |
|---|---|---|
| Category extension ids | `apparel.saree.v1`, `headwear.cap.v1` (from canonical 05) | Final ids |
| Cap product attribute keys | `cap.style`, `cap.panels`, `cap.closure`, `material`, `size` are the targets of `productAttributeKey` in `cap-v0` | Names, and whether size is a variant option only |
| Product vs variant level | Silhouette, structure, panels, closure, technique are product (design) attributes. Colour is a variant option; vision's photographic colour stays an observation | Agree? |
| Promotion | A person promotes a guarded vision proposal into your attribute, as Phase 6B does for sarees | Where the promotion writes for non-clothing products |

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
