/**
 * Approved visual authority, not a second runtime theme.
 * File: ecM1Kq4dgHe4s4uuesqtK7. Latest explicit user decisions win.
 * Keep this registry, ui.tsx and the fidelity audit in sync when adding variants.
 */
export const canonicalComponents = {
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
    instances: ["2455:7299"],
    stylesheet: "components/threadflo/approved.css",
    rule: "Native neutral tertiary component: 36px visible affordance inside a 44px hit target and exact 15px icon. Existing Action V2 cannot express that nested visual; no new Button variant.",
  },
  IconButton: {
    file: "components/threadflo/ui.tsx",
    node: "1736:271",
    variants: ["plus", "minus", "scan", "return-close", "customer-close", "filter", "sort"],
    surfaces: { solid: "1736:271", inset: "2440:8129" },
    rule: "44×44 target, approved native SVG, accessible verb label. Solid for filter/sort; inset preserves the approved Sell quantity control's 36px visible surface within its 44px hit area. Disabled blocks interaction.",
  },
  SalesCartSheet: {
    file: "components/threadflo/sales/SalesCartSheet.tsx",
    node: "2455:7165",
    rule: "Persisted SalesVisit rendered in shared Sheet; quantity changes preserve exact identities. No add-to-cart scrim.",
  },
  SalesDrafts: {
    file: 'components/threadflo/sales/DraftSales.tsx',
    frames: ['2440:6615','2445:6604','2445:6617','2445:6630','2445:6854','2446:6930','2448:7118'],
    rule: 'Shared TaskHeader/SearchInput/Sheet and native 104px draft rows. Only deliberately parked work counts; active autosave is not a second draft. Rename never changes customer identity. Source-scoped paging and retained local recovery remain separate.',
  },
  SalesSaleGuard: {
    file: 'components/threadflo/sales/SalesSaleGuard.tsx',
    frames: ['2440:7809','2445:6643'],
    rule: '372px shared Sheet; save-first new/resume transitions keep the active cart and exact operation identity until retained. Cancel never changes the active sale.',
  },
  SalesProductDetails: {
    file:'components/threadflo/sales/SalesProductDetails.tsx',frames:['2440:6893'],
    rule:'Full operational task page, not legacy sheet. Actual authorised photos/count and real colour/size combinations; no fabricated views or cross-location substitution. Existing quantity is not added twice.',
  },
  SalesOrderWorklist: {
    file:'components/threadflo/sales/SalesOrderWorklist.tsx',frames:['2440:6579','2440:6597','2445:6581','2446:6874','2448:6999'],
    rule:'Native staged filter/sort Sheets. Source-derived readiness and required work filter before server paging. No stock, money or demand writes while filtering.',
  },
  NativeOutlinedNavigation: {
    file:'components/threadflo/ui.tsx',frames:['2441:6765','2446:7034','2446:6927'],
    stylesheet:'components/threadflo/approved.css',
    rule:'Existing Button navigation role with tf-native-outline for these approved white, bordered native actions. Not a new Action V2 variant: Secondary 1736:216 is explicitly Ajrakh-soft and cannot match these native cancel/reset instances. Shared appearance is defined once, not in each feature.',
  },
  SalesCheckout: {
    file: "components/threadflo/sales/SalesCheckout.tsx",
    frames: ["2455:7457", "2455:7611"],
    rule: "TaskHeader, canonical actions and one review; stock and legal tax independently revalidated by the server.",
  },
  SalesCheckoutEditors: {
    file:'components/threadflo/sales/SalesCheckoutEditors.tsx',
    frames:['2455:7672','2455:7752','2455:7834'],
    rule:'Native578/599/605px shared Sheets with staged transaction-only rate, adjustments and actual receipt allocations. Escape/Close discards unsaved edits. Canonical Back/Close SVGs match the native hashes and dimensions. No invented receiving account, automatic cash receipt or Item Master price mutation; server authorisation and reviewed tax remain independent gates.',
  },
  SalesCustomer: {
    file:'components/threadflo/sales/SalesCustomer.tsx',frames:['2455:8043','2455:8127'],
    rule:'620px lookup and 504px contact-only creation compose Sheet, TertiaryAction and the existing recoverable CustomerEditor. The final native overlaid Close entry uses its exact22px customer-close SVG at16px from the top; it supersedes the covered20px control in these two frames. No extra walk-in footer, duplicated dialog, invented verification or auto customer-type switch.',
  },
  SalesCheckoutException: {
    file:'components/threadflo/sales/SalesCheckoutException.tsx',frames:['2455:8246','2455:8280'],
    rule:'White operational TaskHeader/123px canonical-action task. Honest scoped current stock and verified tax issues; no invented available quantities, GST rate or hidden reservation. Correct or retain a parked draft, never force issue.',
  },
  InlineCartConfirmation: {
    file:'components/threadflo/sales/SalesWorkspace.tsx',frames:['2459:8349','2459:7476','2459:7843','2460:7922'],
    rule:'76px nonmodal native confirmation, exact20px success SVG,34px success surface, existing Secondary View cart action and44px Keep browsing hit target. It creates no hold, invoice or receipt and cannot block browsing.',
  },
  InitialOrderAdvance: {
    file:'components/threadflo/sales/InitialOrderAdvance.tsx',frames:['2455:7990','2464:13734','2464:13787'],
    rule:'Approved Advance row opens a composition of existing Sheet/Field/checkbox/Action V2 controls, not a new button variant. Local staged actual amount/method/reference/date/staff confirmation is clearly not a receipt yet. New-order confirmation commits demand and that explicit liability atomically; unknown responses retain the original operation.',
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
  SalesOrderRevision: {
    file: "components/threadflo/sales/SalesOrderRevisionFlow.tsx",
    nodes: ["2464:14490", "2464:14523", "2464:14557"],
    rule: "Native full-page edit/review/saved task, 74px header and 123px two-action footer. Linked original JI references/versions are scoped server facts; never disclose worker costs or replace issued instructions. No invented Order-header entry.",
  },
  SalesOrderCancellation: {
    file: "components/threadflo/sales/SalesOrderCancellation.tsx",
    nodes: ["2464:14591", "2464:14630"],
    rule: "Native full-page cancellation review/result, shared74px TaskHeader and123px Action V2 dock. Coherent scoped source read shows actual unapplied advance and immutable Production allocations; only open quantities cancel. Whole advance row is a44px-or-larger Navigation target. Unknown/recovery/stale states cannot submit a second cancellation. No invented Order-header entry or automatic refund/Production rollback.",
  },
  DeliveryPreference: {
    file: "components/threadflo/sales/DeliveryPreferenceSheet.tsx",
    nodes: ["2470:8565", "2471:9898"],
    rule: "Native411px Sheet, exact20px Close, existing68px radio-selection surfaces and Action V2 footer. Selection is staged until explicit Save; Cancel, Close and Escape make no write. The radio selection is not another action-button variant. Whole fulfilment backgrounds are verified separately.",
  },
  SalesOrderInstructions: {
    file:'components/threadflo/sales/OrderInstructions.tsx',
    node:'2464:13915',
    rule:'Shared622px Sheet, Action V2 and exact20px Close asset. Verified private photo/voice/video/measurement originals; edits staged until Save instructions. Native media option row is Navigation, not a new coloured button variant. Long/error/upload states expand and scroll without hiding Save.',
  },
  SalesDemandPlanning: {
    file:'components/threadflo/production/DemandPlanning.tsx',
    nodes:['2464:14959','2464:14982','2464:15005','2464:15042','2464:15100','2464:15123'],
    rule:'Operational source-safe planning using existing TaskHeader, Action V2, QuantityInput, Sheet and native neutral TertiaryAction. Selection circles/back are exact existing native SVGs. Source links retain44px hit targets inside compact rows; footer geometry is a native102px/72px instance. Separate per-customer allocations/specifications are never collapsed by matching appearance. Combined identical-spec visual grouping, direct O09 and full family remain unverified.',
  },
} as const;

export const designPrecedence = [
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
      "32px device status is Figma preview chrome, never app content. Screenshot comparisons remove it explicitly.",
  },
] as const;
