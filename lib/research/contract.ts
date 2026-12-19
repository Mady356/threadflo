/**
 * Threadflo research adapter contract, version 1 (revised before freeze, 2026-11-27).
 *
 * Every provider (Tally, Shopify, Zoho, Razorpay, Shiprocket, Delhivery, Meta Ads, files, …)
 * implements ResearchAdapter. Core collection, storage, profiling and comparison code depends
 * only on this file. Breaking changes require RESEARCH_CONTRACT_VERSION to change and a
 * migration note in docs/integrations/research/02-adapter-contract.md.
 */
import type { JsonValue } from "./json";

export const RESEARCH_CONTRACT_VERSION = "1";
/** Additive Connect contracts. Research adapters stay on version 1. */
/** Revised after the 1.1 checkpoint. Research adapters stay on version 1. See docs/architecture/connect-infrastructure/01-contracts.md. */
export const CONNECT_CONTRACT_VERSION = "1.2";

export const BUSINESS_CAPABILITIES = [
  "commerce.orders", "commerce.catalog", "commerce.variants", "inventory.levels", "commerce.customers",
  "procurement.orders", "accounting.books", "payments.transactions", "payments.refunds", "payments.settlements",
  "fulfillment.orders", "logistics.tracking", "marketing.activity", "documents.files", "production.jobs",
] as const;
export type BusinessCapability = (typeof BUSINESS_CAPABILITIES)[number];

/** Technical support only. A declaration is not business source authority. */
export interface DeclaredDatasetCapability {
  capability: BusinessCapability;
  support: "declared";
}

export type AuthMethod = "oauth2" | "api_key" | "token" | "basic" | "local_device" | "file_upload" | "none";
export type Completeness = "partial" | "summary" | "detail" | "document";
export const COMPLETENESS_RANK: Record<Completeness, number> = { partial: 1, summary: 2, detail: 3, document: 4 };
export type SourceState = "present" | "deleted" | "cancelled";
export type CollectionMode = "full" | "incremental" | "range";

export interface DatasetDescriptor {
  key: string;
  label: string;
  objectTypes: string[];
  /** How a record's externalId is formed and what it is unique within. */
  identity: { field: string; semantics: string; scope: "account" | "dataset" | "parent" };
  pagination: { kind: "cursor" | "page" | "offset" | "collection" | "async_task" | "none"; maxPageSize: number; reportsTotal: boolean };
  history: { available: boolean; earliest?: string; note: string; rangeSupported?: boolean };
  incremental:
    | { supported: false; note: string }
    | { supported: true; kind: "updated_since" | "change_cursor"; deletions: "tombstones" | "status_field" | "not_exposed"; note: string };
  deletion: { semantics: "tombstone" | "status_field" | "invisible" | "unknown"; note: string };
  /** Completeness of records returned by a list page. */
  listCompleteness: Completeness;
  /** What a full run can guarantee. Providers without snapshots must say "none". */
  consistency: "snapshot" | "per_page" | "none";
  documents?: boolean;
  /** Optional technical capabilities. Omitted means "not declared", never "authoritative" or "unsupported". */
  businessCapabilities?: DeclaredDatasetCapability[];
}

/**
 * One allowed network call. Nothing outside the declared rules is reachable, including GETs on an approved host.
 *  - host: exact hostname, or "{connection}" for the connection's validated host (e.g. a Shopify shop domain)
 *  - path: template; each {param} matches one safe path segment ([A-Za-z0-9._~-]+, no "%" and no dot-segments)
 *  - query: allowed query parameter names (none when omitted)
 *  - GET/HEAD rules are reads. POST rules need purpose "auth" (token lifecycle) or assertReadOnly (e.g. GraphQL persisted queries).
 */
export interface EndpointRule {
  host: string;
  method: "GET" | "HEAD" | "POST";
  path: string;
  query?: string[];
  purpose?: "read" | "auth" | "document";
  assertReadOnly?: (body: string) => void;
  /** Response cap for this rule (documents may raise it up to 25 MB). */
  maxBytes?: number;
}

