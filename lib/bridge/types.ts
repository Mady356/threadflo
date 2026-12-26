/**
 * Threadflo Bridge domain types.
 *
 * Row types mirror supabase/migrations/053_threadflo_bridge.sql (snake_case).
 * View types are what the Bridge web UI renders (camelCase, already humanised).
 */

export type Tone = "neutral" | "healthy" | "watch" | "urgent";

export type DeviceOs = "windows" | "macos" | "linux";
export type PrinterPurpose = "labels" | "documents" | "receipts" | "shipping" | "other";
export type PrinterLanguage = "zpl" | "tspl" | "escpos" | "driver";
export type PrinterStatus = "online" | "offline" | "error" | "unknown";

export type PrintJobKind = "labels" | "document" | "receipt" | "test";
export type PrintJobStatus = "held" | "queued" | "claimed" | "printing" | "completed" | "failed" | "cancelled";
export type RequestedFrom = "threadflo_web" | "threadflo_mobile" | "bridge_web" | "api" | "system";

export type SyncCategory = "erp" | "import" | "export";
export type SyncDirection = "push" | "pull" | "check";
export type SyncStatus = "queued" | "running" | "completed" | "failed" | "paused" | "cancelled";

export type ErpConnectionStatus = "pending_setup" | "checking" | "connected" | "needs_attention" | "disconnected";
export type ErpConnectionMode = "bridge_local_http" | "bridge_odbc" | "bridge_files" | "vendor_api" | "custom";
export type ErpMappingKind =
  | "sales_ledger"
  | "purchase_ledger"
  | "payment_ledger"
  | "gst_ledger"
  | "customer_account"
  | "supplier_account"
  | "inventory_location";

export type OnboardingSelection = "label_printer" | "document_printer" | "erp" | "files";

