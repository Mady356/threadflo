# THREADFLO — COMPLETE REMAINING IMPLEMENTATION & FINAL FIGMA PARITY

## Mission

You are responsible for completing the entire approved Threadflo application.

This is a **full implementation and acceptance assignment**, not an exploratory design task, another audit, or a request to generate isolated UI mockups.

The objective is to close every outstanding approved workflow, finish partially implemented features, correct existing inconsistencies, connect the complete application end to end, and achieve strict visual and functional parity with the latest approved Figma design.

**The final frontend must reproduce the approved Figma design. Figma is not inspiration. It is the visual specification.**

You are not authorized to independently redesign, simplify, restructure, restyle, rename, rearrange, or omit approved interfaces.

Do not declare completion until the actual application has been verified against its approved design and business requirements.

---

# 1. Prerequisite

This task starts **after the Design System Enforcement implementation has been merged and verified**.

Before beginning:

1. Fetch the latest `main` branch.
2. Confirm that the previously requested design-system fixes are present.
3. Read `AGENTS.md` and the relevant repository implementation documentation.
4. Confirm that the canonical shared UI components and design tokens are implemented.
5. Confirm that the latest Settings, filtering, button and master-directory decisions are reflected in the implementation.
6. Inspect the current database migrations, API services, operational routes and existing tests.

Do not build new screens on top of outdated or conflicting design foundations.

If the prerequisite changes have not been merged, identify that blocker explicitly. Do not silently assume they have been completed.

## Authoritative sources

**GitHub repository**

https://github.com/Mady356/threadflo

**Complete Figma file**

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7

**Consolidated prototype**

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2187-62

**Shared UI kit**

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=370-43

**Original visual design-system board**

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2252-10808

**Existing 27-finding correction matrix**

`docs/implementation/2026-11-18/CORRECTION_MATRIX.md`

**Existing implementation status**

`docs/implementation/2026-11-17/IMPLEMENTATION_STATUS.md`

**Previous implementation contract**

`docs/implementation/2026-11-18/final-design/CONTRACT.md`

**Previous acceptance evidence**

`docs/implementation/2026-11-18/final-design/README.md`

Read the latest versions of these files, not just the original versions referenced here.

Consult the relevant Threadflo HQ requirements through the available Notion connection when accessible. Treat any inaccessible material as unverified; do not invent its contents.

## Source-of-truth hierarchy

For visual design, the most recent explicitly approved screen or revision takes precedence over earlier designs.

For business functionality, approved domain requirements, legal constraints and established operational invariants remain authoritative.

Previously approved older screens remain authoritative only where they have not been superseded.

Existing code establishes what is implemented, **not what the design should look like**.

Screenshots of real application data are acceptance evidence, not permission to invent new layouts.

---

# 2. Latest design decisions — mandatory overrides

The following decisions supersede conflicting older Figma frames or implementation documentation.

## Sales filters

Use the restored bottom-sheet design:

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2268-237

Do not use the previously designed anchored dropdown/popover.

Keep the category, colour, size, price, fabric, stock location and availability filtering capabilities.

Preserve staged selections, Apply, reset, multi-selection where supported, correct variant matching, pricing and the current sale/cart state.

Filtering must enhance normal selling without dominating the interface.

## Settings

Use the minimal Settings design:

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2268-229

Only **Naming logic** is visible on the Settings index.

Retain necessary administrative functionality through appropriate existing destinations such as account, team administration, operational records and Connections. Do not delete security controls or backend capabilities merely because their old Settings navigation row has been removed.

## Buttons

Implement the approved button hierarchy throughout Threadflo.

Creation buttons in master directories must be compact, labelled actions, not oversized icon-only squares.

Workers reference:

https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-12371

Use the appropriate established treatment for:

- Primary completion actions.
- Secondary actions.
- Compact creation actions.
- Navigation rows.
- Selection controls.
- Destructive actions.
- Contextual actions.

A button's visual prominence must correspond to the importance of its action.

Do not invent new button colours, dimensions, shapes or hierarchy.

## Sales catalogue

Preserve the approved selling experience while correctly handling real data.

Unavailable products must not misleadingly resemble immediately purchasable products.

Missing prices must not be treated as zero.

Missing images require appropriate placeholders.

Long names, business codes, multiple variants and stock conditions must remain readable.

Do not hardcode demonstration products or images into the production catalogue.

## Purchase

