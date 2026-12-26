import {stageShopReply,shopReadAllowed} from "./shop-import";
import type {ShopReply} from "./erp/tally-shop";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
/**
 * Threadflo Bridge service: every rule about devices, printers, print jobs,
 * ERP connections and sync jobs lives here. Route handlers authenticate and
 * then call into this module with an explicit context, which keeps it free of
 * Next.js request APIs and testable in isolation.
 */

import { catalogEntry, MODE_LABEL } from "./erp/catalog";
import { connectionScope } from "./connection-scope";
import { sourceOperationKinds, stageSourceRecords } from "./identity-review";
import type { ConnectorPlan, ErpMappings, ErpReturn, ErpVoucher } from "./erp/connector";
import { capabilitiesFor, createConnector, ErpCapabilityError } from "./erp/registry";
import { describeTemplate, LABEL_FIELDS, productLabelV1, fitLabelText, PRODUCT_LABEL_PAPERS, type ProductLabelPaper, labelIdentityFits, sanitizeLayout, STARTER_TEMPLATES, type LabelLayout } from "./labels";
import { nudgeLayout } from "./setup-check-model";
import { seesBuyingPrices } from "@/lib/buying-prices";
import { friendlyError } from "./messages";
import {
  generateDeviceSecret,
  generatePairingCode,
  hashDeviceSecret,
  hashPairingCode,
  isPrivateHost,
  issueAccessToken,
  MAX_PAIRING_ATTEMPTS,
  normalizePairingCode,
  openConnectorSecret,
  PAIRING_TTL_MS,
  safeEqualHex,
  sealConnectorSecret,
  verifyAccessToken,
} from "./security";
import { mergeSettings } from "./settings";
import { stageReceipts } from "./receipt-review";
import { validateDocument, type BridgeDocument } from "./document-layout";
import { automationAllowed } from "./automation";
import type { TallyReceipt } from "./erp/tally-receipts";
import { tallyLocalIdFromRemoteId } from "./erp/tally";
import { getBridgeStore, type BridgeStore } from "./store";
import type {
  ActivityView,
  AgentInstructionResult,
  BridgeContext,
  BridgeDeviceRow,
  BridgeEventRow,
  BridgeSettings,
  BridgeSettingsRow,
  ConnectorLogRow,
  DeviceView,
  DiscoveredPrinter,
  DisplayStatus,
  ErpConnectionMode,
  ErpConnectionRow,
  ErpConnectionView,
  ErpMappingKind,
  ErpMappingRow,
  JobView,
  LabelRow,
  LabelTemplateRow,
  LocationRow,
  OnboardingSelection,
  OverviewView,
  PairingCodeRow,
  PrinterPurpose,
  PrinterRow,
  PrinterStatus,
  PrinterView,
  PrintJobAttemptRow,
  PrintJobRow,
  PrintRequestView,
  RequestedFrom,
  SyncAttemptRow,
  SyncJobRow,
  TemplateView,
  Tone,
} from "./types";

export const ONLINE_WINDOW_MS = 90_000;
const PRINT_LEASE_SECONDS = 120;
const SYNC_LEASE_SECONDS = 180;
const AMBIGUOUS_WRITE_ERRORS = new Set(["timeout", "interrupted", "http_error", "response_incomplete", "response_too_large"]);
// Availability holds a read. Company mismatch stays held until someone reviews it.
const TALLY_HOLD_CODES = new Set(["tally_not_running", "tally_no_company", "tally_company_closed", "tally_company_mismatch", "tally_company_unpinned"]);
const TALLY_RESUME_CODES = new Set(["tally_not_running", "tally_no_company", "tally_company_closed"]);
const TALLY_TARGET_PENDING = "tally_target_pending";

export function tallyAutomaticHold(connection: { provider: string; status: string; last_error_code: string | null }) {
  return connection.provider === "tally" && connection.status === "needs_attention" && TALLY_HOLD_CODES.has(connection.last_error_code ?? "");
}

export class BridgeError extends Error {
  constructor(message: string, readonly status = 400, readonly code = "bad_request") {
    super(message);
  }
}

const store = (): BridgeStore => getBridgeStore();
const nowIso = () => new Date().toISOString();

export function isOnline(device: Pick<BridgeDeviceRow, "last_seen_at" | "revoked_at">, now = Date.now()) {
  return !device.revoked_at && !!device.last_seen_at && now - new Date(device.last_seen_at).getTime() < ONLINE_WINDOW_MS;
}

function requireManage(ctx: BridgeContext) {
  if (!ctx.canManage) throw new BridgeError("Only owners and admins can change Bridge setup.", 403, "forbidden");
}

function requireOperate(ctx: BridgeContext) {
  if (!ctx.canOperate) throw new BridgeError("You don't have permission to do that.", 403, "forbidden");
}

const str = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().replace(/[\u0000-\u001f]/g, "").slice(0, max) : "");

async function recordEvent(businessId: string, event: Partial<BridgeEventRow> & { kind: string; title: string }) {
  await store().insert("bridge_events", { business_id: businessId, ...event });
}

async function log(businessId: string, entry: Partial<ConnectorLogRow> & { event: string; message: string }) {
  await store().insert("connector_logs", { business_id: businessId, ...entry });
}

/** Start of "today" in India, where Threadflo's businesses operate. */
function startOfTodayIST(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 330 * 60_000).toISOString();
}

// ---------------------------------------------------------------------------
// Organisation bootstrap
// ---------------------------------------------------------------------------

export async function ensureOrganisation(ctx: Pick<BridgeContext, "businessId" | "userId">): Promise<BridgeSettingsRow> {
  const s = store();
  const existing = await s.select<BridgeSettingsRow>("bridge_settings", { business_id: ctx.businessId }, { limit: 1 });
  if (existing[0]) return existing[0];
  const created = await s.upsert<BridgeSettingsRow>("bridge_settings", { business_id: ctx.businessId, settings: {} }, ["business_id"]);
  const templates = await s.count("label_templates", { business_id: ctx.businessId });
  if (templates === 0) {
    await s.insert("label_templates", STARTER_TEMPLATES.map((t) => ({
      business_id: ctx.businessId,
      name: t.name,
      kind: t.kind,
      width_mm: t.layout.widthMm,
      height_mm: t.layout.heightMm,
      gap_mm: t.layout.gapMm,
      elements: t.layout.elements,
      created_by: ctx.userId || null,
    })));
  }
  return created;
}

export async function getSettings(businessId: string): Promise<BridgeSettings> {
  const rows = await store().select<BridgeSettingsRow>("bridge_settings", { business_id: businessId }, { columns: "settings", limit: 1 });
  return mergeSettings(rows[0]?.settings);
}

// ---------------------------------------------------------------------------
// World: the small set of rows most views need, loaded once per request.
// ---------------------------------------------------------------------------

type World = {
  devices: BridgeDeviceRow[];
  printers: PrinterRow[];
  connections: ErpConnectionRow[];
  locations: LocationRow[];
  settings: BridgeSettings;
  deviceById: Map<string, BridgeDeviceRow>;
  printerById: Map<string, PrinterRow>;
  locationName: (id: string | null) => string | null;
};

async function loadWorld(businessId: string, statusOnly = false): Promise<World> {
  const s = store();
  const [devices, printers, connections, locations, settings] = await Promise.all([
    s.select<BridgeDeviceRow>("bridge_devices", { business_id: businessId, revoked_at: null }, { columns: statusOnly ? "id,location_id,name,os,os_version,bridge_version,revoked_at,last_seen_at,health,discovered_printers,discovered_at,discovery_requested_at" : undefined, order: [{ column: "paired_at" }] }),
    s.select<PrinterRow>("printers", { business_id: businessId, archived_at: null }, { order: [{ column: "created_at" }] }),
    s.select<ErpConnectionRow>("erp_connections", { business_id: businessId, disconnected_at: null }, { columns: statusOnly ? "id,provider,display_name,is_primary,status,connection_mode,device_id,config,last_sync_at,last_health_at,last_error_code" : undefined, order: [{ column: "is_primary", ascending: false }, { column: "created_at" }] }),
    s.listLocations(businessId),
    getSettings(businessId),
  ]);
  const locMap = new Map(locations.map((l) => [l.id, l.name]));
  return {
    devices,
    printers,
    connections,
    locations,
    settings,
    deviceById: new Map(devices.map((d) => [d.id, d])),
    printerById: new Map(printers.map((p) => [p.id, p])),
    locationName: (id) => (id ? locMap.get(id) ?? null : null),
  };
}

const OS_LABEL: Record<BridgeDeviceRow["os"], string> = { windows: "Windows", macos: "macOS", linux: "Linux" };
export const PURPOSE_LABEL: Record<PrinterPurpose, string> = {
  labels: "Barcode / label printer",
  documents: "Invoice / document printer",
  receipts: "Receipt printer",
  shipping: "Shipping label printer",
  other: "Printer",
};

function deviceView(d: BridgeDeviceRow, w: World): DeviceView {
  const printers = w.printers.filter((p) => p.device_id === d.id);
  const tools = new Set<string>();
  if (printers.some((p) => p.purpose === "labels" || p.purpose === "shipping")) tools.add("Barcode printing");
  if (printers.some((p) => p.purpose !== "labels" && p.purpose !== "shipping")) tools.add("Printing");
  for (const c of w.connections) if (c.device_id === d.id) tools.add(c.display_name);
  const version = d.os_version ? `${OS_LABEL[d.os]} ${d.os_version.replace(/^(Windows|macOS)\s*/i, "")}` : OS_LABEL[d.os];
  return {
    id: d.id,
    name: d.name,
    locationId: d.location_id,
    locationName: w.locationName(d.location_id),
    os: d.os,
    osLabel: version.trim(),
    bridgeVersion: d.bridge_version,
    online: isOnline(d),
    lastSeenAt: d.last_seen_at,
    tools: Array.from(tools),
    printerCount: printers.length,
    queuePending: d.health?.queue?.pending ?? 0,
    discoveredPrinters: d.discovered_printers ?? [],
    discoveredAt: d.discovered_at,
    discoveryRequestedAt: d.discovery_requested_at,
    autostart: typeof d.health?.autostart === "boolean" ? d.health.autostart : null,
  };
}

function modelLabel(p: PrinterRow) {
  return p.language === "zpl" ? "ZPL" : p.language === "tspl" ? "TSPL" : p.language === "escpos" ? "ESC/POS" : "System driver";
}

function printerView(p: PrinterRow, w: World): PrinterView {
  const device = w.deviceById.get(p.device_id);
  const deviceOnline = device ? isOnline(device) : false;
  const online = deviceOnline && p.status !== "offline" && p.status !== "error";
  const statusLabel = !device ? "Computer removed" : !deviceOnline ? "Offline" : p.status === "error" ? "Needs attention" : p.status === "offline" ? "Offline" : "Online";
  return {
    id: p.id,
    name: p.display_name,
    systemName: p.system_name,
    purpose: p.purpose,
    purposeLabel: PURPOSE_LABEL[p.purpose],
    language: p.language,
    modelLabel: modelLabel(p),
    locationId: p.location_id,
    locationName: w.locationName(p.location_id),
    deviceId: p.device_id,
    deviceName: device?.name ?? "Removed computer",
    online,
    statusLabel,
    statusDetail: !deviceOnline && device ? `${device.name} is offline` : p.status_detail,
  };
}

export function templateView(t: LabelTemplateRow): TemplateView {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    widthMm: Number(t.width_mm),
    heightMm: Number(t.height_mm),
    gapMm: Number(t.gap_mm),
    summary: describeTemplate(t.elements),
    elements: t.elements,
    updatedAt: t.updated_at,
  };
}

const PRINT_DISPLAY: Record<PrintJobRow["status"], DisplayStatus> = {
  held: "Paused", queued: "Queued", claimed: "Running", printing: "Running", completed: "Completed", failed: "Failed", cancelled: "Cancelled",
};
const SYNC_DISPLAY: Record<SyncJobRow["status"], DisplayStatus> = {
  queued: "Queued", running: "Running", completed: "Completed", failed: "Failed", paused: "Paused", cancelled: "Cancelled",
};

function printTitle(job: PrintJobRow) {
  if (job.kind === "test") return "Test print";
  if (job.kind === "document") return "Print document";
  if (job.kind === "receipt") return "Print receipt";
  const name = job.template_snapshot?.name?.toLowerCase().replace(/\btemplate\b/, "").trim();
  if (!name) return "Print labels";
  return `Print ${name.endsWith("label") || name.endsWith("tag") ? `${name}s` : `${name} labels`}`;
}

export function printJobView(job: PrintJobRow, w: Pick<World, "printerById" | "deviceById">): JobView {
  const printer = w.printerById.get(job.printer_id);
  const device = printer ? w.deviceById.get(printer.device_id) : undefined;
  const remaining = job.status === "failed" && ["interrupted", "submission_uncertain"].includes(job.error_code ?? "") ? job.quantity - job.labels_printed : null;
  const error = job.status === "failed" ? friendlyError(job.error_code, { printer: printer?.display_name, device: device?.name, remaining }) : null;
  return {
    id: job.id,
    source: "print",
    title: printTitle(job),
    subtitle: job.kind === "test" ? printer?.display_name ?? null : job.title,
    typeLabel: "Printing",
    status: PRINT_DISPLAY[job.status],
    rawStatus: job.status,
    startedAt: job.started_at ?? job.created_at,
    completedAt: job.completed_at,
    error,
    technical: job.error_message,
    progress: { done: job.labels_printed, total: job.quantity },
    canRetry: job.status === "failed" || job.status === "cancelled",
    canPause: job.status === "queued",
    canResume: job.status === "held",
    canCancel: ["queued", "held", "failed"].includes(job.status),
    remaining,
    connectionName: null,
    deviceName: device?.name ?? null,
    printerName: printer?.display_name ?? null,
  };
}

const CATEGORY_LABEL: Record<SyncJobRow["category"], JobView["typeLabel"]> = { erp: "ERP", import: "Import", export: "Export" };

function syncJobView(job: SyncJobRow, w: World, connections: Map<string, ErpConnectionRow>): JobView {
  const connection = job.connection_id ? connections.get(job.connection_id) : undefined;
  const device = job.device_id ? w.deviceById.get(job.device_id) : undefined;
  const ambiguousWrite = !job.is_idempotent && AMBIGUOUS_WRITE_ERRORS.has(job.error_code ?? "");
  const waitingForTally = job.error_code === TALLY_TARGET_PENDING;
  const baseError = job.status === "failed" ? friendlyError(job.error_code, { system: connection?.display_name, device: device?.name, mode: connection?.connection_mode }) : null;
  const error = ambiguousWrite && baseError
    ? { ...baseError, body: `${connection?.display_name ?? "The accounting system"} may already contain this voucher. Read it back by its stable Threadflo identity before any retry.`, action: "Reconcile in Tally" }
    : baseError;
  return {
    id: job.id,
    source: "sync",
    title: job.title,
    subtitle: job.entity_id && !job.title.includes(job.entity_id) ? job.entity_id : null,
    typeLabel: CATEGORY_LABEL[job.category],
    status: SYNC_DISPLAY[job.status],
    rawStatus: job.status,
    startedAt: job.started_at ?? job.created_at,
    completedAt: job.completed_at,
    error,
    technical: [job.error_message, job.error_detail].filter(Boolean).join("\n\n") || null,
    progress: null,
    canRetry: (job.status === "failed" && !ambiguousWrite && job.error_code !== "reconciliation_conflict") || (job.status === "cancelled" && !waitingForTally),
    canPause: job.status === "queued",
    canResume: job.status === "paused" && !waitingForTally,
    canCancel: ["queued", "paused", "failed"].includes(job.status),
    remaining: null,
    connectionName: connection?.display_name ?? null,
    deviceName: device?.name ?? null,
    printerName: null,
  };
}

