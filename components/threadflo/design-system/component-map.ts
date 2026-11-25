/**
 * Approved visual authority, not a second runtime theme.
 * File: ecM1Kq4dgHe4s4uuesqtK7. Latest explicit user decisions win.
 * Keep this registry, ui.tsx and the fidelity audit in sync when adding variants.
 */
export const canonicalComponents = {
  OrderInvoiceCheckout: {
    file: "components/threadflo/sales/OrderInvoiceCheckout.tsx",
    frames: ["2470:8831", "2470:9097", "2470:9363"],
    rule: "Native combined, first-partial and remaining SO checkout. Strict scoped original-order projection and actual draft rates; explicit existing advance/payment editors, no automatic money allocation. Complex adjustments/store credit retain complete checkout. Original stock, tax, role and uncertain-operation guards remain authoritative.",
  },
  OrderInvoiceReview: {
    file: "components/threadflo/sales/OrderInvoiceCheckout.tsx",
    frames: ["2470:8869", "2470:9135", "2470:9401"],
    rule: "594px shared Sheet, actual selected groups/advance/tender. Finalize invoice never predicts an unallocated SI number; existing once-only confirmation callback remains unchanged.",
  },
  HeldOrderInvoiceSelection: {
    file: "components/threadflo/sales/OrderPieceSelection.tsx",
    frames: ["2472:9040"],
    rule: "Same exact-piece selection controls, native held-first-partial context only when every selected quantity belongs to this SO's actual reservations. Never release and re-reserve while creating the invoice draft.",
  },
  ProductionIssue: {
    file:'components/threadflo/production/JobIssueSurface.tsx',nodes:['2435:4418','2435:4439','2435:4474','2435:4504','2435:4542','2435:4611','2435:4642'],
    rule:'Real source quantities, original plan item/instruction snapshots, bounded plan/stock/worker selectors. Optional work rates stay out of physical Issue. Confirmation hands over once; slip/printing/sharing are readonly.',
  },
  ProductionAddAction: {
    file:'components/threadflo/production/ProductionActions.tsx',node:'1764:209',instances:['2435:5196','2435:5351'],
    rule:'Existing neutral tertiary action:36px visible inside44px target, exact15px native icon. Not a new Button variant. Search/scan composition remains1026:209.',
  },
  ProductionPlans: {
    file:'components/threadflo/production/ProductionOrders.tsx',frames:['2435:5061','2435:5079','2435:5150','2435:5173','2435:5196','2435:5289','2435:7324','2435:7348'],
    rule:'Normal workspace shows unfinished derived plans only. Contextual zero/one/multi-source partial selection preserves every original SO/line snapshot. Planning never makes stock. Linked/issued edit semantics remain an explicit authority gate, not an invented revision operation.',
  },
  ProductionTransfers: {
    file:'components/threadflo/production/TransferWorkspace.tsx',frames:['2435:5323','2435:5351','2435:5380','2435:5404','2435:5425','2435:5454','2435:5478','2435:5499','2435:5528','2435:5549','2435:5578','2435:5599','2435:5628','2435:5661','2435:5727','2435:5756','2435:5780','2435:5807','2435:7206','2435:7227'],
    rule:'Native immediate/dispatch/partial/final/discrepancy grammar with exact lot/piece identities, actual private evidence, source history and original-operation recovery. Delta summaries are truthful; historical before/after location totals are not fabricated.',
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
    frames: ['2440:6615','2445:6604','2445:6617','2445:6630','2445:6854','2446:6930','2448:7118','2548:13420'],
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
    file:'components/threadflo/sales/SalesOrderWorklist.tsx',frames:['2440:6579','2440:6597','2445:6581','2446:6874','2448:6999','2548:13347','2548:13486'],
    stylesheet:'components/threadflo/approved.css',
    rule:'Native staged filter/sort Sheets,52px context search with26px scan divider and46px primary home-dock instance (same primary role, not a new variant). T05 exposes existing Saved drafts and actual customer alterations. T10 uses bounded physical-custody RPC search/filter/sort before paging: a service SI never hides a ready garment until actual handover. No stock, money or demand writes while filtering.',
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
    file:'components/threadflo/sales/SalesCustomer.tsx',frames:['2455:8043','2455:8127','2548:13959'],
    rule:'620px lookup and 504px contact-only creation compose Sheet, TertiaryAction and the existing recoverable CustomerEditor. The final native overlaid Close entry uses its exact22px customer-close SVG at16px from the top; it supersedes the covered20px control in these two frames. No extra walk-in footer, duplicated dialog, invented verification or auto customer-type switch.',
  },
  SellCustomerLookup: {
    file:'components/threadflo/sales/SellCustomerLookup.tsx',
    frames:['2487:9669','2487:10386','2490:10112'],
    rule:'Sell-only594px identity sheet with shared Sheet/Primary/selection controls; exact20px native Close. Existing authorized customer-master read supplies actual ID/code/type; names only trigger an ambiguity explanation, never a merge. Verify original returns to the explicitly selected identity. Search code/phone permits an independent exact choice. CheckoutC30 and pending customer-create recovery retain their original flows.',
  },
  MoreSalesNavigation: {
    file:'components/threadflo/More.tsx',frames:['2487:10193','2487:10261'],
    rule:'N09 grouped Records point directly to invoices. Visible42px rows retain44px invisible hit carriers; 93px header and Manrope24/600. Essential administration/tools/logout/legacy contacts remain reachable below the approved groups. N10 uses existing88px DirectoryRecord,48px search and90×44 NewAction; no redundant legacy link inside the directory.',
  },
  SalesCheckoutException: {
    file:'components/threadflo/sales/SalesCheckoutException.tsx',frames:['2455:8246','2455:8280'],
    rule:'Initial C32/C33 summaries use the native TaskHeader,63px context,84px issue rows,83px guidance and123px canonical-action footer before explicit T22/T24 detail recovery. Honest scoped current stock and verified tax issues; no invented quantities, GST rate or hidden reservation. Keep draft exits only after cloud acknowledgement or durable scoped local retention; failed local retention stays visible and blocks exit. It never issues an invoice.',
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
    frames: ["2548:13510", "2548:13536", "2548:13562", "2548:13588", "2548:14098"],
    rule: "Customer-owned service custody, never merchant stock. Explicit physical transitions and separate legal invoice and handover. The existing inline JI source in T13/T29 opens its immutable worker-custody receipt without adding a button, toolbar or stock mutation; legacy/missing receipt identity stays plain text. No dedicated PDF-native frame or printer-delivery parity is inferred.",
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
    frames:['2475:9324','2475:9362','2475:9400','2475:9476','2475:9514','2475:9552','2475:9894','2475:9970','2475:10312','2476:9579','2551:14061','2551:14102','2551:14162','2553:13754','2553:13795','2488:15795','2488:15826','2488:15857','2488:15898','2488:15958','2488:15999'],
    rule:'Native74px TaskHeader, explicit received amounts, existing selection controls and430px shared Sheet review. No automatic full Cash. Source-adjusted due, versioned scoped drafts, and exact committed operation identity open the immutable RC record. N23–28 retain validated original-customer account return; View invoice always opens its actual SI. Zero due from an adjustment is Settled, not falsely Paid. Single-bank reference reuses the receiving-info row. Quiet split entry and larger split/error states preserve required behavior; documented differences, not invented global button variants.',
  },
  PaymentReceipt: {
    file:'components/threadflo/sales/PaymentReceipt.tsx',
    frames:['2475:9628','2475:9666','2475:9704','2476:9617','2477:9893','2477:9931','2551:14262','2555:13854'],
    rule:'Immutable collection snapshot only, shared TaskHeader/Sheet/Action V2/native option rows. Preview, authorised PDF and explicit stable Bridge print retain the same event. Initial checkout captures actual money prospectively into the same RC series, never credit/advance allocations. Initial/saved full-credit/ordinary final receipts return to the original invoice; the later T45 adjusted-invoice collection retains Share, based only on a matching actual source. Historical missing receipt numbers remain missing. Share cancellation is not sending success. Tenant-configured non-SI series and full PDF visual approval remain open.',
  },
  SalesPaymentSafeguard: {
    file:'components/threadflo/sales/SalesPaymentSafeguard.tsx',
    frames:['2475:10008','2475:10046'],
    stylesheet:'components/threadflo/sales/payment-safeguard.css',
    rule:'Native74px TaskHeader,48px warning,108px explanation,109px safety note and123px canonical footer. Only a known first rejection shows access-required; a later denial after an unknown response remains uncertain. Fresh unavailable reads cannot resend a request. Explicit retry after verified absence retains the original identity; the additional retry state is not mislabeled as the initial native frame.',
  },
  SalesInvoiceIndex: {
    file: "components/threadflo/sales/SalesInvoiceIndex.tsx",
    frames: ["2475:9096", "2475:9134", "2475:9172", "2548:13248", "2548:13456"],
    supersedes: ["2488:15733 Clear search as primary", "2488:15762 and 2476:9753 bordered empty-search card"],
    rule: "Shared TaskHeader, 44px SearchInput with exact native search asset, approved All/Outstanding/Paid selection instances and 88px invoice rows. Latest owner choices: one match uses Open invoice primary and Clear search secondary; Section 7 simple No matching invoices replaces the conflicting bordered cards. Server filters before pagination, original sources remain separate from drafts. No extra scan or Other actions entry.",
  },
  SourceItemMatch: {
    file: "components/threadflo/sales/SourceItemMatch.tsx",
    frames: ["2464:14390", "2464:14422"],
    rule: "Native received-item selection and original-reference/actual-article confirmation; no plan or draft is stock.",
  },
  OrderFulfilmentSummary: {
    file:"components/threadflo/sales/OrderFulfilmentSummary.tsx",
    frames:["2470:8512","2470:8679","2470:8717","2470:8755","2470:8907","2470:8983","2470:9021","2470:9173","2470:9249","2470:9287","2470:9439","2470:9515"],
    rule:"One operational source-only stage projection: original ordered units, separate cumulative-ready versus currently selectable pieces, actual plan/invoice/handover facts. Shared74px TaskHeader and123px Action V2 footer; legacy layout selectors are replaced, not overlaid.",
  },
  ExactPieceSelectionRow: {
    file:"components/threadflo/sales/ExactPieceSelectionRow.tsx",node:"2471:8954",
    rule:"Native79px selectable row around its30px visual selection mark. A distinct Figma component, not another Action V2 variant. Grouping is visual only; exact original line identities remain separate in custody commands.",
  },
  OrderPhysicalHandover: {
    file:"components/threadflo/sales/OrderPhysicalHandover.tsx",frames:["2470:8945","2470:9211","2470:9477"],
    rule:"Native full-screen combined/first/final custody review composes TaskHeader, ExactPieceSelectionRow, existing navigation action and explicit Action V2 confirmation. Original event identity survives failed responses/denials/reload. Staged method/recipient and aggregate-lot quantity controls reuse existing Sheet/input patterns; those supplemental states lack their own approved native frames and remain documented differences.",
  },
  OrderPieceSelection: {
    file:'components/threadflo/sales/OrderPieceSelection.tsx',frames:['2470:8603','2470:8641','2470:8793','2470:9059','2470:9325'],
    rule:'Exact original-piece selection composes the canonical79px row,74px TaskHeader,123px footer and411px review Sheet. Default suggestions are not the full candidate list: another eligible barcode can be deliberately selected. Native whole-piece geometry is unchanged; legacy aggregate quantity controls use existing labelled numeric fields and remain a documented supplemental state, not an invented button variant.',
  },
  FulfilmentStockConflict: {
    file:'components/threadflo/sales/FulfilmentStockConflict.tsx',frames:['2470:9553','2470:9591'],
    rule:'Only a first known transaction rejection may open F28/F29. Fresh actor-scoped reads compare exact original identities, quantities and revisions without exposing a new owner. An unavailable read is not zero stock; uncertain commits retain the original operation. Replacement preserves negotiated price, source allocation and advance; recheck does not create an SI.',
  },
  HeldDeliveryChoice: {
    file:'components/threadflo/sales/HeldDeliveryChoice.tsx',frames:['2470:9629','2471:9936'],
    rule:'F30 shared411px Sheet,46px native primary and44px native secondary instance. Keep changes timing only; explicit release and timing change share one reviewed transaction and operation. Close/Escape do not write.',
  },
  OrderAdvanceLedger: {
    file:'components/threadflo/sales/OrderAdvanceLedger.tsx',frames:['2475:10274'],
    supersededBy:'SalesAdvanceManagement',
    rule:'Historical I32 presentation. Latest explicitly approved ADV01–29 replaces this advance entry; original received/applied chronology and immutable financial sources remain authoritative. Not current visual acceptance evidence.',
  },
  SalesAdvanceManagement: {
    file:'components/threadflo/sales/SalesAdvanceManagement.tsx',
    stylesheet:'components/threadflo/sales/advance-management.css',
    frames:['2761:13788','2761:13812','2761:13836','2761:13860','2761:13884','2761:13908','2761:13932','2761:13956','2761:13980','2761:14004','2761:14028','2761:14052','2761:14076','2762:14400','2762:14443','2762:14550','2762:14574','2762:14617','2762:14660','2762:14703','2762:14746','2762:14771','2762:14924','2762:14948','2762:15104','2762:15129','2762:15154','2762:15179','2762:15223'],
    supersedes:['2475:10274'],
    rule:'Latest owner-approved Manage Advance on existing SO advance route. Canonical TaskHeader, Field, Sheet and Action V2 primary48 instance. Same-customer target reads and server-atomic oldest funding allocation, refund-due versus actual payout distinguished. Explicit review before write; original scoped operation retained through ambiguous response, later403 and reload; only strict confirmed absence permits identical retry. No fabricated cash or invoice/payment references. Each frame requires fresh actual-route evidence before acceptance.',
  },
  OrderInvoiceProgress: {
    file:"components/threadflo/sales/OrderInvoiceProgress.tsx",frames:["2475:10236"],
    rule:"Original source-only linked invoices with40-row bounded paging and consistent read snapshots. Original order portions, actual whole-invoice money/credit/advance methods and custody counters remain separate. Shared TaskHeader/Action V2 and native83px event rows; no automatic receipt or inferred physical handover.",
  },
  SalesOrderDetails: {
    file: "components/threadflo/sales/SalesOrderDetails.tsx",
    frames: ["2464:14074", "2464:14122", "2464:15066", "2548:13371"],
    rule: "Original demand, authoritative allocation progress and one primary footer. Order-actions destination does not invent an entry/overflow the owner declined.",
  },
  SalesOrderEditor: {
    file:'components/threadflo/sales/SalesOrders.tsx',
    frames:['2464:15602','2548:14028'],
    rule:'Existing74px TaskHeader, real selected customer and cart-derived ready quantity/rate,123px demand-save footer. T27 shows actual2pieces rather than the native thumbnail sample3; staged customer selection is not a receipt, invoice or stock mutation.',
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
    frames: ["2435:4745", "2435:4767", "2435:4791", "2435:4901", "2435:5831","2435:5351","2435:5196"],
    rule: "Reuses TaskHeader, Button and PrimaryActionBar; native modal is portalled outside the legacy workspace CSS scope. No preview-only device chrome or new Button role. Actual long IDs/verified quantities are never replaced with sample references.",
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
    node: "2435:4685",
    selectedNode: "2435:4715",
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
    rule:'Operational source-safe planning using existing TaskHeader, Action V2, QuantityInput, Sheet and native neutral TertiaryAction. Selection circles/back are exact existing native SVGs. Source links retain44px hit targets inside compact rows; footer geometry is a native102px/72px instance. Identical proven full specifications may group visually, but separate immutable customer allocations never merge. Direct O09 uses its approved48px primary and existing worker/date controls; preferred worker is intent, not an automatic Job Issue. Whole-family verification remains separate.',
  },
  SalesAmountCorrection: {
    file:'components/threadflo/sales/SalesAmountCorrection.tsx',
    frames:['2536:12644','2536:12670','2536:12722','2536:12774','2536:12964','2536:12990','2536:13105','2540:13145','2540:13156'],
    stylesheet:'components/threadflo/sales/amount-correction.css',
    rule:'Native81px correction header,128px dock,434px review/397px settlement/379px payment/261px approval Sheets compose canonical Action V2. Retained units only; legal eligibility stays explicit, no stock effect or silent payout. History uses the exact immutable ADJ result balanceAfter, never today’s invoice balance. Supplemental statutory controls and their approved entry are tracked separately.',
  },
  MinimalReturnForm: {
    file:'components/threadflo/sales/MinimalReturnForm.tsx',
    frames:['2515:10684','2515:10709','2515:10734','2515:10759','2515:10784','2516:10926','2519:10927','2519:11119'],
    stylesheet:'components/threadflo/sales/minimal-return.css',
    rule:'Original issued units, native124px selected card,48px condition controls and434px payment/380px review Sheets. Refund/Store credit decision precedes the four refund-payment methods; choosing Later records no money sent. Actual payout needs explicit staff confirmation; held customer returns never become available stock without owner disposition.',
  },
  IssuedReturnHistory: {
    file:'components/threadflo/sales/IssuedReturnHistory.tsx',
    frames:['2515:10809','2515:10811','2519:11377','2519:11392'],
    stylesheet:'components/threadflo/sales/issued-return-history.css',
    rule:'Native50px entry,78px pending-refund and94px paid-refund source cards. Actual immutable SR/RF only, paged and scope checked. Missing original numbers remain missing; reads never mint or replay a return.',
  },
  SalesExchange: {
    file:'components/threadflo/sales/SalesExchange.tsx',
    frames:['2523:11413','2523:11441','2523:11504','2523:11585','2523:11628','2523:11685','2523:11796','2523:11900'],
    stylesheet:'components/threadflo/sales/exchange.css',
    rule:'Native original-return selection and real Sell replacement picker, one reviewed atomic command and exact operation recovery. A draft creates no SR/SI/stock movement. Replacement price difference is actual money explicitly received, not a refund or automatic cash receipt. Unknown/later-denied responses retain the original event.',
  },
  StoreCreditCheckout: {
    file:'components/threadflo/sales/CheckoutCredit.tsx',
    review:'components/threadflo/sales/StoreCreditInvoiceReview.tsx',
    frames:['2527:12410','2527:12467','2527:12524','2527:12581','2527:12664','2529:12785'],
    stylesheet:'components/threadflo/sales/store-credit.css',
    rule:'Native51px credit entry,380px chooser,392px review and339px unavailable Sheet use existing actions. Selection changes only draft allocations, never actual recorded tender. Fresh source preflight is read-only; the existing atomic issue command spends credit. Compact review applies only when it can display every actual financial fact.',
  },
  StoreCreditAccount: {
    file:'components/threadflo/sales/SalesCreditAccount.tsx',
    source:'components/threadflo/sales/StoreCreditSource.tsx',
    frames:['2527:12381','2527:12386','2527:12638','2527:12640','2529:12615','2548:13433'],
    rule:'Native74px header,135px summary,68px activity and123px dock project genuine SC/SR/SI documents and exact grant allocations. T08 View source invoice is a separately validated single-source account context (from plus view=source), not a replacement for SC09 Review next sale. Missing/multiple/incomplete source history cannot infer an invoice. No independent balance ledger, invented reference or example sale. Starting a new customer sale preserves any meaningful current draft first.',
  },
} as const;

export const designPrecedence = [
  {canonical:'2435:4387',supersedes:['2251:197','2251:263','older Production selection-sheet and prototype-only workspaces'],decision:'The63 consolidated Production frames own these operational homes/tasks. The new in-list receive selection and opt-in incremental receipts do not change historical receipt contracts.32px device chrome is still preview-only.'},
  {
    canonical:'2548:13347 / 2548:13486',
    supersedes:['generic48px primary geometry for these two home-dock instances'],
    decision:'T05/T10 explicitly approve46px home-dock primary instances; approved.css owns the exact selector. Same shared primary role and transactional/navigation semantics; no new Button variant.',
  },
  {
    canonical:'2536:12644',
    supersedes:['2475:10084'],
    decision:'The later approved A-family operational correction flow replaces I27’s historical Section6-not-implemented preview; never regress a completed correction to that obsolete placeholder.',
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
      "32px device status is Figma preview chrome, never app content. Unscaled reference comparisons label this offset explicitly; it is not implemented as an app header.",
  },
] as const;
