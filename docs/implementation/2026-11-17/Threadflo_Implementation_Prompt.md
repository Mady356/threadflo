# Threadflo — Complete System Implementation Prompt

Use this prompt with the existing Threadflo repository and the accompanying `Threadflo_Wireframe_Index.md`, `Threadflo_Screen_Registry.json`, and `Threadflo_Prototype_Verification.md`.

## Task

Implement the complete approved Threadflo application: Purchase, Production, Sales, More, their masters and records, and the connections between them. Work in the existing application and reuse its functioning domain services, infrastructure, authentication, and integrations where appropriate. Complete the implementation and verification; do not stop after a landing screen, a visual demo, or a plan.

**The frontend must look exactly like the approved Figma design at its reference dimensions. Treat the Figma screens as the visual specification, not inspiration.** Reproduce the layout, spacing, typography, colors, component hierarchy, controls, copy, density, navigation, sheets, forms, validation, and resulting states. Do not substitute a generic dashboard, redesign the flows, add explanatory text the design does not contain, enlarge compact actions into oversized buttons, or simplify away detailed states.

## Authoritative references

- Consolidated design: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2187-62
- Start the complete prototype: https://www.figma.com/proto/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-39006&page-id=2187%3A62&starting-point-node-id=2188%3A39006&scaling=contain
- Purchase: section `2187:63`; start `2188:18979`.
- Production: section `2187:64`; start `2188:34411`.
- Sales: section `2187:65`; start `2188:13386`.
- More: section `2187:66`; start `2188:12248`.
- Approved design system: page `1:2`, including the approved app shell `554:152`, unified controls `1736:209`, and the existing Threadflo components and tokens.
- Native engineering specification: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=451-30

Use the registry to inspect every current screen and its destinations. The consolidated page contains original approved screens plus derived sample states added to complete navigation. Those derived states reuse the approved layouts; they demonstrate data and interaction changes, not additional permission to redesign.

Visible current content takes precedence over hidden legacy layers, stale layer names, old explorations, archived proposals, and older chat assumptions. Some frames retain invisible previous layouts. Do not implement them. Do not interpret the prototype launch screen, screen directories, verification guides, or printable document masters as ordinary app screens.

When a Figma example leaves a business rule explicitly unresolved, preserve that boundary and identify the exact decision. Do not silently infer a policy from a sample number, a screenshot, a layer name, or an earlier superseded version.

## Visual implementation contract

1. Inspect Figma measurements and existing components before writing the replacement UI. Build shared tokens and reusable components from the approved system, then compose the screens from them.
2. The reference phone canvas is **390 × 844**. Match it first. The prototype launcher is a separate review aid; it is not the application's shell. Overlays and printable documents have their own intended dimensions.
3. Preserve **Manrope**, the approved weights and line heights, **Ajrakh #8B9EC4**, **Light Ajrakh #E2E7EF**, dark ink, surface/border treatments, and the actual token values in Figma. Home headings are 22 px and task headings 18 px in the shared shell. Preserve at least 44 px interaction targets while retaining the compact visible affordance.
4. Reuse the approved Purchase / Production / Sales / More navigation and its active state. Keep contextual search and barcode scanning where designed. Maintain scrollable content, anchored action bars, safe areas, and contextual sheets.
5. Preserve the difference between primary, secondary, contextual, tertiary, destructive, disabled, and loading controls. Preserve exact sentence-case labels such as **Draft sales**, **Orders**, **Return**, and **New item** where they appear. Do not reintroduce the removed “Available designs” heading or an obsolete Sales “In progress” entry treatment.
6. Export and reuse actual source icons, photos, document assets, and components when needed. Keep real app content editable and accessible; do not implement whole screens as screenshots.
7. At other viewport sizes, adapt the approved structure with responsive constraints. Do not invent an unrelated desktop design. Keep dense operational content readable, avoid horizontal overflow, and preserve action priority and keyboard/focus behavior.
8. Verify rendered screens against the matching Figma state at the same dimensions. Capture screenshots, compare their geometry and styling, and fix material discrepancies before marking the corresponding screen complete.

## Product structure and common behavior

Threadflo serves Indian fashion businesses across retail and wholesale, including made-to-order work. Purchase, Production, Sales, inventory, assignments, and masters must work independently of messaging. Device sharing is optional; a future communications layer must not become the system of record.