export interface AdapterManifest {
  id: string;
  displayName: string;
  adapterVersion: string;
  contractVersion: typeof RESEARCH_CONTRACT_VERSION;
  /** Fixture or simulator: never a real provider. */
  synthetic: boolean;
  kind: "api" | "local_connector" | "file";
  auth: {
    method: AuthMethod;
    requiredPermissions: string[];
    /** Permissions that make a credential unacceptable for research (e.g. "read_write"). Connections granting any are refused. */
    forbiddenPermissions?: string[];
    /** Whether the provider can issue credentials that cannot write. If not, the endpoint allowlist is the only guard. */
    readOnlyCredentials: "yes" | "no" | "unknown";
    /** Names of credential inputs for non-OAuth methods (shown as password fields; never echoed back). */
    credentialFields?: string[];
    notes?: string;
  };
  /** Every reachable endpoint. See EndpointRule. */
  endpoints: EndpointRule[];
  /** Connection-specific host, e.g. { pattern: "{label}.myshopify.com", label: "^[a-z0-9][a-z0-9-]{0,59}$" }. */
  connectionHost?: { pattern: string; label: string; description: string };
  /** Local-connector task kinds this adapter may submit (all must be reads). */
  localTasks?: string[];
  /** How long an asynchronous read may stay pending before the run is interrupted. */
  maxPendingMs?: number;
  rateLimit: { requestsPerSecond: number; maxRetries: number; baseBackoffMs: number };
  /** Declared capabilities. Registration fails if a declaration and the implemented methods disagree. */
  capabilities: {
    oauth: boolean;
    fetchRecord: boolean;
    documents: boolean;
    health: boolean;
    revoke: boolean;
    discoverDatasets: boolean;
  };
  /** Static datasets. Adapters with discoverDatasets may return more per connection. */
  datasets: DatasetDescriptor[];
  /** Field paths (dot notation, [] for array elements) that are always masked by default. */
  sensitivePaths: string[];
  /** Exact source paths known to contain provider record identifiers, never payment credentials.
   * A validated declaration suppresses numeric value heuristics only; sensitive names/paths still win. */
  identifierSemantics?: Array<{ path: string; kind: "provider_id"; pattern: string }>;
  limitations: string[];
}

export interface HttpRequest {
  method?: "GET" | "HEAD" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** "auth" is required for rules declared with purpose "auth". */
  purpose?: "read" | "auth";
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  /** Exact bytes received. Use for documents and any binary content. */
  bytes: Uint8Array;
  /** UTF-8 decoding of bytes, for JSON/XML bodies. */
  readonly text: string;
}
export type HttpClient = (request: HttpRequest) => Promise<HttpResponse>;

/**
 * Asynchronous local reads (Tally through a paired Bridge device). The host supplies this client;
 * adapters never reach the device or the operational Bridge store directly. Only declared read task kinds are accepted.
 */
export interface LocalConnectorClient {
  submit(task: { kind: string; idempotencyKey: string; payload: JsonValue }): Promise<{ taskId: string }>;
  status(taskId: string): Promise<{ state: "queued" | "running" | "done" | "failed"; result?: JsonValue; error?: string }>;
}

export type Credentials = Record<string, string>;

export interface AdapterContext {
  connection: { id: string; tenantId: string; externalAccountId: string; host: string | null };
  credentials: Credentials;
  /** The only network path available to adapters. Enforces endpoint rules, SSRF and size limits. */
  http: HttpClient;
  /** Present for local_connector adapters. */
  local?: LocalConnectorClient;
  signal?: AbortSignal;
}

export interface AccountIdentity {
  externalAccountId: string;
  displayName: string;
  grantedPermissions: string[];
  /** For adapters with connectionHost: the host the provider confirms this account lives on. Must equal the requested host. */
  accountHost?: string;
  metadata?: Record<string, JsonValue>;
  credentialExpiresAt?: string;
}

export interface SourceRecordInput {
  objectType: string;
  externalId: string;
  payload: JsonValue;
  completeness: Completeness;
  state?: SourceState;
  sourceCreatedAt?: string;
  sourceUpdatedAt?: string;
  sourceVersion?: string;
  provenance?: Record<string, JsonValue>;
}

export interface PageRequest {
  dataset: string;
  mode: CollectionMode;
  cursor: JsonValue | null;
  /** Incremental high-water mark from the previous complete run, or a range start. */
  since?: string;
  until?: string;
  pageSize: number;
  /** Stable key for this page position within this run; use as the idempotency key for asynchronous task submission. */
  positionKey: string;
}

