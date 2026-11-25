/**
 * Approved visual authority, not a second runtime theme.
 * File: ecM1Kq4dgHe4s4uuesqtK7. Latest explicit user decisions win.
 * Keep this registry, ui.tsx and the fidelity audit in sync when adding variants.
 */
export const canonicalComponents = {
  ProductionOrderAmendments: {
    file:'components/threadflo/production/ProductionOrderAmendments.tsx',
    section:'2774:6079', frames:['2774:6085','2774:6116','2774:6150','2774:6181','2774:6209','2774:6239'],
    components:['554:166','370:121','370:215','1736:234'],
    supersededLinkedDetailFrames: ['2464:15759'],
    rule:'Owner confirmed 25 November 2026: C01 is the detail for every linked Production Order, including Sales entry; former F33/O38 details are superseded, not an alternative runtime. Planning editors and creation confirmations remain separately scoped. Unissued remainder may split into an audited new plan item; original issued identity, quantity, worker and instructions never change. Only explicit existing piece identities may be amended after recorded worker acceptance. Refusal requires actual boutique receipt before linked reissue. Stock, custody, charges and money never change on a request or response.',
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
    rule:'Normal workspace shows unfinished derived plans only. Contextual zero/one/multi-source partial selection preserves every original SO/line snapshot. Planning never makes stock. Linked/issued editing uses 2774:6079; owner confirmed C01 replaces all linked Production Order details, including Sales entry. Existing source planning editors are not superseded.',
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
  IconButton: {
    file: "components/threadflo/ui.tsx",
    node: "1736:271",
    variants: ["plus", "minus", "scan", "return-close", "filter", "sort"],
    rule: "44×44 target, approved native SVG, accessible verb label. Disabled blocks interaction.",
  },
  TaskHeader: {
    file: "components/threadflo/ui.tsx",
    node: "554:166",
    directoryInstance: "2188:12371",
    productionInstances: ["2435:4745", "2435:4767", "2435:4791"],
    rule: "Optional context and native Back callback use the same approved header, not a separate Production header variant.",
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
} as const;

export const designPrecedence = [
  {canonical:'2435:4387',supersedes:['2251:197','2251:263','older Production selection-sheet and prototype-only workspaces'],decision:'The63 consolidated Production frames own these operational homes/tasks. The new in-list receive selection and opt-in incremental receipts do not change historical receipt contracts.32px device chrome is still preview-only.'},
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