Use real route parameters and domain state. Many Figma frames are states of the same reusable screen. Do not create one hard-coded production route or business record per sample frame. Keep customer, draft, order, issue, receipt, invoice, return, source godown, exact item, and originating context intact across navigation. Back, Cancel, Close, and completion actions must return to the appropriate caller without discarding unrelated work.

Model drafts separately from confirmed records. Draft save/resume must preserve work without changing stock or accounting. Confirmations require validation and permission checks again at execution time. Persist operations and results reliably, and recover uncertain requests by their original operation identity.

## Purchase

- Default entry is photographing the supplier invoice. Support multiple captured pages, retake/remove, gallery/file upload, camera failure, extraction progress/recovery, and manual entry, using the designed states.
- Preserve original supplier files separately from the Threadflo-generated purchase summary and optional product photos. File selection, preview, sharing, PDF/export, and labels must retain the correct purchase/document identity.
- Review the supplier, invoice identity/date, receiving godown, item matches, quantities in their original units, rates, discounts, charges, tax fields, and totals. Current entry uses one reviewed receipt quantity and one receiving location. Preserve historical partial receipts as historical records.
- Support inline selection or creation of suppliers and items using the same underlying masters exposed in More. Match the design first, then exact color/size variants; do not silently collapse distinct products.
- Require the relevant identity and HSN fields. Color/size allocations must reconcile to the invoice line quantity before confirmation. Optional photos, notes, and descriptive attributes stay optional where designed.
- A new master or draft item is not stock. Confirming the purchase records the receipt and inventory effects once. Create the appropriate accounting delivery event automatically; confirmation must remain successful even when Bridge is unavailable.
- Purchase records, original files, supplier account links, item records, label counts, history, and linked corrections must remain connected.
- A physical purchase return must reference the original purchase and eligible quantities. It reduces owned stock once and records its linked supplier adjustment. An amount-only correction records the financial difference without moving stock. Preserve the original confirmed document.
- The return prototype contains deterministic item-selection examples. Production code must calculate quantities, tax, remaining stock, and label counts from actual records, not copy the fixture values.

## Production

- Preserve the three areas **Jobs**, **Production Orders**, and **Transfers**, their lists, direct Receive actions, and the approved Job Issue / Job Receive forms.
- A Production Order can originate from a saved Sales Order or from work for stock. Keep customer/order context, intended output, versioned instructions and media. Ready-made sales lines do not automatically become production work.
- A Job Issue identifies the worker, source godown, relevant original stock or WIP, quantities and units, dates, and work instructions. One issue may contain lines associated with more than one Production Order. Inline worker creation returns to that same draft.
- A confirmed issue performs one custody/stock movement; a saved draft performs none. Preserve original issued instructions and attachment versions even when later requests are revised.
- Receive against the exact original issue. The current closed-issue model is **Given − Came back = Consumed**, in the original unit for each source line. Do not revive hidden obsolete waste/still-with-worker fields as the default model.
- Record new or changed physical outputs separately from source reconciliation. For example, 20 m given, 3 m returned, and 17 m consumed can produce four panels in pieces; metres and pieces must never be added together. Transformed source pieces are consumed as their old identity and recorded once as their new output identity.
- **Receive all** means unchanged items came back; it must not simultaneously manufacture transformed output. Finished saleable output can create/link its exact Item Master variant and permanent piece identity. Needs-more-work output remains WIP and need not have a saleable SKU yet.
- Quality-held received output is physically present but unavailable for sale or reissue. Customer-owned garments remain custody only. One Job Receive may contain multiple new or changed output lines, each retaining its own quantity, unit, identity and output status. A shared physical output may link to multiple Production Orders while attribution remains unresolved; record it once. Source reconciliation must still be complete and valid before confirmation.
- Reissuing WIP preserves its originating receipt/output identity, linked orders and existing carried material value. Confirmation creates one new custody movement; it must not duplicate the output or add its existing material value again.
- Carry material value through work stages. Keep approved labour charges, pending charges, advances, payments, and unallocated shared charges separate. Receiving or completing work does not automatically approve a rate or pay the worker.
- Transfers retain exact source/destination godowns. In-transit stock is unavailable until arrival is confirmed. Arrival changes location once; it does not create additional owned stock.
- Implement the shown draft, stock-changed, invalid-quantity, missing-phone, permission-loss, upload-interrupted, recording, unknown-result, record-found, and confirmed-absent recovery states. Retry only after resolving the original operation and revalidating its intent.

