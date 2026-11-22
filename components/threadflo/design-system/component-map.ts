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
