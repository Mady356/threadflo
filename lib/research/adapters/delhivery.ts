/**
 * Delhivery B2C read-path prototype. SYNTHETIC ONLY: the real hostname is never
 * allowlisted. Known AWBs are an explicitly supplied cohort, not discovery.
 */
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AdapterContext, type HttpResponse, type PageRequest, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

export const DELHIVERY_HOST = "delhivery.synthetic.test";
export const DELHIVERY_OFFICIAL_HOST = "track.delhivery.com";
export const DELHIVERY_TRACK_PATH = "/api/v1/packages/json/";

type Obj = Record<string, JsonValue>;
export interface DelhiveryFixtureOptions { knownAwbs?: string[]; expectedClient?: string; validationAwb?: string }
const valueText = (v: JsonValue | undefined): string | undefined => v instanceof RawNumber ? v.source : typeof v === "string" ? v : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : undefined;

function check(res: HttpResponse): Obj {
  if (res.status === 401 || res.status === 403) throw new AuthorizationRequired("Delhivery credential rejected or account/IP blocked; do not retry as an unscoped account");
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

/** Options can configure test cohorts; none provide merchant authorization. */
export function createDelhiveryAdapter(options: DelhiveryFixtureOptions = {}): ResearchAdapter {
  const expectedClient = options.expectedClient;
  const configuredAwbs = options.knownAwbs?.slice();
  const validationAwb = options.validationAwb;
  function config(ctx: AdapterContext) {
    const token = ctx.credentials.api_token;
    if (!/^synthetic-delhivery-[a-z0-9-]+$/.test(token ?? "")) throw new AuthorizationRequired("Only synthetic Delhivery fixture credentials are accepted in this phase");
    if (ctx.connection.host) throw new AuthorizationRequired("Delhivery fixtures do not accept a caller-selected host");
    if (expectedClient !== undefined && ctx.credentials.client_name !== expectedClient) throw new AuthorizationRequired("Configured Delhivery client does not match credential client declaration");
    const client = expectedClient ?? ctx.credentials.client_name;
    if (!client || !/^SYN-[A-Z0-9-]{1,80}$/.test(client)) throw new AuthorizationRequired("Synthetic expected client identity is required");
    const awbs = configuredAwbs ?? (ctx.credentials.known_awbs ?? "").split(",").filter(Boolean);
    if (!awbs.length || awbs.length > 10_000 || awbs.some((a) => !/^\d{8,30}$/.test(a)) || new Set(awbs).size !== awbs.length) throw new InvalidProviderResponse("Provide 1..10000 unique decimal known AWBs; this is not merchant history discovery");
    // Exact ordered cohort identity avoids a non-cryptographic hash collision and
    // never treats a changed/reordered list as the same resumable population.
    return { token, client, awbs, cohort: awbs.join(",") };
  }
  function bound(ctx: AdapterContext) {
    const c = config(ctx);
    if (ctx.connection.externalAccountId !== c.client) throw new AuthorizationRequired("Delhivery connection/client mismatch");
    return c;
  }
  async function tracking(ctx: AdapterContext, awbs: string[], expectedClient: string): Promise<SourceRecordInput[]> {
    const c = config(ctx);
    if (!awbs.length || awbs.length > 50 || awbs.some((a) => !c.awbs.includes(a))) throw new InvalidProviderResponse("Tracking is limited to the explicitly authorized known-AWB cohort");
    const q = new URLSearchParams({ waybill: awbs.join(",") });
    const body = check(await ctx.http({ url: `https://${DELHIVERY_HOST}${DELHIVERY_TRACK_PATH}?${q}`, headers: { authorization: `Token ${c.token}` } }));
    if (!Array.isArray(body.ShipmentData)) throw new InvalidProviderResponse("ShipmentData[] missing; no shipment history was enumerated");
    const seen = new Set<string>();
    return body.ShipmentData.map((entry) => {
      if (!isPlainObject(entry) || !isPlainObject(entry.Shipment)) throw new InvalidProviderResponse("ShipmentData[].Shipment missing");
      const shipment = entry.Shipment as Obj;
      const awb = valueText(shipment.AWB);
      if (!awb || !awbs.includes(awb) || seen.has(awb)) throw new InvalidProviderResponse("Unexpected or repeated AWB in response");
      seen.add(awb);
      // Client is deliberately exercised by fixtures. Its population in live B2C
      // tracking is NOT claimed. A missing/ambiguous identity fails closed.
      if (valueText(shipment.Client) !== expectedClient) throw new AuthorizationRequired("Client evidence missing or mismatched; merchant identity cannot be validated");
      if (shipment.Scans !== undefined && !Array.isArray(shipment.Scans)) throw new InvalidProviderResponse("Scans must be an array when exposed");
      const nativeStatus = isPlainObject(shipment.Status) ? shipment.Status as Obj : undefined;
      return {
        objectType: "shipment_tracking", externalId: awb, payload: entry as JsonValue, completeness: "partial" as const,
        ...(nativeStatus?.Status === "Canceled" || nativeStatus?.Status === "Cancelled" ? { state: "cancelled" as const } : {}),
        provenance: { evidence: "synthetic", source_host: DELHIVERY_OFFICIAL_HOST, discovery: "supplied_awb_cohort", client_identity_evidence: "synthetic_response_Client", event_order: "native_unchanged", event_timestamp_timezone: "preserved_as_received_unverified", history_complete: false },
      };
    });
  }
  function requestOffset(req: PageRequest, c: ReturnType<typeof config>) {
    if (req.dataset !== "known_awb_tracking") throw new InvalidProviderResponse(`Unsupported Delhivery dataset ${req.dataset}`);
    if (req.mode !== "full" || req.since || req.until) throw new InvalidProviderResponse("Delhivery tracking has no historical date enumeration or incremental feed in this adapter");
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1 || req.pageSize > 50) throw new InvalidProviderResponse("Tracking batch size must be 1..50");
    if (req.cursor === null) return 0;
    if (!isPlainObject(req.cursor) || Object.keys(req.cursor).sort().join(",") !== "client,cohort,offset" || typeof req.cursor.client !== "string" || typeof req.cursor.cohort !== "string") throw new InvalidProviderResponse("Invalid known-AWB cohort cursor");
    if (req.cursor.client !== c.client) throw new AuthorizationRequired("Known-AWB cursor belongs to another client");
    if (req.cursor.cohort !== c.cohort) throw new InvalidProviderResponse("Known-AWB cohort changed or reordered; start a new full run instead of resuming an old cursor");
    if (typeof req.cursor.offset !== "number" || !Number.isSafeInteger(req.cursor.offset) || req.cursor.offset < 0 || req.cursor.offset >= c.awbs.length) throw new InvalidProviderResponse("Invalid known-AWB cohort offset");
    return req.cursor.offset;
  }

  const adapter: ResearchAdapter = {
    manifest: {
      id: "delhivery", displayName: "Delhivery (synthetic research)", adapterVersion: "0.1.0", contractVersion: RESEARCH_CONTRACT_VERSION,
      synthetic: true, kind: "api",
      auth: { method: "token", requiredPermissions: [], readOnlyCredentials: "no", credentialFields: ["api_token", "client_name", "known_awbs"], notes: "Fixture credentials only. Official B2C tokens are static per client/environment and also authorize mutation APIs; no token scope introspection or universally populated merchant identity endpoint is verified." },
      endpoints: [{ host: DELHIVERY_HOST, method: "GET", path: DELHIVERY_TRACK_PATH, query: ["waybill"] }],
      rateLimit: { requestsPerSecond: 2, maxRetries: 3, baseBackoffMs: 30_000 },
      capabilities: { oauth: false, fetchRecord: true, documents: false, health: true, revoke: false, discoverDatasets: false },
      datasets: [{
        key: "known_awb_tracking", label: "Known AWB tracking (cohort only)", objectTypes: ["shipment_tracking"],
        identity: { field: "Shipment.AWB", semantics: "AWB scoped to merchant/client and connection; order references are not shipment identities", scope: "account" },
        pagination: { kind: "offset", maxPageSize: 50, reportsTotal: false },
        history: { available: false, note: "Only scans returned for explicitly supplied known AWBs. No conventional API historical enumeration/retention guarantee verified. MCP shipment search is discovery only." },
        incremental: { supported: false, note: "Repeat the known cohort to observe changes; no complete change feed or missing-AWB discovery." },
        deletion: { semantics: "unknown", note: "Missing AWB may mean access restriction, no manifestation or missing history; absence does not prove deletion." },
        listCompleteness: "partial", consistency: "none",
      }],
      sensitivePaths: ["Shipment.Consignee", "Shipment.Sender", "Shipment.ReturnAddress", "Shipment.DeliveryAddress", "Shipment.Scans[].ScanDetail.Instructions", "Shipment.Status.Instructions", "Shipment.Scans[].ScanDetail.ScannedLocation", "Shipment.Status.StatusLocation"],
      limitations: [
        "Synthetic verified only; all real hosts are unreachable under this manifest. No merchant authorization or live API result exists.",
        "Batches paginate a caller-supplied AWB cohort, never a merchant's full shipment history. Cursors bind the exact ordered cohort; changes require a new full run. Missing requested AWBs set truncated=true.",
        "Client evidence is a synthetic fixture field; missing client evidence fails closed pending verified provider account identity support.",
        "Scans remain in source order with duplicates and native time strings; missing intermediate events are not inferred.",
        "Forward/reverse status is a courier claim; RTO and post-delivery customer return need explicit relationship evidence and neither makes stock saleable.",
        "COD amount or delivered status does not prove cash collection, remittance or bank receipt. Costs, invoices, disputes and wallet exports use separate authorized source evidence.",
        "No MCP execution, NDR action, shipment booking/cancellation, pickup scheduling, token refresh, wallet mutation or generated document request is implemented.",
      ],
    },
    async validate(ctx) {
      const c = config(ctx);
      const validation = validationAwb ?? c.awbs[0];
      const rows = await tracking(ctx, [validation], c.client);
      if (rows.length !== 1) throw new AuthorizationRequired("Validation AWB unavailable; account access is not established");
      return { externalAccountId: c.client, displayName: `${c.client} (synthetic fixture)`, grantedPermissions: [], metadata: { evidence: "synthetic", identity_verified_live: false, scope_introspection: "unavailable", known_awb_count: c.awbs.length, history_enumeration: false } };
    },
    async fetchPage(ctx, req) {
      const c = bound(ctx);
      const offset = requestOffset(req, c);
      const batch = c.awbs.slice(offset, offset + req.pageSize);
      const records = await tracking(ctx, batch, c.client);
      const next = offset + batch.length;
      return { records, nextCursor: next < c.awbs.length ? { client: c.client, cohort: c.cohort, offset: next } : null, hasMore: next < c.awbs.length, truncated: records.length < batch.length, apiVersion: "b2c-v1-fixture" };
    },
    async fetchRecord(ctx, dataset, awb) {
      const c = bound(ctx);
      if (dataset !== "known_awb_tracking" || !c.awbs.includes(awb)) throw new InvalidProviderResponse("Only known-AWB tracking records can be fetched");
      return (await tracking(ctx, [awb], c.client))[0] ?? null;
    },
    async health(ctx) { bound(ctx); await adapter.validate(ctx); return { ok: true, detail: "Synthetic token/client/AWB access validated; no live account verification" }; },
  };
  return adapter;
}

export const delhivery = createDelhiveryAdapter();
