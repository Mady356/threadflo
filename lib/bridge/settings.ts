import { PRODUCT_LABEL_PAPERS } from "./labels";
import { cleanNudge } from "./setup-check-model";
import type { BridgeSettings } from "./types";

export const DEFAULT_SETTINGS: BridgeSettings = {
  productLabelPaper: "50x30",
  launchOnStartup: true,
  autoReconnect: true,
  allowOfflineQueue: true,
  syncIntervalMinutes: 5,
  retryFailedJobs: 3,
  localQueueLimit: 500,
  holdLabelsAbove: 0,
  defaultPrinters: { productLabels: null, cartonLabels: null, documents: null, receipts: null },
  folders: { erpImport: "C:\\Threadflo\\Import", erpExport: "C:\\Threadflo\\Export" },
  labelNudge: {},
};

const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const id = (v: unknown) => (typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : null);
// Windows or POSIX absolute paths; no traversal, no control characters.
const folder = (v: unknown, fallback: string) =>
  typeof v === "string" && /^([A-Za-z]:\\|\/|\\\\)[^\u0000-\u001f<>|"?*]{0,240}$/.test(v) && !v.includes("..") ? v : fallback;

/** At most 50 printers; zero nudges are dropped so the default stays an empty object. */
function nudges(v: unknown): BridgeSettings["labelNudge"] {
  const out: BridgeSettings["labelNudge"] = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [key, value] of Object.entries(v as Record<string, unknown>).slice(0, 50)) {
    const nudge = cleanNudge(value);
    if (id(key) && (nudge.x !== 0 || nudge.y !== 0)) out[key] = nudge;
  }
  return out;
}

export function mergeSettings(stored: Partial<BridgeSettings> | null | undefined, patch: unknown = {}): BridgeSettings {
  const base = { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  const p = (patch ?? {}) as Record<string, unknown>;
  const dp = (p.defaultPrinters ?? {}) as Record<string, unknown>;
  const fp = (p.folders ?? {}) as Record<string, unknown>;
  const baseDp = { ...DEFAULT_SETTINGS.defaultPrinters, ...(base.defaultPrinters ?? {}) };
  const baseFp = { ...DEFAULT_SETTINGS.folders, ...(base.folders ?? {}) };
  return {
    productLabelPaper: (PRODUCT_LABEL_PAPERS as readonly string[]).includes(String(p.productLabelPaper ?? base.productLabelPaper)) ? (p.productLabelPaper ?? base.productLabelPaper) as BridgeSettings["productLabelPaper"] : "50x30",
    launchOnStartup: bool(p.launchOnStartup, base.launchOnStartup),
    autoReconnect: bool(p.autoReconnect, base.autoReconnect),
    allowOfflineQueue: bool(p.allowOfflineQueue, base.allowOfflineQueue),
    syncIntervalMinutes: int(p.syncIntervalMinutes ?? base.syncIntervalMinutes, 1, 1440, DEFAULT_SETTINGS.syncIntervalMinutes),
    retryFailedJobs: int(p.retryFailedJobs ?? base.retryFailedJobs, 0, 10, DEFAULT_SETTINGS.retryFailedJobs),
    localQueueLimit: int(p.localQueueLimit ?? base.localQueueLimit, 50, 5000, DEFAULT_SETTINGS.localQueueLimit),
    holdLabelsAbove: int(p.holdLabelsAbove ?? base.holdLabelsAbove, 0, 20000, 0),
    defaultPrinters: {
      productLabels: "productLabels" in dp ? id(dp.productLabels) : baseDp.productLabels,
      cartonLabels: "cartonLabels" in dp ? id(dp.cartonLabels) : baseDp.cartonLabels,
      documents: "documents" in dp ? id(dp.documents) : baseDp.documents,
      receipts: "receipts" in dp ? id(dp.receipts) : baseDp.receipts,
    },
    folders: {
      erpImport: folder(fp.erpImport ?? baseFp.erpImport, baseFp.erpImport),
      erpExport: folder(fp.erpExport ?? baseFp.erpExport, baseFp.erpExport),
    },
    labelNudge: nudges(p.labelNudge ?? base.labelNudge),
  };
}
