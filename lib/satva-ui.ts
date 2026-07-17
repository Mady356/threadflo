/**
 * Satvaseekr global UI standard — Figma Master-inspired tokens.
 * Use these class strings across Master and My Work so both surfaces share one visual language.
 */

export const satva = {
  /* surfaces */
  page: "bg-paper text-ink",
  surface: "bg-card",
  surfaceSoft: "bg-surface",
  cream: "bg-[#f4eee2]",

  /* borders */
  border: "border-border",
  borderSoft: "border-[#e4d9c8]",
  ring: "ring-1 ring-[#e4d9c8]",

  /* text */
  ink: "text-ink",
  muted: "text-muted",
  quiet: "text-[#aca397]",
  accent: "text-sageDark",
  accentDeep: "text-[#17452f]",

  /* labels */
  label: "text-[10px] font-semibold uppercase tracking-[0.1em] text-muted",
  tableHead: "bg-[#f2ece4] text-[11px] font-semibold uppercase tracking-[0.08em] text-muted",
  sectionTitle: "text-[11px] font-semibold uppercase tracking-[0.1em] text-muted",

  /* inputs */
  input:
    "h-[34px] w-full min-w-0 border border-[#e4d9c8] bg-[#fbf8f1] px-2.5 text-[13px] font-medium text-ink outline-none placeholder:text-[#c5beb3] focus:border-sage focus:ring-1 focus:ring-sage/20",
  inputReadonly:
    "h-[34px] w-full min-w-0 border border-[#e4d9c8] bg-[#f2ece0] px-2.5 text-[13px] font-medium text-muted outline-none",
  fieldLabel: "grid min-w-0 gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted",

  /* cells */
  cell: "w-full min-w-0 bg-transparent text-[13px] font-medium text-ink outline-none",
  cellStrong: "w-full min-w-0 bg-transparent text-[13px] font-semibold text-ink outline-none",
  cellNum: "w-full min-w-0 bg-transparent text-right font-mono text-[13px] font-medium text-ink outline-none",

  /* buttons */
  btnPrimary:
    "inline-flex h-[34px] items-center justify-center gap-1.5 bg-[#17452f] px-3.5 text-[13px] font-semibold text-white hover:bg-sageDark disabled:cursor-not-allowed disabled:bg-muted",
  btnSecondary:
    "inline-flex h-[34px] items-center justify-center gap-1.5 border border-[#e4d9c8] bg-[#fbf8f1] px-3 text-[13px] font-semibold text-muted hover:border-[#cbbda8] hover:text-ink disabled:opacity-50",
  btnGhost: "inline-flex h-7 items-center gap-1 px-1.5 text-[11px] font-semibold text-muted hover:text-sageDark",
  btnFooterPrimary:
    "h-9 bg-[#17452f] px-6 text-[13px] font-semibold text-white hover:bg-sageDark disabled:bg-muted",
  btnFooterSecondary:
    "h-9 border border-[#e4d9c8] bg-[#fbf8f1] px-4 text-[13px] font-semibold text-ink disabled:opacity-50",

  /* tabs */
  tabBar: "flex flex-wrap items-end gap-0 border-b border-[#e4d9c8]",
  tabActive: "relative bg-[#fbf8f1] px-3.5 py-2 text-[13px] font-semibold text-ink",
  tabInactive: "relative px-3.5 py-2 text-[13px] font-medium text-muted hover:text-ink",
  tabUnderline: "absolute inset-x-0 bottom-0 h-[2px] bg-[#17452f]",

  /* workspace document tabs */
  docTabBar: "flex items-center gap-0.5 overflow-x-auto border-b border-[#e4d9c8] bg-[#f4eee2] px-1.5 pt-1",
  docTabActive: "flex h-7 items-center gap-0.5 border border-b-0 border-[#e4d9c8] bg-[#fbf8f1] px-1.5 text-[11px] font-semibold text-ink",
  docTabInactive: "flex h-7 items-center gap-0.5 border border-b-0 border-transparent px-1.5 text-[11px] font-medium text-muted hover:bg-[#fbf8f1]/70 hover:text-ink",

  /* tables */
  tableWrap: "overflow-x-auto border border-[#e4d9c8] bg-[#fbf8f1]",
  table: "w-full border-collapse text-left text-[13px]",
  row: "border-t border-[#e4d9c8] bg-[#fbf8f1] hover:bg-[#f4ecdd]",
  rowSelected: "border-t border-[#e4d9c8] bg-[#eaf1ea]",
  th: "px-3 py-2 font-semibold",
  td: "px-3 py-2 align-top text-ink",

  /* panels */
  panel: "border-l border-[#e4d9c8] bg-[#fbf8f1]",
  panelHeader: "flex h-9 items-center justify-between border-b border-[#e4d9c8] px-3.5",
  shell: "relative flex min-h-[600px] flex-col overflow-hidden border border-[#e4d9c8] bg-[#f4eee2] text-ink",
  footer: "sticky bottom-0 z-10 mt-auto flex min-h-12 flex-wrap items-center gap-2 border-t border-[#e4d9c8] bg-[#fbf8f1]/95 px-3 py-2 backdrop-blur",

  /* badges (calm) */
  badgeOk: "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#e8f2ea] text-[#2f6b45]",
  badgeWarn: "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#f6efdf] text-[#8a6a28]",
  badgeDanger: "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#f3e8e5] text-[#8a4a42]",
  badgeNeutral: "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#eee8dc] text-muted",
  badgeInfo: "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#ece6f4] text-[#5b4578]",
  badgeDraft: "inline-flex h-6 items-center border border-[#e8d5a0] bg-[#fbf6e8] px-2 text-[10px] font-semibold text-[#8a6a28]",

  /* menus */
  menu: "absolute left-0 top-full z-30 mt-px min-w-[200px] border border-[#e4d9c8] bg-[#fbf8f1] p-1 shadow-[0_8px_20px_rgba(33,54,41,0.08)]",
  menuItem: "block w-full px-2.5 py-1.5 text-left text-[13px] font-medium text-ink hover:bg-[#f4ecdd]",
  menuItemActive: "block w-full bg-[#eaf1ea] px-2.5 py-1.5 text-left text-[13px] font-semibold text-sageDark",
} as const;

export type SatvaTone = "ok" | "warn" | "danger" | "neutral" | "info";

export function satvaBadgeClass(tone: SatvaTone) {
  if (tone === "ok") return satva.badgeOk;
  if (tone === "warn") return satva.badgeWarn;
  if (tone === "danger") return satva.badgeDanger;
  if (tone === "info") return satva.badgeInfo;
  return satva.badgeNeutral;
}