export interface PageResult {
  records: SourceRecordInput[];
  /** null means the provider says the collection is finished. */
  nextCursor: JsonValue | null;
  /**
   * The provider has not produced this page yet (e.g. a Bridge task still running).
   * The engine stores nextCursor as the pending position, releases the worker and calls again after retryAfterMs.
   * records must be empty.
   */
  pending?: { retryAfterMs: number; reason: string };
  page?: { number: number; totalPages?: number };
  expectedTotal?: number;
  hasMore?: boolean;
  truncated?: boolean;
  /** Why the page is truncated (bounded, no record data); becomes the run issue detail. */
  truncatedReason?: string;
  /** The source changed during this scan. The run is incomplete and cannot replace complete evidence. */
  sourceChanged?: { reason: string };
  apiVersion?: string;
  /** High-water mark to store when this run completes (incremental datasets). */
  syncToken?: string;
}

export interface DocumentResult {
  filename: string;
  mediaType: string;
  /** Exact original bytes. */
  bytes: Uint8Array;
  /** Provider-stated checksum, verified before storing when present. */
  checksum?: { algorithm: "sha256" | "md5"; value: string };
}

/** Callback evidence is protocol-specific; callback URLs and arbitrary fields never identify an account. */
export type OAuthCallbackInfo =
  | { kind: "standard" }
  | { kind: "shopify"; signedQuery: string }
  | { kind: "zoho"; location?: string; accountsServer?: string };

export interface ResearchAdapter {
  manifest: AdapterManifest;
  /** Verify credentials and return the external account identity. Must not mutate provider data. */
  validate(ctx: AdapterContext): Promise<AccountIdentity>;
  fetchPage(ctx: AdapterContext, request: PageRequest): Promise<PageResult>;
  fetchRecord?(ctx: AdapterContext, dataset: string, externalId: string): Promise<SourceRecordInput | null>;
  fetchDocument?(ctx: AdapterContext, record: { dataset: string; externalId: string }): Promise<DocumentResult | null>;
  /** Datasets that depend on the connected account (custom objects, report types, ad accounts). */
  discoverDatasets?(ctx: AdapterContext): Promise<DatasetDescriptor[]>;
  health?(ctx: AdapterContext): Promise<{ ok: boolean; detail: string }>;
  /** Exchange a refresh token. Returns replacement credentials. */
  refreshCredentials?(ctx: AdapterContext): Promise<{ credentials: Credentials; expiresAt?: string }>;
  revoke?(ctx: AdapterContext): Promise<void>;
  oauth?: {
    callbackKind?: OAuthCallbackInfo["kind"];
    /** Enumerate only accounts returned by an authenticated provider request, before an account is selected. */
    listAccounts?(ctx: AdapterContext): Promise<AccountIdentity[]>;
    authorizationUrl(input: { state: string; redirectUri: string; codeChallenge: string; host: string | null; trialStage?: "identity" | "collection" }): string;
    exchangeCode(input: { code: string; callback?: OAuthCallbackInfo; redirectUri: string; codeVerifier: string; http: HttpClient; host: string | null; trialStage?: "identity" | "collection" }): Promise<{ credentials: Credentials; expiresAt?: string }>;
  };
}

export class ResearchError extends Error {
  constructor(message: string, readonly code: string, readonly status = 400) {
    super(message);
  }
}
export class AuthorizationRequired extends ResearchError {
  constructor(message = "Provider authorization is invalid or expired") { super(message, "authorization_required", 401); }
}
export class RateLimited extends ResearchError {
  constructor(readonly retryAfterMs: number) { super("Provider rate limit", "rate_limited", 429); }
}
export class TransientProviderError extends ResearchError {
  constructor(message: string) { super(message, "transient", 503); }
}
export class InvalidProviderResponse extends ResearchError {
  constructor(message: string) { super(message, "invalid_response", 502); }
}
export class MutationBlocked extends ResearchError {
  constructor(message: string) { super(message, "mutation_blocked", 403); }
}
export class AccessDenied extends ResearchError {
  constructor(message = "Not authorized for this research scope") { super(message, "access_denied", 403); }
}

const KEY = /^[a-z][a-z0-9_.:-]{1,63}$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export function validateDataset(d: DatasetDescriptor): string[] {
  const p: string[] = [];
  if (!KEY.test(d.key)) p.push(`dataset key "${d.key}" invalid`);
  if (!d.objectTypes?.length) p.push(`${d.key}: objectTypes required`);
  if (!(d.pagination?.maxPageSize >= 1 && d.pagination.maxPageSize <= 1000)) p.push(`${d.key}: maxPageSize must be 1..1000`);
  if (!d.identity?.field || !d.history || !d.incremental || !d.deletion || !d.consistency || !d.listCompleteness) p.push(`${d.key}: identity, history, incremental, deletion, consistency and listCompleteness are required`);
  if (d.history?.rangeSupported !== undefined && typeof d.history.rangeSupported !== "boolean") p.push(`${d.key}: history.rangeSupported must be boolean when declared`);
  for (const cap of d.businessCapabilities ?? []) {
    if (!BUSINESS_CAPABILITIES.includes(cap?.capability) || cap.support !== "declared") p.push(`${d.key}: businessCapabilities entries must be declared technical capabilities`);
  }
  return p;
}