const ERP_STATUS: Record<ErpConnectionRow["status"], { label: string; tone: Tone }> = {
  pending_setup: { label: "Setup needed", tone: "watch" },
  checking: { label: "Checking", tone: "neutral" },
  connected: { label: "Connected", tone: "healthy" },
  needs_attention: { label: "Needs attention", tone: "urgent" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

function erpView(c: ErpConnectionRow, w: World, vouchersToday = 0): ErpConnectionView {
  const device = c.device_id ? w.deviceById.get(c.device_id) : undefined;
  const cfg = c.config ?? {};
  const facts: { label: string; value: string }[] = [];
  const add = (label: string, value: unknown) => { if (value != null && value !== "") facts.push({ label, value: String(value) }); };
  if (c.provider === "tally") {
    add("Company", cfg.company || "Not chosen yet");
    add("Last voucher", cfg.lastVoucher);
    add("Port", cfg.port || 9000);
  } else if (c.connection_mode === "bridge_files") {
    add("Export folder", w.settings.folders.erpExport);
    add("Import folder", w.settings.folders.erpImport);
  } else if (c.provider === "zoho_books") {
    add("Managed in", "Threadflo settings");
  } else {
    add("Server", cfg.server);
    add("Database", cfg.database || cfg.dsn);
  }
  add("Connection type", MODE_LABEL[c.connection_mode]);
  if (device) add("Computer", device.name);
  const status = ERP_STATUS[c.status];
  const settings = { mode: c.connection_mode, config: cfg, mappings: {} };
  return {
    id: c.id,
    provider: c.provider,
    name: c.display_name,
    isPrimary: c.is_primary,
    status: c.status,
    statusLabel: status.label,
    tone: status.tone,
    mode: c.connection_mode,
    modeLabel: MODE_LABEL[c.connection_mode],
    deviceId: c.device_id,
    deviceName: device?.name ?? null,
    deviceOnline: device ? isOnline(device) : false,
    config: Object.fromEntries(Object.entries(cfg).filter(([k]) => !/password|secret|token/i.test(k))),
    hasSecret: !!c.secret_ciphertext,
    facts,
    lastSyncAt: c.last_sync_at,
    lastHealthAt: c.last_health_at,
    error: c.status === "needs_attention" ? friendlyError(c.last_error_code, { system: c.display_name, device: device?.name, mode: c.connection_mode }) : null,
    capabilities: capabilitiesFor(c.provider, settings) as unknown as Record<string, boolean>,
    vouchersToday,
  };
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export async function getShellState(ctx: BridgeContext) {
  const row = await ensureOrganisation(ctx);
  return { onboardingComplete: !!row.onboarding_completed_at, selection: row.onboarding_selection ?? [] };
}

/** Failed jobs in the last 7 days, for the navigation badge. */
export async function countRecentFailures(ctx: BridgeContext) {
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const [p, s] = await Promise.all([
    store().count("print_jobs", { business_id: ctx.businessId, status: "failed", created_at: { gte: since } }),
    store().count("sync_jobs", { business_id: ctx.businessId, status: "failed", created_at: { gte: since } }),
  ]);
  return p + s;
}

async function vouchersToday(businessId: string, connectionId?: string) {
  return store().count("sync_jobs", {
    business_id: businessId,
    ...(connectionId ? { connection_id: connectionId } : {}),
    status: "completed",
    operation: ["create_sale", "create_purchase", "create_return"],
    completed_at: { gte: startOfTodayIST() },
  });
}

export async function getOverview(ctx: BridgeContext, statusOnly = false): Promise<OverviewView> {
  const s = store();
  const w = await loadWorld(ctx.businessId, statusOnly);
  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
  const [activeJobs, failedPrint, failedSync, events, incomingRows, running, runningSync] = await Promise.all([
    s.count("print_jobs", { business_id: ctx.businessId, status: ["queued", "claimed", "printing", "held"] }).then(async (n) => n + await s.count("sync_jobs", { business_id: ctx.businessId, status: ["queued", "running", "paused"] })),
    s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, status: "failed", created_at: { gte: weekAgo } }, { columns: statusOnly ? "id,kind,template_snapshot,printer_id,status,error_code,quantity,labels_printed,started_at,created_at" : undefined, order: [{ column: "created_at", ascending: false }], limit: 5 }),
    s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, status: "failed", created_at: { gte: weekAgo } }, { columns: statusOnly ? "id,title,connection_id,device_id,is_idempotent,error_code,status,category,started_at,created_at" : undefined, order: [{ column: "created_at", ascending: false }], limit: 5 }),
    statusOnly ? [] : s.select<BridgeEventRow>("bridge_events", { business_id: ctx.businessId, audit: false }, { order: [{ column: "created_at", ascending: false }], limit: 6 }),
    s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, status: "held" }, { columns: statusOnly ? "id" : undefined, order: [{ column: "created_at", ascending: false }], limit: 3 }),
    s.count("print_jobs", { business_id: ctx.businessId, status: ["claimed", "printing"] }),
    s.count("sync_jobs", { business_id: ctx.businessId, status: "running" }),
  ]);
  const connMap = new Map(w.connections.map((c) => [c.id, c]));
  const failures = [...failedPrint.map((j) => printJobView(j, w)), ...failedSync.map((j) => syncJobView(j, w, connMap))]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 3);
  const printers = w.printers.map((p) => printerView(p, w));
  const erpViews = w.connections.map((c) => erpView(c, w));
  const connected = erpViews.filter((c) => c.status === "connected").length;
  const needing = erpViews.filter((c) => c.status === "needs_attention").length;
  const devicesOnline = w.devices.filter((d) => isOnline(d)).length;
  const templates = statusOnly ? [] : await s.select<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, archived_at: null });
  const incoming = statusOnly ? [] : incomingRows.map((j) => printRequestView(j, w, templates));
  const attention = failures.length + needing + incomingRows.length;
  const headline = w.devices.length === 0
    ? "Pair a computer to get started."
    : attention > 0
      ? `${attention} ${attention === 1 ? "thing needs" : "things need"} your attention.`
      : devicesOnline === 0
        ? "Your Bridge computers are offline."
        : "Your local connections are running.";
  const primary = erpViews.find((c) => c.isPrimary) ?? erpViews[0] ?? null;
  return {
    bridgeOnline: devicesOnline > 0,
    erpConnections: erpViews,
    headline,
    attention,
    printers: { total: printers.length, online: printers.filter((p) => p.online).length },
    erp: {
      total: erpViews.length,
      connected,
      summary: erpViews.length === 0 ? "None yet" : needing ? `${needing} need${needing === 1 ? "s" : ""} attention` : connected === erpViews.length ? "All connected" : `${connected} connected`,
    },
    jobs: { pending: activeJobs, running: running + runningSync, failed: failures.length },
    devices: { total: w.devices.length, online: devicesOnline },
    incoming,
    failures,
    activity: events.map((e): ActivityView => ({ id: e.id, title: e.title, tone: e.tone, at: e.created_at })),
    primaryErp: primary ? { ...primary, vouchersToday: await vouchersToday(ctx.businessId, primary.id) } : null,
  };
}

export async function listDevices(ctx: BridgeContext) {
  const w = await loadWorld(ctx.businessId, true);
  return { devices: w.devices.map((d) => deviceView(d, w)), locations: w.locations };
}

export async function listPrinters(ctx: BridgeContext) {
  const w = await loadWorld(ctx.businessId);
  const templates = await store().select<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, archived_at: null }, { order: [{ column: "created_at" }] });
  const held = await store().select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, status: "held" }, { order: [{ column: "created_at", ascending: false }], limit: 3 });
  return {
    printers: w.printers.map((p) => printerView(p, w)),
    templates: templates.map(templateView),
    devices: w.devices.map((d) => deviceView(d, w)),
    locations: w.locations,
    incoming: held.map((j) => printRequestView(j, w, templates)),
  };
}

export async function getTemplate(ctx: BridgeContext, id: string): Promise<TemplateView | null> {
  const rows = await store().select<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, id, archived_at: null }, { limit: 1 });
  return rows[0] ? templateView(rows[0]) : null;
}

const REQUESTED_FROM_LABEL: Record<RequestedFrom, string> = {
  threadflo_web: "Threadflo", threadflo_mobile: "Threadflo Mobile", bridge_web: "Threadflo Bridge", api: "API", system: "Threadflo",
};

function printRequestView(job: PrintJobRow, w: World, templates: LabelTemplateRow[]): PrintRequestView {
  const printer = w.printerById.get(job.printer_id);
  const template = job.template_snapshot;
  const size = template ? `${Number(template.width_mm)} × ${Number(template.height_mm)}mm` : null;
  const liveTemplate = job.template_id ? templates.find((t) => t.id === job.template_id) : undefined;
  const previewTemplate: TemplateView | null = template
    ? { ...(liveTemplate ? templateView(liveTemplate) : { id: "snapshot", kind: "custom" as const, updatedAt: job.created_at, summary: "" }), name: template.name, widthMm: Number(template.width_mm), heightMm: Number(template.height_mm), gapMm: Number(template.gap_mm), elements: template.elements }
    : null;
  return {
    id: job.id,
    title: job.title,
    quantity: job.quantity,
    templateLabel: template ? `${template.name} – ${size}` : "Default layout",
    printerLabel: printer ? `${w.locationName(printer.location_id) ? `${w.locationName(printer.location_id)} – ` : ""}${printer.display_name}` : "Printer removed",
    requestedBy: job.requested_by_name || "Someone",
    requestedFrom: REQUESTED_FROM_LABEL[job.requested_from],
    status: PRINT_DISPLAY[job.status],
    rawStatus: job.status,
    heldReason: job.held_reason,
    createdAt: job.created_at,
    preview: { template: previewTemplate, fields: job.payload[0]?.fields ?? {} },
  };
}

export async function getPrintRequest(ctx: BridgeContext, id: string) {
  const rows = await store().select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, id }, { limit: 1 });
  if (!rows[0]) return null;
  const w = await loadWorld(ctx.businessId);
  const templates = await store().select<LabelTemplateRow>("label_templates", { business_id: ctx.businessId });
  return { request: printRequestView(rows[0], w, templates), job: printJobView(rows[0], w) };
}

export type JobTab = "all" | "printing" | "erp" | "import" | "export";

export async function listJobs(ctx: BridgeContext, tab: JobTab = "all", limit = 60): Promise<JobView[]> {
  const s = store();
  const w = await loadWorld(ctx.businessId);
  const connMap = new Map((await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId })).map((c) => [c.id, c]));
  const wantPrint = tab === "all" || tab === "printing";
  const syncCategory = tab === "erp" || tab === "import" || tab === "export" ? tab : null;
  const [prints, syncs] = await Promise.all([
    wantPrint ? s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId }, { order: [{ column: "created_at", ascending: false }], limit }) : Promise.resolve([]),
    tab === "printing" ? Promise.resolve([]) : s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, ...(syncCategory ? { category: syncCategory } : {}) }, { order: [{ column: "created_at", ascending: false }], limit }),
  ]);
  return [...prints.map((j) => printJobView(j, w)), ...syncs.map((j) => syncJobView(j, w, connMap))]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit);
}

export async function getJobDetail(ctx: BridgeContext, source: "print" | "sync", id: string) {
  const s = store();
  const w = await loadWorld(ctx.businessId);
  if (source === "print") {
    const job = (await s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, id }, { limit: 1 }))[0];
    if (!job) return null;
    const attempts = await s.select<PrintJobAttemptRow>("print_job_attempts", { business_id: ctx.businessId, job_id: id }, { order: [{ column: "attempt_no" }] });
    return { job: printJobView(job, w), attempts: attempts.map((a) => ({ no: a.attempt_no, status: a.status, startedAt: a.started_at, finishedAt: a.finished_at, detail: a.error_detail || (a.labels_printed ? `${a.labels_printed} labels printed` : null), device: a.device_id ? w.deviceById.get(a.device_id)?.name ?? null : null })) };
  }
  const job = (await s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, id }, { limit: 1 }))[0];
  if (!job) return null;
  const connMap = new Map((await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId })).map((c) => [c.id, c]));
  const attempts = await s.select<SyncAttemptRow>("sync_attempts", { business_id: ctx.businessId, job_id: id }, { order: [{ column: "attempt_no" }] });
  return { job: syncJobView(job, w, connMap), attempts: attempts.map((a) => ({ no: a.attempt_no, status: a.status, startedAt: a.started_at, finishedAt: a.finished_at, detail: a.error_detail, device: a.device_id ? w.deviceById.get(a.device_id)?.name ?? null : null })), result: job.result };
}

export async function listErpConnections(ctx: BridgeContext) {
  const w = await loadWorld(ctx.businessId);
  const views = await Promise.all(w.connections.map(async (c) => erpView(c, w, await vouchersToday(ctx.businessId, c.id))));
  return { connections: views, devices: w.devices.map((d) => deviceView(d, w)) };
}

export async function getErpConnection(ctx: BridgeContext, id: string) {
  const s = store();
  const w = await loadWorld(ctx.businessId);
  const row = w.connections.find((c) => c.id === id);
  if (!row) return null;
  const [mappings, jobs, logs] = await Promise.all([
    s.select<ErpMappingRow>("erp_mappings", { business_id: ctx.businessId, connection_id: id }),
    s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, connection_id: id }, { order: [{ column: "created_at", ascending: false }], limit: 8 }),
    s.select<ConnectorLogRow>("connector_logs", { business_id: ctx.businessId, connection_id: id }, { order: [{ column: "created_at", ascending: false }], limit: 50 }),
  ]);
  // Remote ledger names from the most recent successful ledger read, for mapping dropdowns.
  const ledgerJob = (await s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, connection_id: id, operation: "get_ledgers", status: "completed" }, { order: [{ column: "completed_at", ascending: false }], limit: 1 }))[0];
  const ledgers = ((ledgerJob?.result?.data as { ledgers?: { name: string; parent?: string }[] } | undefined)?.ledgers ?? []).slice(0, 2000);
  const discovery = (await s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, connection_id: id, operation: "health_check", status: "completed" }, { order: [{ column: "completed_at", ascending: false }], limit: 1 }))[0];
  const companies = ((discovery?.result?.data as { companies?: string[] } | undefined)?.companies ?? []).filter(v => typeof v === "string").slice(0, 100);
  const connMap = new Map(w.connections.map((c) => [c.id, c]));
  return {
    connection: erpView(row, w, await vouchersToday(ctx.businessId, id)),
    mappings: mappings.map((m) => ({ kind: m.kind, localKey: m.local_key, remoteValue: m.remote_value })),
    jobs: jobs.map((j) => syncJobView(j, w, connMap)),
    logs: logs.map((l) => ({ id: l.id, level: l.level, message: l.message, event: l.event, at: l.created_at, detail: l.detail })),
    ledgers,
    companies,
    devices: w.devices.map((d) => deviceView(d, w)),
    locations: w.locations,
  };
}

export async function getSettingsPage(ctx: BridgeContext) {
  const w = await loadWorld(ctx.businessId);
  return { settings: w.settings, printers: w.printers.map((p) => printerView(p, w)), devices: w.devices.map((d) => deviceView(d, w)) };
}

export async function listLocations(ctx: BridgeContext) {
  return store().listLocations(ctx.businessId);
}

// ---------------------------------------------------------------------------
// Onboarding and settings
// ---------------------------------------------------------------------------

const SELECTIONS = new Set<OnboardingSelection>(["label_printer", "document_printer", "erp", "files"]);

