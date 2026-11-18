# Threadflo — Prototype Verification and Handoff

Review date: **17 November 2026** (America/Los_Angeles).

**[Start the complete prototype](https://www.figma.com/proto/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-39006&page-id=2187%3A62&starting-point-node-id=2188%3A39006&scaling=contain)** · [Consolidated editable design](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2187-62) · [Native engineering handoff](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=451-30)

## Delivered scope

The approved Purchase, Production, Sales and More designs are consolidated into one native Figma prototype page. The launcher opens each module and a directory covering every module state. Context-specific samples were added using the approved editable layouts to complete missing branches and keep record identities consistent.

| Module | App screens and states | Printable document assets | Nodes with prototype interactions |
|---|---:|---:|---:|
| Purchase | 69 | 1 | 389 |
| Production | 128 | 0 | 571 |
| Sales | 259 | 0 | 1,035 |
| More | 174 | 0 | 564 |
| **Total** | **630** | **1** | **2,559** |

There are also **eight review aids**: the launcher, the all-screen directory, four module directories, the implementation handoff guide and the verification guide. These guides are not application routes to reproduce in the operational product. The consolidated page therefore contains 639 top-level/module frames in total.

The starting consolidated set contained 488 module frames. This completion adds 143 context-specific states: six in Purchase, 24 in Production, 103 in Sales and ten in More. These are sample data or interaction states of the approved layouts, not 143 new product features.

## What was verified

The final navigation inspection covers current visible controls plus controls that can become visible through bound prototype variables. Permanently hidden legacy ancestors are excluded. It follows all potential conditional branches, frame timers, module transitions, modal transitions and review directory entries.

- All **630 app states** are reachable from the complete-app launcher through their flows or review directories.
- Every app-state frame contains a navigation, Back, Close, URL or timed transition; the only intentionally noninteractive frame is the printable Purchase document master.
- No inspected node-navigation destination points outside the consolidated set or to an absent frame.
- The six flow starting points are the complete-app launcher, Purchase, Production, Sales, More and Browse every screen.
- All four review directories include every frame in their corresponding section. The Purchase document directory entry opens its app viewer; it does not navigate into a raw A4 asset with no controls.
- Contextual overlays use overlay entry where their Close action requires it. Production’s document overlays have explicit overlay directory entries. Sales sheets with embedded backgrounds use Back to return through the navigation context.
- Representative screenshots were inspected after changes, including the launcher, implementation guide, Sales directory, Purchase return selection/note states, Production unchanged-return and payment states, and Sales/More payment, contact, return and credit states.

This is a structural Figma interaction audit, visual inspection, and inspection of deterministic prototype logic. It is **not** a claim that 630 screens were manually exercised in a browser, that a production application was built, or that backend/device integrations ran. Earlier coded-demo runtime results retained in the native engineering specification remain explicitly historical.

## Corrections and completed branches

### Purchase

Search and draft states, item/variant links, original-invoice viewing, supplier and item-history destinations, source edit actions and return-context note sheets are connected. Photo, share, accounting-status and receiving-location sheets use the appropriate overlay behavior. Receiving-location changes propagate to the related summary, record and document captions.

The return example supports Cotton only, Kids only, both, none and Cotton reselected. Selection changes update the selected quantity, review amount, taxes, confirmed record, remaining quantity and labels together. An empty return remains unconfirmable. Purchase notes stay in Purchase return context instead of taking the reviewer to an unrelated capture flow.

The following fixture results passed interpretation of the exported Figma variable/conditional actions:

| Selection | Return quantity | Taxable value | CGST | SGST | Total | Remaining from sample 20 pcs |
|---|---:|---:|---:|---:|---:|---:|
| Cotton only | 2 pcs | ₹1,000 | ₹25 | ₹25 | ₹1,050 | 18 pcs |
| Cotton and Kids | 3 pcs | ₹1,350 | ₹33.75 | ₹33.75 | ₹1,417.50 | 17 pcs |
| Kids only | 1 pc | ₹350 | ₹8.75 | ₹8.75 | ₹367.50 | 19 pcs |
| None | 0 | ₹0 | ₹0 | ₹0 | ₹0 | 20 pcs |
| Cotton reselected | 2 pcs | ₹1,000 | ₹25 | ₹25 | ₹1,050 | 18 pcs |

These are demonstration fixtures, not general tax or stock rules for every transaction.

### Production

Missing actions and incorrect caller/record destinations were completed for issue, receive, worker creation, instructions, WIP, transfers, stock refresh, permissions, uncertain-result recovery and linked Sales Orders. Contextual branches retain the selected worker, issue, order and payment method.

The unchanged **Receive all** branches now produce their matching unchanged-return records. They do not also create transformed outputs. Separate output states preserve original source units, finished/WIP/held/custody distinctions, and shared-output identity. WIP reissue keeps its source and carried value. Worker payment examples retain the approved charge/advance balance and the selected method.

The focused final Production control audit found no unresolved actionable-button gap. An already-selected tab and disabled invalid-confirmation controls are intentionally non-actions. Scrollable receipt content retains its fixed action footer.

### Sales

The completed sample branches include catalogue/cart variants, draft naming/restoration/search, New sale, retail/wholesale checkout, Cash/Bank/UPI and split/credit examples, matching invoice/review/record/share states, customer contact editing, Sales Orders, linked production and sourced-item matching, partial invoices and first-return credit/exchange/redemption states.

Customer, original invoice, order, source item and payment details are preserved across the added branches. Cross-module Production links open the corresponding Sales Order. The first SR-104 return does not accidentally enter the later SR-105 sample. Contextual editors return to their caller. Sales prototype frames have no automatic timeout transitions that unexpectedly skip the selected state.

### More and shared records

Items, variants, Customers, Employees, Job workers, Suppliers, Godowns, stock movements, records, accounts, settings and connections retain their approved destinations. Item creation/editing has dedicated photo capture and preview context. Return and replacement-invoice previews retain the correct document identity.

The shared return example supports one or two pieces and preserves that choice across refund, credit and exchange. Screens were inspected for these coherent allocation examples:

| Sample branch | Result |
|---|---|
| Two returned pieces | ₹2,100 return value; 2 pcs restocked |
| ₹2,100 credit used on ₹1,600 invoice | ₹500 credit remains; no additional receipt required |
| ₹2,100 credit used on ₹1,500 exchange invoice | ₹600 credit remains |
| Apply only ₹500 of ₹1,050 credit to ₹1,600 invoice | ₹1,100 UPI receipt; ₹550 credit remains |

The prototype defaults were restored to the one-piece/full-available-credit sample. Entering a fresh first-return Sales branch initializes the appropriate sample. Moving from More into its shared credit/exchange branch preserves More’s chosen return quantity.

## Frontend fidelity requirement

The implementation handoff requires the operational frontend to **look exactly like the approved Figma at the reference dimensions**. The reference phone canvas is 390 × 844; the 420-pixel launcher is a review aid. Manrope, the Ajrakh palette, shared components, actual spacing, copy, typography, compact control hierarchy, sheets, safe areas, scrolling and action bars are part of the specification.

The registry contains the current visible/potentially visible text and possible action destinations. It intentionally omits permanently hidden legacy layouts, full animation payloads and sample variable literals. Implement reusable screens with real data and domain state; do not create one hard-coded business record or route for each example frame.

## Prototype boundaries and implementation decisions

The prototype is a clickable review with preset sample data. It does not support arbitrary free-form data entry or every possible cart, record or amount combination. Some illustrated input values, selected tabs, disabled controls and background sample content are intentionally static. Use the directories to inspect alternative validation, error and recovery states.

Camera/OCR, uploads, barcode devices, document generation, native sharing, printing, payment recording and Windows Bridge/Tally delivery are represented flows or external handoffs. They do not execute services, transfer money, create real stock or post accounting vouchers from Figma. The implementation prompt requires real adapters, durable records, permission checks, concurrency control, idempotency and recovery against the original operation.

The following source decisions are explicit in the implementation handoff:

- V1 sourced Sales fulfilment uses an independent Purchase receipt and later eligible-stock matching. There is no direct Purchase-to-Sales-Order link to invent.
- Saving a Sales Order or matching stock does not reserve or move stock.
- Mobile More includes Supplier Master. Customer, employee and supplier phones are optional where designed; job worker phone is required. Employee creation does not create login access.
- Purchase/Production confirmation, invoice finalization, physical returns, advance allocation and store-credit consumption must have exactly-once effects. Refund payment never restocks a second time.
- The current design leaves the disposition of accepted damaged/unsaleable Sales returns to owner policy. Keep that as an explicit implementation decision; do not introduce automatic quality-hold behavior without that decision.
- Tax examples are illustrative. The implementation must use the project’s verified configurable tax model and applicable authoritative rules.

No further decision is required to review this prototype. The damaged-return disposition is a concrete business rule to settle during operational implementation.

## Handoff files

- `Threadflo_Implementation_Prompt.md` — complete implementation prompt.
- `Threadflo_Wireframe_Index.md` — module entry points and a link to every current design frame.
- `Threadflo_Screen_Registry.json` — normalized machine-readable module states, copy and possible destinations.
- `Threadflo_Prototype_Verification.md` — this scope and verification record.
- `Threadflo_Implementation_Package.zip` — all four documents together.