## Sales

- Preserve catalogue-first entry with customer context, search/scan, variants, cart, **Draft sales**, **Orders**, and **New sale**. Draft names identify unfinished work; they are not customer identities. Issued invoices are reached through **More → Records → Sales invoices**, including invoices with an outstanding balance.
- Support the approved compact cart and checkout. Retail/Wholesale is a selling context, not a tax classification. Preserve transaction-specific rate overrides and wholesale discounts/charges without silently rewriting Item Master or historical prices.
- Customer name is required; phone is optional in the approved customer flow. Handle duplicates and identical names as designed. Do not add an unapproved customer login, OTP journey, or separate customer authentication system to the sales flow. Reuse existing business-user authentication and permissions.
- Retail demonstrates full receipts by UPI, Cash, or Bank, with split/credit alternatives. Wholesale supports negotiated pricing, split receipts, partial credit, due dates, and full credit. These are records of money staff confirm was received; selecting a method must not pretend to process a payment.
- Invoice finalization validates the exact available variant, source godown, quantity, current price/tax information and permissions, then commits the invoice, its real receipt allocations and stock effect atomically and once. A missing response is not permission to issue again.
- A saved Sales Order represents demand. It does not move or reserve stock. Matching a received item to an order also does not reserve it. Revalidate eligibility on invoice confirmation.
- Use the unified Sales Order form for ready-made and custom lines, dates, references, revisions, photos/instructions and advances. Custom fulfilment choices are Make, Source, and Later where shown. Start Production from the saved order and preserve that link.
- Preserve reference design → versioned customization request → production/sourcing context → actual received article → invoice history. The actual design/article code can differ from the reference.
- **V1 sourced fulfilment uses an independent Purchase receipt and a later match from eligible Item Master stock; do not invent a direct Purchase-to-Sales-Order link.** Receiving itself stays in Purchase/Production. Sales matches and invoices the actual eligible item.
- Partial invoices consume only selected remaining order quantities. Additional ready-made items can appear on that invoice without becoming order lines. Allocate unused advances from their correct source once; an advance allocation is not a new receipt. Preserve any unapplied balance.
- Customer-owned alterations use custody plus a service invoice. The customer's garment never becomes owned saleable stock. Customer handover and service billing are separate transitions.
- Instruction changes preserve issued-work snapshots and make Production impact explicit. Cancel only eligible unbilled quantities; retain invoices, costs, history and original payments. Resolve unused advances separately.
- Later receipts update the customer ledger without rewriting the issued invoice. Physical returns validate cumulative sold-minus-returned eligibility and restore stock once. Refund recording clears the refund payable; it does not restock again.
- Store credit belongs to the customer and can be consumed only once. Exchange is a linked return plus a separate replacement invoice. Preserve unused credit or amounts still payable. Never create a negative due amount or a fictitious zero-value payment to force a branch to balance.
- Amount-only corrections create the appropriate linked adjustment and no stock movement. The current design leaves treatment of accepted damaged/unsaleable returns to owner policy; do not silently add an automatic quality-hold rule to the Sales return flow.

## More, masters, inventory and connections

- Preserve the four groups and their direct entries: **Records**; **Masters**; **Inventory & locations**; **Settings & connections**. Masters include Items, Customers, Employees, Job workers, and Suppliers. The older assumption that Supplier Master lives only in Bridge is superseded.
- Item listing remains minimal: photo, name, business code, New item and search. Separate design-level details from the exact color/size variant, pricing, tax review, godown stock and activity.
- Creating or editing a master or a godown never creates physical stock. New designs/variants start with zero stock. Inventory changes through confirmed receipts, issues, transfers, sales and returns.
- Preserve permanent business codes, leading zeros, retained aliases, and historical references. Code-rule changes apply prospectively; do not rename existing items or detach their transaction history. Resolve ambiguous aliases to the exact variant.
- Assign permanent unique piece/barcode identity when a new saleable piece enters the system, including manufacturing output. Physical label printing is a separate operation and must not create or renumber stock.
- Customer phone/address are optional. Billing/tax identity and an individual order's shipping address have separate purposes. Employee name is required, phone optional; role/location/active status is separate from app access. Creating an employee does not grant login permissions automatically.
- Job worker name and phone are required; work types are optional where shown. Supplier business name is required, phone optional. Apply the approved duplicate checks and return to the same originating task.
- Keep invoices, purchases, jobs, receipts, worker/supplier/customer accounts, tax details and stock movements linked to the correct person and record.
- Pending worker charges do not enter payable balances until approved. Payments record an actual settlement or advance; they do not execute a bank transfer. Keep different approval/payment examples coherent rather than mixing their ledgers.
- Accounting delivery is separate from a saved Threadflo record. Queue confirmed eligible transactions automatically, retain idempotency and company identity, handle mapping failures in Windows Bridge, and recover uncertain transport results against the original voucher. Display Synced only after the correct company acknowledges it.
- The mobile connection screens hand company and mapping management to the installed Windows Bridge. Implement that boundary as designed; do not invent a new Bridge dashboard in this mobile redesign. Printing, PDF generation, native sharing and existing shipping integrations should use their real adapters while core operations remain independent.