export async function saveOnboarding(ctx: BridgeContext, input: { selection?: unknown; complete?: boolean }) {
  requireManage(ctx);
  await ensureOrganisation(ctx);
  const selection = Array.isArray(input.selection) ? input.selection.filter((v): v is OnboardingSelection => SELECTIONS.has(v as OnboardingSelection)) : undefined;
  const patch: Record<string, unknown> = { updated_by: ctx.userId || null };
  if (selection) patch.onboarding_selection = selection;
  if (input.complete) patch.onboarding_completed_at = nowIso();
  await store().update("bridge_settings", { business_id: ctx.businessId }, patch);
  if (input.complete) await recordEvent(ctx.businessId, { kind: "onboarding_completed", title: "Bridge setup finished", tone: "healthy", actor_user_id: ctx.userId || null, audit: true });
}

export async function saveSettings(ctx: BridgeContext, patch: unknown) {
  requireManage(ctx);
  const row = await ensureOrganisation(ctx);
  const merged = mergeSettings(row.settings, patch);
  const printerIds = new Set((await store().select<PrinterRow>("printers", { business_id: ctx.businessId, archived_at: null })).map((p) => p.id));
  for (const key of Object.keys(merged.defaultPrinters) as (keyof BridgeSettings["defaultPrinters"])[]) {
    if (merged.defaultPrinters[key] && !printerIds.has(merged.defaultPrinters[key]!)) merged.defaultPrinters[key] = null;
  }
  await store().update("bridge_settings", { business_id: ctx.businessId }, { settings: merged, updated_by: ctx.userId || null });
  await recordEvent(ctx.businessId, { kind: "settings_changed", title: "Bridge settings changed", actor_user_id: ctx.userId || null, audit: true, detail: { patch: patch as Record<string, unknown> } });
  return merged;
}

/** Set by the setup check. Kept apart from saveSettings so a calibration can't change any other setting. */
export async function saveLabelNudge(ctx: BridgeContext, printerId: string, nudge: { x: number; y: number }) {
  requireManage(ctx);
  const row = await ensureOrganisation(ctx);
  const current = mergeSettings(row.settings);
  const merged = mergeSettings(row.settings, { labelNudge: { ...current.labelNudge, [printerId]: nudge } });
  await store().update("bridge_settings", { business_id: ctx.businessId }, { settings: merged, updated_by: ctx.userId || null });
  await recordEvent(ctx.businessId, { kind: "settings_changed", title: "Label position adjusted", actor_user_id: ctx.userId || null, audit: true, detail: { printerId, nudge } });
  return merged.labelNudge[printerId] ?? { x: 0, y: 0 };
}

// ---------------------------------------------------------------------------
// Devices and pairing
// ---------------------------------------------------------------------------

export async function createPairingCode(ctx: BridgeContext, input: { locationId?: string | null; storeEntityId?: string | null }) {
  requireManage(ctx);
  await ensureOrganisation(ctx);
  const locations = await store().listLocations(ctx.businessId);
  let locationId = input.locationId && locations.some((l) => l.id === input.locationId) ? input.locationId : null;
  if(input.storeEntityId && store().kind === "supabase") {
    const db=createSupabaseAdminClient();
    const group=await db.from("business_groups").select("id").eq("auth_business_id",ctx.businessId).single();
    const entity=group.data ? await db.from("company_entities").select("id").eq("id",input.storeEntityId).eq("business_group_id",group.data.id).maybeSingle() : null;
    if(group.error || entity?.error || !entity?.data) throw new BridgeError("Open the intended Threadflo store before connecting a computer.",409);
    const location=await db.from("inventory_locations").select("id").eq("company_entity_id",entity.data.id).order("id").limit(1).maybeSingle();
    if(location.error || !location.data) throw new BridgeError("This store needs an inventory location before connecting a computer.",409);
    locationId=location.data.id;
  }
  // Retire earlier unused codes from this business so only one is ever live.
  await store().update("bridge_pairing_codes", { business_id: ctx.businessId, redeemed_at: null, expires_at: { gte: nowIso() } }, { expires_at: new Date(Date.now() - 1000).toISOString() });
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generatePairingCode();
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    try {
      await store().insert("bridge_pairing_codes", { business_id: ctx.businessId, location_id: locationId, code_hash: hashPairingCode(code), created_by: ctx.userId || null, expires_at: expiresAt });
      await recordEvent(ctx.businessId, { kind: "pairing_code_created", title: "Pairing code created", actor_user_id: ctx.userId || null, audit: true });
      return { code, expiresAt };
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
    }
  }
  throw new BridgeError("Could not create a pairing code. Try again.", 500);
}

export async function updateDevice(ctx: BridgeContext, id: string, input: { name?: unknown; locationId?: unknown }) {
  requireManage(ctx);
  const patch: Record<string, unknown> = {};
  const name = str(input.name, 60);
  if (name) patch.name = name;
  if (input.locationId !== undefined) {
    const locations = await store().listLocations(ctx.businessId);
    patch.location_id = typeof input.locationId === "string" && locations.some((l) => l.id === input.locationId) ? input.locationId : null;
  }
  const rows = await store().update<BridgeDeviceRow>("bridge_devices", { business_id: ctx.businessId, id, revoked_at: null }, patch);
  if (!rows[0]) throw new BridgeError("That computer wasn't found.", 404, "not_found");
}

export async function revokeDevice(ctx: BridgeContext, id: string) {
  requireManage(ctx);
  const rows = await store().update<BridgeDeviceRow>("bridge_devices", { business_id: ctx.businessId, id, revoked_at: null }, { revoked_at: nowIso(), revoked_by: ctx.userId || null });
  const device = rows[0];
  if (!device) throw new BridgeError("That computer wasn't found.", 404, "not_found");
  // Bump token_version as well so any in-flight access token is dead even if
  // a future code path forgets the revoked_at check.
  await store().update("bridge_devices", { business_id: ctx.businessId, id }, { token_version: device.token_version + 1 });
  await store().update("printers", { business_id: ctx.businessId, device_id: id, archived_at: null }, { archived_at: nowIso() });
  await store().update("print_jobs", { business_id: ctx.businessId, claimed_by_device_id: id, status: ["claimed", "printing"] }, { status: "failed", error_code: "device_revoked", error_message: "The computer was removed while printing.", lease_expires_at: null });
  await store().update("sync_jobs", { business_id: ctx.businessId, device_id: id, status: ["queued", "running", "paused"] }, { status: "cancelled", lease_expires_at: null });
  await store().update("erp_connections", { business_id: ctx.businessId, device_id: id, disconnected_at: null }, { device_id: null, status: "pending_setup" });
  await recordEvent(ctx.businessId, { kind: "device_revoked", title: `${device.name} removed from Bridge`, tone: "watch", actor_user_id: ctx.userId || null, device_id: id, audit: true });
}

export async function requestDiscovery(ctx: BridgeContext, deviceId: string) {
  requireOperate(ctx);
  const rows = await store().update("bridge_devices", { business_id: ctx.businessId, id: deviceId, revoked_at: null }, { discovery_requested_at: nowIso() });
  if (!rows[0]) throw new BridgeError("That computer wasn't found.", 404, "not_found");
}

// ---------------------------------------------------------------------------
// Printers
// ---------------------------------------------------------------------------

const PURPOSES = new Set<PrinterPurpose>(["labels", "documents", "receipts", "shipping", "other"]);

/** Picks a printer language from the OS name/driver, defaulting by purpose. */
export function detectPrinterProfile(systemName: string, driver: string | null | undefined, purpose: PrinterPurpose) {
  const text = `${systemName} ${driver ?? ""}`.toLowerCase();
  if (/zebra|zdesigner|\bzd\d|\bgk4|\bgx4|\bzt\d/.test(text)) return { profileId: "zebra-zpl-203", language: "zpl" as const, dpi: /300/.test(text) ? 300 : 203 };
  if (/\btsc\b|te2\d\d|ttp-|tvs lp|honeywell|\btspl/.test(text)) return { profileId: "tsc-tspl-203", language: "tspl" as const, dpi: 203 };
  if (/epson tm|tm-t\d|pos-?80|pos-?58|receipt|rugtek|thermal/.test(text)) return { profileId: "escpos-80", language: "escpos" as const, dpi: 203 };
  if (purpose === "labels" || purpose === "shipping") return { profileId: "tsc-tspl-203", language: "tspl" as const, dpi: 203 };
  if (purpose === "receipts") return { profileId: "escpos-80", language: "escpos" as const, dpi: 203 };
  return { profileId: "driver-document", language: "driver" as const, dpi: 600 };
}

export async function addPrinter(ctx: BridgeContext, input: { deviceId?: unknown; systemName?: unknown; displayName?: unknown; purpose?: unknown; locationId?: unknown }) {
  requireManage(ctx);
  const deviceId = str(input.deviceId, 64);
  const systemName = str(input.systemName, 200);
  const purpose = PURPOSES.has(input.purpose as PrinterPurpose) ? (input.purpose as PrinterPurpose) : null;
  if (!deviceId || !systemName || !purpose) throw new BridgeError("Choose a printer and what it's used for.");
  const device = (await store().select<BridgeDeviceRow>("bridge_devices", { business_id: ctx.businessId, id: deviceId, revoked_at: null }, { limit: 1 }))[0];
  if (!device) throw new BridgeError("That computer wasn't found.", 404, "not_found");
  const discovered = (device.discovered_printers ?? []).find((p) => p.systemName === systemName);
  if (!discovered) throw new BridgeError("That printer isn't on this computer's list anymore. Refresh and try again.", 409, "printer_not_found");
  const locations = await store().listLocations(ctx.businessId);
  const locationId = typeof input.locationId === "string" && locations.some((l) => l.id === input.locationId) ? input.locationId : device.location_id;
  const profile = detectPrinterProfile(systemName, discovered.driver, purpose);
  try {
    const [printer] = await store().insert<PrinterRow>("printers", {
      business_id: ctx.businessId,
      device_id: device.id,
      location_id: locationId,
      system_name: systemName,
      display_name: str(input.displayName, 60) || systemName.replace(/^ZDesigner\s+/i, "Zebra ").slice(0, 60),
      purpose,
      profile_id: profile.profileId,
      language: profile.language,
      dpi: profile.dpi,
      status: discovered.status ?? "unknown",
      last_status_at: device.discovered_at,
      created_by: ctx.userId || null,
    });
    // First printer of a kind becomes the default for that kind.
    const settings = await getSettings(ctx.businessId);
    const defaults = { ...settings.defaultPrinters };
    if (purpose === "labels" && !defaults.productLabels) defaults.productLabels = printer.id;
    if (purpose === "labels" && !defaults.cartonLabels) defaults.cartonLabels = printer.id;
    if (purpose === "documents" && !defaults.documents) defaults.documents = printer.id;
    if (purpose === "receipts" && !defaults.receipts) defaults.receipts = printer.id;
    await store().update("bridge_settings", { business_id: ctx.businessId }, { settings: { ...settings, defaultPrinters: defaults } });
    await recordEvent(ctx.businessId, { kind: "printer_added", title: `${printer.display_name} added`, tone: "healthy", actor_user_id: ctx.userId || null, device_id: device.id, ref_type: "printer", ref_id: printer.id });
    return printer;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new BridgeError("That printer is already added.", 409, "duplicate");
    throw error;
  }
}

export async function updatePrinter(ctx: BridgeContext, id: string, input: { displayName?: unknown; purpose?: unknown; locationId?: unknown }) {
  requireManage(ctx);
  const patch: Record<string, unknown> = {};
  const name = str(input.displayName, 60);
  if (name) patch.display_name = name;
  if (PURPOSES.has(input.purpose as PrinterPurpose)) patch.purpose = input.purpose;
  if (input.locationId !== undefined) {
    const locations = await store().listLocations(ctx.businessId);
    patch.location_id = typeof input.locationId === "string" && locations.some((l) => l.id === input.locationId) ? input.locationId : null;
  }
  const rows = await store().update("printers", { business_id: ctx.businessId, id, archived_at: null }, patch);
  if (!rows[0]) throw new BridgeError("That printer wasn't found.", 404, "not_found");
}

export async function removePrinter(ctx: BridgeContext, id: string, options?: { preservePending: boolean; deviceId: string }) {
  requireManage(ctx);
  const rows = await store().update<PrinterRow>("printers", { business_id: ctx.businessId, id, archived_at: null, ...(options ? { device_id: options.deviceId } : {}) }, { archived_at: nowIso() });
  if (!rows[0]) throw new BridgeError("That printer wasn't found.", 404, "not_found");
  if (!options?.preservePending) await store().update("print_jobs", { business_id: ctx.businessId, printer_id: id, status: ["queued", "held"] }, { status: "cancelled", error_message: "Printer removed" });
  await recordEvent(ctx.businessId, { kind: "printer_removed", title: `${rows[0].display_name} removed`, actor_user_id: ctx.userId || null, audit: true });
}

// ---------------------------------------------------------------------------
// Label templates
// ---------------------------------------------------------------------------

const KINDS = new Set(["product", "carton", "price", "custom"]);

export async function saveTemplate(ctx: BridgeContext, id: string | null, input: { name?: unknown; kind?: unknown; layout?: unknown }) {
  requireManage(ctx);
  const name = str(input.name, 60) || "Untitled template";
  const kind = KINDS.has(input.kind as string) ? (input.kind as LabelTemplateRow["kind"]) : "custom";
  const layout = sanitizeLayout(input.layout);
  const row = { name, kind, width_mm: layout.widthMm, height_mm: layout.heightMm, gap_mm: layout.gapMm, elements: layout.elements };
  if (id) {
    const current = (await store().select<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, id, archived_at: null }, { limit: 1 }))[0];
    if (!current) throw new BridgeError("That template wasn't found.", 404, "not_found");
    const [updated] = await store().update<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, id }, { ...row, version: current.version + 1 });
    return templateView(updated);
  }
  const [created] = await store().insert<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, ...row, created_by: ctx.userId || null });
  return templateView(created);
}

export async function duplicateTemplate(ctx: BridgeContext, id: string) {
  const t = await getTemplate(ctx, id);
  if (!t) throw new BridgeError("That template wasn't found.", 404, "not_found");
  return saveTemplate(ctx, null, { name: `${t.name} copy`.slice(0, 60), kind: t.kind === "custom" ? "custom" : t.kind, layout: { widthMm: t.widthMm, heightMm: t.heightMm, gapMm: t.gapMm, elements: t.elements } });
}

export async function archiveTemplate(ctx: BridgeContext, id: string) {
  requireManage(ctx);
  const rows = await store().update("label_templates", { business_id: ctx.businessId, id, archived_at: null }, { archived_at: nowIso() });
  if (!rows[0]) throw new BridgeError("That template wasn't found.", 404, "not_found");
}

// ---------------------------------------------------------------------------
// Print jobs
// ---------------------------------------------------------------------------

const FIELD_KEYS = new Set(LABEL_FIELDS.map((f) => f.key));

export type CreatePrintJobInput = {
  kind?: "labels" | "document" | "receipt";
  title?: string;
  printerId?: string;
  /** Used when printerId is absent: which default printer to use. */
  purpose?: keyof BridgeSettings["defaultPrinters"];
  templateId?: string;
  templateKind?: "product" | "carton" | "price" | "custom";
  labels: LabelRow[];
  document?: BridgeDocument;
  entityType?: string;
  entityId?: string;
  idempotencyKey?: string;
  requestedFrom?: RequestedFrom;
  locationId?: string;
  /** Optional exact reviewed paper/layout; checked before creating a queue job. */
  expectedLayout?: unknown;
  productLabelPaper?: ProductLabelPaper;
};

const REQUESTED_FROM = new Set<RequestedFrom>(["threadflo_web", "threadflo_mobile", "bridge_web", "api", "system"]);