/** The four job statuses people see, regardless of queue internals. */
export type DisplayStatus = "Queued" | "Running" | "Completed" | "Failed" | "Paused" | "Cancelled";

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type BridgeSettingsRow = {
  business_id: string;
  settings: Partial<BridgeSettings>;
  onboarding_selection: OnboardingSelection[];
  onboarding_completed_at: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type DiscoveredPrinter = {
  systemName: string;
  driver?: string | null;
  port?: string | null;
  isDefault?: boolean;
  status?: PrinterStatus;
};

export type DeviceHealth = {
  queue?: { pending: number; offlineHeld: number };
  cloudLatencyMs?: number;
  uptimeSeconds?: number;
  printerStatuses?: Record<string, PrinterStatus>;
  connections?: Record<string, { ok: boolean; code?: string; checkedAt: string; detail?: string }>;
  folders?: { import?: string | null; export?: string | null; approved?: boolean };
  autostart?: boolean;
};

export type BridgeDeviceRow = {
  id: string;
  business_id: string;
  location_id: string | null;
  name: string;
  os: DeviceOs;
  os_version: string | null;
  bridge_version: string | null;
  secret_hash: string;
  token_version: number;
  paired_by: string | null;
  paired_at: string;
  last_seen_at: string | null;
  last_ip: string | null;
  health: DeviceHealth;
  discovered_printers: DiscoveredPrinter[];
  discovered_at: string | null;
  discovery_requested_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  created_at: string;
  updated_at: string;
};

export type BridgeCapabilityRow = {
  id: string;
  business_id: string;
  device_id: string;
  capability: string;
  status: "available" | "unavailable" | "disabled";
  detail: Record<string, unknown>;
  updated_at: string;
};

export type BridgeConnectionRow = {
  id: string;
  business_id: string;
  device_id: string;
  connected_at: string;
  last_seen_at: string;
  ip: string | null;
  bridge_version: string | null;
};

export type PairingCodeRow = {
  id: string;
  business_id: string;
  location_id: string | null;
  code_hash: string;
  created_by: string | null;
  expires_at: string;
  redeemed_at: string | null;
  device_id: string | null;
  failed_attempts: number;
  created_at: string;
};

export type PrinterRow = {
  id: string;
  business_id: string;
  location_id: string | null;
  device_id: string;
  system_name: string;
  display_name: string;
  purpose: PrinterPurpose;
  profile_id: string | null;
  language: PrinterLanguage;
  dpi: number;
  status: PrinterStatus;
  status_detail: string | null;
  last_status_at: string | null;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type LabelTemplateRow = {
  id: string;
  business_id: string;
  name: string;
  kind: "product" | "carton" | "price" | "custom";
  width_mm: number;
  height_mm: number;
  gap_mm: number;
  elements: import("./labels").LabelElement[];
  version: number;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** One label design printed `copies` times with these field values. */
export type LabelRow = { copies: number; fields: Record<string, string> };

export type PrintJobRow = {
  id: string;
  business_id: string;
  location_id: string | null;
  kind: PrintJobKind;
  title: string;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_from: RequestedFrom;
  printer_id: string;
  template_id: string | null;
  template_snapshot: (Pick<LabelTemplateRow, "name" | "width_mm" | "height_mm" | "gap_mm" | "elements"> & { version?: number }) | null;
  entity_type: string | null;
  entity_id: string | null;
  payload: LabelRow[];
  document_snapshot?: import("./document-layout").BridgeDocument | null;
  quantity: number;
  operator_outcome?: "printed" | "missing" | "closed" | null;
  labels_printed: number;
  status: PrintJobStatus;
  held_reason: string | null;
  idempotency_key: string | null;
  claimed_by_device_id: string | null;
  claimed_at: string | null;
  lease_expires_at: string | null;
  attempt_count: number;
  started_at: string | null;
  completed_at: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

export type PrintJobAttemptRow = {
  id: string;
  business_id: string;
  job_id: string;
  device_id: string | null;
  attempt_no: number;
  labels_from: number;
  labels_printed: number;
  status: "claimed" | "printing" | "completed" | "failed" | "abandoned";
  started_at: string;
  finished_at: string | null;
  error_code: string | null;
  error_detail: string | null;
};

export type ErpConnectionRow = {
  id: string;
  business_id: string;
  provider: string;
  display_name: string;
  is_primary: boolean;
  status: ErpConnectionStatus;
  connection_mode: ErpConnectionMode;
  device_id: string | null;
  config: Record<string, string | number | boolean | null>;
  secret_ciphertext: string | null;
  last_sync_at: string | null;
  last_health_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  created_by: string | null;
  disconnected_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ErpCapabilityRow = { connection_id: string; business_id: string; capability: string; supported: boolean };

export type ErpMappingRow = {
  id: string;
  business_id: string;
  connection_id: string;
  kind: ErpMappingKind;
  local_key: string;
  remote_value: string;
  remote_label: string | null;
  updated_at: string;
};

export type SyncJobRow = {
  connection_scope?: string | null;
  id: string;
  business_id: string;
  connection_id: string | null;
  device_id: string | null;
  category: SyncCategory;
  operation: string;
  direction: SyncDirection;
  title: string;
  entity_type: string | null;
  entity_id: string | null;
  request: AgentInstruction | Record<string, never>;
  result: Record<string, unknown> | null;
  is_idempotent: boolean;
  status: SyncStatus;
  idempotency_key: string | null;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string;
  claimed_by_device_id: string | null;
  claimed_at: string | null;
  lease_expires_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  error_code: string | null;
  error_message: string | null;
  error_detail: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
};

export type SyncAttemptRow = {
  id: string;
  business_id: string;
  job_id: string;
  device_id: string | null;
  attempt_no: number;
  status: "running" | "completed" | "failed" | "abandoned";
  started_at: string;
  finished_at: string | null;
  error_code: string | null;
  error_detail: string | null;
};

export type ConnectorLogRow = {
  id: string;
  business_id: string;
  connection_id: string | null;
  device_id: string | null;
  level: "debug" | "info" | "warn" | "error";
  event: string;
  message: string;
  detail: Record<string, unknown> | null;
  created_at: string;
};

export type BridgeEventRow = {
  id: string;
  business_id: string;
  kind: string;
  title: string;
  tone: Tone;
  audit: boolean;
  actor_user_id: string | null;
  device_id: string | null;
  ref_type: string | null;
  ref_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
};

export type LocationRow = { id: string; name: string };

// ---------------------------------------------------------------------------
// Agent instructions
//
// The agent executes transport-level instructions. It never decides what a
// voucher means; the cloud connector builds the request and parses the reply.
// ---------------------------------------------------------------------------

export type AgentInstruction =
  | {
      transport: "local_http";
      /** Loopback or private-network host only. The agent enforces this too. */
      host: string;
      port: number;
      method: "GET" | "POST";
      path: string;
      contentType?: string;
      body?: string;
      timeoutMs?: number;
      expectedCompanyGuid?: string;
      expectedCompany?: string;
    }
  | { transport: "folder_write"; folder: "import" | "export"; fileName: string; content: string }
  | { transport: "folder_list"; folder: "import" | "export"; pattern?: string }
  | { transport: "folder_read"; folder: "import" | "export"; fileName: string }
  | { transport: "odbc_query"; dsn: string; query: string; timeoutMs?: number }
  | { transport: "unsupported"; reason: string };

export type AgentInstructionResult = {
  ok: boolean;
  /** Machine code: connect_refused, timeout, http_error, not_permitted, not_found, odbc_unavailable ... */
  code?: string;
  /** True when the agent knows the request never reached the target (safe to retry). */
  retryable?: boolean;
  status?: number;
  body?: string;
  files?: { name: string; size: number; modifiedAt: string }[];
  detail?: string;
};

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type BridgeSettings = {
  productLabelPaper: import("./labels").ProductLabelPaper;
  launchOnStartup: boolean;
  autoReconnect: boolean;
  allowOfflineQueue: boolean;
  syncIntervalMinutes: number;
  retryFailedJobs: number;
  localQueueLimit: number;
  /** Print requests with more labels than this wait for someone to press Print. 0 = never hold. */
  holdLabelsAbove: number;
  defaultPrinters: { productLabels: string | null; cartonLabels: string | null; documents: string | null; receipts: string | null };
  folders: { erpImport: string; erpExport: string };
  /** Per label printer: mm to move every label so it sits inside the paper. Set by the setup check. */
  labelNudge: Record<string, { x: number; y: number }>;
};

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export type BridgeContext = {
  userId: string;
  userName: string;
  businessId: string;
  businessName: string;
  role: string;
  canManage: boolean;
  canOperate: boolean;
};

export type DeviceView = {
  id: string;
  name: string;
  locationId: string | null;
  locationName: string | null;
  os: DeviceOs;
  osLabel: string;
  bridgeVersion: string | null;
  online: boolean;
  lastSeenAt: string | null;
  tools: string[];
  printerCount: number;
  queuePending: number;
  discoveredPrinters: DiscoveredPrinter[];
  discoveredAt: string | null;
  discoveryRequestedAt: string | null;
  autostart: boolean | null;
};

export type PrinterView = {
  id: string;
  name: string;
  systemName: string;
  purpose: PrinterPurpose;
  purposeLabel: string;
  language: PrinterLanguage;
  modelLabel: string;
  locationId: string | null;
  locationName: string | null;
  deviceId: string;
  deviceName: string;
  online: boolean;
  statusLabel: string;
  statusDetail: string | null;
};

export type TemplateView = {
  id: string;
  name: string;
  kind: LabelTemplateRow["kind"];
  widthMm: number;
  heightMm: number;
  gapMm: number;
  summary: string;
  elements: LabelTemplateRow["elements"];
  updatedAt: string;
};

export type JobView = {
  id: string;
  source: "print" | "sync";
  title: string;
  /** What the job is about, e.g. "Cotton Kurta (M)" or "PO-1032". */
  subtitle: string | null;
  typeLabel: "Printing" | "ERP" | "Import" | "Export";
  status: DisplayStatus;
  rawStatus: string;
  startedAt: string;
  completedAt: string | null;
  error: { title: string; body: string; action: string } | null;
  technical: string | null;
  progress: { done: number; total: number } | null;
  canRetry: boolean;
  canPause: boolean;
  canResume: boolean;
  canCancel: boolean;
  /** Interrupted print jobs: some labels may already be printed. */
  remaining: number | null;
  connectionName: string | null;
  deviceName: string | null;
  printerName: string | null;
};

export type PrintRequestView = {
  id: string;
  title: string;
  quantity: number;
  templateLabel: string;
  printerLabel: string;
  requestedBy: string;
  requestedFrom: string;
  status: DisplayStatus;
  rawStatus: PrintJobStatus;
  heldReason: string | null;
  createdAt: string;
  preview: { template: TemplateView | null; fields: Record<string, string> } | null;
};

export type ActivityView = { id: string; title: string; tone: Tone; at: string };

export type ErpConnectionView = {
  id: string;
  provider: string;
  name: string;
  isPrimary: boolean;
  status: ErpConnectionStatus;
  statusLabel: string;
  tone: Tone;
  mode: ErpConnectionMode;
  modeLabel: string;
  deviceId: string | null;
  deviceName: string | null;
  deviceOnline: boolean;
  config: Record<string, string | number | boolean | null>;
  hasSecret: boolean;
  facts: { label: string; value: string }[];
  lastSyncAt: string | null;
  lastHealthAt: string | null;
  error: { title: string; body: string; action: string } | null;
  capabilities: Record<string, boolean>;
  vouchersToday: number;
};

export type OverviewView = {
  erpConnections?: ErpConnectionView[];
  bridgeOnline: boolean;
  headline: string;
  attention: number;
  printers: { total: number; online: number };
  erp: { total: number; connected: number; summary: string };
  jobs: { pending: number; running: number; failed: number };
  devices: { total: number; online: number };
  incoming: PrintRequestView[];
  failures: JobView[];
  activity: ActivityView[];
  primaryErp: ErpConnectionView | null;
};
