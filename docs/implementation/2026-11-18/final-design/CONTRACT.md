# THREADFLO - FINAL DESIGN SYSTEM AND CODEX IMPLEMENTATION CONTRACT

Version: 18 November 2026
Status: Approved visual handoff for the updated flows. The full prototype and implementation package remain required references for unaffected flows.

## 0. Primary links and authority

- GitHub: https://github.com/Mady356/threadflo
- Consolidated Figma: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2187-62
- Final design-system board: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2252-10808
- Shared visual library: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=370-43
- Approved app shell: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=554-152
- Unified V2 controls: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=1736-209
- Prior implementation package: docs/implementation/2026-11-17/ in the repository, where available. Inspect the latest revision, including AGENTS.md, the screen registry, the implementation prompt, and current implementation status.

PRECEDENCE: Latest specifically approved Figma revision > prior approved consolidated frame for that same state > historical exploration/archived wireframe. Business-domain rules and authorized operational behavior remain binding even when a visual mock uses sample data. Do not silently substitute an old route, a generic design, or a design-review mock for the operational interface.

This contract supersedes OLD ENTRY UI in Purchase, Production Job Receive selection, Sales navigation and filtering, and Godowns. It does NOT replace the rest of the approved Purchase/Production/Sales/More workflows or waive earlier open audit findings.

## 1. Product and design philosophy

Threadflo is a mobile-first operating system for Indian fashion businesses across retail and wholesale. It must support purchased goods, raw materials, production, sourcing, customization, customer-owned work, stock movements, orders, invoices, and records. The user interface must be minimal, predictable, and staff-friendly: routine actions should not force people through unnecessary screens. Advanced search, filtering, and history lookup should enhance the task rather than dominate it.

The approved design is a SPECIFICATION, not visual inspiration. Implement its information hierarchy, typography, layout, component treatment, content density, labels, tap targets, card geometry, scrolling, overlays, and action placement at the Figma reference viewport 390 x 844. Match screen states, not just their static default artwork. Use reusable code components and real business data; do not hardcode Figma sample transactions into application logic.

## 2. Token and component contract

### 2.1 Existing design system is authoritative

Reuse the existing Threadflo UI kit and Ajrakh primitives in Figma, and their corresponding code tokens. Do not invent a second palette or component library. The Figma handoff board displays the live semantic palette.

- Typeface: Manrope. Match the actual Figma text styles and weights for each component; do not replace with an arbitrary font or generic UI preset.
- Semantic colors: background, surface, primary text, muted text, border, action, action-soft, focus, and attention; resolve from the existing Figma variables, not sampled screenshots.
- Primary action: established Ajrakh action color. Secondary/contextual action: existing soft action and outlined patterns. Destructive treatment: only where the action is destructive.
- Spacing tokens: 4, 8, 12, 14, 16, 20, and 24px, using the existing bindings. Match more specific spacing where the approved frame defines it.
- Corner radius: 12px input, 16px card, or the appropriate approved component radius. Do not generalize every rectangle to one radius.
- Minimum tap target: 44 x 44px. Preserve scan/action affordances and accessible focus/keyboard behavior.
- Reference viewport: 390 x 844 with device-only chrome excluded from app layout. Validate other supported viewports without changing the 390px approved appearance.

### 2.2 Shared components to reuse

App shell and navigation; task headers and Back; tab/segmented navigation; catalogue and stock cards; search plus barcode scan; text field and picker; primary/secondary/contextual actions; sticky footer; dropdown/popover; option/select row; selection circle; record rows; confirmation and recovery states; document previews; source-history links; status chips and empty states.

Components that differ only by active/selected/disabled/error state should share a code implementation. Do not create 630 independent page components for states that belong to reusable screens.

## 3. New approved entry states - exact Figma references

### 3.1 Purchase: unfinished work only

Canonical revised Purchase list:
https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-30573

Historical records under More:
https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-12584

REQUIRED:
- Purchase workspace displays unfinished purchase entries only. Do not include a Recorded section, recorded-purchase cards, a Drafts heading, or a redundant Draft prefix on each row. Their unfinished status is implicit in their location.
- Show a compact search and unfinished purchase cards with supplier or incomplete-identity label, invoice or work context, and last edited information. Tapping a card resumes the correct saved draft.
- Keep New purchase as the fixed primary action and preserve the draft after screen exit/refresh.
- Completed purchases remain accessible immediately after explicit confirmation, including the recorded document/receipt result. Historical lookup belongs under More > Purchase records. Do not point a newly recorded purchase to an obsolete screen.
- The independent supplier-invoice capture, review, preview-before-posting, receipt/stock, return, sharing/printing, accounting and recovery rules from the full prototype are still mandatory.

### 3.2 Production: inline Job Receive selection

Normal Jobs list:
https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-34411

Selection modes:
- 0 selected: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-197
- Ramesh only: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-230
- Salim only: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2252-8389
- 2 selected: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-263

Follow-on receiving:
- Single issue JI-501: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-37758
- Single issue JI-503: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-38352
- Multi-issue receipt editor: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2252-10635
- Multi-issue review: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2252-10721
- Multi-issue result: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2252-10759