function cleanLabels(input: unknown): LabelRow[] {
  if (!Array.isArray(input) || input.length === 0) throw new BridgeError("Add at least one label.");
  if (input.length > 2000) throw new BridgeError("Too many different labels in one request (max 2,000).");
  return input.map((raw) => {
    const r = (raw ?? {}) as { copies?: unknown; fields?: Record<string, unknown> };
    const copies = Math.round(Number(r.copies ?? 1));
    if (!Number.isFinite(copies) || copies < 1 || copies > 10000) throw new BridgeError("Each label needs between 1 and 10,000 copies.");
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.fields ?? {})) {
      if (FIELD_KEYS.has(k as never) && (typeof v === "string" || typeof v === "number")) fields[k] = String(v).replace(/[\u0000-\u001f]/g, "").slice(0, 120);
    }
    return { copies, fields };
  });
}

export async function createPrintJob(ctx: BridgeContext, input: CreatePrintJobInput) {
  requireOperate(ctx);
  // Print requests can arrive from Threadflo before anyone has opened Bridge.
  await ensureOrganisation(ctx);
  const s = store();
  if (input.idempotencyKey) {
    const key = str(input.idempotencyKey, 120);
    const existing = (await s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, idempotency_key: key }, { limit: 1 }))[0];
    if (existing) return { job: existing, duplicate: true };
  }
  const document = input.kind === "document" ? validateDocument(input.document) : null;
  const labels = document ? [{ copies: 1, fields: { item_name: document.title } }] : cleanLabels(input.labels);
  const quantity = labels.reduce((n, l) => n + l.copies, 0);
  if (quantity > 20000) throw new BridgeError("That's more than 20,000 labels. Split it into smaller requests.");
  const settings = await getSettings(ctx.businessId);
  const printers = await s.select<PrinterRow>("printers", { business_id: ctx.businessId, archived_at: null });
  const kind = input.kind ?? "labels";
  const purposeKey = input.purpose ?? (kind === "document" ? "documents" : kind === "receipt" ? "receipts" : input.templateKind === "carton" ? "cartonLabels" : "productLabels");
  const printer =
    (input.printerId && printers.find((p) => p.id === input.printerId)) ||
    printers.find((p) => p.id === settings.defaultPrinters[purposeKey]) ||
    printers.find((p) => p.purpose === (kind === "labels" ? "labels" : kind === "document" ? "documents" : "receipts") && (!input.locationId || p.location_id === input.locationId)) ||
    null;
  if (input.printerId && printer?.id !== input.printerId) throw new BridgeError("That printer wasn't found.", 404, "printer_not_found");
  if (!printer) throw new BridgeError("No printer is set up for this yet. Add one in Threadflo Bridge.", 409, "no_printer");
  if (document && (printer.purpose !== "documents" || printer.language !== "driver"))
    throw new BridgeError("Choose an A4/A5 document printer, not a label or receipt printer.", 409);

  let template: LabelTemplateRow | undefined;
  if (kind === "labels") {
    const templates = await s.select<LabelTemplateRow>("label_templates", { business_id: ctx.businessId, archived_at: null }, { order: [{ column: "created_at" }] });
    template = input.templateId ? templates.find((t) => t.id === input.templateId) : templates.find((t) => t.kind === (input.templateKind ?? "product")) ?? templates[0];
    if (!template) throw new BridgeError("That label template wasn't found.", 404, "template_not_found");
  }

  const hold = settings.holdLabelsAbove > 0 && kind === "labels" && quantity > settings.holdLabelsAbove;
  if(input.productLabelPaper&&!PRODUCT_LABEL_PAPERS.includes(input.productLabelPaper))throw new BridgeError('Choose an approved label paper size.',400);
  const standard = kind === "labels" && !input.templateId && (!input.templateKind || input.templateKind === "product") ? productLabelV1(input.productLabelPaper||settings.productLabelPaper, labels.every(row=>row.fields.piece_code)?"piece_code":"barcode") : null;
  const actualLayout=standard||(template?{widthMm:template.width_mm,heightMm:template.height_mm,gapMm:template.gap_mm,elements:template.elements}:null);
  if(input.expectedLayout!==undefined&&JSON.stringify(input.expectedLayout)!==JSON.stringify(actualLayout))throw new BridgeError('The label paper or layout changed after preview. Review it again before printing.',409,'label_layout_changed');
  if(input.expectedLayout!==undefined&&actualLayout&&labels.some(row=>!labelIdentityFits(actualLayout,row.fields,printer.dpi)))throw new BridgeError('The piece barcode cannot be printed clearly on this paper. Choose wider paper in Printer / size and review again.',400,'label_identity_too_wide');
  const nudge = settings.labelNudge[printer.id];
  const requestedFrom = REQUESTED_FROM.has(input.requestedFrom as RequestedFrom) ? input.requestedFrom! : "threadflo_web";
  const first = labels[0].fields;
  const title = str(input.title, 120) || [first.item_name, first.size ? `(${first.size})` : ""].filter(Boolean).join(" ") || "Labels";
  try {
    const [job] = await s.insert<PrintJobRow>("print_jobs", {
      business_id: ctx.businessId,
      location_id: printer.location_id,
      kind,
      title,
      requested_by: ctx.userId || null,
      requested_by_name: ctx.userName,
      requested_from: requestedFrom,
      printer_id: printer.id,
      template_id: template?.id ?? null,
      // The printer's nudge moves the print, not the design: previews and saved templates stay as designed.
      template_snapshot: standard ? { name: "Product Label", version: 1, width_mm: standard.widthMm, height_mm: standard.heightMm, gap_mm: standard.gapMm, elements: nudgeLayout(standard, nudge).elements } : template ? { name: template.name, version: template.version, width_mm: template.width_mm, height_mm: template.height_mm, gap_mm: template.gap_mm, elements: nudgeLayout({ widthMm: template.width_mm, heightMm: template.height_mm, gapMm: template.gap_mm, elements: template.elements }, nudge).elements } : null,
      entity_type: str(input.entityType, 40) || null,
      entity_id: str(input.entityId, 80) || null,
      payload: standard ? labels.map((row) => ({ ...row, fields: fitLabelText(standard, row.fields) })) : labels,
      ...(document ? { document_snapshot: document } : {}),
      quantity,
      status: hold ? "held" : "queued",
      held_reason: hold ? `More than ${settings.holdLabelsAbove} labels — waiting for someone to press Print.` : null,
      idempotency_key: input.idempotencyKey ? str(input.idempotencyKey, 120) : null,
    });
    return { job, duplicate: false };
  } catch (error) {
    if ((error as { code?: string }).code === "23505" && input.idempotencyKey) {
      const existing = (await s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, idempotency_key: str(input.idempotencyKey, 120) }, { limit: 1 }))[0];
      if (existing) return { job: existing, duplicate: true };
    }
    throw error;
  }
}

function testLayout(width = 50, height = 30): LabelLayout {
  return sanitizeLayout({
    widthMm: width, heightMm: height, gapMm: 3,
    elements: [
      { id: "t1", type: "text", x: 2.5, y: 2, w: width - 5, fontSize: 2.6, bold: true, align: "left", field: "business_name", text: "" },
      { id: "t2", type: "text", x: 2.5, y: 5.8, w: width - 5, fontSize: 2, bold: false, align: "left", field: "text", text: "Threadflo Bridge test print" },
      { id: "b1", type: "barcode", x: 2.5, y: 9.5, w: width - 5, h: Math.max(6, height - 16), field: "barcode", symbology: "code128", showText: true },
    ],
  });
}

export async function testPrint(ctx: BridgeContext, printerId: string, templateId?: string) {
  requireOperate(ctx);
  const printer = (await store().select<PrinterRow>("printers", { business_id: ctx.businessId, id: printerId, archived_at: null }, { limit: 1 }))[0];
  if (!printer) throw new BridgeError("That printer wasn't found.", 404, "not_found");
  if(printer.language==="driver" && printer.purpose==="documents") {
    if(templateId)throw new BridgeError("Choose a label printer for label templates.",409);
    // Windows document drivers (including Microsoft Print to PDF) need the
    // GDI document path. TEXT is not a supported spooler datatype on them.
    return (await createPrintJob(ctx,{
      printerId:printer.id,kind:"document",labels:[],requestedFrom:"bridge_web",title:"Printer test document",entityType:"bridge_test_print",
      document:{version:1,paper:"A4",title:"Threadflo Bridge printer test",lines:[ctx.businessName,`Printer: ${printer.display_name}`,"Amount: ₹210.00","हिन्दी पाठ","One-page document test. Verify the PDF or physical output before repeating."]},
    })).job;
  }
  let snapshot: PrintJobRow["template_snapshot"] = null;
  let fields: Record<string, string> = { business_name: ctx.businessName, barcode: "TF-TEST-0001", text: "" };
  if (templateId) {
    const t = await getTemplate(ctx, templateId);
    if (!t) throw new BridgeError("That template wasn't found.", 404, "not_found");
    snapshot = { name: t.name, width_mm: t.widthMm, height_mm: t.heightMm, gap_mm: t.gapMm, elements: t.elements };
    fields = { ...Object.fromEntries(LABEL_FIELDS.map((f) => [f.key, f.sample])), business_name: ctx.businessName };
  } else if (printer.language === "zpl" || printer.language === "tspl") {
    const settings = await getSettings(ctx.businessId);
    const [width, height] = settings.productLabelPaper.split("x").map(Number);
    const l = testLayout(width, height);
    snapshot = { name: "Test label", width_mm: l.widthMm, height_mm: l.heightMm, gap_mm: l.gapMm, elements: l.elements };
  }
  const [job] = await store().insert<PrintJobRow>("print_jobs", {
    business_id: ctx.businessId,
    location_id: printer.location_id,
    kind: "test",
    title: templateId && snapshot ? `Test: ${snapshot.name}` : "Test print",
    requested_by: ctx.userId || null,
    requested_by_name: ctx.userName,
    requested_from: "bridge_web",
    printer_id: printer.id,
    template_id: templateId ?? null,
    template_snapshot: snapshot,
    payload: [{ copies: 1, fields }],
    quantity: 1,
  });
  return job;
}

export async function printJobAction(ctx: BridgeContext, id: string, action: string, mode?: string, guard: import("./store").Filter = {}) {
  requireOperate(ctx);
  const s = store();
  const job = (await s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, id }, { limit: 1 }))[0];
  if (!job) throw new BridgeError("That print job wasn't found.", 404, "not_found");
  const set = async (from: PrintJobRow["status"][], patch: Record<string, unknown>) => {
    const rows = await s.update<PrintJobRow>("print_jobs", { ...(action === "retry" && job.operator_outcome !== undefined ? { operator_outcome: null } : {}), ...guard, business_id: ctx.businessId, id, status: from }, patch);
    if (!rows[0]) throw new BridgeError("This job changed while you were looking at it. Refresh and try again.", 409, "conflict");
    return rows[0];
  };
  switch (action) {
    case "release":
      return set(["held"], { status: "queued", held_reason: null });
    case "hold":
      return set(["queued"], { status: "held", held_reason: `Held by ${ctx.userName}` });
    case "cancel":
      return set(["queued", "held", "failed"], { status: "cancelled", lease_expires_at: null });
    case "retry": {
      if (job.operator_outcome) throw new BridgeError("This print job was already resolved.", 409);
      // Explicit choice when labels may already have printed: never guess.
      const partial = job.labels_printed > 0 && job.labels_printed < job.quantity;
      const uncertain = job.error_code === "submission_uncertain" || job.error_code === "interrupted";
      if ((partial || uncertain) && mode !== "remaining" && mode !== "all") throw new BridgeError("Check the printer, then choose whether to reprint the unacknowledged labels or all labels. They may already have printed.", 409, "choose_mode");
      const restart = !partial || mode === "all";
      const retried = await set(["failed", "cancelled"], { status: "queued", labels_printed: restart ? 0 : job.labels_printed, claimed_by_device_id: null, lease_expires_at: null, error_code: null, error_message: null, completed_at: null });
      await recordEvent(ctx.businessId, { kind: "print_reprint_authorised", title: `Reprint authorised: ${job.title}`, actor_user_id: ctx.userId, audit: true, ref_type: "print_job", ref_id: job.id, detail: { mode: mode ?? "all", previousAttempt: job.attempt_count, acknowledged: job.labels_printed, uncertain } });
      return retried;
    }
    default:
      throw new BridgeError("Unknown action.");
  }
}

// ---------------------------------------------------------------------------
// ERP connections
// ---------------------------------------------------------------------------

const MAPPING_KINDS = new Set<ErpMappingKind>(["sales_ledger", "purchase_ledger", "gst_ledger", "customer_account", "supplier_account", "inventory_location", "payment_ledger"]);

function cleanConfig(provider: string, mode: ErpConnectionMode, raw: Record<string, unknown>) {
  const config: Record<string, string | number | boolean | null> = {};
  const port = Math.round(Number(raw.port));
  if (provider === "tally") {
    config.port = Number.isInteger(port) && port > 0 && port < 65536 ? port : 9000;
    config.host = "127.0.0.1";
    const company = str(raw.company, 120);
    if (company) config.company = company;
    const expectedGuid = str(raw.companyGuid, 100);
    if (expectedGuid && /^[a-z0-9-]{8,100}$/i.test(expectedGuid)) config.expectedCompanyGuid = expectedGuid;
    return config;
  }
  if (mode === "bridge_local_http" || mode === "bridge_odbc") {
    const server = str(raw.server, 120);
    if (server && !isPrivateHost(server)) throw new BridgeError("Use the computer name or local network address of the server (for example 192.168.1.50).");
    if (server) config.server = server;
    if (Number.isInteger(port) && port > 0 && port < 65536) config.port = port;
    const database = str(raw.database, 120);
    if (database) config.database = database;
    const dsn = str(raw.dsn, 120);
    if (dsn) config.dsn = dsn;
    const healthPath = str(raw.healthPath, 120);
    if (healthPath.startsWith("/")) config.healthPath = healthPath;
  }
  if (mode === "vendor_api" || mode === "custom") {
    const baseUrl = str(raw.baseUrl, 200);
    if (baseUrl && /^https:\/\//.test(baseUrl)) config.baseUrl = baseUrl;
    const notes = str(raw.notes, 300);
    if (notes) config.notes = notes;
  }
  return config;
}

function cleanSecret(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object") return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[a-zA-Z_]{1,40}$/.test(k) && typeof v === "string" && v) out[k] = v.slice(0, 500);
  }
  return Object.keys(out).length ? out : null;
}

export async function connectorFor(connection: ErpConnectionRow) {
  const mappings = await store().select<ErpMappingRow>("erp_mappings", { business_id: connection.business_id, connection_id: connection.id });
  const grouped: ErpMappings = {};
  for (const m of mappings) (grouped[m.kind] ??= {})[m.local_key] = m.remote_value;
  return createConnector(connection.provider, {
    mode: connection.connection_mode,
    config: connection.config,
    mappings: grouped,
    secret: openConnectorSecret(connection.secret_ciphertext),
  });
}

