/**
 * Approved visual authority, not a second runtime theme.
 * File: ecM1Kq4dgHe4s4uuesqtK7. Latest explicit user decisions win.
 * Keep this registry, ui.tsx and the fidelity audit in sync when adding variants.
 */
export const canonicalComponents = {
  PurchaseLabels: {
    file: "components/threadflo/retail/PurchaseLabels.tsx",
    node: "2387:7604",
    variants: ["2387:7622", "2387:7640"],
    rule: "Quantity cards and preview use actual issued UF identities. Illustrative Figma variant barcodes are data, never static runtime assets. Retried printing resolves the original immutable job.",
  },
  PurchaseEntryDocument: {
    file: "components/threadflo/PurchaseInvoiceDocument.tsx",
    node: "2387:8409",
    pdf: "lib/threadflo/purchase-entry-pdf.ts",
    rule: "A4 595×842, Manrope; original invoice and product photos stay separate. Full invoiced finances remain independent of physical receipts.",
  },
  EditableActionField: {
    file: "components/threadflo/ui.tsx",
    node: "8:10",
    rule: "Same 62px label/value field as EditableField, with the whole field a native button for supplier selection. Avoid nested 44px buttons inflating the approved field. No new action appearance.",
  },
  NavigationAction: {
    file: "components/threadflo/ui.tsx",
    node: "1764:239",
    rule: "Existing navigation button with left title/right outcome layout. No new colour, border, radius, height or action variant.",
  },
  PurchaseItemMatch: {
    file: "components/threadflo/retail/PurchaseItemMatch.tsx",
    node: "2387:2326",
    rule: "Use the existing item for one supplier/article. Latest user decision removes the distinctly-new-design alternative for the same code; Add colour retains separate variant quantities without changing the printed article. Historical ambiguity still requires a reviewed choice.",
  },
  InlineAddAction: {
    file: "components/threadflo/ui.tsx",
    node: "2335:18315",
    frame: "2387:4277",
    stylesheet: "components/threadflo/approved.css",
    rule: "Source-approved accent-text inline allocation action. Navigation is document-link ink and TertiaryAction is outlined; neither represents this unfilled mutation. Keep the current shared minimum 44px target instead of the copied 32px preview target.",
  },
  CameraShutter: {
    file: "components/threadflo/purchase-entry/InvoiceCaptureLayout.tsx",
    node: "2387:1047",
    rule: "Existing approved circular capture control, not a generic action role. Rectangular progression buttons cannot represent a shutter; disabled while retaining pixels.",
  },
  EditableField: {
    file: "components/threadflo/ui.tsx",
    node: "8:10",
    rule: "62px label/value field; 10px radius; real native input/select with preserved controlled value.",
  },
  PurchaseReceiving: {
    file: "components/threadflo/retail/ReceivedItems.tsx",
    node: "2387:4277",
    variants: ["2387:4286", "2387:4295", "2387:4671", "2387:4680"],
    rule: "Consolidated card; received beside name, variant identity, invoiced secondary, inset allocations. Partial variants never inferred.",
  },
  SearchInput: {
    file: "components/threadflo/ui.tsx",
    frames: ["2188:12371", "2188:12314", "2251:296"],
    densities: { directory: 48, item: 44, standard: 52 },
    rule: "Approved search instances, not free-form heights; preserves controlled query and existing state.",
  },
  DirectoryRecord: {
    file: "components/threadflo/ui.tsx",
    node: "2188:12371",
    instances: ["2188:12347", "2188:12359", "2188:12383"],
    rule: "88px list row; 48px initials; native 20px chevron; shared across Customers, Employees, Workers and Suppliers.",
  },
  Button: {
    file: "components/threadflo/ui.tsx",
    node: "1736:234",
    stylesheet: "components/threadflo/approved.css",
    variants: {
      primary: "1736:210",
      secondary: "1736:216",
      contextual: "1736:222",
      danger: "1736:228",
      navigation: "1764:239",
    },
    states: ["ready", "disabled", "loading"],
    rule: "Primary commits/progresses; secondary supports; danger requires confirmation. Navigation never commits a transaction.",
  },
  ActionLink: {
    file: "components/threadflo/ui.tsx",
    node: "1736:234",
    rule: "Same visual roles as Button, native link semantics for destinations.",
  },
  NewAction: {
    file: "components/threadflo/ui.tsx",
    node: "2188:12375",
    referenceFrame: "2188:12371",
    rule: "90×44 compact + New in directory header; not an icon-only action or a bottom CTA.",
  },
  TertiaryAction: {
    file: "components/threadflo/ui.tsx",
    node: "1764:209",
    // Integration of #21 and #29: one component; Purchase cites node 1764:239, Sales 1764:209. Callers pass the 15px icon as a child.
    purchaseNode: "1764:239",
    instances: ["2455:7299"],
    stylesheet: "components/threadflo/approved.css",
    rule: "Native neutral tertiary component: 36px visible affordance inside a 44px hit target and exact 15px icon. Existing Action V2 cannot express that nested visual; no new Button variant. Add item/colour, not a new filled action role.",
  },
  IconButton: {
    file: "components/threadflo/ui.tsx",
    node: "1736:271",
    variants: ["plus", "minus", "scan", "return-close", "filter", "sort"],
    surfaces: { solid: "1736:271", inset: "2440:8129" },
    rule: "44×44 target, approved native SVG, accessible verb label. Solid for filter/sort; inset preserves the approved Sell quantity control's 36px visible surface within its 44px hit area. Disabled blocks interaction.",
  },
  SalesCartSheet: {
    file: "components/threadflo/sales/SalesCartSheet.tsx",
    node: "2455:7165",
    rule: "Persisted SalesVisit rendered in shared Sheet; quantity changes preserve exact identities. No add-to-cart scrim.",
  },
  SalesCheckout: {
    file: "components/threadflo/sales/SalesCheckout.tsx",
    frames: ["2455:7457", "2455:7611"],
    rule: "TaskHeader, canonical actions and one review; stock and legal tax independently revalidated by the server.",
  },
  CustomerCustody: {
    file: "components/threadflo/sales/CustomerCustody.tsx",
    frames: ["2548:13510", "2548:13536", "2548:13562", "2548:13588"],
    rule: "Customer-owned service custody, never merchant stock. Explicit physical transitions and separate legal invoice and handover.",
  },
  ServiceInvoice: {
    file: "components/threadflo/sales/ServiceInvoiceRecord.tsx",
    frames: ["2548:13614", "2548:13640", "2548:13683"],
    rule: "Service checkout, compact shared Sheet review and read-only issued source projection. Uses TaskHeader, NavigationRow and InvoiceShare; physical garment handover is separate. T17's 49px neutral row is a native NavigationRow instance, not a new action variant.",
  },
  IssuedInvoiceRecord: {
    file: "components/threadflo/sales/IssuedInvoiceRecord.tsx",
    frames: ["2455:7609", "2475:9210", "2475:9286"],
    navigationInstance: "2475:10906",
    rule: "Native retail/wholesale and payment-history projections on the existing issued route. Uses TaskHeader, Action V2, shared source rows and InvoiceShare. White outlined payment-history option is an approved Navigation instance, not a new Secondary button. Actual money excludes credit/advance allocations; a receipt event joins split methods only by its persisted event ID. Original missing amounts remain unknown. Legacy action-entry deviations remain documented, not certified parity.",
  },
  InvoiceDetails: {
    file: "components/threadflo/sales/InvoiceDetails.tsx",
    frames: ["2475:9248"],
    rule: "Full-page immutable issued-line projection, native 18px gutters and 123px record-task footer. Reads the original source amounts and tax statement; Preview and Back do not issue, recalculate tax, pay or move stock.",
  },
  InvoiceCollections: {
    file: 'components/threadflo/sales/RecordInvoicePayment.tsx',
    frames:['2475:9324','2475:9362','2475:9400','2475:9476','2475:9514','2475:9552'],
    rule:'Native 74px TaskHeader, explicit received amounts, existing selection controls and 430px shared Sheet review. No automatic full Cash. Source-adjusted due, versioned scoped drafts, and exact committed operation identity open the immutable RC record. Single-bank reference reuses the receiving-info row. Quiet split entry and larger split/error states preserve required behavior; they are documented differences, not invented global button variants.',
  },
  PaymentReceipt: {
    file:'components/threadflo/sales/PaymentReceipt.tsx',
    frames:['2475:9628','2475:9666','2475:9704'],
    rule:'Immutable collection snapshot only, shared TaskHeader/Sheet/Action V2/native option rows. Preview, authorised PDF and explicit stable Bridge print retain the same event. Share cancellation is not sending success. RC numbering uses the existing entity/FY sequence, never a fixture number or UUID. Tenant-configured non-SI series and full PDF visual approval remain open.',
  },
  SalesInvoiceIndex: {
    file: "components/threadflo/sales/SalesInvoiceIndex.tsx",
    frames: ["2475:9096", "2475:9134", "2475:9172"],
    rule: "Shared TaskHeader, 44px SearchInput with exact native search asset, approved All/Outstanding/Paid selection instances and 88px invoice rows. Server filters before pagination, original sources are separate from drafts. Owner rejected the proposed Other actions entry; no extra scan or draft navigation is added to the normal frame.",
  },
  SourceItemMatch: {
    file: "components/threadflo/sales/SourceItemMatch.tsx",
    frames: ["2464:14390", "2464:14422"],
    rule: "Native received-item selection and original-reference/actual-article confirmation; no plan or draft is stock.",
  },
  SalesOrderDetails: {
    file: "components/threadflo/sales/SalesOrderDetails.tsx",
    frames: ["2464:14074", "2464:14122", "2464:15066"],
    rule: "Original demand, authoritative allocation progress and one primary footer. Order-actions destination does not invent an entry/overflow the owner declined.",
  },
  OrderReferencePhotos: {
    file: "components/threadflo/sales/OrderReferencePhotos.tsx",
    frames: ["2464:13915", "2548:13510"],
    rule: "Private original reference uploads only, no model or merchant item. Uses shared navigation action; custody’s native 12px label is owned by approved.css.",
  },
  TaskHeader: {
    file: "components/threadflo/ui.tsx",
    node: "554:166",
    directoryInstance: "2188:12371",
    productionInstances: ["2435:4745", "2435:4767", "2435:4791"],
    invoiceInstances: ["2455:7609", "2475:9210", "2475:9286"],
    rule: "Optional context and native Back callback use the same approved header, not a separate Production header variant. Back-icon slots retain the exact downloaded 20px people, 21px retail-invoice or 22px wholesale-invoice native assets; these are component instances, not new button variants.",
  },
  ProductionTask: {
    file: "components/threadflo/production/ProductionTask.tsx",
    frames: ["2435:4745", "2435:4767", "2435:4791", "2435:4901", "2435:5831"],
    rule: "Reuses TaskHeader, Button and PrimaryActionBar; native modal is portalled outside the legacy workspace CSS scope. No preview-only device chrome.",
  },
  ProductionInlineAction: {
    file: "components/threadflo/production/IncrementalReceive.tsx",
    node: "1764:224",
    instances: ["2435:4745", "2435:4901"],
    rule: "Approved inline tertiary affordance, 44px target. Not a new Button variant: the existing filled/outlined Button roles cannot represent this Figma inline instance. Currently scoped to consolidated Production, pending shared extraction.",
  },
  NavigationRow: {
    file: "components/threadflo/ui.tsx",
    node: "370:245",
    settingsInstance: "2268:229",
  },
  Row: {
    file: "components/threadflo/ui.tsx",
    node: "1736:272",
    rule: "Native link/button; approved chevron. Feature owns row layout only.",
  },
  Sheet: {
    file: "components/threadflo/ui.tsx",
    node: "2268:237",
    variant: "compact",
    rule: "Bottom anchored, focus trapped, Escape/backdrop discard, focus restored; no preview status bar.",
  },
  CatalogueFilters: {
    file: "components/threadflo/sales/CatalogueFilters.tsx",
    node: "2268:237",
    facets: {
      categories: "2230:788",
      colours: "2230:815",
      sizes: "2230:842",
      price: "2230:873",
      fabrics: "2230:900",
      locations: "2230:923",
      availability: "2230:943",
    },
    numericPrice: "2235:98",
    rule: "Facet Done returns to summary; only Show items applies staged filters. Close discards.",
  },
  SalesProductCard: {
    file: "components/threadflo/sales/SalesCatalogue.tsx",
    node: "2188:13401",
    frame: "2251:296",
    stylesheet: "components/threadflo/sales/catalogue.css",
    rule: "Latest instruction: explicit missing-photo/price and unavailable states, two-line names, expandable card, selling action first; no fabricated stock or price.",
  },
  JobIssueSelection: {
    file: "components/threadflo/production/JobListCard.tsx",
    node: "2251:197",
    selectedNode: "2251:263",
    rule: "Selection is not an action-button variant; retained existing issue IDs, destination and review workflow.",
  },
} as const;