REQUIRED:
- Starting Job Receive switches the SAME Jobs list into selection mode. Do not show the former large Select Job Issue sheet above a duplicate list.
- Preserve the existing Jobs tabs, search, scan, identity, sent/returned quantities, due date and cards.
- Each eligible job displays a selectable circle. Tapping either circle or job card selects/deselects the correct job. Provide Cancel to leave selection mode without changing records.
- Fixed bottom action becomes Continue Job Receive, disabled when zero eligible selections and reflecting the selected count when positive. Remove per-card Receive buttons while selecting.
- One selected issue opens the corresponding real receipt editor. Multiple selected issues open a receipt editor/review that preserves each issue, karigar, original-unit balance, returned/consumed quantities, WIP, and output provenance SEPARATELY. Never sum meters and pieces or treat multiple workers' issues as one material ledger.
- Continue/select does NOT record stock or create a receipt. Final confirmation does. Support Save draft, back-to-edit, idempotency and uncertain-outcome recovery.
- Keep the approved Job Issue, Production Order, Transfers and material-reconciliation designs otherwise unchanged.

### 3.3 Sales: Sell / Orders tabs and inline filter popover

Canonical revised Sales entry:
https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-13386

Approved updated states:
- Sell default: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-296
- Orders tab: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-496
- Anchored filters: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-396
- Filtered catalogue example: https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2251-596
- Category chooser and selected: node-id=2252-5602, node-id=2252-7071
- Colour chooser and selected: node-id=2252-5715, node-id=2252-7181
- Size chooser and selected: node-id=2252-5828, node-id=2252-7291
- Price chooser and selected: node-id=2252-5941, node-id=2252-7402
- Fabric chooser and selected: node-id=2252-6054, node-id=2252-7513
- Stock-location chooser and selected: node-id=2252-6167, node-id=2252-7622
- Availability chooser and selected: node-id=2252-6280, node-id=2252-7730
- Numeric price entry prototype reference: node-id=2235-98

All node IDs above belong to Figma file ecM1Kq4dgHe4s4uuesqtK7.

REQUIRED:
- Remove the awkward standalone Orders button from the Sales header. Use a compact two-state Sell / Orders navigator below the header; keep New sale in the header. The Orders tab opens the real customer Sales Orders list, not old visit history or an unrelated route.
- Sell keeps customer/Walk-in, Draft sales, catalogue search/scan, compact Filter and Sort, product grid, and the sticky cart action. Preserve the approved cards and quantity controls.
- Filter opens a compact popover anchored to the Filter control, OVER the catalogue; the catalogue does not reflow or navigate to a full-screen filter page. At 390x844, keep the popover inside usable screen bounds and away from the sticky cart; scroll within the popover if necessary. On unusually narrow screens or when the virtual keyboard appears, adapt placement without obscuring critical actions.
- Filtering remains an enhancement, not a prerequisite for selling. Default is an unfiltered catalogue. The popover presents Category, Colour, Size, Price, Fabric, Stock location, Availability. Use compact list rows, option selection, a clear/reset affordance and a single explicit Show items action. Closing without applying preserves previously applied filters.
- The Figma option frames demonstrate the minimal presentation and one sample selected choice. Production code MUST implement general state: multi-choice within applicable facets, OR within one facet and AND across facets, accurate variant-level filtering, dynamic displayed selection summaries, and an editable numeric price input. Do not hardcode the sample items or limit the production interaction to one sample choice.
- A match requires the SAME actual variant to satisfy colour + size + price + inventory eligibility in the relevant location. An item with Navy/M and Rust/L must not appear as Navy/L. Filtering by wholesale price must use actual wholesale selling context, not retail-price filtering before wholesale replacement.
- Browsing location must not silently change the sale/invoice's stock source. Availability should distinguish in-stock here, elsewhere, and unavailable. Do not count WIP, held stock or customer custody as ordinary saleable inventory.
- Filter/sort changes do not clear the cart, customer, drafts or selected quantities. Back from a product preserves filters and scroll position. Clear filters resets only filters.
- Basic sorting: name A-Z, displayed selling price low-high, price high-low. Missing prices are not treated as zero. Search and filter must work across the authorized dataset, not just the currently loaded page.
- Orders tab shares the same visual shell and returns to Sell without losing a recoverable draft. Orders remain committed demand, distinct from unconfirmed draft sales and stock reservations.

### 3.4 More > Godowns: New in header

Approved list:
https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-12598

Creation:
https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-18158

REQUIRED:
- Show Back, Godowns and a compact New action in the header, as used by other master lists.
- Remove the large Add godown action from the list body. Existing godown rows open detail/edit. New enters the approved Add godown workflow.
- New location starts with zero stock. Editing a godown's descriptive fields does not rewrite ledger history, create movement, or change immutable identity.

## 4. Other approved workflows and audit obligations remain in scope

Do not treat this latest redesign as permission to leave old mismatches unfixed. Continue the earlier 27-finding alignment program across Purchase, Production, Sales and More, including:

- Purchase item-first review, original-invoice viewer, draft-before-posting document preview, recorded document and return/adjust review.
- Production Order creation review, Production Order detail/history, correct issue and receipt flow, multi-source physical output provenance, transfer dispatch/in-transit/arrival, original-unit reconciliation, worker lists and accounts.
- Sales catalogue, draft recovery, customer profile, checkout -> review invoice -> explicit confirmation, saved Sales Order -> production/sourcing -> actual item matching -> invoice, recorded invoice sharing, returns/refunds/credits/exchanges and amount-only corrections.
- More Items master and creation, Employees separate from application users, worker master, customer/supplier tax and contact forms, account ledgers, godown management, naming/code history and aliases, and Bridge/Tally connection state.
- Customer-owned alteration lifecycle: intake -> custody -> service/job -> service invoice -> handover, without creating owned saleable stock.
- Transfer location behavior: From and To godowns plus search at source; list history can filter From/To; if From changes with items selected, require confirmation and reconcile or clear incompatible selections. All movement remains location-accurate.

Consult the prior 27-item audit and the full consolidated prototype for screen-specific requirements. Do not declare complete 630-state parity just because these newer entry states look correct.

## 5. Domain invariants - non-negotiable

1. All customer and supplier records, items, invoices, goods movements and accounts remain business/entity scoped and permission aware.
2. Permanent item IDs and barcodes are not recycled. Supplier codes, design/article codes and business display codes are distinct where the model requires it. Historical identity links and retained aliases remain valid.
3. Production material reconciliation uses ORIGINAL UNITS per source issue: Given - Came back = Consumed, with legitimate WIP, losses, and quality holds represented accurately. Do not add incompatible units.
4. Owned stock, customer custody, reserved/held stock, transit stock and worker WIP are not conflated. Physical stock and financial ownership/custody are separate.
5. Sales Orders do not automatically reserve stock. Bespoke orders preserve the reference design and revisions, then match the actual sourced/manufactured deliverable even if its final article code differs.
6. Payments, advances, credit application, refunds and balance adjustments cannot be consumed twice. Invoice issue, return and transfer confirmation have idempotent, transactional effects. Previews and list selection have NONE.
7. India GST, HSN, tax classification, invoice and e-invoice rules follow the reviewed data, jurisdiction and company-specific configuration. Do not infer tax from a misleading item description.
8. Tally/Bridge accounting is reported Synced only after genuine downstream acknowledgement. Keep source records and retry/error status durable; never rely on WhatsApp/messaging as the system of record.
9. Camera, photos, barcode scan, original invoice attachments, printing and sharing must work with correct source/version identity and recover from failure or refresh.

## 6. Required engineering workflow

A. Inspect latest main and repository instructions; identify the current implementation and all relevant app routes. Do not assume the prior baseline commit is still current.
B. Compare each changed operational route with the exact latest Figma frame and relevant adjacent states. Record Figma ID -> route -> component -> data/API mapping.
C. Implement with shared, token-driven components in the actual operational app. Do not solve by updating only /design-review or a disconnected prototype. Preserve existing functional services.
D. Complete real state transitions, accessible touch/keyboard interactions, contextual Back, permission and recovery paths. Add required API/schema changes safely if missing.
E. Run relevant build, lint and automated tests. Add tests for filter variant logic, price context, selection toggles and deselection, clear/draft persistence, transaction-source isolation, and prevention of premature commits/double-posting.
F. Visually compare screenshots from the actual running app with the latest canonical Figma at 390 x 844, then repair layout differences. Verify keyboard, overflow, responsive breakpoints and empty/loading/error states.
G. Produce a reviewable branch/PR with change list, screenshots, test output, Figma references, known blockers and status for each changed screen. If a connected runner/repository write path is unavailable, state the limitation rather than claiming a PR.

## 7. Explicit acceptance journeys

1. Purchase: open -> see only unfinished entries without Draft labels -> resume saved entry -> confirm explicitly -> see recorded result -> find historical entry under More > Purchase records.
2. Jobs: Jobs list -> Job Receive -> select/deselect Ramesh and Salim by circle or row -> Continue disabled at zero -> one selection opens its matching receipt -> two selections open distinct-source receipt editor -> review -> confirm once -> return to Production.
3. Sales: Sell -> Filter anchored dropdown -> choose facet and values -> Show items -> accurate matching variants -> clear -> cart unchanged; Sell -> Orders -> real Sales Order detail -> Sell; New sale and Draft sales maintain correct contexts.
4. Godowns: More -> Godowns -> New in header -> save zero-stock location -> detail/edit -> return to list; no large Add button in list.
5. Full cross-module regression: Purchase->Production->Sales order/fulfilment, transfers, returns/credits, Tally Bridge and customer-owned alterations still behave correctly.

## 8. Completion reporting

Report implemented, functionally verified, visually verified and blocked/unverified separately. Include the exact tested commit and environment. A screenshot match alone is not a working feature; passing lint or build alone is not design parity. Maintain the existing broad coverage registry and identify changed/new states. Do not fabricate test execution, deployments, data correctness or complete system parity.

END OF CODEX IMPLEMENTATION CONTRACT