export async function createErpConnection(
  ctx: BridgeContext,
  input: { provider?: unknown; mode?: unknown; deviceId?: unknown; config?: unknown; secret?: unknown; makePrimary?: unknown },
  options: { waitForTallyTarget?: boolean } = {},
) {
  requireManage(ctx);
  const entry = catalogEntry(String(input.provider ?? ""));
  if (!entry || entry.availability === "none") throw new BridgeError("Choose the software you use.");
  const mode = (entry.modes.includes(input.mode as ErpConnectionMode) ? input.mode : entry.defaultMode) as ErpConnectionMode;
  const s = store();
  let deviceId: string | null = null;
  if (mode.startsWith("bridge_") && input.deviceId) {
    const device = (await s.select<BridgeDeviceRow>("bridge_devices", { business_id: ctx.businessId, id: String(input.deviceId), revoked_at: null }, { limit: 1 }))[0];
    if (!device) throw new BridgeError("That computer wasn't found.", 404, "not_found");
    deviceId = device.id;
  }
  const config = cleanConfig(entry.id, mode, (input.config ?? {}) as Record<string, unknown>);
  const secret = cleanSecret(input.secret);
  const active = await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, disconnected_at: null });
  if (active.some((c) => c.provider === entry.id)) throw new BridgeError(`${entry.name} is already connected.`, 409, "duplicate");
  const makePrimary = input.makePrimary === true || active.length === 0;
  if (makePrimary) await s.update("erp_connections", { business_id: ctx.businessId, is_primary: true }, { is_primary: false });
  const [connection] = await s.insert<ErpConnectionRow>("erp_connections", {
    business_id: ctx.businessId,
    provider: entry.id,
    display_name: entry.name,
    is_primary: makePrimary,
    status: deviceId ? "checking" : "pending_setup",
    connection_mode: mode,
    device_id: deviceId,
    config,
    secret_ciphertext: secret ? sealConnectorSecret(secret) : null,
    created_by: ctx.userId || null,
  });
  const caps = capabilitiesFor(entry.id, { mode, config, mappings: {} });
  await s.insert("erp_capabilities", Object.entries(caps).map(([capability, supported]) => ({ connection_id: connection.id, business_id: ctx.businessId, capability, supported })));
  await recordEvent(ctx.businessId, { kind: "erp_added", title: `${entry.name} added${makePrimary ? " as your primary system" : ""}`, tone: "neutral", actor_user_id: ctx.userId || null, ref_type: "erp_connection", ref_id: connection.id, audit: true });
  if (deviceId) await testErpConnection(ctx, connection.id, options).catch(() => undefined);
  return connection;
}

export async function updateErpConnection(ctx: BridgeContext, id: string, input: { config?: unknown; deviceId?: unknown; mode?: unknown; secret?: unknown }) {
  requireManage(ctx);
  const s = store();
  const current = (await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id, disconnected_at: null }, { limit: 1 }))[0];
  if (!current) throw new BridgeError("That connection wasn't found.", 404, "not_found");
  const entry = catalogEntry(current.provider);
  const mode = (entry?.modes.includes(input.mode as ErpConnectionMode) ? input.mode : current.connection_mode) as ErpConnectionMode;
  const patch: Record<string, unknown> = { connection_mode: mode };
  if (input.config) {
    // Keep facts learned from the ERP (company, last voucher) unless replaced.
    const learned = Object.fromEntries(Object.entries(current.config).filter(([k]) => k === "lastVoucher" || (["companyGuid", "expectedCompanyGuid"].includes(k) && (input.config as Record<string, unknown>).company === current.config.company)));
    patch.config = { ...learned, ...cleanConfig(current.provider, mode, input.config as Record<string, unknown>) };
  }
  if (input.deviceId !== undefined) {
    if (input.deviceId) {
      const device = (await s.select<BridgeDeviceRow>("bridge_devices", { business_id: ctx.businessId, id: String(input.deviceId), revoked_at: null }, { limit: 1 }))[0];
      if (!device) throw new BridgeError("That computer wasn't found.", 404, "not_found");
      patch.device_id = device.id;
    } else patch.device_id = null;
  }
  const secret = cleanSecret(input.secret);
  if (secret) patch.secret_ciphertext = sealConnectorSecret(secret);
  const [updated] = await s.update<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id }, patch);
  await recordEvent(ctx.businessId, { kind: "erp_updated", title: `${current.display_name} settings changed`, actor_user_id: ctx.userId || null, ref_type: "erp_connection", ref_id: id, audit: true });
  if (updated.device_id) await testErpConnection(ctx, id).catch(() => undefined);
  return updated;
}

export async function saveMappings(ctx: BridgeContext, id: string, input: unknown) {
  requireManage(ctx);
  const s = store();
  const connection = (await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id, disconnected_at: null }, { limit: 1 }))[0];
  if (!connection) throw new BridgeError("That connection wasn't found.", 404, "not_found");
  const list = Array.isArray(input) ? input.slice(0, 200) : [];
  for (const raw of list) {
    const m = (raw ?? {}) as { kind?: string; localKey?: string; remoteValue?: string };
    if (!MAPPING_KINDS.has(m.kind as ErpMappingKind)) continue;
    const localKey = str(m.localKey, 80) || "default";
    const remote = str(m.remoteValue, 160);
    if (!remote) {
      await s.remove("erp_mappings", { business_id: ctx.businessId, connection_id: id, kind: m.kind!, local_key: localKey });
      continue;
    }
    await s.upsert("erp_mappings", { business_id: ctx.businessId, connection_id: id, kind: m.kind, local_key: localKey, remote_value: remote, updated_at: nowIso() }, ["connection_id", "kind", "local_key"]);
  }
  await recordEvent(ctx.businessId, { kind: "erp_mappings_changed", title: `${connection.display_name} mapping changed`, actor_user_id: ctx.userId || null, ref_type: "erp_connection", ref_id: id, audit: true });
}

export async function makePrimary(ctx: BridgeContext, id: string) {
  requireManage(ctx);
  const s = store();
  const target = (await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id, disconnected_at: null }, { limit: 1 }))[0];
  if (!target) throw new BridgeError("That connection wasn't found.", 404, "not_found");
  await s.update("erp_connections", { business_id: ctx.businessId, is_primary: true }, { is_primary: false });
  await s.update("erp_connections", { business_id: ctx.businessId, id }, { is_primary: true });
  await recordEvent(ctx.businessId, { kind: "erp_primary", title: `${target.display_name} is now your primary system`, actor_user_id: ctx.userId || null, audit: true });
}

export async function disconnectErp(ctx: BridgeContext, id: string) {
  requireManage(ctx);
  const s = store();
  const [row] = await s.update<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id, disconnected_at: null }, { disconnected_at: nowIso(), status: "disconnected", is_primary: false });
  if (!row) throw new BridgeError("That connection wasn't found.", 404, "not_found");
  (await connectorFor(row))?.disconnect();
  await s.update("sync_jobs", { business_id: ctx.businessId, connection_id: id, status: ["queued", "paused"] }, { status: "cancelled" });
  // Keep exactly one primary while any connection remains.
  const remaining = await s.select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, disconnected_at: null }, { order: [{ column: "created_at" }] });
  if (remaining.length && !remaining.some((c) => c.is_primary)) await s.update("erp_connections", { business_id: ctx.businessId, id: remaining[0].id }, { is_primary: true });
  await recordEvent(ctx.businessId, { kind: "erp_disconnected", title: `${row.display_name} disconnected`, tone: "watch", actor_user_id: ctx.userId || null, audit: true });
}

export async function enqueuePlan(
  businessId: string,
  connection: ErpConnectionRow,
  plan: ConnectorPlan,
  opts: { requestedBy?: string | null; entityType?: string; entityId?: string; idempotencyKey?: string; maxAttempts?: number; waitForTallyTarget?: boolean } = {},
) {
  const s = store();
  if (plan.instruction.transport === "local_http" && !isPrivateHost(plan.instruction.host)) {
    throw new BridgeError("Bridge only connects to computers on your own network.", 400, "not_permitted");
  }
  if (opts.idempotencyKey) {
    const existing = (await s.select<SyncJobRow>("sync_jobs", { business_id: businessId, idempotency_key: opts.idempotencyKey }, { limit: 1 }))[0];
    if (existing) return existing;
  }
  if (plan.idempotent && plan.direction !== "push") {
    const entityType = opts.entityType ?? null;
    const entityId = opts.entityId ?? null;
    const scope = connectionScope(connection);
    const open = await s.select<SyncJobRow>("sync_jobs", {
      business_id: businessId, connection_id: connection.id, operation: plan.operation,
      status: plan.operation === "health_check" ? ["queued", "running", "paused"] : ["queued", "running"],
    }, { limit: 20 });
    const same = open.find((job) => (job.status !== "paused" || job.error_code === TALLY_TARGET_PENDING)
      && job.entity_type === entityType && job.entity_id === entityId && job.connection_scope === scope && job.direction === plan.direction);
    if (same) return same;
  }
  const unsupported = plan.instruction.transport === "unsupported";
  if (!unsupported && !connection.device_id) {
    throw new BridgeError(`Choose which computer runs ${connection.display_name} first.`, 409, "no_device");
  }
  const settings = await getSettings(businessId);
  const waitForTallyTarget = opts.waitForTallyTarget === true && connection.provider === "tally"
    && plan.operation === "health_check" && plan.direction === "check" && plan.idempotent
    && plan.instruction.transport === "local_http" && !!plan.instruction.expectedCompanyGuid;
  const jobData = {
    business_id: businessId,
    connection_id: connection.id,
    device_id: connection.device_id,
    category: plan.category,
    operation: plan.operation,
    direction: plan.direction,
    title: plan.title,
    entity_type: opts.entityType ?? null,
    entity_id: opts.entityId ?? null,
    request: plan.instruction,
    connection_scope: connectionScope(connection),
    is_idempotent: plan.idempotent,
    status: unsupported ? "failed" : waitForTallyTarget ? "paused" : "queued",
    error_code: unsupported ? "not_supported" : waitForTallyTarget ? TALLY_TARGET_PENDING : null,
    error_message: unsupported ? (plan.instruction as { reason: string }).reason : waitForTallyTarget ? "Waiting for Bridge to verify the selected Tally company." : null,
    completed_at: unsupported ? nowIso() : null,
    max_attempts: opts.maxAttempts ?? (plan.direction === "check" ? 1 : settings.retryFailedJobs + 1),
    idempotency_key: opts.idempotencyKey ?? null,
    requested_by: opts.requestedBy ?? null,
  };
  try { return (await s.insert<SyncJobRow>("sync_jobs", jobData))[0]; }
  catch (error) {
    if ((error as {code?:string}).code === "23505" && opts.idempotencyKey) {
      const [existing] = await s.select<SyncJobRow>("sync_jobs", {business_id:businessId,idempotency_key:opts.idempotencyKey});
      if (existing) return existing;
    }
    throw error;
  }
}

async function activeConnection(businessId: string, id: string) {
  const c = (await store().select<ErpConnectionRow>("erp_connections", { business_id: businessId, id, disconnected_at: null }, { limit: 1 }))[0];
  if (!c) throw new BridgeError("That connection wasn't found.", 404, "not_found");
  return c;
}

export async function testErpConnection(ctx: BridgeContext, id: string, options: { waitForTallyTarget?: boolean } = {}) {
  requireOperate(ctx);
  const connection = await activeConnection(ctx.businessId, id);
  const connector = await connectorFor(connection);
  if (!connector) throw new BridgeError(`${connection.display_name} is managed in Threadflo settings.`, 409, "not_bridge");
  const job = await enqueuePlan(ctx.businessId, connection, connector.healthCheck(), { requestedBy: ctx.userId || null, ...options });
  if (job.status === "queued") await store().update("erp_connections", { business_id: ctx.businessId, id }, { status: connection.status === "connected" ? "connected" : "checking" });
  return job;
}

export async function syncErpNow(ctx: BridgeContext, id: string) {
  requireOperate(ctx);
  const connection = await activeConnection(ctx.businessId, id);
  const connector = await connectorFor(connection);
  if (!connector) throw new BridgeError(`${connection.display_name} is managed in Threadflo settings.`, 409, "not_bridge");
  const jobs: SyncJobRow[] = [];
  for (const plan of connector.sync()) jobs.push(await enqueuePlan(ctx.businessId, connection, plan, { requestedBy: ctx.userId || null }));
  // Anything waiting for a retry goes now.
  await store().update("sync_jobs", { business_id: ctx.businessId, connection_id: id, status: "queued", next_attempt_at: { gte: nowIso() } }, { next_attempt_at: nowIso() });
  return jobs;
}

export async function syncAllNow(ctx: BridgeContext) {
  requireOperate(ctx);
  const connections = await store().select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, disconnected_at: null });
  let queued = 0;
  for (const c of connections) {
    if (!c.device_id) continue;
    try {
      queued += (await syncErpNow(ctx, c.id)).length;
    } catch {
      // A connection without a connector or computer is skipped, not fatal.
    }
  }
  return { queued };
}

export async function syncJobAction(ctx: BridgeContext, id: string, action: string) {
  requireOperate(ctx);
  const s = store();
  const set = async (from: SyncJobRow["status"][], patch: Record<string, unknown>) => {
    const rows = await s.update<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, id, status: from }, patch);
    if (!rows[0]) throw new BridgeError("This job changed while you were looking at it. Refresh and try again.", 409, "conflict");
    return rows[0];
  };
  if (action === "resume" || action === "retry") {
    const waiting = await s.count("sync_jobs", { business_id: ctx.businessId, id, error_code: TALLY_TARGET_PENDING });
    if (waiting) throw new BridgeError("Wait for Bridge to verify the selected Tally company.", 409, TALLY_TARGET_PENDING);
  }
  switch (action) {
    case "reconcile": {
      const job = (await s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, id }, { limit: 1 }))[0];
      if (!job) throw new BridgeError("That job wasn't found.", 404, "not_found");
      if (job.status !== "failed" || job.is_idempotent || !(AMBIGUOUS_WRITE_ERRORS.has(job.error_code ?? "") || ["reconciliation_not_found","reconciliation_lookup_unverified"].includes(job.error_code ?? "")) || !["create_sale", "create_purchase", "create_return", "create_settlement"].includes(job.operation)) {
        throw new BridgeError("Only an ambiguous Tally financial write can be reconciled.", 409, "not_reconcilable");
      }
      const connection = job.connection_id ? await activeConnection(ctx.businessId, job.connection_id) : null;
      if (!connection || connection.provider !== "tally") throw new BridgeError("The original Tally connection is unavailable.", 409, "connection_unavailable");
      if (!job.connection_scope || job.connection_scope !== connectionScope(connection)) {
        throw new BridgeError("The selected Tally company or computer changed. Stop and review this write.", 409, "connection_scope_changed");
      }
      if (!connection.config.company || !(connection.config.companyGuid || connection.config.expectedCompanyGuid)) {
        throw new BridgeError("Verify the selected Tally company and GUID before reconciliation.", 409, "company_required");
      }
      const body = typeof (job.request as { body?: unknown }).body === "string" ? String((job.request as { body: string }).body) : "";
      const remoteId = /<VOUCHER\b[^>]*\bREMOTEID="([^"]+)"/i.exec(body)?.[1];
      const localId = remoteId ? tallyLocalIdFromRemoteId(remoteId) : null;
      if (!remoteId || localId === null) {
        throw new BridgeError("The original write has no valid Threadflo REMOTEID. Stop and review it.", 409, "identity_missing");
      }
      const existing = (await s.select<SyncJobRow>("sync_jobs", {
        business_id: ctx.businessId,
        entity_type: "tally_reconciliation",
        entity_id: job.id,
        status: ["queued", "running"],
      }, { limit: 1 }))[0];
      if (existing) return existing;
      const connector = await connectorFor(connection);
      if (!connector) throw new BridgeError("The Tally connector is unavailable.", 409, "not_bridge");
      const kind = /<VOUCHERTYPENAME>([^<]+)<\/VOUCHERTYPENAME>/.exec(body)?.[1];
      if (!["Sales","Purchase","Credit Note","Debit Note","Receipt","Payment"].includes(kind||"")) throw new BridgeError("The original voucher type is unavailable.",409);
      const plan = job.operation === "create_sale" ? connector.getSale(localId) : job.operation === "create_purchase" ? connector.getPurchase(localId) : connector.getVoucher(localId, kind as import("./erp/connector").TallyVoucherType);
      return enqueuePlan(ctx.businessId, connection, plan, {
        requestedBy: ctx.userId || null,
        entityType: "tally_reconciliation",
        entityId: job.id,
        maxAttempts: 2,
      });
    }
    case "retry": {
      const job = (await s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId, id }, { limit: 1 }))[0];
      if (!job) throw new BridgeError("That job wasn't found.", 404, "not_found");
      if (!job.is_idempotent && AMBIGUOUS_WRITE_ERRORS.has(job.error_code ?? "")) {
        throw new BridgeError("The ERP may already have accepted this write. Reconcile its stable voucher identity before retrying; blind resend is blocked.", 409, "reconciliation_required");
      }
      if (!job.is_idempotent && job.error_code === "reconciliation_conflict") {
        throw new BridgeError("Multiple or conflicting Tally vouchers were found. This write must be reviewed, not resent.", 409, "reconciliation_conflict");
      }
      if (!job.is_idempotent && job.error_code === "reconciliation_lookup_unverified") {
        throw new BridgeError("Run a fresh reconciliation using Tally's external identity before retrying.",409,"reconciliation_required");
      }
      if (!job.is_idempotent && job.error_code === "reconciliation_not_found") {
        const c=job.connection_id?await activeConnection(ctx.businessId,job.connection_id):null;
        const proof=job.result as {lookupVersion?:string;checkedAt?:string}|null;
        if(!c || job.connection_scope!==connectionScope(c) || proof?.lookupVersion!=="remote-guid-v1" || !proof.checkedAt || !Number.isFinite(Date.parse(proof.checkedAt)) || Date.now()-Date.parse(proof.checkedAt)>120000)
          throw new BridgeError("Run a fresh reconciliation before retrying. The previous missing-voucher result is obsolete, expired or belongs to another company scope.",409,"reconciliation_required");
      }
      const settings = await getSettings(ctx.businessId);
      // A manual retry gets a fresh automatic-retry budget on top of attempts so far.
      const budget = job.direction === "check" ? 1 : settings.retryFailedJobs + 1;
      return set(["failed", "cancelled"], { status: "queued", next_attempt_at: nowIso(), error_code: null, error_message: null, error_detail: null, completed_at: null, max_attempts: job.attempt_count + budget });
    }
    case "pause":
      return set(["queued"], { status: "paused" });
    case "resume":
      return set(["paused"], { status: "queued", next_attempt_at: nowIso() });
    case "cancel":
      return set(["queued", "paused", "failed"], { status: "cancelled" });
    default:
      throw new BridgeError("Unknown action.");
  }
}

