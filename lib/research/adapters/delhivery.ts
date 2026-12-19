/** Documented Delhivery B2C protocol. Live execution stays behind the shared authorization/egress gates. */
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AdapterContext, type Credentials, type HttpResponse, type PageRequest, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import { canonicalJson, isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";
import type { ReportDerivedShipmentCohort } from "./logistics-reports";

export const DELHIVERY_OFFICIAL_HOST = "track.delhivery.com";
export const DELHIVERY_HOST = DELHIVERY_OFFICIAL_HOST;
export const DELHIVERY_FIXTURE_HOST = "delhivery.synthetic.test";
export const DELHIVERY_TRACK_PATH = "/api/v1/packages/json/";
export const DELHIVERY_COHORT_MAX_BYTES = 4096;
type Obj = Record<string, JsonValue>;
export interface DelhiveryAdapterOptions { cohort?: ReportDerivedShipmentCohort; expectedClient?: string; synthetic?: boolean; staging?: boolean }
/** Documented Delhivery B2C staging base URL. Production paths are identical apart from this host. */
export const DELHIVERY_STAGING_HOST = "staging-express.delhivery.com";
const valueText = (v: JsonValue | undefined): string | undefined => v instanceof RawNumber ? v.source : typeof v === "string" ? v : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : undefined;
const plainText = (v: unknown, max = 256): v is string => typeof v === "string" && v.length > 0 && v.length <= max && v === v.trim() && !/[\u0000-\u001f\u007f]/.test(v);
const reference = (v: unknown): v is string => plainText(v) && v.length >= 6;

function check(res: HttpResponse): Obj {
  if (res.status === 401 || res.status === 403) throw new AuthorizationRequired("Delhivery credential rejected or account/IP blocked; authorization or WAF review required");
  if (res.status === 429) {
    const retry = Number(res.headers["retry-after"] ?? "30");
    throw new RateLimited(Number.isFinite(retry) && retry >= 0 ? Math.min(retry * 1000, 3_600_000) : 30_000);
  }
  if (res.status >= 500) throw new TransientProviderError(`Delhivery returned ${res.status}`);
  if (res.status !== 200) throw new InvalidProviderResponse(`Delhivery returned ${res.status}`);
  let body: JsonValue;
  try { body = parseLossless(res.text); } catch { throw new InvalidProviderResponse("Delhivery returned malformed JSON"); }
  if (!isPlainObject(body)) throw new InvalidProviderResponse("Delhivery body must be an object");
  return body as Obj;
}

/** The shared tenant-scoped file workflow must rederive this descriptor from the stored original before use. */
function cohortFrom(value: unknown, ctx: AdapterContext, credentials: Credentials): ReportDerivedShipmentCohort {
  if (!isPlainObject(value) || value.provider !== "delhivery" || value.tenantId !== ctx.connection.tenantId || value.accountId !== credentials.account_id || value.clientName !== credentials.client_name || value.authorizationRef !== credentials.account_authorization_reference)
    throw new AuthorizationRequired("Delhivery report cohort tenant/account/client/authorization reference mismatch");
  const report = value.report;
  if (!isPlainObject(report) || !reference(report.documentId) || typeof report.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(report.sha256) || !plainText(report.filename, 512) || !isPlainObject(report.period) || !plainText(report.period.from) || !plainText(report.period.to) || !plainText(report.timezone, 100) || !plainText(report.currency, 8) || (report.generatedAt !== null && !plainText(report.generatedAt)))
    throw new InvalidProviderResponse("Delhivery cohort requires original report document/hash/period/timezone/currency provenance");
  if (!["authorized_report_rows_only", "selected_report_partition"].includes(String(value.coverage)) || !Array.isArray(value.shipments) || value.shipments.length > 100)
    throw new InvalidProviderResponse("Delhivery cohort is a bounded authorized report partition, never complete merchant history");
  if (!isPlainObject(value.partition) || !Number.isSafeInteger(value.partition.index) || !Number.isSafeInteger(value.partition.total) || (value.partition.index as number) < 1 || (value.partition.index as number) > (value.partition.total as number) || value.partition.selectedAwbs !== value.shipments.length)
    throw new InvalidProviderResponse("Delhivery report partition metadata missing or inconsistent");
  const full = value.fullReport;
  if (!isPlainObject(full) || ![full.interpretedRows, full.usableAwbRows, full.distinctAwbs].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0) || (full.distinctAwbs as number) < value.shipments.length || (full.usableAwbRows as number) < (full.distinctAwbs as number) || (full.interpretedRows as number) < (full.usableAwbRows as number)) throw new InvalidProviderResponse("Delhivery report coverage counts missing or inconsistent");
  if (value.coverage === "authorized_report_rows_only" && (value.partition.index !== 1 || value.partition.total !== 1 || value.shipments.length !== full.distinctAwbs)) throw new InvalidProviderResponse("A selected subset must declare selected_report_partition coverage");
  const seen = new Set<string>();
  for (const row of value.shipments) {
    if (!isPlainObject(row) || typeof row.awb !== "string" || !/^\d{8,30}$/.test(row.awb) || seen.has(row.awb) || !Array.isArray(row.rowReferences) || !row.rowReferences.length || row.rowReferences.some(ref => !isPlainObject(ref) || !plainText(ref.sheet, 128) || !Number.isSafeInteger(ref.row) || (ref.row as number) < 1))
      throw new InvalidProviderResponse("Delhivery report cohort requires unique AWBs with original sheet/row references");
    seen.add(row.awb);
  }
  if (new TextEncoder().encode(canonicalJson(value)).byteLength > DELHIVERY_COHORT_MAX_BYTES) throw new InvalidProviderResponse("Delhivery report cohort exceeds shared credential bound; select a smaller report partition");
  return value as unknown as ReportDerivedShipmentCohort;
}

