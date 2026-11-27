/**
 * Threadflo research adapter contract, version 1.
 *
 * Every provider (Tally, Shopify, Zoho, Razorpay, Shiprocket, Delhivery, Meta Ads, files, …)
 * implements ResearchAdapter. Core collection, storage, profiling and comparison code depends
 * only on this file. Breaking changes require RESEARCH_CONTRACT_VERSION to change and a
 * migration note in docs/integrations/research/02-adapter-contract.md.
 */
import type { JsonValue } from "./json";

export const RESEARCH_CONTRACT_VERSION = "1";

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
  pagination: { kind: "cursor" | "page" | "offset" | "collection" | "none"; maxPageSize: number; reportsTotal: boolean };
  history: { available: boolean; earliest?: string; note: string };
  incremental:
    | { supported: false; note: string }
    | { supported: true; kind: "updated_since" | "change_cursor"; deletions: "tombstones" | "status_field" | "not_exposed"; note: string };
  deletion: { semantics: "tombstone" | "status_field" | "invisible" | "unknown"; note: string };
  /** Completeness of records returned by a list page. */
  listCompleteness: Completeness;
  /** What a full run can guarantee. Providers without snapshots must say "none". */
  consistency: "snapshot" | "per_page" | "none";
  documents?: boolean;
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
    /** Whether the provider can issue credentials that cannot write. If not, the request allowlist is the only guard. */
    readOnlyCredentials: "yes" | "no" | "unknown";
    /** Names of credential inputs for non-OAuth methods (shown as password fields; never echoed back). */
    credentialFields?: string[];
    notes?: string;
  };
  /** Exact hostnames this adapter may contact. Nothing else is reachable. */
  allowedHosts: string[];
  /** POST endpoints used only for authentication lifecycle (token exchange/refresh/revoke). */
  authEndpoints?: Array<{ host: string; path: string }>;
  /** POST endpoints that are reads (e.g. GraphQL queries). assertReadOnly must throw for any mutation body. */
  readPostEndpoints?: Array<{ host: string; path: string; assertReadOnly: (body: string) => void }>;
  rateLimit: { requestsPerSecond: number; maxRetries: number; baseBackoffMs: number };
  capabilities: {
    oauth: boolean;
    fetchRecord: boolean;
    documents: boolean;
    health: boolean;
    revoke: boolean;
    discoverDatasets: boolean;
  };
  datasets: DatasetDescriptor[];
  /** Field paths (dot notation, [] for array elements) that are always masked by default. */
  sensitivePaths: string[];
  limitations: string[];
}

export interface HttpRequest {
  method?: "GET" | "HEAD" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** "auth" is only valid for manifest.authEndpoints. */
  purpose?: "read" | "auth";
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}
export type HttpClient = (request: HttpRequest) => Promise<HttpResponse>;

export type Credentials = Record<string, string>;

export interface AdapterContext {
  connection: { id: string; tenantId: string; externalAccountId: string };
  credentials: Credentials;
  /** The only network path available to adapters. Enforces host allowlist, read-only methods, SSRF and size limits. */
  http: HttpClient;
  signal?: AbortSignal;
}

export interface AccountIdentity {
  externalAccountId: string;
  displayName: string;
  grantedPermissions: string[];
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
}

export interface PageResult {
  records: SourceRecordInput[];
  /** null means the provider says the collection is finished. */
  nextCursor: JsonValue | null;
  page?: { number: number; totalPages?: number };
  expectedTotal?: number;
  hasMore?: boolean;
  truncated?: boolean;
  apiVersion?: string;
  /** High-water mark to store when this run completes (incremental datasets). */
  syncToken?: string;
}

export interface DocumentResult {
  filename: string;
  mediaType: string;
  bytes: Uint8Array;
}

export interface ResearchAdapter {
  manifest: AdapterManifest;
  /** Verify credentials and return the external account identity. Must not mutate provider data. */
  validate(ctx: AdapterContext): Promise<AccountIdentity>;
  fetchPage(ctx: AdapterContext, request: PageRequest): Promise<PageResult>;
  fetchRecord?(ctx: AdapterContext, dataset: string, externalId: string): Promise<SourceRecordInput | null>;
  fetchDocument?(ctx: AdapterContext, record: { dataset: string; externalId: string }): Promise<DocumentResult | null>;
  health?(ctx: AdapterContext): Promise<{ ok: boolean; detail: string }>;
  /** Exchange a refresh token. Returns replacement credentials. */
  refreshCredentials?(ctx: AdapterContext): Promise<{ credentials: Credentials; expiresAt?: string }>;
  revoke?(ctx: AdapterContext): Promise<void>;
  oauth?: {
    authorizationUrl(input: { state: string; redirectUri: string; codeChallenge: string }): string;
    exchangeCode(input: { code: string; redirectUri: string; codeVerifier: string; http: HttpClient }): Promise<{ credentials: Credentials; expiresAt?: string }>;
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

/** Structural checks run at registration and by the contract test kit. */
export function validateManifest(m: AdapterManifest): string[] {
  const problems: string[] = [];
  if (!KEY.test(m.id)) problems.push(`id "${m.id}" must be lowercase [a-z0-9_.:-]`);
  if (m.contractVersion !== RESEARCH_CONTRACT_VERSION) problems.push(`contractVersion must be ${RESEARCH_CONTRACT_VERSION}`);
  if (!m.datasets.length && m.kind !== "file") problems.push("declare at least one dataset");
  if (m.kind === "api" && !m.allowedHosts.length) problems.push("api adapters must declare allowedHosts");
  for (const h of m.allowedHosts) if (!/^[a-z0-9.-]+$/.test(h) || h.startsWith(".")) problems.push(`allowedHost "${h}" must be an exact hostname`);
  if (m.rateLimit.requestsPerSecond <= 0 || m.rateLimit.maxRetries < 0) problems.push("rateLimit must be positive");
  const seen = new Set<string>();
  for (const d of m.datasets) {
    if (!KEY.test(d.key)) problems.push(`dataset key "${d.key}" invalid`);
    if (seen.has(d.key)) problems.push(`duplicate dataset ${d.key}`);
    seen.add(d.key);
    if (!d.objectTypes.length) problems.push(`${d.key}: objectTypes required`);
    if (d.pagination.maxPageSize < 1 || d.pagination.maxPageSize > 1000) problems.push(`${d.key}: maxPageSize must be 1..1000`);
  }
  if (m.capabilities.oauth && m.auth.method !== "oauth2") problems.push("oauth capability requires auth.method oauth2");
  return problems;
}