/**
 * Entry point for the rest of Threadflo: post an accounting voucher to the
 * business's primary system (or a named connection). Returns immediately with
 * the queued job; the result lands on the job when Bridge finishes.
 */
export async function postVoucher(
  ctx: BridgeContext,
  kind: "sale" | "purchase" | "sales_return" | "purchase_return",
  voucher: ErpVoucher,
  opts: { connectionId?: string } = {},
) {
  requireOperate(ctx);
  const connections = await store().select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, disconnected_at: null });
  const connection = opts.connectionId ? connections.find((c) => c.id === opts.connectionId) : connections.find((c) => c.is_primary);
  if (!connection) throw new BridgeError("No accounting system is connected yet.", 409, "no_connection");
  if (connection.provider === "tally" && !connection.config.company) throw new BridgeError("Select a Tally company before sending vouchers.", 409, "company_required");
  if(connection.provider==="tally"&&["sales_return","purchase_return"].includes(kind))throw new BridgeError("Post the return through the original Threadflo invoice. Bridge exports its saved credit or debit note automatically.",409,"canonical_return_required");
  const connector = await connectorFor(connection);
  if (!connector) throw new BridgeError(`${connection.display_name} isn't connected through Bridge.`, 409, "not_bridge");
  if (!voucher?.localId || !voucher.number || !Array.isArray(voucher.lines) || voucher.lines.length === 0) throw new BridgeError("The voucher is incomplete.");
  let plan: ConnectorPlan;
  try {
    plan = kind === "sale" ? connector.createSale(voucher)
      : kind === "purchase" ? connector.createPurchase(voucher)
      : connector.createReturn({ ...voucher, kind } as ErpReturn);
  } catch (error) {
    if (error instanceof ErpCapabilityError) throw new BridgeError(`${connection.display_name} can't receive this through Bridge yet.`, 409, "not_supported");
    throw error;
  }
  return enqueuePlan(ctx.businessId, connection, plan, { requestedBy: ctx.userId || null, entityType: kind, entityId: voucher.number, idempotencyKey: `${kind}:${voucher.localId}:${connection.id}` });
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

export async function exportDiagnostics(ctx: BridgeContext) {
  requireOperate(ctx);
  const s = store();
  const w = await loadWorld(ctx.businessId);
  const [printJobs, syncJobs, logs, events] = await Promise.all([
    s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId }, { order: [{ column: "created_at", ascending: false }], limit: 100 }),
    s.select<SyncJobRow>("sync_jobs", { business_id: ctx.businessId }, { order: [{ column: "created_at", ascending: false }], limit: 100 }),
    s.select<ConnectorLogRow>("connector_logs", { business_id: ctx.businessId }, { order: [{ column: "created_at", ascending: false }], limit: 300 }),
    s.select<BridgeEventRow>("bridge_events", { business_id: ctx.businessId }, { order: [{ column: "created_at", ascending: false }], limit: 200 }),
  ]);
  return {
    generatedAt: nowIso(),
    organisation: ctx.businessName,
    settings: w.settings,
    devices: w.devices.map(({ secret_hash: _s, ...d }) => ({ ...d, online: isOnline(d) })),
    printers: w.printers,
    connections: w.connections.map(({ secret_ciphertext, ...c }) => ({ ...c, hasCredentials: !!secret_ciphertext })),
    // Any of the staff can save this file: no printed papers in it, and what the accounts answered only for those who see buying prices.
    printJobs: printJobs.map(({ payload, document_snapshot: _paper, ...j }) => ({ ...j, labelRows: payload.length })),
    syncJobs: syncJobs.map(({ request, result, ...j }) => ({ ...j, ...(seesBuyingPrices(ctx.role) ? { result } : {}), transport: (request as { transport?: string }).transport ?? null })),
    connectorLogs: logs,
    events,
  };
}

// ===========================================================================
// Agent side
// ===========================================================================

export type AgentDevice = BridgeDeviceRow;

const pairFailures = new Map<string, { count: number; until: number }>();

function throttle(key: string) {
  const entry = pairFailures.get(key);
  if (entry && entry.until > Date.now() && entry.count >= 10) throw new BridgeError("Too many attempts. Wait a few minutes and try again.", 429, "rate_limited");
}
function noteFailure(key: string) {
  const entry = pairFailures.get(key);
  const fresh = !entry || entry.until < Date.now();
  pairFailures.set(key, { count: fresh ? 1 : entry!.count + 1, until: fresh ? Date.now() + 10 * 60_000 : entry!.until });
}

const OSES = new Set(["windows", "macos", "linux"]);

export async function pairDevice(input: { code?: unknown; name?: unknown; os?: unknown; osVersion?: unknown; bridgeVersion?: unknown; capabilities?: unknown }, ip: string | null) {
  const throttleKey = ip || "unknown";
  throttle(throttleKey);
  const code = normalizePairingCode(String(input.code ?? ""));
  if (!code) {
    noteFailure(throttleKey);
    throw new BridgeError("That code doesn't look right. It looks like TF-829-441.", 400, "invalid_code");
  }
  const s = store();
  const pairing = (await s.select<PairingCodeRow>("bridge_pairing_codes", { code_hash: hashPairingCode(code) }, { limit: 1, unscoped: "pairing code redemption" }))[0];
  if (!pairing || pairing.redeemed_at || new Date(pairing.expires_at).getTime() <= Date.now() || pairing.failed_attempts >= MAX_PAIRING_ATTEMPTS) {
    noteFailure(throttleKey);
    throw new BridgeError("That code has expired or was already used. Create a new one in Threadflo Bridge.", 400, "expired_code");
  }
  const secret = generateDeviceSecret();
  const name = str(input.name, 60) || "Bridge computer";
  const os = OSES.has(String(input.os)) ? String(input.os) : "windows";
  // Redeem first (conditional on still unredeemed) so a code can't pair twice.
  const redeemed = await s.update<PairingCodeRow>("bridge_pairing_codes", { business_id: pairing.business_id, id: pairing.id, redeemed_at: null }, { redeemed_at: nowIso() });
  if (!redeemed[0]) throw new BridgeError("That code was already used.", 400, "expired_code");
  const [device] = await s.insert<BridgeDeviceRow>("bridge_devices", {
    business_id: pairing.business_id,
    location_id: pairing.location_id,
    name,
    os,
    os_version: str(input.osVersion, 60) || null,
    bridge_version: str(input.bridgeVersion, 30) || null,
    secret_hash: hashDeviceSecret(secret),
    paired_by: pairing.created_by,
    last_seen_at: nowIso(),
    last_ip: ip,
  });
  await s.update("bridge_pairing_codes", { business_id: pairing.business_id, id: pairing.id }, { device_id: device.id });
  await upsertCapabilities(device, input.capabilities);
  await s.insert("bridge_connections", { business_id: device.business_id, device_id: device.id, ip, bridge_version: device.bridge_version });
  await recordEvent(device.business_id, { kind: "device_paired", title: `${device.name} connected`, tone: "healthy", device_id: device.id, actor_user_id: pairing.created_by, audit: true });
  const token = issueAccessToken(device);
  return { deviceId: device.id, deviceSecret: secret, accessToken: token.token, accessTokenExpiresAt: token.expiresAt, deviceName: device.name };
}

export async function issueDeviceToken(input: { deviceId?: unknown; deviceSecret?: unknown }) {
  const deviceId = str(input.deviceId, 64);
  const secret = String(input.deviceSecret ?? "");
  if (!deviceId || !secret.startsWith("tfd_")) throw new BridgeError("Not signed in.", 401, "unauthorized");
  const device = (await store().select<BridgeDeviceRow>("bridge_devices", { id: deviceId }, { limit: 1, unscoped: "device token exchange" }))[0];
  if (!device || !safeEqualHex(device.secret_hash, hashDeviceSecret(secret))) throw new BridgeError("Not signed in.", 401, "unauthorized");
  if (device.revoked_at) throw new BridgeError("This computer was removed from Bridge.", 401, "device_revoked");
  const token = issueAccessToken(device);
  return { accessToken: token.token, accessTokenExpiresAt: token.expiresAt };
}

export async function authenticateDevice(authorization: string | null): Promise<AgentDevice> {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const claims = token ? verifyAccessToken(token) : null;
  if (!claims) throw new BridgeError("Not signed in.", 401, "unauthorized");
  const device = (await store().select<BridgeDeviceRow>("bridge_devices", { business_id: claims.biz, id: claims.sub }, { limit: 1 }))[0];
  if (!device || device.token_version !== claims.tv) throw new BridgeError("Not signed in.", 401, "unauthorized");
  if (device.revoked_at) throw new BridgeError("This computer was removed from Bridge.", 401, "device_revoked");
  return device;
}

const CAPABILITIES = new Set(["printing", "barcode_printing", "erp_local_http", "erp_odbc", "folders"]);

async function upsertCapabilities(device: BridgeDeviceRow, raw: unknown) {
  if (!Array.isArray(raw)) return;
  for (const cap of raw) {
    if (typeof cap !== "string" || !CAPABILITIES.has(cap)) continue;
    await store().upsert("bridge_capabilities", { business_id: device.business_id, device_id: device.id, capability: cap, status: "available", updated_at: nowIso() }, ["device_id", "capability"]);
  }
}

const PRINTER_STATUSES = new Set<PrinterStatus>(["online", "offline", "error", "unknown"]);

function cleanDiscovered(raw: unknown): DiscoveredPrinter[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, 64).flatMap((p) => {
    const r = (p ?? {}) as Record<string, unknown>;
    const systemName = str(r.systemName, 200);
    if (!systemName) return [];
    return [{
      systemName,
      driver: str(r.driver, 120) || null,
      port: str(r.port, 120) || null,
      isDefault: r.isDefault === true,
      status: PRINTER_STATUSES.has(r.status as PrinterStatus) ? (r.status as PrinterStatus) : "unknown",
    }];
  });
}

export function agentConfig(device: BridgeDeviceRow, settings: BridgeSettings, connections: ErpConnectionRow[], businessName?: string) {
  return {
    deviceName: device.name,
    businessName: businessName ?? null,
    heartbeatSeconds: 30,
    pollWaitSeconds: 20,
    launchOnStartup: settings.launchOnStartup,
    autoReconnect: settings.autoReconnect,
    allowOfflineQueue: settings.allowOfflineQueue,
    localQueueLimit: settings.localQueueLimit,
    folders: { import: settings.folders.erpImport, export: settings.folders.erpExport },
    // Hosts this device may contact for ERP work. The agent still refuses anything
    // outside loopback / private networks.
    erpTargets: connections
      .filter((c) => c.device_id === device.id && c.connection_mode === "bridge_local_http")
      .map((c) => ({
        connectionId: c.id,
        provider: c.provider,
        host: String(c.config.host || c.config.server || "127.0.0.1"),
        port: Number(c.config.port) || (c.provider === "tally" ? 9000 : 80),
        company: c.config.company ?? null,
        companyGuid: c.config.companyGuid ?? c.config.expectedCompanyGuid ?? null,
      })),
  };
}

function reportedTally(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.reachable !== "boolean") return null;
  return {
    reachable: row.reachable,
    code: typeof row.code === "string" ? row.code.slice(0, 40) : null,
    company: str(row.company, 120),
    companyGuid: str(row.companyGuid, 100),
  };
}

/** Heartbeat probe is independent of print jobs and of failed financial writes. */
async function applyReportedTally(device: AgentDevice, reported: Record<string, unknown> | undefined) {
  if (!reported) return;
  const s = store();
  const connections = await s.select<ErpConnectionRow>("erp_connections", { business_id: device.business_id, device_id: device.id, provider: "tally", disconnected_at: null });
  for (const connection of connections) {
    const probe = reportedTally(reported[connection.id]);
    if (!probe) continue;
    const review = probe.code === "tally_company_mismatch" || probe.code === "tally_company_unpinned";
    const down = !probe.reachable && !review && probe.code !== "timeout" && probe.code !== "http_error";
    if (review || down) {
      const code = review ? probe.code! : probe.code === "tally_no_company" || probe.code === "tally_company_closed" ? probe.code : "tally_not_running";
      await s.update("erp_connections", { business_id: device.business_id, id: connection.id }, {
        status: "needs_attention", last_error_code: code, last_error_message: friendlyError(code, { system: connection.display_name }).title, last_health_at: nowIso(),
      });
      const queued = await s.select<SyncJobRow>("sync_jobs", { business_id: device.business_id, connection_id: connection.id, status: "queued" });
      for (const job of queued) {
        if (!job.is_idempotent || job.direction === "push") continue;
        await s.update("sync_jobs", { business_id: device.business_id, id: job.id, status: "queued" }, {
          status: "paused", error_code: code, error_message: "Waiting until TallyPrime can answer this read.", lease_expires_at: null,
        });
      }
    } else if (probe.reachable) {
      // A later financial-write failure can replace the connection error. Resume
      // still follows the paused read's own code, and never a review hold.
      if (TALLY_RESUME_CODES.has(connection.last_error_code ?? "")) {
        await s.update("erp_connections", { business_id: device.business_id, id: connection.id }, {
          status: connection.config.company ? "connected" : "pending_setup", last_error_code: null, last_error_message: null, last_health_at: nowIso(),
        });
      }
      const paused = await s.select<SyncJobRow>("sync_jobs", { business_id: device.business_id, connection_id: connection.id, status: "paused" });
      for (const job of paused) {
        if (!job.is_idempotent || job.direction === "push") continue;
        if (job.error_code === TALLY_TARGET_PENDING) {
          // The engine probes with its previously received config. Its first
          // matching heartbeat confirms the new target is installed locally.
          const guid = connection.config.companyGuid ?? connection.config.expectedCompanyGuid;
          if (probe.code || !guid || probe.company !== connection.config.company || probe.companyGuid !== guid
            || job.operation !== "health_check" || job.device_id !== device.id || job.connection_scope !== connectionScope(connection)) continue;
        } else if (!TALLY_RESUME_CODES.has(job.error_code ?? "")) continue;
        await s.update("sync_jobs", { business_id: device.business_id, id: job.id, status: "paused", error_code: job.error_code }, {
          status: "queued", next_attempt_at: nowIso(), error_code: null, error_message: null, error_detail: null, lease_expires_at: null, completed_at: null,
        });
      }
    }
  }
}

