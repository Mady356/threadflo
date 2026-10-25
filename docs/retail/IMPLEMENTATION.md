# Retail Purchase and Sales implementation

Source: supplied IMPLEMENTATION_PROMPT.md and Threadflo Retail Design System and Wireframes. Starting main: 35d2db4. The package's older dec38a1 audit is reference material, not the current implementation.

## Existing / proposed / reused

| Area | Existing constraint | Proposed implementation / reuse |
| --- | --- | --- |
| Purchase | v2 requires colour slots/photos and matching colour totals in client and SQL | New v3 documents retain original invoice lines, match designs exactly, photograph only genuinely new designs and explicitly confirm physical receipt. Preserve v2 receipts and their replay path. |
| Stock | Attributable receipt rows; allocation creates derived ledger rows | Reuse inventory_units and immutable barcode carried across derived rows. Serialize only new countable garments; legacy aggregates, sets and measured goods keep their lot model. No backfill. |
| Posting | Receive and post are distinct locked stages | Reuse purchase receipts and cost finalization. Short/held delivery retains invoice liability and stays accounting-pending until supported resolution. |
| Sales | Durable visit with revision/operation recovery; launcher landing | Inventory-first uses the same visit/cart/catalogue. Add is intent; exact stock selection precedes final confirmation. |
| Customers | Authorised staff search/create, not verification | Keep staff session separate. Add scoped challenge/provider boundary; delivery is unavailable until configured. Never use the prototype code. |
| Visits | Server save, revisions, event history and local recovery | Reuse visits; scoped customer retrieval/switching, explicit resume and no implicit reservation. |
| Colour | Colour-based product identity and reviewed data | Add catalogue colour choices and exact-piece assignment history; stage sale choices without altering stock until confirmed. Preserve legacy codes and issued snapshots. |
| Production/returns | Reserved sold allocations, readiness and original-value return service | Reuse transaction and linked stock identities; colour cannot bypass custody/quality/reservation. |
| Visuals | Purchase tokens close; Sales bright-blue overrides | Exact supplied semantic tokens, current authorised fonts, 390×844 reference with 360/412 checks. No review studio or fictional production data. |
| Printing | Bridge queue, immutable jobs and uncertain-output recovery | Reuse transport from recorded purchase with exact issued barcode selection; never auto-dispatch. |

## Authority and environment

No remote migration, deployment, real OTP/message, financial write or printer dispatch is authorised by this implementation brief. All acceptance uses isolated fictional fixtures. Provider setup and physical-device checks remain separately identified.

## Frame mapping and acceptance

See [FRAMES.md](FRAMES.md), [VERIFICATION.md](VERIFICATION.md) and [RELEASE.md](RELEASE.md). All 37 references map to active screens, existing capabilities or explicit contextual states. Supplied PNGs/HTML remain external references; no scenario navigator, private source images, prototype records or verification code is shipped.

## Changed paths

- Purchase: `purchase-entry/PurchaseEntry`, `retail/PurchaseReview`, `retail/PurchaseLabels`; `/api/purchase-invoices/share-post`; `retail-purchase` and `purchase-colour-identity` server services. Existing invoice scan/source/OCR/manual-correction and photo outboxes are reused.
- Item Master: existing `PassportOverview`, shared `ColourChoices` / `ColourEditor`, and explicit barcode corrections under `StockColours`. Existing attributes, gallery, pricing, stock and history remain.
- Sales: `/sales` now renders the existing `SalesWorkspace`; records live at `/sales/history`. `RetailCart` is a view over `SalesVisit`, not a separate state store. Existing collection, return, payment, scanner and alteration services remain authoritative.
- Customer context: `CustomerSignIn`, `SavedVisits`, `SavedItems`, `ContactPermission`, plus scoped verification/permission APIs. Explicit interests are timestamped within existing visits; sale/return events remain their existing separate records.
- Server/SQL: retail stock reads share `saleableUnit` with catalogue and confirm. Eligibility is filtered in SQL before the bounded piece page is selected. Final exact allocation, colour assignment, receipt, role/scope, replay and revision guards are transactional. New tables hold catalogue colour choices, piece audit, verification challenges and narrowly scoped contact-permission evidence—not editable Sales stock counts.
- Visual scope: `Shell` applies exact supplied tokens to Purchase, Sales and Item Master/product routes. Existing mobile shell and five tabs are retained; no desktop POS or review studio is introduced.

## Supported policy and deliberate boundaries

- New countable garments use version-3 receiving and an immutable `UF-<original inventory UUID>` identity. Existing version-2 documents retain their own path. No historical pieces or colour mix are guessed. Measured goods/sets and legacy aggregates remain lots.
- A complete accepted delivery can post through the existing purchase transaction. A short/held delivery records only actual physical stock, keeps the original invoice/payable, and remains `received` / accounting-pending. No invented shortage settlement or payable reduction is applied.
- Catalogue colours are choices only. Checkout stages exact-piece colour until the sale transaction. Independent available-piece corrections are permission/revision checked and audited. Reviewed known colours cannot be silently replaced by a sale or image result. Existing `item_master_edit` role/grant policy is retained: Sales staff may select existing choices; a catalogue editor adds new ones.
- Product-level legacy decrements cannot consume serialized stock. Use the existing exact-row Sales/Production paths; legacy positive receipts stay aggregate and cannot add quantity to a piece.
- Customer selection by staff is labelled as staff lookup. It does not claim OTP verification. New verification is unavailable without an approved adapter. Shared-number ambiguity fails explicitly. Ordinary fully paid walk-ins are supported; credit, refund, pricing and collection rules remain stricter.
- Optional contact permission is off by default. Explicit opt-in requires the verified proof; withdrawal is an audited command scoped to this business, store, customer and saved-item/visit purpose. An old autosave cannot reinstate a later withdrawal. This does not authorise general marketing or change existing communications opt-out policy.
- Printing reads original receipt rows, including archived originals after stock splits, rather than issuing new identities. The initial full receipt batch has a server-stable purchase key across devices. Reopening reconciles the original job; later reprints use Bridge's explicit output-review controls. The current receipt-label UI supports at most 2,000 pieces per initial batch and fails closed beyond that cap.
- Paid walk-in accounting does not invent a Tally party/ledger mapping. Existing financial outbox/review policy remains authoritative; unsupported ERP account mappings require review.