/** Genuine and synthetic variants share request construction and native parsing. Only the fixture variant changes hostname/rate. */
export function createDelhiveryAdapter(options: DelhiveryAdapterOptions = {}): ResearchAdapter {
  const expectedClient = options.expectedClient;
  const configuredCohort = options.cohort ? parseLossless(canonicalJson(options.cohort)) : undefined;
  const synthetic = options.synthetic === true;
  const staging = options.staging === true && !synthetic;
  const host = synthetic ? DELHIVERY_FIXTURE_HOST : staging ? DELHIVERY_STAGING_HOST : DELHIVERY_OFFICIAL_HOST;
  function config(ctx: AdapterContext) {
    const creds = ctx.credentials;
    const token = creds.api_token;
    if (typeof token !== "string" || token.length < 8 || token.length > 4096 || !/^[A-Za-z0-9._~+/-]+$/.test(token)) throw new AuthorizationRequired("Delhivery API token missing or invalid");
    if (synthetic && !/^synthetic-delhivery-[a-z0-9-]+$/.test(token)) throw new AuthorizationRequired("Synthetic Delhivery adapter accepts fixture tokens only");
    if (ctx.connection.host) throw new AuthorizationRequired("Delhivery does not accept a caller-selected endpoint host");
    if ("known_awbs" in creds || "password" in creds || "email" in creds) throw new AuthorizationRequired("Delhivery accepts report-authorized cohorts and token-only credentials, not arbitrary AWBs or passwords");
    if (!plainText(creds.client_name, 128) || !plainText(creds.account_id, 128) || (expectedClient !== undefined && creds.client_name !== expectedClient)) throw new AuthorizationRequired("Configured Delhivery account/client does not match credential declaration");
    if (!reference(creds.account_authorization_reference)) throw new AuthorizationRequired("A separately verified merchant account/report authorization reference is required");
    if (!reference(creds.write_access_exception_reference)) throw new AuthorizationRequired("Static Delhivery tokens may authorize writes; an explicit reviewed write-capable credential exception reference is required");
    let raw = configuredCohort;
    if (raw !== undefined && creds.report_cohort !== undefined) {
      let submitted: JsonValue;
      try { submitted = parseLossless(creds.report_cohort); } catch { throw new InvalidProviderResponse("Delhivery report_cohort is malformed JSON"); }
      if (canonicalJson(submitted) !== canonicalJson(raw)) throw new AuthorizationRequired("Factory report cohort conflicts with the submitted report descriptor");
    }
    if (raw === undefined) {
      if (typeof creds.report_cohort !== "string" || new TextEncoder().encode(creds.report_cohort).byteLength > DELHIVERY_COHORT_MAX_BYTES) throw new InvalidProviderResponse("An authorized report-derived cohort within the shared credential bound is required");
      try { raw = parseLossless(creds.report_cohort); } catch { throw new InvalidProviderResponse("Delhivery report_cohort is malformed JSON"); }
    }
    const report = cohortFrom(raw, ctx, creds);
    const awbs = report.shipments.map(row => row.awb);
    return { token, client: creds.client_name, account: creds.account_id, awbs, report, cohort: canonicalJson(report) };
  }
  function bound(ctx: AdapterContext) {
    const c = config(ctx);
    if (ctx.connection.externalAccountId !== c.account) throw new AuthorizationRequired("Delhivery connection/account mismatch");
    return c;
  }
  async function tracking(ctx: AdapterContext, awbs: string[]): Promise<SourceRecordInput[]> {
    const c = config(ctx);
    if (!awbs.length || awbs.length > 50 || awbs.some(a => !c.awbs.includes(a))) throw new AuthorizationRequired("Tracking is limited to the report-authorized AWB cohort");
    const q = new URLSearchParams({ waybill: awbs.join(",") });
    const body = check(await ctx.http({ url: `https://${host}${DELHIVERY_TRACK_PATH}?${q}`, headers: { authorization: `Token ${c.token}`, "content-type": "application/json" } }));
    if (!Array.isArray(body.ShipmentData)) throw new InvalidProviderResponse("ShipmentData[] missing; no shipment history was enumerated");
    const seen = new Set<string>();
    return body.ShipmentData.map(entry => {
      if (!isPlainObject(entry) || !isPlainObject(entry.Shipment)) throw new InvalidProviderResponse("ShipmentData[].Shipment missing");
      const shipment = entry.Shipment as Obj;
      const awb = valueText(shipment.AWB);
      if (!awb || !awbs.includes(awb) || seen.has(awb)) throw new InvalidProviderResponse("Unexpected or repeated AWB in response");
      seen.add(awb);
      // Client is optional, not an invented provider-required response field.
      if (shipment.Client !== undefined && shipment.Client !== null && valueText(shipment.Client) !== c.client) throw new AuthorizationRequired("Delhivery response client conflicts with the authorized merchant report");
      if (shipment.Scans !== undefined && !Array.isArray(shipment.Scans)) throw new InvalidProviderResponse("Scans must be an array when exposed");
      const nativeStatus = isPlainObject(shipment.Status) ? shipment.Status as Obj : undefined;
      const status = typeof nativeStatus?.Status === "string" ? nativeStatus.Status.toLowerCase() : "";
      const sourceRow = c.report.shipments.find(row => row.awb === awb)!;
      if (sourceRow.orderReference !== undefined && shipment.ReferenceNo !== undefined && shipment.ReferenceNo !== null && valueText(shipment.ReferenceNo) !== sourceRow.orderReference) throw new AuthorizationRequired("Delhivery tracking order reference conflicts with the authorized report row");
      return {
        objectType: "shipment_tracking", externalId: awb, payload: entry as JsonValue, completeness: "partial" as const,
        ...(["canceled", "cancelled"].includes(status) || nativeStatus?.StatusType === "CN" ? { state: "cancelled" as const } : {}),
        provenance: { evidence_class: synthetic ? "synthetic_verified" : "provider_response_requires_authorized_execution", source_host: host, discovery: "authorized_report_cohort", account_authorization_reference: ctx.credentials.account_authorization_reference, write_access_exception_reference: ctx.credentials.write_access_exception_reference,
          report_document_id: c.report.report.documentId, report_sha256: c.report.report.sha256, report_filename: c.report.report.filename, report_period: c.report.report.period as unknown as JsonValue, report_timezone: c.report.report.timezone, report_currency: c.report.report.currency, report_generated_at: c.report.report.generatedAt, report_coverage: c.report.coverage, report_partition: c.report.partition as unknown as JsonValue, report_source_rows: sourceRow.rowReferences as unknown as JsonValue,
          client_identity_evidence: shipment.Client !== undefined && shipment.Client !== null ? "exposed_matching_Client" : "separately_verified_account_report_reference", event_order: "native_unchanged", event_timestamp_timezone: "preserved_as_received_unverified", merchant_history_complete: false },
      };
    });
  }
  function requestOffset(req: PageRequest, c: ReturnType<typeof config>) {
    if (req.dataset !== "known_awb_tracking") throw new InvalidProviderResponse(`Unsupported Delhivery dataset ${req.dataset}`);
    if (req.mode !== "full" || req.since || req.until) throw new InvalidProviderResponse("Delhivery has no conventional historical date enumeration/incremental feed; select the authorized report period");
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1 || req.pageSize > 50) throw new InvalidProviderResponse("Tracking batch size must be 1..50");
    if (req.cursor === null) return 0;
    if (!isPlainObject(req.cursor) || Object.keys(req.cursor).sort().join(",") !== "client,cohort,offset" || typeof req.cursor.client !== "string" || typeof req.cursor.cohort !== "string") throw new InvalidProviderResponse("Invalid report-AWB cohort cursor");
    if (req.cursor.client !== c.client) throw new AuthorizationRequired("Report-AWB cursor belongs to another client");
    if (req.cursor.cohort !== c.cohort) throw new InvalidProviderResponse("Report-AWB cohort or provenance changed; start a new full run");
    if (typeof req.cursor.offset !== "number" || !Number.isSafeInteger(req.cursor.offset) || req.cursor.offset < 0 || req.cursor.offset >= c.awbs.length) throw new InvalidProviderResponse("Invalid report-AWB cohort offset");
    return req.cursor.offset;
  }
  const adapter: ResearchAdapter = {
    manifest: {
      id: synthetic ? "synthetic.delhivery" : staging ? "delhivery.staging" : "delhivery", displayName: synthetic ? "Delhivery (synthetic fixture transport)" : staging ? "Delhivery research (staging origin)" : "Delhivery research", adapterVersion: "0.2.0", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic, kind: "api",
      auth: { method: "token", requiredPermissions: [], readOnlyCredentials: "no", credentialFields: ["api_token", "account_id", "client_name", "account_authorization_reference", "write_access_exception_reference", "report_cohort"], notes: "Static account/environment-scoped B2C token; no scope introspection or universally documented self-account endpoint. Require verified report/account authorization plus explicit write-capable exception; merchant passwords are not stored." },
      endpoints: [{ host, method: "GET", path: DELHIVERY_TRACK_PATH, query: ["waybill"] }],
      rateLimit: synthetic ? { requestsPerSecond: 1000, maxRetries: 2, baseBackoffMs: 10 } : { requestsPerSecond: 2, maxRetries: 3, baseBackoffMs: 30_000 },
      capabilities: { oauth: false, fetchRecord: true, documents: false, health: true, revoke: false, discoverDatasets: false },
      datasets: [{ key: "known_awb_tracking", label: "Authorized report AWB tracking (selected report coverage)", objectTypes: ["shipment_tracking"], identity: { field: "Shipment.AWB", semantics: "AWB scoped to authorized report account/client and connection; order references are not shipment identities", scope: "account" }, pagination: { kind: "offset", maxPageSize: 50, reportsTotal: false }, history: { available: false, note: "Only scans for authorized report/partition AWBs. Conventional merchant-wide enumeration and scan retention not established. MCP discovery only." }, incremental: { supported: false, note: "Repeat the report cohort to observe changes; no complete change feed or unreported-AWB discovery." }, deletion: { semantics: "unknown", note: "Missing AWBs may mean no manifestation, access restriction or unavailable evidence; absence never proves deletion." }, listCompleteness: "partial", consistency: "none" }],
      sensitivePaths: ["Shipment.Consignee", "Shipment.Sender", "Shipment.ReturnAddress", "Shipment.DeliveryAddress", "Shipment.Scans[].ScanDetail.Instructions", "Shipment.Status.Instructions", "Shipment.Scans[].ScanDetail.ScannedLocation", "Shipment.Status.StatusLocation"],
      limitations: ["No live merchant execution verified; the shared provider and egress gates remain required.", "Merchant authorization references must be verified against the original uploaded report by the shared tenant-scoped workflow; the adapter cannot inspect the file store.", "A report partition is not complete merchant history. Report hash, row references, account and ordered AWBs bind each resumable cursor.", "Client is optional. Missing Client relies on separately verified report authorization, never an API-verified native account ID.", "Static credentials can authorize writes; an explicit reviewed exception reference is required.", "Scans remain native arrays with duplicates and timestamps. No inferred intermediate scans, customer conduct or saleable stock.", "COD amount/delivery is not collection/remittance/bank receipt; historical financial evidence uses separately interpreted authorized reports.", "No MCP execution, booking, cancellation, NDR action, pickup scheduling, refresh-token exchange or unrestricted document URL retrieval."],
    },
    async validate(ctx) {
      const c = config(ctx);
      if (!c.awbs.length) throw new AuthorizationRequired("Empty authorized report can be inspected, but cannot validate the Delhivery token/account through tracking");
      const rows = await tracking(ctx, [c.awbs[0]]);
      if (rows.length !== 1) throw new AuthorizationRequired("Report validation AWB inaccessible; merchant token/account access is not established");
      const payload = rows[0].payload as Obj;
      const clientObserved = isPlainObject(payload.Shipment) && payload.Shipment.Client !== undefined && payload.Shipment.Client !== null;
      return { externalAccountId: c.account, displayName: c.client, grantedPermissions: [], metadata: { evidence_class: synthetic ? "synthetic_verified" : "documented_only_until_authorized_live_verification", identity_basis: clientObserved ? "matching_exposed_Client_and_authorized_report" : "separately_verified_account_report_reference_and_token_bound_AWB_access", native_account_id_verified_by_api: false, scope_introspection: "unavailable", report_document_id: c.report.report.documentId, report_sha256: c.report.report.sha256, report_coverage: c.report.coverage, report_awb_count: c.awbs.length, history_enumeration: false, write_access_exception_reference: ctx.credentials.write_access_exception_reference } };
    },
    async fetchPage(ctx, req) {
      const c = bound(ctx);
      const offset = requestOffset(req, c);
      if (!c.awbs.length) return { records: [], nextCursor: null, apiVersion: "b2c-v1" };
      const batch = c.awbs.slice(offset, offset + req.pageSize);
      const records = await tracking(ctx, batch);
      const next = offset + batch.length;
      return { records, nextCursor: next < c.awbs.length ? { client: c.client, cohort: c.cohort, offset: next } : null, hasMore: next < c.awbs.length, truncated: records.length < batch.length, apiVersion: "b2c-v1" };
    },
    async fetchRecord(ctx, dataset, awb) {
      const c = bound(ctx);
      if (dataset !== "known_awb_tracking" || !c.awbs.includes(awb)) throw new AuthorizationRequired("Only report-authorized tracking AWBs can be retrieved");
      return (await tracking(ctx, [awb]))[0] ?? null;
    },
    async health(ctx) { bound(ctx); await adapter.validate(ctx); return { ok: true, detail: "Authorized report-cohort tracking checked; no complete history or native account-ID proof implied" }; },
  };
  return adapter;
}
export const delhivery = createDelhiveryAdapter();
export const syntheticDelhivery = createDelhiveryAdapter({ synthetic: true });
/** Fixed staging-origin variant for the first account-specific trial. It never falls back to production. */
export const delhiveryStaging = createDelhiveryAdapter({ staging: true });