export async function heartbeat(device: AgentDevice, payload: Record<string, unknown>, ip: string | null) {
  const s = store();
  const now = nowIso();
  const wasOnline = isOnline(device);
  const discovered = cleanDiscovered(payload.printers);
  const statuses = (payload.printerStatuses ?? {}) as Record<string, unknown>;
  const queue = (payload.queue ?? {}) as Record<string, unknown>;
  const health = {
    queue: { pending: Math.max(0, Number(queue.pending) || 0), offlineHeld: Math.max(0, Number(queue.offlineHeld) || 0) },
    uptimeSeconds: Number(payload.uptimeSeconds) || 0,
    cloudLatencyMs: Number(payload.cloudLatencyMs) || undefined,
    autostart: typeof payload.autostart === "boolean" ? payload.autostart : undefined,
    folders: typeof payload.folders === "object" && payload.folders ? payload.folders as Record<string, unknown> : undefined,
    connections: typeof payload.connections === "object" && payload.connections ? payload.connections as Record<string, unknown> : undefined,
  };
  const patch: Record<string, unknown> = {
    last_seen_at: now,
    last_ip: ip,
    health,
    bridge_version: str(payload.bridgeVersion, 30) || device.bridge_version,
    os_version: str(payload.osVersion, 60) || device.os_version,
  };
  if (discovered) {
    patch.discovered_printers = discovered;
    patch.discovered_at = now;
  }
  await s.update("bridge_devices", { business_id: device.business_id, id: device.id }, patch);
  await upsertCapabilities(device, payload.capabilities);
  if (health.connections) await applyReportedTally(device, health.connections);

  // Printer status: what the OS reports, and "offline" for printers that vanished.
  const printers = await s.select<PrinterRow>("printers", { business_id: device.business_id, device_id: device.id, archived_at: null });
  const known = new Set((discovered ?? device.discovered_printers ?? []).map((p) => p.systemName));
  for (const p of printers) {
    const reported = statuses[p.system_name];
    const status: PrinterStatus = PRINTER_STATUSES.has(reported as PrinterStatus) ? (reported as PrinterStatus) : discovered && !known.has(p.system_name) ? "offline" : p.status;
    const detail = discovered && !known.has(p.system_name) ? "printer_not_found" : null;
    if (status !== p.status || detail !== p.status_detail) await s.update("printers", { business_id: device.business_id, id: p.id }, { status, status_detail: detail, last_status_at: now });
  }

  if (!wasOnline) {
    await s.insert("bridge_connections", { business_id: device.business_id, device_id: device.id, ip, bridge_version: patch.bridge_version });
    await recordEvent(device.business_id, { kind: "device_connected", title: `${device.name} connected`, tone: "healthy", device_id: device.id });
  } else {
    const session = (await s.select<{ id: string }>("bridge_connections", { business_id: device.business_id, device_id: device.id }, { order: [{ column: "connected_at", ascending: false }], limit: 1 }))[0];
    if (session) await s.update("bridge_connections", { business_id: device.business_id, id: session.id }, { last_seen_at: now });
  }

  const [settings, connections] = await Promise.all([
    getSettings(device.business_id),
    s.select<ErpConnectionRow>("erp_connections", { business_id: device.business_id, disconnected_at: null }),
  ]);
  return { serverTime: now, config: agentConfig(device, settings, connections) };
}

export type AgentPrintJob = {
  id: string;
  attempt: number;
  kind: PrintJobRow["kind"];
  title: string;
  printer: { systemName: string; language: PrinterRow["language"]; dpi: number };
  template: { widthMm: number; heightMm: number; gapMm: number; elements: LabelTemplateRow["elements"] } | null;
  labels: LabelRow[];
  document?: BridgeDocument | null;
  quantity: number;
  /** Labels already printed in earlier attempts; the agent skips this many. */
  startAt: number;
};

export type AgentSyncJob = { id: string; attempt: number; operation: string; instruction: SyncJobRow["request"] };