## Data, reliability and integration requirements

Use durable identities and explicit state transitions for designs, variants/pieces, locations, masters, drafts, purchases/receipts, production orders, issues/receipts/outputs, custody, sales orders/revisions, invoices, returns/adjustments, advances/receipts/credits, transfers and accounting delivery events. Preserve source documents and audit history. Snapshot issued document details so later master edits cannot rewrite historical invoices.

All inventory-changing and financial confirmations need transaction-level validation, concurrency protection and idempotency. Prevent negative availability, duplicate confirmations, over-returns, duplicate output, double advance/credit consumption, and cross-business data access. Model owned available stock, issued/custody stock, WIP, quality holds and in-transit stock distinctly.

Keep optimistic interface updates honest. Distinguish saving, saved, locally pending, submitted, acknowledged, failed and uncertain where relevant. Preserve drafts through failures. Avoid destructive retries; look up the original confirmed result first. Audit who changed material instructions or financial records and retain their previous versions.

Tax examples in Figma are illustrative. Implement a verified, configurable and date-appropriate HSN/SAC/GST model with place-of-supply, discount/charge treatment and statutory eligibility checks. Do not hard-code a sample HSN/rate or infer tax from Retail/Wholesale. Use the project's approved compliance implementation and current authoritative rules; flag an actual unresolved classification rather than guessing.

## Implementation workflow and acceptance gates

1. Inspect the existing repository, active schemas/services, migrations and tests. Produce a concise mapping from the supplied Figma screen families and registry to current code. Identify reusable functionality and concrete gaps before changing architecture.
2. Implement shared visual tokens, shell, controls and layout primitives; verify them against Figma. Build each workflow family with real data/state, including the approved error, empty, recovery, modal and result states.
3. Preserve cross-module context and record identity. Implement the backend transitions and external adapters behind the approved frontend. Do not replace business operations with front-end-only mock writes.
4. Maintain a screen coverage matrix keyed by Figma node ID. Mark the reusable component/route, state, source data, actions and validation for each applicable screen. Every current app state must be implemented or identified as a prototype guide, printable asset, external handoff, or explicit unresolved decision.
5. Run meaningful end-to-end checks: purchase capture/manual → review → confirmed receipt → master/stock/accounting; production order → issue → receive → finished/WIP/held output; Sales Order → production/sourced match → partial invoice → remaining order/advance; retail and wholesale invoice/payment/credit; physical return → refund/credit/exchange; amount-only correction; duplicate-safe recovery; inline master creation returning to the same draft; transfer and Bridge failure/recovery.
6. Verify arithmetic, permissions, state transitions, duplicate submissions, stock/credit races and immutable history at the domain boundary. Verify navigation, modal closure, back context, scrolling, keyboard/focus and source identity in the frontend.
7. Compare screenshots of representative screens from every shared layout and every changed state with Figma at 390 × 844. Resolve typography, spacing, dimensions, color, copy, clipping, stacking and action-bar differences. A functioning screen with a different design does not pass.
8. Finish with working code, required migrations, tests and their actual results, the completed coverage matrix, concise run instructions, and an exact account of any remaining external dependency or genuinely unresolved product rule. Do not call the task complete while known core routes or state transitions are broken.

**Required result: the complete operational Threadflo system, with its frontend faithfully matching the approved Figma and its real state transitions supporting the detailed workflows.**