The normal Purchase workspace displays unfinished purchases only. Do not display a Drafts heading, redundant Draft labels or recorded-purchase cards.

Recorded purchases remain accessible under More and immediately following successful purchase confirmation.

## Production

Job Receive uses the existing Jobs list in selection mode, not a second selection sheet.

Multiple selected Job Issues must preserve distinct workers, sources, original units and reconciliation history.

---

# 3. First deliverable — complete implementation inventory

Before modifying existing workflows, inspect the entire application and build a comprehensive implementation matrix.

Use the existing 27-finding matrix as the starting point, not the complete definition of remaining work.

Inspect all approved screen states in the consolidated Figma registry, including relevant alternate and failure states.

Each entry must identify:

- Module and workflow.
- Canonical Figma node ID.
- Actual operational route.
- Rendered React component.
- Relevant API/service and data records.
- Expected screen state.
- Expected user actions and destinations.
- Current implementation status.
- Missing functionality.
- Visual discrepancies.
- Relevant test coverage.
- Blocking dependencies.
- Acceptance status.

Use the following statuses precisely:

**Not implemented:** Required feature or state does not exist.

**Partially implemented:** Some required behavior exists, but the approved workflow is incomplete.

**Implemented, unverified:** Code exists, but required acceptance evidence is missing.

**Functionally accepted:** Behavior has passed the relevant real tests.

**Visually accepted:** The rendered operational screen has passed comparison against the canonical Figma reference.

**Complete:** All applicable functional, visual, integration and recovery acceptance gates have passed.

Do not infer that a feature is complete from its existence in code.

Do not mark a whole workflow complete because one screen, fixture or happy-path test passes.

Preserve the original finding IDs S-01 through S-08, PU-01 through PU-04, PR-01 through PR-07 and M-01 through M-08. Add new IDs for additional gaps.

This inventory is a working implementation checklist, not a reason to stop after another audit.

---

# 4. Complete every remaining Sales workflow

Sales is a high-priority implementation area.

## 4.1 Sales Orders and fulfilment

References:

`2188:22749`, `2188:22961`, `2188:23232`

Complete the full Sales Order lifecycle, including:

- Customer selection and correct customer context.
- Reference design or article selection.
- Customization requirements and revisions.
- Quantity, size, colour, specifications and supporting media.
- Saving and resuming incomplete orders.
- Customer advances and their correct allocation.
- Pending demand.
- Explicit sourcing or Production Order creation.
- Linking purchased or manufactured output to the originating order.
- Matching actual available inventory to pending order lines.
- Partial fulfilment.
- Partial and final invoicing.
- Outstanding quantities.
- Final order status and history.
- Cancellations and their accounting effects.

**Critical invariant:** The original reference design and the actual supplied or manufactured article may have different business codes.

Preserve the complete reference → customization/revisions → sourcing/production/purchase → actual received item → invoice chain.

Never overwrite the original design code to make two records appear to match.

Never substitute a legacy confirmed-sale workflow for actual Sales Order fulfilment.

## 4.2 Complete checkout

References:

`2188:14297`, `2188:22031`, `2188:22108`, `2188:22169`

Implement the exact approved retail and wholesale checkout journeys.

Complete:

- Cart review.
- Customer and selling-location context.
- Correct price and discount application.
- Invoice versus Sales Order decision.
- Applicable tax calculation and presentation.
- Supported payment methods, advances and credit.
- Read-only invoice review before posting.
- Explicit final confirmation.
- Immutable issued document.
- Share, print and historical access.
- Cancellation and safe recovery before posting.

The review screen must not itself create financial or inventory effects.

Final confirmation must be idempotent and transactional.

## 4.3 Returns, adjustments, refunds and exchanges

References:

`2188:25092`, `2188:25280`, `2188:25207`, `2197:13256`, `2188:29889`, `2188:12513`

Complete every approved branch:

- Physical return.
- Amount-only correction without a physical return.
- Credit note.
- Refund payable.
- Partial and split refund settlement.
- Store credit creation.
- Store credit redemption.
- Exchange.
- Damaged or unsaleable returns requiring the approved authorization.
- Original-value and original-tax treatment.
- Historical and accounting links.

Physical inventory must move only when the corresponding physical event occurs.

An amount-only correction must not require selecting a returned stock item.

A refund becoming payable is not the same as money being paid.

Never record duplicate stock movements, payments or refunds on retry.

## 4.4 Catalogue, cards and cart

References:

`2188:13386`, `2188:13401`, `2188:13414`, `2188:13419`, `2188:13423`, `2188:13479`

Complete:

- Real catalogue data and product images.
- Product detail navigation.
- Correct grouped variants.
- Variant-specific quantity.
- Location-specific stock.
- Retail versus wholesale pricing.
- Missing-price behavior.
- Unavailable product states.
- Missing images and missing business codes.
- Save/pass customer reactions.
- Cart totals and quantity controls.
- Catalogue browsing and state preservation.
- Correct sorting and filtering before pagination.
- Restored bottom-sheet filters.

A matching size and colour must exist in the **same eligible variant**.

Filtering must never aggregate incompatible variants or unrelated godown stock.

## 4.5 Issued invoices and Sales records

References:

`2188:24964`, `2188:25018`, `2188:31208`

Replace remaining legacy Sales history interfaces with the approved records experience.

Complete immutable invoice display, Share, contextual actions, payment collection, historical lookup, document navigation and relevant error states.

Do not route Sales invoices into an obsolete Sales history page.

## 4.6 Customers, accounts and drafts

References:

`2188:22526`, `2188:22551`, `2198:23735`, `2188:23812`

Finish profile editing, notes, contact information, relevant invoices, orders, balances, advances and sales-return context.

Preserve the active sale after viewing or editing a customer.

Complete draft renaming, restoring, discarding, refresh recovery and customer switching.

A draft must never silently turn into a posted financial transaction.

---

# 5. Complete every remaining Purchase workflow

References:

`2188:19462`, `2188:21341`, `2188:19082`, `2188:30628`, `2188:27011`, `2188:30268`, `2188:27585`

## 5.1 Supplier invoice capture and purchase entry

Finish the complete photo-first purchase workflow.

Support:

- Capturing or uploading supplier invoices.
- Durable document attachment and recovery.
- Supplier selection.
- Automatic extraction followed by user review.
- Correct saved Item Master selection.
- Item-first purchase review.
- New item and variant creation where authorized.
- Colour and size quantities.
- Raw materials and finished goods.
- Purchase pricing, charges, discounts and taxes.
- Godown allocation and receiving details.
- Inline item editing.
- Preview before posting.
- Final confirmation.
- Stock entry and appropriate permanent item identity/barcode creation.

Do not assume extracted invoice data is correct without user verification.

Ensure multiple unfinished purchases can be distinguished and resumed independently.

## 5.2 Recorded purchases

Complete:

- Recorded purchase view.
- Generated purchase document.
- Original supplier document viewer, including multi-page files.
- Correct document distinction.
- Printing and sharing.
- Barcode/label generation.
- History and source links.
- Correct navigation back to the originating context.
- Accounting integration status.

Keep the immediately recorded result accessible, but keep historical records under More.

## 5.3 Purchase returns

Complete selection, original-value and original-tax review, explicit confirmation, stock movement, document generation and accounting effects.

Do not substitute current tax rates when historical original tax data is unavailable.

Implement appropriate blocked, failed, interrupted and retry states.

## 5.4 Purchase-to-inventory and accounting

Ensure purchases correctly populate the Item Master, stock records, supplier accounts, traceability and intended accounting queue.

Price updates to an existing design must follow the approved new-receipt pricing policy. Do not retroactively rewrite historical transaction prices.

When Bridge/Tally sharing is enabled, send eligible committed records through the approved integration mechanism and report actual acknowledgement status. Do not label a queued document Synced.

---

# 6. Complete every remaining Production workflow

## 6.1 Job Issue composition

References:

`2188:34444`, `2188:34562`, `2188:34600`

This is a known visual and functional gap.

Replace the older form composition with the exact compact Figma workflow.

Complete:

- Worker selection.
- Source location.
- Material selection.
- Quantities and units.
- Related Production Orders.
- Instructions and attachments.
- Contextual selection sheets.
- Review.
- Explicit confirmation.
- Draft saving and resumption.
- Issued-job history.

Preserve exact material identity and stock availability.

## 6.2 Production planning and Production Orders

References:

`2188:39251`, `2188:39106`, `2188:39520`

Complete:

- Pending demand review.
- Explicit plan creation.
- Production Order details.
- Material requirements.
- Assigned workers.
- Instructions and revision history.
- Progress and source records.
- Outsourced sourcing or manufacturing.
- WIP and reissue.
- Job Issue/Receive links.
- Finished output and available stock.
- Customer Sales Order fulfilment links.

