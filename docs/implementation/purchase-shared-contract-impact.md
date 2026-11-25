# Purchase shared-contract and integration packet

More PR33 was freshly read at **854628c727dc05551ae560ff639c1484514b02d6**, draft/open/unmerged. Its head is unchanged from the prior review. The actual Purchase-linked Item2389:7048 and Supplier2389:7090 still FAIL visually; actual canonical navigation/identity passes. No branch was imported or overwritten.

## Reviewed proposal

[Original proposal](evidence/purchase/gap-closure-2026-11-24/more-33-purchase-reference-proposal.patch) was reviewed against current ownership. The [v2 additive patch](evidence/purchase/final-acceptance-2026-11-24/more-33-purchase-reference-v2.patch) adds only PurchaseMasterReference.tsx and local scoped CSS. It supports existing edit/section callbacks, avoiding nonexistent edit/pricing URL assumptions in v1. Canonical business logic is not duplicated. The patch is deliberately **unapplied and unwired**. Apply-check and TSX parsing pass; those checks do not certify integration or visual parity.

## Exact owner integration

| Owner path / affected route | Required opt-in change | Existing canonical contract |
|---|---|---|
| `components/threadflo/ItemMasterV2.tsx`, ItemDetail; `/more/products/[id]` | Forward a presentation context only for a verified originating Purchase, with a constrained local return route; default remains More. Do not change productId to a supplier article or create an Item Master. | Current canReadMaster/product visibility, exact product and supplier-scoped identity. Legacy `/products/[id]` stays untouched. |
| `components/passport/SharedPassport.tsx` → `PassportOverview.tsx` → `MoreItemOverview.tsx` | Owner extends the existing optional presentation through the authorized loader and chooses the proposed renderer only for the Purchase overview. Existing subview callbacks open edit, pricing, stock and activity; variant links retain exact IDs. | `PassportData.product`, `canEdit`, actual private photo URL/viewer, `useCatalogueContext`, variant IDs/codes/availability and stock errors. No fabricated prices, tax verification or counts. Missing/error data stays unknown. |
| `components/threadflo/MasterRecords.tsx`, ContactMasterDetail; `/more/parties/[id]` | After existing contact/business/entity/role checks, opt in for supplier/manufacturer only. Supply real name/code/phone/state. Keep authorized ContactEditor callback; Purchases opens existing scoped Records content, account uses `/more/parties/[id]/account`, Tax opens the existing real GST detail. | Original contact ID and metadata/GST status; exact existing account/record services. Do not infer State from a city string or turn unknown GST into unregistered/verified. Other party kinds/default tabs stay unchanged. |
| Purchase history/canonical links | After shared owner lands support, Purchase may append its validated context and explicit recorded Purchase return ID to existing canonical links. No new Purchase-only master route or business logic fork. | `PurchaseEntryHistory`, current linked-record IDs/hrefs and record access guards. Render context must never authorize access. |

The owner must finish the actual adapters and route wiring in an explicitly approved shared integration PR. The two renderer files alone cannot resolve the failures. New price-default semantics, schema changes and migrations are out of this patch's scope. More's separate future-price restrictions remain its own owner decision.

Required integrated regression: fresh390×844 screenshots for7048/7090; actual authenticated Purchase→master→variant/pricing/stock/activity/account/tax→Back; exact product/contact IDs; owner/edit versus read-only/no-access/foreign entity; missing GST/state/photo and stock load errors; direct URL/reload; default More/Sales/Production master experience unchanged; inventory/accounting/source records identical before and after read-only navigation. Only after those pass may the two states change status.

## Boundaries

Purchase owns the two small guard/accessibility corrections and its regression/evidence files in ce1cefb. Sales/Production contracts, shared price defaults, More implementation, generic operational mutation behavior and migrations are unchanged. Original invoice liability, physical receipts, permanent IDs, atomic returns, retained-unit corrections, tax snapshots, permission/scoping/actor/replay/concurrency contracts remain exercised in actual local/native tests.

Legacy operational mutation and local-import routes were read. Their actor/operation/business/entity controls are distinct from the consolidated Purchase route and must not be bypassed through presentation parameters. The existing generic aggregated inward contract is not redefined or claimed equivalent to consolidated receipt/canonical-tax semantics in this pass. Any cross-module retirement/adapter requires shared-backend owner review; no working legacy contract was silently disabled.

Security PR37 at0859733 reports the privileged stock/view exposure still OPEN and the candidate unapplied. Independent local catalog reading reproduces those effective privileges. The shared security owner retains responsibility for the exact reviewed SQL, authorization, hosted application and verification. Pilot remains NO-GO. The candidate was not copied into Purchase or applied.

This packet provides the integration owner the exact patch, affected routes, data contracts and acceptance requirements through PR21. No external messages or independently modified owner branch are part of this delivery.