export async function poll(device: AgentDevice, opts: { waitSeconds?: number; maxJobs?: number } = {}) {
  const s = store();
  const deadline = Date.now() + Math.min(20, Math.max(0, opts.waitSeconds ?? 0)) * 1000;
  const limit = Math.min(10, Math.max(1, opts.maxJobs ?? 5));
  for (;;) {
    const [printClaim, syncClaim] = await Promise.allSettled([
      s.claimPrintJobs(device.business_id, device.id, limit, PRINT_LEASE_SECONDS),
      s.claimSyncJobs(device.business_id, device.id, limit, SYNC_LEASE_SECONDS),
    ]);
    const prints = printClaim.status === "fulfilled" ? printClaim.value : [];
    const claimedSyncs = syncClaim.status === "fulfilled" ? syncClaim.value : [];
    const claimFailure = printClaim.status === "rejected" ? printClaim
      : syncClaim.status === "rejected" ? syncClaim : null;
    if (claimFailure && !prints.length && !claimedSyncs.length) throw claimFailure.reason;
    if (claimFailure) {
      // The other queue has already committed its lease. Deliver that work in this poll.
      console.warn("[bridge-poll] Queue claim failed", { queue: printClaim.status === "rejected" ? "print" : "sync" });
    }
    const fresh = (await s.select<BridgeDeviceRow>("bridge_devices", { business_id: device.business_id, id: device.id }, { limit: 1 }))[0];
    if (!fresh || fresh.revoked_at) throw new BridgeError("This computer was removed from Bridge.", 401, "device_revoked");
    const connections = claimedSyncs.length ? await s.select<ErpConnectionRow>("erp_connections", { business_id: device.business_id, disconnected_at: null }) : [];
    const syncs: SyncJobRow[] = [];
    for (const job of claimedSyncs) {
      const connection = connections.find(c => c.id === job.connection_id);
      if (job.connection_id && (!connection || connection.device_id !== device.id || !job.connection_scope || job.connection_scope !== connectionScope(connection))) {
        await s.update("sync_jobs", { business_id: device.business_id, id: job.id, attempt_count: job.attempt_count }, { status: "failed", error_code: "connection_scope_changed", error_message: "Company or computer changed. This saved operation was not dispatched.", lease_expires_at: null });
      } else if (["automatic_sale", "automatic_purchase", "automatic_financial"].includes(job.entity_type || "") && (!connection || !await automationAllowed(connection))) {
        await s.update("sync_jobs", { business_id:device.business_id,id:job.id,attempt_count:job.attempt_count }, {status:"paused",error_code:"automation_paused",lease_expires_at:null,error_message:"Automatic sync paused or owner authorisation removed."});
      } else if(job.operation==='get_shop_data'&&!await shopReadAllowed(job)){
        await s.update('sync_jobs',{business_id:device.business_id,id:job.id,attempt_count:job.attempt_count},{status:'failed',error_code:'shop_authorisation_changed',error_message:'Shop scan no longer authorised or active.',lease_expires_at:null});
      } else syncs.push(job);
    }
    const discoverPrinters = !!fresh.discovery_requested_at && (!fresh.discovered_at || fresh.discovered_at < fresh.discovery_requested_at);
    if (prints.length || syncs.length || discoverPrinters || Date.now() >= deadline) {
      const printers = prints.length ? await s.select<PrinterRow>("printers", { business_id: device.business_id, device_id: device.id }) : [];
      const byId = new Map(printers.map((p) => [p.id, p]));
      await s.update("bridge_devices", { business_id: device.business_id, id: device.id }, { last_seen_at: nowIso() });
      return {
        printJobs: prints.flatMap((j): AgentPrintJob[] => {
          const p = byId.get(j.printer_id);
          if (!p) return [];
          const t = j.template_snapshot;
          return [{
            id: j.id,
            attempt: j.attempt_count,
            kind: j.kind,
            title: j.title,
            printer: { systemName: p.system_name, language: p.language, dpi: p.dpi },
            template: t ? { widthMm: Number(t.width_mm), heightMm: Number(t.height_mm), gapMm: Number(t.gap_mm), elements: t.elements } : null,
            labels: j.payload,
            document: j.document_snapshot ?? null,
            quantity: j.quantity,
            startAt: j.labels_printed,
          }];
        }),
        syncJobs: syncs.map((j): AgentSyncJob => ({ id: j.id, attempt: j.attempt_count, operation: j.operation, instruction: j.request })),
        discoverPrinters,
      };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/** Read-only collection; never applies money or enables outbound writes. */
export async function readTallyReceipts(ctx: BridgeContext, id: string) {
  requireManage(ctx);
  const connection = (await store().select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id, disconnected_at: null }))[0];
  if (!connection || connection.provider !== "tally" || !connection.config.company) throw new BridgeError("Select and verify a Tally company first.", 409);
  const connector = await connectorFor(connection);
  if (!connector) throw new BridgeError("No supported connector.", 409);
  return enqueuePlan(ctx.businessId, connection, connector.getPayments(), { requestedBy: ctx.userId || null });
}

/** Initial read-only snapshot. This neither imports money/stock nor enables writes. */
export async function readTallyMasterSnapshot(ctx: BridgeContext, id: string) {
  requireManage(ctx);
  const c = await activeConnection(ctx.businessId, id);
  // Selection is an expectation, not verified evidence. Snapshot storage
  // requires the GUID learned from a successful, fenced health check.
  if (c.provider !== "tally" || !c.config.company || !(c.config.companyGuid || c.config.expectedCompanyGuid)) throw new BridgeError("Select a company and verify its stable GUID first.", 409);
  if (c.config.companyGuid && c.config.expectedCompanyGuid && c.config.companyGuid !== c.config.expectedCompanyGuid) {
    throw new BridgeError("Tally company identity conflict. Review the selected company and GUID before reading masters.", 409, "tally_company_mismatch");
  }
  const connector = await connectorFor(c);
  if (!connector) throw new BridgeError("No supported connector.", 409);
  if (!c.config.companyGuid) {
    const [pending] = await store().select<SyncJobRow>("sync_jobs", {
      business_id: ctx.businessId, connection_id: id, connection_scope: connectionScope(c),
      entity_type: "tally_master_bootstrap", status: ["queued", "running"],
    }, { limit: 1 });
    const job = pending ?? await enqueuePlan(ctx.businessId, c, connector.healthCheck(), {
      requestedBy: ctx.userId || null, entityType: "tally_master_bootstrap",
    });
    await store().update("erp_connections", { business_id: ctx.businessId, id }, { status: "checking" });
    return { jobIds: [job.id] };
  }
  const jobs = [];
  for (const plan of [connector.getCustomers(), connector.getSuppliers(), connector.getItems(), connector.getLedgers()]) {
    jobs.push(await enqueuePlan(ctx.businessId, c, plan, { requestedBy: ctx.userId || null }));
  }
  return { jobIds: jobs.map(j => j.id) };
}

function labelsTitle(job: PrintJobRow) {
  if (job.kind === "test") return "Test sent to OS print queue (physical output unverified)";
  const name = job.template_snapshot?.name?.toLowerCase() ?? "label";
  const noun = name.includes("label") || name.includes("tag") ? name.replace(/s$/, "") : `${name} label`;
  return `${job.quantity.toLocaleString("en-IN")} ${noun}${job.quantity === 1 ? "" : "s"} sent to OS print queue`;
}

/**
 * Progress and completion from the agent. `attempt` is the fencing token from
 * the claim: a report for an older attempt is rejected so a slow or replayed
 * report can never overwrite newer state. A late report for the current
 * attempt is accepted even after the lease lapsed (e.g. the agent printed while
 * offline), because only this device's printer could have printed the job.
 */
export async function reportPrintJob(device: AgentDevice, jobId: string, input: { attempt?: unknown; status?: unknown; labelsPrinted?: unknown; errorCode?: unknown; errorDetail?: unknown }) {
  const s = store();
  const attempt = Number(input.attempt);
  const status = String(input.status);
  if (!["printing", "completed", "failed"].includes(status) || !Number.isInteger(attempt)) throw new BridgeError("Bad report.");
  const job = (await s.select<PrintJobRow>("print_jobs", { business_id: device.business_id, id: jobId }, { limit: 1 }))[0];
  if (!job) throw new BridgeError("Job not found.", 404, "not_found");
  const printer = (await s.select<PrinterRow>("printers", { business_id: device.business_id, id: job.printer_id }, { limit: 1 }))[0];
  const ownsClaim = printer?.device_id === device.id && (job.claimed_by_device_id === device.id || (job.claimed_by_device_id === null && job.status === "queued"));
  const live = ["claimed", "printing"].includes(job.status) || (job.status === "queued" && status !== "printing") || (job.status === "failed" && job.error_code === "interrupted");
  if (job.attempt_count !== attempt || !ownsClaim || !live) {
    return { accepted: false, stop: true, status: job.status };
  }
  const printed = Math.min(job.quantity, Math.max(job.labels_printed, Math.round(Number(input.labelsPrinted) || 0)));
  const now = nowIso();
  const guard = { business_id: device.business_id, id: jobId, attempt_count: attempt };
  if (status === "printing") {
    const rows = await s.update<PrintJobRow>("print_jobs", { ...guard, status: ["claimed", "printing"] }, {
      status: "printing", labels_printed: printed, started_at: job.started_at ?? now,
      lease_expires_at: new Date(Date.now() + PRINT_LEASE_SECONDS * 1000).toISOString(),
    });
    await s.update("print_job_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "printing", labels_printed: printed - (job.labels_printed || 0) });
    return { accepted: !!rows[0], stop: !rows[0] };
  }
  if (status === "completed") {
    await s.update("print_jobs", guard, { status: "completed", labels_printed: job.quantity, completed_at: now, lease_expires_at: null, started_at: job.started_at ?? now, error_code: null, error_message: null, claimed_by_device_id: device.id });
    await s.update("print_job_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "completed", finished_at: now, labels_printed: job.quantity });
    await recordEvent(device.business_id, { kind: "print_completed", title: labelsTitle(job), tone: "healthy", device_id: device.id, ref_type: "print_job", ref_id: job.id });
    return { accepted: true, stop: false };
  }
  const code = str(input.errorCode, 40) || "unknown";
  const detail = str(input.errorDetail, 2000) || null;
  await s.update("print_jobs", guard, { status: "failed", labels_printed: printed, error_code: printed > 0 && printed < job.quantity && code === "unknown" ? "interrupted" : code, error_message: detail, lease_expires_at: null });
  await s.update("print_job_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "failed", finished_at: now, error_code: code, error_detail: detail });
  await recordEvent(device.business_id, { kind: "print_failed", title: `${printTitle(job)} failed${printer ? ` on ${printer.display_name}` : ""}`, tone: "urgent", device_id: device.id, ref_type: "print_job", ref_id: job.id });
  return { accepted: true, stop: false };
}

const BACKOFF_SECONDS = [30, 120, 600, 1800];

async function applyTallyReconciliation(device: AgentDevice, reconciliationJob: SyncJobRow, outcomeData: Record<string, unknown> | undefined) {
  const s = store();
  const originalId = reconciliationJob.entity_id;
  if (!originalId) throw new BridgeError("Reconciliation has no original job.", 409, "identity_missing");
  const original = (await s.select<SyncJobRow>("sync_jobs", { business_id: device.business_id, id: originalId }, { limit: 1 }))[0];
  if (!original || original.status !== "failed" || !["create_sale", "create_purchase", "create_return", "create_settlement"].includes(original.operation)) {
    throw new BridgeError("The original voucher write changed during reconciliation.", 409, "conflict");
  }
  if (!original.connection_scope || original.connection_scope !== reconciliationJob.connection_scope || original.connection_id !== reconciliationJob.connection_id) {
    throw new BridgeError("The reconciliation does not match the original company scope.", 409, "connection_scope_changed");
  }
  const requestBody = typeof (original.request as { body?: unknown }).body === "string" ? String((original.request as { body: string }).body) : "";
  const expectedRemoteId = /<VOUCHER\b[^>]*\bREMOTEID="([^"]+)"/i.exec(requestBody)?.[1];
  if (!expectedRemoteId || tallyLocalIdFromRemoteId(expectedRemoteId) === null) {
    throw new BridgeError("The original voucher identity is unavailable.", 409, "identity_missing");
  }
  const expectedType = /<VOUCHERTYPENAME>([^<]+)<\/VOUCHERTYPENAME>/.exec(requestBody)?.[1];
  if (!expectedType || !["Sales","Purchase","Credit Note","Debit Note","Receipt","Payment"].includes(expectedType)) throw new BridgeError("The original voucher type is unavailable.",409);
  const rawMatches = Array.isArray(outcomeData?.matches) ? outcomeData.matches : [];
  const matches = rawMatches.filter((entry): entry is Record<string, string> => {
    if (!entry || typeof entry !== "object") return false;
    const row = entry as Record<string, unknown>;
    return row.remoteId === expectedRemoteId && String(row.type ?? "").toLowerCase() === expectedType.toLowerCase();
  });
  const now = nowIso();
  if (rawMatches.length !== matches.length || matches.length > 1) {
    await s.update("sync_jobs", { business_id: device.business_id, id: original.id, status: "failed" }, {
      error_code: "reconciliation_conflict",
      error_message: "Multiple or conflicting Tally vouchers matched this Threadflo write. Review is required.",
      error_detail: null,
      result: { reconciliation: "conflict", remoteId: expectedRemoteId, matchCount: rawMatches.length },
    });
    await recordEvent(device.business_id, { kind: "sync_reconciliation_conflict", title: `${original.title} needs review`, tone: "urgent", device_id: device.id, ref_type: "sync_job", ref_id: original.id, audit: true });
    return { state: "conflict", remoteId: expectedRemoteId, matchCount: rawMatches.length };
  }
  if (matches.length === 0) {
    const readBody=String((reconciliationJob.request as {body?:string}).body||"");
    const verifiedLookup=readBody.includes(`$RemoteGUID = &quot;${expectedRemoteId}&quot;`);
    await s.update("sync_jobs", { business_id: device.business_id, id: original.id, status: "failed" }, {
      error_code: verifiedLookup ? "reconciliation_not_found" : "reconciliation_lookup_unverified",
      error_message: verifiedLookup ? "No Tally voucher has this Threadflo identity. A fresh explicit retry may now be authorised." : "The previous lookup used an obsolete Tally identity method. Run reconciliation again before considering a resend.",
      error_detail: null,
      result: { reconciliation: verifiedLookup ? "not_found" : "unverified", remoteId: expectedRemoteId, matchCount: 0, ...(verifiedLookup ? {lookupVersion:"remote-guid-v1",checkedAt:now} : {}) },
    });
    if(!verifiedLookup)return {state:"unverified",remoteId:expectedRemoteId,matchCount:0};
    await recordEvent(device.business_id, { kind: "sync_reconciliation_clear", title: `${original.title}: no voucher found in Tally`, tone: "watch", device_id: device.id, ref_type: "sync_job", ref_id: original.id, audit: true });
    return { state: "not_found", remoteId: expectedRemoteId, matchCount: 0 };
  }
  const match = matches[0];
  await s.update("sync_jobs", { business_id: device.business_id, id: original.id, status: "failed" }, {
    status: "completed",
    completed_at: now,
    lease_expires_at: null,
    error_code: null,
    error_message: null,
    error_detail: null,
    result: { reconciliation: "linked", remoteId: expectedRemoteId, voucher: match },
  });
  await recordEvent(device.business_id, { kind: "sync_reconciled", title: `${original.title} linked to the existing Tally voucher`, tone: "healthy", device_id: device.id, ref_type: "sync_job", ref_id: original.id, audit: true });
  return { state: "linked", remoteId: expectedRemoteId, matchCount: 1, voucher: match };
}

export async function reportSyncJob(device: AgentDevice, jobId: string, input: { attempt?: unknown; result?: unknown; released?: unknown }) {
  const s = store();
  const attempt = Number(input.attempt);
  const job = (await s.select<SyncJobRow>("sync_jobs", { business_id: device.business_id, id: jobId }, { limit: 1 }))[0];
  if (!job) throw new BridgeError("Job not found.", 404, "not_found");
  const live = job.status === "running" || (job.status === "failed" && job.error_code === "interrupted") || (job.status === "queued" && job.is_idempotent);
  if (job.attempt_count !== attempt || job.claimed_by_device_id !== device.id || !live) return { accepted: false, status: job.status };

  // The agent held this job while offline and never ran it: hand it back
  // untouched (the attempt doesn't count) instead of reporting "interrupted".
  if (input.released === true) {
    await s.update("sync_jobs", { business_id: device.business_id, id: jobId, attempt_count: attempt }, {
      status: "queued", attempt_count: Math.max(0, attempt - 1), claimed_by_device_id: null, lease_expires_at: null,
      next_attempt_at: nowIso(), error_code: null, error_message: null, error_detail: null, completed_at: null,
    });
    await s.update("sync_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "abandoned", finished_at: nowIso(), error_detail: "Not started (computer was offline)" });
    return { accepted: true, released: true };
  }

  const raw = (input.result ?? {}) as AgentInstructionResult;
  const result: AgentInstructionResult = {
    ok: raw.ok === true,
    code: str(raw.code, 40) || undefined,
    retryable: raw.retryable === true,
    status: Number(raw.status) || undefined,
    body: typeof raw.body === "string" ? raw.body.slice(0, 2_000_000) : undefined,
    files: Array.isArray(raw.files) ? raw.files.slice(0, 500) : undefined,
    detail: str(raw.detail, 2000) || undefined,
  };
  const connection = job.connection_id ? (await s.select<ErpConnectionRow>("erp_connections", { business_id: device.business_id, id: job.connection_id }, { limit: 1 }))[0] : undefined;
  if (connection && (connection.disconnected_at || connection.device_id !== device.id || !job.connection_scope || job.connection_scope !== connectionScope(connection))) {
    await s.update("sync_jobs", { business_id: device.business_id, id: job.id, attempt_count: attempt }, { status: "failed", error_code: "connection_scope_changed", error_message: "Company or computer changed. Original operation requires reconciliation.", lease_expires_at: null });
    return { accepted: false, status: "failed" };
  }
  const connector = connection ? await connectorFor(connection) : null;
  const outcome = connector
    ? connector.interpret(job.operation as never, result)
    : { ok: result.ok, summary: result.ok ? "Done" : "Failed", code: result.code, detail: result.detail, retryable: result.retryable };
  const now = nowIso();
  const guard = { business_id: device.business_id, id: jobId, attempt_count: attempt };

  await log(device.business_id, {
    connection_id: job.connection_id,
    device_id: device.id,
    level: outcome.ok ? "info" : "error",
    event: job.operation,
    message: outcome.summary,
    detail: { code: outcome.code ?? null, detail: outcome.detail ?? null, status: result.status ?? null, attempt },
  });

  if (outcome.ok) {
    const reconciliation = job.entity_type === "tally_reconciliation"
      ? await applyTallyReconciliation(device, job, outcome.data)
      : null;
    if (connection && outcome.data && sourceOperationKinds[job.operation]) {
      try {
        await stageSourceRecords(connection, job, outcome.data);
      } catch (error) {
        // The read succeeded, but it is not a completed snapshot. Acknowledge
        // a terminal failure so the agent does not replay a rejected report
        // indefinitely and expired leases do not keep rereading Tally.
        const detail = error instanceof Error ? error.message : "Source snapshot storage failed.";
        await s.update("sync_jobs", guard, { status: "failed", completed_at: now, lease_expires_at: null,
          error_code: "source_snapshot_failed", error_message: "Tally master snapshot could not be saved.", error_detail: detail });
        await s.update("sync_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt },
          { status: "failed", finished_at: now, error_code: "source_snapshot_failed", error_detail: detail });
        await log(device.business_id, { connection_id: connection.id, device_id: device.id, level: "error",
          event: job.operation, message: "Tally master snapshot could not be saved.", detail: { code: "source_snapshot_failed", detail, attempt } });
        return { accepted: true, status: "failed" };
      }
    }
    if (connection && job.operation === "get_shop_data" && job.entity_type === "shop_import" && outcome.data) {
      try {await stageShopReply(connection,job,outcome.data as unknown as ShopReply);}
      catch(error){const detail=error instanceof Error?error.message:"Shop staging failed";
        await s.update("sync_jobs",guard,{status:"failed",completed_at:now,lease_expires_at:null,error_code:"shop_snapshot_failed",error_message:detail});
        await s.update("sync_attempts",{business_id:device.business_id,job_id:jobId,attempt_no:attempt},{status:"failed",finished_at:now,error_code:"shop_snapshot_failed",error_detail:detail});
        return {accepted:true,status:"failed"};
      }
    }
    if (job.operation === "get_payments" && connection && Array.isArray(outcome.data?.receipts)) {
      await stageReceipts(connection, outcome.data.receipts as TallyReceipt[]);
    }
    if (connection && job.operation === "health_check" && job.entity_type === "tally_master_bootstrap") {
      const verified = { ...connection, config: { ...connection.config, ...outcome.connectionFacts } };
      if (!verified.config.companyGuid || verified.config.companyGuid !== connection.config.expectedCompanyGuid) {
        throw new BridgeError("The selected Tally GUID was not verified.", 409, "tally_company_mismatch");
      }
      // Persist verification before any child can be claimed. Scope is unchanged
      // because the verified GUID equals the selected expected GUID.
      await s.update("erp_connections", { business_id: device.business_id, id: connection.id }, { config: verified.config });
      const verifiedConnector = await connectorFor(verified);
      if (!verifiedConnector) throw new BridgeError("No supported connector.", 409);
      for (const plan of [verifiedConnector.getCustomers(), verifiedConnector.getSuppliers(), verifiedConnector.getItems(), verifiedConnector.getLedgers()]) {
        await enqueuePlan(device.business_id, verified, plan, { requestedBy: job.requested_by,
          idempotencyKey: `tally-master:${job.id}:${plan.operation}` });
      }
    }
    await s.update("sync_jobs", guard, { status: "completed", completed_at: now, lease_expires_at: null, result: { summary: outcome.summary, data: outcome.data ?? null, ...(reconciliation ? { reconciliation } : {}) }, error_code: null, error_message: null, error_detail: null });
    await s.update("sync_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "completed", finished_at: now });
    if (connection) {
      const patch: Record<string, unknown> = { status: connection.provider === "tally" && !connection.config.company && !outcome.connectionFacts?.company ? "pending_setup" : "connected", last_error_code: null, last_error_message: null };
      if (job.direction === "check") patch.last_health_at = now;
      else patch.last_sync_at = now;
      if (outcome.connectionFacts) patch.config = { ...connection.config, ...outcome.connectionFacts };
      await s.update("erp_connections", { business_id: device.business_id, id: connection.id }, patch);
      if (connection.status !== "connected") {
        await recordEvent(device.business_id, { kind: "erp_connected", title: `${connection.display_name} connected`, tone: "healthy", device_id: device.id, ref_type: "erp_connection", ref_id: connection.id });
      }
    }
    if (job.direction !== "check" && job.entity_type !== "tally_reconciliation") {
      await recordEvent(device.business_id, { kind: "sync_completed", title: job.entity_id ? `${job.title.replace(/\s*→.*$/, "")} synced to ${connection?.display_name ?? "ERP"}` : job.title, tone: "healthy", device_id: device.id, ref_type: "sync_job", ref_id: job.id });
    }
    return { accepted: true };
  }

  // A non-idempotent financial write with an ambiguous transport outcome is
  // never automatically resent, even if a compromised/old agent marks it retryable.
  if (job.is_idempotent && TALLY_RESUME_CODES.has(outcome.code ?? "")) {
    await s.update("sync_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "failed", finished_at: now, error_code: outcome.code ?? null, error_detail: outcome.detail ?? null });
    await s.update("sync_jobs", guard, { status: "paused", lease_expires_at: null, completed_at: null, error_code: outcome.code ?? null, error_message: outcome.summary, error_detail: outcome.detail ?? null });
    if (connection) await s.update("erp_connections", { business_id: device.business_id, id: connection.id }, { status: "needs_attention", last_error_code: outcome.code ?? "unknown", last_error_message: outcome.summary, ...(job.direction === "check" ? { last_health_at: now } : {}) });
    return { accepted: true, status: "paused" };
  }

  const ambiguousWrite = !job.is_idempotent && AMBIGUOUS_WRITE_ERRORS.has(outcome.code ?? "");
  const retry = !ambiguousWrite && outcome.retryable === true && job.attempt_count < job.max_attempts;
  await s.update("sync_attempts", { business_id: device.business_id, job_id: jobId, attempt_no: attempt }, { status: "failed", finished_at: now, error_code: outcome.code ?? null, error_detail: outcome.detail ?? null });
  if (retry) {
    const delay = BACKOFF_SECONDS[Math.min(job.attempt_count - 1, BACKOFF_SECONDS.length - 1)];
    await s.update("sync_jobs", guard, { status: "queued", lease_expires_at: null, next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(), error_code: outcome.code ?? null, error_message: outcome.summary, error_detail: outcome.detail ?? null });
  } else {
    await s.update("sync_jobs", guard, { status: "failed", completed_at: now, lease_expires_at: null, error_code: outcome.code ?? "unknown", error_message: outcome.summary, error_detail: outcome.detail ?? null });
    await recordEvent(device.business_id, { kind: "sync_failed", title: `${job.title} failed`, tone: "urgent", device_id: device.id, ref_type: "sync_job", ref_id: job.id });
  }
  if (connection && (job.direction === "check" || !retry)) {
    await s.update("erp_connections", { business_id: device.business_id, id: connection.id }, { status: "needs_attention", last_error_code: outcome.code ?? "unknown", last_error_message: outcome.summary, ...(job.direction === "check" ? { last_health_at: now } : {}) });
  }
  return { accepted: true };
}

export async function writeAgentLogs(device: AgentDevice, entries: unknown) {
  if (!Array.isArray(entries)) return { written: 0 };
  const rows = entries.slice(0, 100).flatMap((e) => {
    const r = (e ?? {}) as Record<string, unknown>;
    const message = str(r.message, 500);
    if (!message) return [];
    const level = ["debug", "info", "warn", "error"].includes(String(r.level)) ? String(r.level) : "info";
    return [{ business_id: device.business_id, device_id: device.id, level, event: str(r.event, 60) || "agent", message, detail: typeof r.detail === "object" ? r.detail : null }];
  });
  if (rows.length) await store().insert("connector_logs", rows);
  return { written: rows.length };
}