/**
 * Structural checks run at registration. Declared capabilities must match implemented methods,
 * so an adapter cannot claim (or hide) incremental, document, discovery or OAuth support.
 */
export function validateAdapter(a: ResearchAdapter): string[] {
  const m = a.manifest;
  const problems: string[] = [];
  if (!KEY.test(m.id)) problems.push(`id "${m.id}" must be lowercase [a-z0-9_.:-]`);
  if (m.contractVersion !== RESEARCH_CONTRACT_VERSION) problems.push(`contractVersion must be ${RESEARCH_CONTRACT_VERSION}`);
  if (!m.datasets.length && m.kind !== "file" && !m.capabilities.discoverDatasets) problems.push("declare datasets or implement discoverDatasets");
  if (m.kind === "api" && !m.endpoints.length) problems.push("api adapters must declare endpoints");
  for (const e of m.endpoints) {
    if (e.host !== "{connection}" && !HOST.test(e.host)) problems.push(`endpoint host "${e.host}" must be an exact hostname`);
    if (e.host === "{connection}" && !m.connectionHost) problems.push("{connection} endpoints need a connectionHost declaration");
    if (!e.path.startsWith("/") || /[?#*]/.test(e.path)) problems.push(`endpoint path "${e.path}" must be an absolute template without query or wildcards`);
    if (e.method === "POST" && e.purpose !== "auth" && !e.assertReadOnly) problems.push(`POST ${e.path} needs purpose "auth" or assertReadOnly`);
  }
  if (m.connectionHost) {
    const parts = m.connectionHost.pattern.split("{label}");
    if (parts.length !== 2 || !parts[1].startsWith(".") || !HOST.test(`x${parts[1]}`)) problems.push("connectionHost.pattern must look like {label}.provider-domain.tld");
    try { new RegExp(m.connectionHost.label); } catch { problems.push("connectionHost.label must be a regular expression"); }
    if (!m.connectionHost.label.startsWith("^") || !m.connectionHost.label.endsWith("$")) problems.push("connectionHost.label must be anchored (^…$)");
  }
  if (m.kind === "local_connector" && !m.localTasks?.length) problems.push("local_connector adapters must declare localTasks");
  if (m.rateLimit.requestsPerSecond <= 0 || m.rateLimit.maxRetries < 0) problems.push("rateLimit must be positive");
  for (const id of m.identifierSemantics ?? []) {
    if (id.kind !== "provider_id" || !/^[A-Za-z0-9_$-]+(?:\[\])?(?:\.[A-Za-z0-9_$-]+(?:\[\])?)*$/.test(id.path)) problems.push("identifierSemantics needs an exact source path and provider_id kind");
    if (id.pattern.length > 120 || !id.pattern.startsWith("^") || !id.pattern.endsWith("$")) problems.push("identifier pattern must be anchored and at most 120 characters");
    try { new RegExp(id.pattern); } catch { problems.push("identifier pattern must be a valid regular expression"); }
  }
  const seen = new Set<string>();
  for (const d of m.datasets) {
    problems.push(...validateDataset(d));
    if (seen.has(d.key)) problems.push(`duplicate dataset ${d.key}`);
    seen.add(d.key);
  }
  const caps: Array<[keyof AdapterManifest["capabilities"], boolean]> = [
    ["oauth", !!a.oauth], ["fetchRecord", !!a.fetchRecord], ["documents", !!a.fetchDocument], ["health", !!a.health], ["revoke", !!a.revoke], ["discoverDatasets", !!a.discoverDatasets],
  ];
  for (const [cap, implemented] of caps) {
    if (m.capabilities[cap] && !implemented) problems.push(`capability ${cap} is declared but not implemented`);
    if (!m.capabilities[cap] && implemented) problems.push(`${cap} is implemented but not declared`);
  }
  if (m.capabilities.oauth && m.auth.method !== "oauth2") problems.push("oauth capability requires auth.method oauth2");
  if (m.datasets.some((d) => d.documents) && !m.capabilities.documents) problems.push("a dataset declares documents but the adapter has no fetchDocument");
  return problems;
}
