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
  TertiaryAction: {
    file: "components/threadflo/ui.tsx",
    node: "1764:239",
    rule: "Approved neutral outlined 36px visual within 44px target; Add item/colour, not a new filled action role.",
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