Opening a record must not silently create a new Production Order.

## 6.3 Job Receive and output

References:

`2188:34411`, `2188:37758`, `2189:14138`, `2188:38388`, `2189:9896`

Additional approved multi-issue references:

`2251:197`, `2251:230`, `2252:8389`, `2251:263`, `2252:10635`, `2252:10721`, `2252:10759`

Complete all outstanding states:

- Single and multiple Issue selection.
- Independent workers and material units.
- Given, returned, consumed and remaining material balances.
- Editable received output.
- Shared physical output linked to multiple source orders.
- WIP and held material.
- Output valuation and attributable costs where approved and supported.
- Revised instructions.
- Closed issue finalization.
- Stock creation and barcode issuance.
- Review and explicit confirmation.
- Safe retry and rollback.

Never combine pieces and metres into one numerical total.

Never create duplicate physical inventory for one shared output.

Do not invent source allocation or costing when the source records do not establish it.

## 6.4 Transfers

References:

`2189:9310`, `2189:9331`, `2189:9750`, `2189:13030`

Complete and verify:

- Explicit From godown and To godown.
- Available source inventory selection.
- Search and barcode scanning.
- Selected quantities.
- Draft transfer.
- Dispatch.
- In-transit inventory.
- Partial and complete receipt.
- Exception handling and recovery.
- Historical transfers.
- From/To location filtering.
- Permission and stock eligibility checks.

Changing the source after selecting inventory must handle incompatible selections explicitly.

Historical immediate movements must remain accurately classified. Do not rewrite old transactions as if they passed through the new dispatch/receipt lifecycle.

---

# 7. Complete More and master records

## 7.1 Workers

References:

`2188:12371`, `2188:17608`

Complete the approved worker directory, compact New action, search, creation, details, editing, linked Production jobs, history and return context.

Remove generic master interfaces that do not match the approved screens.

## 7.2 Employees

References:

`2188:12359`, `2188:17532`, `2188:17554`, `2188:23882`

Complete all employee creation, editing, listing, validation, stale-update and recovery states.

An employee record must not automatically create a login account or grant application permissions.

## 7.3 Customers and suppliers

References:

`2188:12347`, `2188:12814`, `2188:23812`, `2188:17643`, `2188:23994`

Complete:

- Approved contact forms.
- Optional phone handling where allowed.
- GST/tax information.
- Addresses.
- List/search/detail/edit.
- Accounts.
- Source-linked invoices and balances.
- Credits, advances and settlements.
- Validation and concurrent-edit behavior.

Do not create duplicate or disconnected customer directories.

## 7.4 Godowns

References:

`2188:12598`, `2188:18158`, `2188:27962`

Verify the completed header New action, CRUD, notes, stock visibility, history, permissions and recovery.

Creating a godown must not create imaginary stock.

## 7.5 Items master

References:

`2188:12314`, `2188:12632`, `2188:23624`

Complete:

- Searchable item directory.
- Full-directory sorting and relevant filtering.
- Item photos.
- Names and business codes.
- Item detail and variants.
- New item creation without imaginary stock.
- Unique permanent barcodes.
- Code aliases and source history.
- Attribute editing and validation.
- Photo-upload recovery.
- Correct return navigation.

Do not sort only the first loaded page while presenting the result as a complete directory sort.

## 7.6 Naming logic

References:

`2188:23608`, `2188:27987`, `2188:36954`, `2188:36754`, `2188:36760`

Complete versioned naming rules, previews, aliases, item-code lookup and future-item generation.

Historical identities and barcode references must remain unchanged.

The Settings index itself must follow the latest one-row Naming logic design.

## 7.7 Connections and Bridge

References:

`2188:12613`, `2188:18166`, `2188:23582`, `2188:23591`

Complete the appropriate disconnected, paired, queued, synced, failed, permission and recovery states.

Verify against actual Bridge/Tally behavior where integration environments are available.

Do not invent paired-device or successful-sync states.

Keep core Threadflo workflows functional without an external messaging integration.

---

# 8. Complete cross-module capabilities

These requirements span multiple modules and must not be treated as optional UI details.

## Inventory and traceability

Preserve:

- Exact item and variant identity.
- Permanent unique barcodes.
- Business-code aliases.
- Location and ownership.
- Finished versus raw materials.
- WIP.
- Held stock.
- Stock in transit.
- Customer-owned custody.
- Reference-to-actual-article relationships.
- Source purchase/production/transfer links.
- One physical stock movement per authorized operation.