export const designPrecedence = [
  {
    canonical: "2387:2326",
    supersedes: ["2387:2405", "2188:20764 distinctly-new-design alternative"],
    decision:
      "20 Nov explicit user rule: the same supplier design code is one item; staff add multiple colours rather than creating a separate product under that code.",
  },
  {
    canonical: "2386:62",
    supersedes: [
      "old Purchase Home",
      "R01/R02 item-first without Received items",
      "P17 old recorded Purchase",
    ],
    decision:
      "20 Nov consolidated Purchase copies are authoritative; original SRC references provide traceability, not precedence.",
  },
  {
    canonical: "2268:237",
    supersedes: ["2251:396", "2252:5602–7730"],
    decision: "Restore bottom-sheet filters; anchored dropdown removed.",
  },
  {
    canonical: "2268:229",
    supersedes: ["earlier multi-row Settings frames"],
    decision:
      "Naming logic only; administration/connections/logout remain reachable via More, with existing permissions.",
  },
  {
    canonical: "2188:12375",
    supersedes: ["legacy ms-add circular icon", "Godowns bottom Add godown"],
    decision: "Shared compact + New header action across master directories.",
  },
  {
    canonical: "2251:296",
    supersedes: [
      "2188:13386 navigation",
      "fixed-height illustrative card assumptions",
    ],
    decision:
      "Sell/Orders; latest real-data resilience overrides example-only card data, not business logic.",
  },
  {
    canonical: "588:190",
    supersedes: [],
    decision:
      "32px device status is Figma preview chrome, never app content. Comparisons account for it explicitly; do not inject device chrome into runtime screens.",
  },
] as const;