## GST, HSN and invoicing

Complete and verify approved tax behavior involving:

- Item-level HSN/SAC fields.
- Date-appropriate tax classification and rates.
- Applicable GST treatment.
- State/place-of-supply information.
- Charges, discounts and taxable values.
- Purchase and Sales invoice tax calculations.
- Historical tax snapshots.
- Statutory document and e-invoicing eligibility where applicable.

Do not invent legal tax classifications or hardcode a universal tax rate.

Treat uncertain legal or tax requirements as an explicit verification gate. Do not auto-post legally consequential records using guessed rules.

## Document handling

Complete original and generated document identity, previews, attachments, capture, durable uploads, printing, barcode labels and native sharing.

When sharing an authorized product selection, preserve the approved business code, photo and optional price presentation.

A partial upload failure must not discard previously completed uploads.

## Roles and permissions

Verify access restrictions and server-side authorization across all operational and master workflows.

Do not rely solely on hidden buttons for access control.

## Persistence and recovery

Verify:

- Autosaved drafts.
- Refresh and navigation recovery.
- Back and Cancel behavior.
- Optimistic concurrency.
- Idempotent posting.
- Interrupted uploads.
- Lost network acknowledgements.
- Duplicate-submission prevention.
- Permission failures.
- Cross-location and cross-entity restrictions.

Every consequential transaction must preserve a single coherent authoritative outcome.

---

# 9. Exact Figma visual implementation policy

This section is mandatory for **every** affected operational screen.

## 9.1 Inspect before implementing

Before writing screen code, retrieve the canonical Figma node.

Inspect:

- Frame hierarchy.
- Actual component instances.
- Variables and styles.
- Typography.
- Spacing.
- Dimensions.
- Alignment.
- Borders and radii.
- Icons and images.
- Button variants.
- Scrolling and fixed regions.
- Alternative states.
- Prototype navigation.

Never rely on a screenshot alone when the Figma source is accessible.

Never use an older frame when a newer approved revision exists.

## 9.2 Reuse canonical components

Every repeated UI pattern must use the approved React component implementation or its documented variant.

Do not create separate competing button components, colours, layouts or stylesheet systems.

Do not introduce generic third-party component styling over the Threadflo design system.

Do not solve visual mismatches by indefinitely adding CSS overrides. Correct the underlying component or token instead.

Use the approved Manrope and Ajrakh system.

## 9.3 No unauthorized interpretation

You are explicitly prohibited from:

- Changing headings or visible copy without approval.
- Rearranging approved sections.
- Moving buttons to different positions.
- Adding explanatory text absent from the design.
- Adding redundant cards or navigation.
- Replacing selection with an unrelated interaction.
- Changing the visual emphasis of actions.
- Inventing new icons or colours.
- Substituting an old UI for an approved redesign.
- Using mock data as if it were real application data.
- Omitting an approved screen because its implementation is inconvenient.

A new component must be justified by an actual missing design-system capability.

## 9.4 When Figma is incomplete

Do not fabricate a new design and claim parity.

First search the approved Figma file for the required state.

If a state has no exact frame, determine whether it is an existing approved component state that can be assembled without changing the design language.

If a material design decision remains unresolved, record:

- The affected screen.
- Missing or conflicting requirements.
- Relevant Figma references.
- The specific decision requiring approval.

Mark only that affected state as blocked for design approval, and continue independent approved implementation work.

Do not silently reinterpret requirements to avoid this gate.

## 9.5 Responsive behavior

The primary reference is 390 × 844.

Also test relevant small-phone, larger-phone and desktop widths.

Preserve the intended hierarchy and usability.

Allow real-content length, keyboard presence, system accessibility and safe-area requirements to affect rendering where necessary, but document material departures from canonical geometry.

Do not claim exact pixel parity for different dynamic content merely because the surrounding card has the same colour.

---

# 10. Mandatory verification

## Visual tests

For every applicable screen state:

1. Export the approved Figma reference.
2. Open the actual operational route.
3. Populate representative test data.
4. Capture at the same reference viewport.
5. Compare screenshots.
6. Identify discrepancies.
7. Fix the implementation.
8. Repeat until the state passes.

Use side-by-side comparison and image-difference evidence where appropriate.

Check all material differences in:

- Alignment.
- Dimensions.
- Typography.
- Content hierarchy.
- Buttons.
- Icons.
- Card treatment.
- Overlays.
- Sticky actions.
- Scroll regions.
- Missing and overflowed content.

Keep screenshot evidence associated with the exact tested commit.

## Functional tests

Test complete real user journeys:

1. Purchase invoice → review → confirm → inventory → recorded purchase.
2. Purchase → raw materials → Job Issue → receive → finished stock.
3. Sales Order → customization → production/sourcing → actual matched item → invoice.
4. Catalogue → cart → checkout → invoice review → posting → sharing.
5. Sale → return/amount adjustment → refund or credit → accounting record.
6. Transfer → dispatch → in transit → partial/final receipt.
7. Customer-owned garment → intake → work → service invoice → handover.
8. Item creation → business code/barcode → stock receipt → sale → historical trace.
9. Connected document → queued Bridge action → actual acknowledgement/error/retry.

For applicable flows, test empty states, partial data, invalid data, missing attachments, unavailable stock, alternate units, insufficient permissions and interrupted requests.

## Database and integration tests

Run relevant unit, service, API, SQL, concurrency and idempotency tests.

Test migrations on an isolated or staging database before any production application.

Distinguish mocked browser tests from authenticated browser-to-API-to-database acceptance.

Do not perform production deployments, live accounting postings, irreversible migrations or real customer transactions without appropriate authorization.

Real-device camera, barcode scanning, printing, sharing and Windows Bridge behavior require separate connected-device evidence.

---

# 11. Execution strategy

Do not attempt to close the entire application in one unreviewable change.

Implement coherent, reviewable PRs in this sequence:

**Phase A — Sales completion**

Sales Orders, checkout, invoices, returns, customer context and real-data catalogue states.

**Phase B — Purchase completion**

Item-first purchase, saved-master selection, preview, original documents, returns and accounting handoff.

**Phase C — Production completion**

Job Issue, Production Order lifecycle, receiving, shared output, WIP, costing and transfers.

**Phase D — Masters and More**

Workers, suppliers, employees, customers, accounts, items, godowns, naming and Connections.

**Phase E — Cross-module completion**

Traceability, HSN/GST and document compliance, barcode/print/share, permissions, reliability and recovery.

**Phase F — Complete visual and operational acceptance**

Walk the full approved screen registry and every applicable end-to-end workflow.

These are implementation phases, not separate scopes that may be silently discarded.

A previously completed feature should be preserved and verified, not rebuilt unnecessarily.

A known partial feature must be finished.

A missing feature must be implemented.

Continue to the next actionable item until the matrix has no unfinished approved, unblocked work.

---

# 12. Reporting requirements

After each implementation phase, report:

- Completed finding IDs.
- Actual operational routes changed.
- Files and services changed.
- Figma node IDs used.
- New or reused shared components.
- Screens implemented.
- Business logic implemented.
- Tests run and results.
- Visual comparisons.
- Database and integration verification.
- Known limitations.
- Pull request and exact tested commit.
- Remaining matrix items.

Maintain an updated implementation matrix in the repository.

Never describe untested behavior as verified.

Never use the term **pixel-perfect**, **fully implemented**, or **complete** unless the relevant evidence genuinely supports it.

Do not substitute a passing typecheck, successful build, or isolated mock-browser run for complete acceptance.

---

# 13. Final definition of done

Threadflo is complete for this assignment only when all of the following are true:

1. Every in-scope approved workflow is implemented in the actual application.
2. All relevant approved Figma states have a mapped operational route or documented component state.
3. All visible controls have the correct purpose, design, state and behavior.
4. Existing and new workflows connect correctly across Purchase, Production, Sales and More.
5. Inventory, accounting, identity, authorization and history remain correct.
6. Applicable backend and integration tests pass.
7. The relevant rendered screens have passed visual review against Figma.
8. No known legacy interface remains where an approved replacement exists.
9. No approved feature remains unimplemented without an explicitly documented blocker.
10. The completion report distinguishes actual acceptance from remaining staging, device, legal or connected-system verification.

Deferred roadmap features, such as native messaging or speculative intelligence capabilities, must not be invented merely to expand the scope. Preserve their planned integration boundaries without making them prerequisites for core operations.

**Your job is to finish the system we already designed, not design a different system.**

The final application must reflect the latest approved Threadflo Figma design while functioning as a reliable, fully connected operational product.

Start by reconciling the latest repository with the existing 27-finding matrix and the full Figma registry. Then implement the outstanding work in the sequence above. Do not stop after producing another audit or plan.

