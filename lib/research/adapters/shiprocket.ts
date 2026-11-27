/** Provider-compatible Shiprocket reads plus an explicitly separate local synthetic variant. */
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, ResearchError, TransientProviderError,
  type AdapterContext, type Credentials, type DatasetDescriptor, type HttpResponse, type PageRequest, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

export const SHIPROCKET_OFFICIAL_HOST = "apiv2.shiprocket.in";
export const SHIPROCKET_HOST = SHIPROCKET_OFFICIAL_HOST;
export const SHIPROCKET_FIXTURE_HOST = "shiprocket.synthetic.test";
const ROOT = "/v1/external";

type Obj = Record<string, JsonValue>;
const obj = (v: unknown, label: string): Obj => {
  if (!isPlainObject(v)) throw new InvalidProviderResponse(`${label} must be an object`);
  return v as Obj;
};
const identifier = (v: unknown, label = "id"): string => {
  const s = v instanceof RawNumber ? v.source : typeof v === "string" || typeof v === "number" ? String(v) : "";
  if (!s || !/^[A-Za-z0-9._~-]+$/.test(s) || s === "." || s === "..") throw new InvalidProviderResponse(`missing or invalid ${label}`);
  return s;
};
function checked(res: HttpResponse): Obj {
  if (res.status === 401) throw new AuthorizationRequired("Shiprocket token expired or invalid; reauthorization required");
  if (res.status === 403) {
    let message = "";
    try { const body = obj(parseLossless(res.text), "error"); if (typeof body.message === "string") message = body.message; } catch { /* Do not echo provider error bodies. */ }
    if (/token.{0,30}(expired|invalid|missing)|unauthenticated|session.{0,20}expired/i.test(message)) throw new AuthorizationRequired("Shiprocket explicitly rejected the authorization token");
    throw new ResearchError("Shiprocket denied this dataset; permission, account access or authorization must be reviewed", "provider_access_denied", 403);
  }
  if (res.status === 404 || res.status === 410) throw new ResearchError("Shiprocket dataset endpoint is unavailable for this request", "provider_dataset_unavailable", res.status);
  if (res.status === 429) {
    const seconds = Number(res.headers["retry-after"] ?? "1");
    throw new RateLimited(Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, 60_000) : 1000);
  }
  if (res.status >= 500) throw new TransientProviderError(`Shiprocket ${res.status}`);
  if (res.status !== 200) throw new InvalidProviderResponse(`Shiprocket returned ${res.status}`);
  try { return obj(parseLossless(res.text), "Shiprocket response"); }
  catch (e) { if (e instanceof InvalidProviderResponse) throw e; throw new InvalidProviderResponse("Shiprocket response is invalid JSON"); }
}
function makeShiprocketAdapter(synthetic: boolean): ResearchAdapter {
const HOST = synthetic ? SHIPROCKET_FIXTURE_HOST : SHIPROCKET_HOST;
const BASE = `https://${HOST}${ROOT}`;
function credentialScope(ctx: AdapterContext): string {
  if (ctx.connection.host !== null) throw new AuthorizationRequired("Shiprocket does not accept caller-selected hosts");
  const token = ctx.credentials.access_token ?? "";
  if (!token || token.length > 16_384 || /[\s\x00-\x1f\x7f]/.test(token)) throw new AuthorizationRequired("A valid authorized Shiprocket bearer token is required");
  identifier(ctx.credentials.company_id, "expected company_id");
  if (!ctx.credentials.write_access_exception_reference?.trim() || ctx.credentials.write_access_exception_reference.length > 500)
    throw new AuthorizationRequired("An explicit approved write-capable credential exception reference is required; Shiprocket read-only scope is not independently verifiable");
  if (synthetic && (!/^fixture-shiprocket-[AB](?:-expired)?$/.test(token) || !/^SYN-SR-[AB]$/.test(ctx.credentials.company_id ?? "")))
    throw new AuthorizationRequired("The synthetic variant accepts fixture credentials only");
  if ("password" in ctx.credentials || "email" in ctx.credentials) throw new AuthorizationRequired("Store the authorized token only; discard login credentials");
  const account = ctx.credentials.company_id;
  if (!["pending", "contract"].includes(ctx.connection.externalAccountId) && ctx.connection.externalAccountId !== account)
    throw new AuthorizationRequired("Shiprocket connection account mismatch");
  return account;
}
function assertScope(raw: Obj, ctx: AdapterContext) {
  const account = credentialScope(ctx);
  if (raw.company_id !== undefined && identifier(raw.company_id, "company_id") !== account)
    throw new AuthorizationRequired("Shiprocket returned evidence from a different company");
}
function assertTrackingIdentity(tracking: Obj, shipment: Obj, ctx: AdapterContext) {
  const shipmentId = identifier(shipment.id, "shipment id");
  const awb = shipment.awb === undefined || shipment.awb === null || shipment.awb === "" ? null : identifier(shipment.awb, "AWB");
  const checkExposed = (raw: Obj) => {
    assertScope(raw, ctx);
    if (raw.shipment_id !== undefined && raw.shipment_id !== null && identifier(raw.shipment_id, "tracking shipment_id") !== shipmentId)
      throw new InvalidProviderResponse("Shiprocket tracking shipment identity differs from requested shipment");
    for (const key of ["awb", "awb_code"]) {
      if (awb !== null && raw[key] !== undefined && raw[key] !== null && raw[key] !== "" && identifier(raw[key], "tracking AWB") !== awb)
        throw new InvalidProviderResponse("Shiprocket tracking AWB differs from requested shipment");
    }
  };
  checkExposed(tracking);
  const data = obj(tracking.tracking_data, "tracking_data");
  checkExposed(data);
  if (data.shipment_track !== undefined && data.shipment_track !== null) {
    if (!Array.isArray(data.shipment_track)) throw new InvalidProviderResponse("tracking shipment_track must be an array");
    for (const item of data.shipment_track) checkExposed(obj(item, "tracking shipment"));
  }
}
const get = async (ctx: AdapterContext, path: string) => {
  credentialScope(ctx);
  return checked(await ctx.http({ url: `${BASE}${path}`, headers: { authorization: `Bearer ${ctx.credentials.access_token}`, accept: "application/json" } }));
};


const specs = {
  orders: { path: "/orders", type: "order", paged: true },
  shipments: { path: "/shipments", type: "shipment", paged: true },
  tracking: { path: "/shipments", type: "tracking_observation", paged: true },
  returns: { path: "/orders/processing/return", type: "return_order", paged: true },
  ndr: { path: "/ndr/all", type: "ndr", paged: true },
  channels: { path: "/channels", type: "channel", paged: false },
  pickup_locations: { path: "/settings/company/pickup", type: "pickup_location", paged: true },
  wallet: { path: "/account/details/wallet-balance", type: "wallet_balance", paged: false },
  statements: { path: "/account/details/statement", type: "statement_balance", paged: false },
  weight_discrepancies: { path: "/billing/discrepancy", type: "weight_discrepancy", paged: true },
} as const;
type Dataset = keyof typeof specs;
const capped = new Set<Dataset>(["returns", "pickup_locations", "weight_discrepancies"]);
const descriptors: DatasetDescriptor[] = (Object.keys(specs) as Dataset[]).map((key) => ({
  key, label: `Shiprocket ${key.replaceAll("_", " ")}${synthetic ? " (SYNTHETIC)" : ""}`, objectTypes: [specs[key].type],
  identity: { field: key === "tracking" ? "shipment_id" : ["wallet", "statements"].includes(key) ? "company_id (balance snapshot)" : "id", scope: "account", semantics: key === "tracking" ? "One source tracking response per native shipment ID; scans retained in original array including duplicates" : "Native identity scoped by provider/company/dataset; order ID is never substituted for parcel identity" },
  pagination: { kind: specs[key].paged ? "page" : key === "channels" ? "collection" : "none", maxPageSize: key === "channels" ? 1000 : key === "tracking" ? 25 : key === "shipments" ? 200 : 100, reportsTotal: specs[key].paged },
  history: { available: !["wallet", "statements", "channels", "pickup_locations"].includes(key), note: key === "statements" ? "Current balance only; Oct 2026 docs explicitly remove old paging/date filters. Not a wallet ledger." : key === "tracking" ? "Only scans returned for enumerated accessible shipments; unavailable scans remain missing" : key === "orders" ? "Visible orders; archived order detail older than one year requires its original date; no guaranteed complete retention" : key === "weight_discrepancies" ? "Default seven-day window unless explicit range supplied; 100-page documented cap" : "Account-authorized accessible records only; retention not guaranteed" },
  incremental: { supported: false, note: "Repeated bounded full/range reads and shared immutable versions; no complete deletion-aware change feed claimed" },
  deletion: { semantics: ["orders", "shipments", "returns"].includes(key) ? "status_field" : "unknown", note: "Preserve cancellation when explicitly reported; absence and missing scans do not prove deletion" },
  listCompleteness: key === "tracking" ? "partial" : "summary", consistency: "none",
}));
const queries = {
  orders: ["page", "per_page", "from", "to", "updated_from", "updated_to"],
  shipments: ["page", "per_page", "from", "to"],
  returns: ["page", "per_page", "from", "to"],
  ndr: ["page", "per_page", "from", "to"],
  pickup_locations: ["page", "per_page"],
  weight_discrepancies: ["page", "per_page", "from", "to"],
};
function requestPage(req: PageRequest, dataset: Dataset): { page: number; q: URLSearchParams } {
  if (req.mode === "incremental") throw new InvalidProviderResponse("Shiprocket complete incremental history is not supported");
  if (req.mode === "range" && (!req.since || !req.until)) throw new InvalidProviderResponse("Shiprocket range reads require both date boundaries");
  const page = req.cursor === null ? 1 : typeof req.cursor === "number" ? req.cursor : NaN;
  if (!Number.isSafeInteger(page) || page < 1 || (capped.has(dataset) && page > 100)) throw new InvalidProviderResponse("invalid Shiprocket page cursor");
  if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1) throw new InvalidProviderResponse("invalid page size");
  const max = descriptors.find((d) => d.key === dataset)!.pagination.maxPageSize;
  const q = new URLSearchParams({ page: String(page), per_page: String(Math.min(req.pageSize, max)) });
  if (req.since || req.until) {
    if (!req.since || !req.until || !/^\d{4}-\d{2}-\d{2}$/.test(req.since) || !/^\d{4}-\d{2}-\d{2}$/.test(req.until))
      throw new InvalidProviderResponse("Shiprocket date ranges require both YYYY-MM-DD boundaries");
    const start = Date.parse(req.since), end = Date.parse(req.until);
    if (!Number.isFinite(start) || !Number.isFinite(end) || new Date(start).toISOString().slice(0, 10) !== req.since || new Date(end).toISOString().slice(0, 10) !== req.until)
      throw new InvalidProviderResponse("Shiprocket date range contains an invalid calendar date");
    const days = (end - start) / 86400000;
    if (!Number.isFinite(days) || days < 0 || ((dataset === "shipments" || dataset === "tracking") && days > 30)) throw new InvalidProviderResponse("invalid Shiprocket date range (shipment assignment range maximum 30 days)");
    if (dataset === "pickup_locations") throw new InvalidProviderResponse("pickup locations do not accept date ranges");
    q.set("from", req.since); q.set("to", req.until);
  }
  return { page, q };
}
function record(dataset: Dataset, raw: Obj, ctx: AdapterContext): SourceRecordInput {
  assertScope(raw, ctx);
  const status = typeof raw.status === "string" ? raw.status.toUpperCase() : "";
  return { objectType: specs[dataset].type, externalId: ["wallet", "statements"].includes(dataset) ? credentialScope(ctx) : identifier(raw.id), payload: raw, completeness: "summary", state: ["CANCELLED", "CANCELED"].includes(status) ? "cancelled" : "present", provenance: { evidence_class: synthetic ? "synthetic_verified" : "provider_response", official_host: SHIPROCKET_OFFICIAL_HOST, company_id: credentialScope(ctx), source_timestamp_note: "Native timestamps preserved; locale/IST strings are not silently interpreted as UTC" } };
}
function pagination(body: Obj, page: number, dataset: Dataset) {
  const meta = obj(body.meta, "Shiprocket meta");
  const p = obj(meta.pagination, "Shiprocket pagination");
  const total = p.total, pages = p.total_pages, current = p.current_page;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || typeof pages !== "number" || !Number.isSafeInteger(pages) || pages < 0 || current !== page)
    throw new InvalidProviderResponse("Shiprocket pagination metadata missing or inconsistent");
  const hasMore = page < pages;
  const truncated = capped.has(dataset) && page >= 100 && hasMore;
  // Never follow a provider-supplied next URL, which might change account/host/query.
  return { nextCursor: hasMore && !truncated ? page + 1 : null, page: { number: page, totalPages: pages }, expectedTotal: total, hasMore, truncated, apiVersion: synthetic ? "v1/external (synthetic fixture)" : "v1/external" };
}

return {
  manifest: {
    id: synthetic ? "synthetic.shiprocket" : "shiprocket", displayName: synthetic ? "Shiprocket (SYNTHETIC research)" : "Shiprocket research", adapterVersion: "0.2.0", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic, kind: "api",
    auth: { method: "token", requiredPermissions: [], readOnlyCredentials: "unknown", credentialFields: ["access_token", "company_id", "write_access_exception_reference"], notes: "Provider uses API-user login/JWT (~10 days); no documented refresh token. An approved explicit broader-access exception is required because read-only scope cannot be verified. Re-login transiently and revalidate company; never persist passwords. Restricted API-user permissions are account-dependent and not introspected as OAuth scopes." },
    endpoints: [
      { host: HOST, method: "POST", path: `${ROOT}/auth/login`, purpose: "auth" },
      { host: HOST, method: "POST", path: `${ROOT}/auth/logout`, purpose: "auth" },
      ...Object.entries(queries).map(([key, query]) => ({ host: HOST, method: "GET" as const, path: `${ROOT}${specs[key as Dataset].path}`, query })),
      ...["/channels", "/account/details/wallet-balance", "/account/details/statement"].map((path) => ({ host: HOST, method: "GET" as const, path: `${ROOT}${path}` })),
      { host: HOST, method: "GET", path: `${ROOT}/orders/show/{id}`, query: ["date"] },
      { host: HOST, method: "GET", path: `${ROOT}/shipments/{id}` },
      { host: HOST, method: "GET", path: `${ROOT}/courier/track/shipment/{id}` },
    ],
    rateLimit: synthetic ? { requestsPerSecond: 1000, maxRetries: 3, baseBackoffMs: 10 } : { requestsPerSecond: 2, maxRetries: 3, baseBackoffMs: 500 },
    capabilities: { oauth: false, fetchRecord: true, documents: false, health: true, revoke: true, discoverDatasets: false },
    datasets: descriptors,
    sensitivePaths: ["customer", "shipping_address", "billing_address", "customer_name", "customer_address", "customer_address_2", "customer_email", "customer_phone", "customer_pincode", "pickup_address", "rto", "account_number", "ifsc_code", "channel_data", "api_key", "token", "qr_code", "pod", "tracking_data.shipment_track_activities[].location"],
    limitations: [
      "Provider-compatible request/parsing implementation; live use remains disabled behind the shared authorization gate. No live merchant evidence.",
      "No credential scope introspection, signed token verification, refresh token, or empty-account company identity proof implemented; company_id must be observed from shipment detail.",
      "Statement API is a balance row, not transaction history. COD batches/UTR, wallet ledger, freight invoices/credit notes and dispute resolutions require authorized exports unless a supported API is independently verified.",
      "No arbitrary document URLs or POST label/invoice/manifest generation; original documents use foundation-authorized file intake.",
      "No complete historical retention/deletion/change stream guaranteed. Missing scans preserved; provider reasons are claims; courier return is not saleable inventory.",
    ],
  },
  async validate(ctx) {
    const account = credentialScope(ctx);
    const first = await get(ctx, "/shipments?page=1&per_page=1");
    if (!Array.isArray(first.data)) throw new InvalidProviderResponse("Shiprocket shipment discovery did not return data[]");
    if (!first.data.length) throw new ResearchError("No shipment available to verify company identity; empty accounts require a supported independent identity mechanism", "identity_unverified", 409);
    const id = identifier(obj(first.data[0], "shipment").id);
    const detail = obj((await get(ctx, `/shipments/${id}`)).data, "shipment detail");
    if (identifier(detail.id) !== id) throw new InvalidProviderResponse("Shiprocket detail identity differs from requested shipment");
    if (identifier(detail.company_id, "company_id") !== account) throw new AuthorizationRequired("Shiprocket company identity mismatch");
    return { externalAccountId: account, displayName: `${synthetic ? "Synthetic " : ""}Shiprocket company ${account}`, grantedPermissions: [], metadata: { evidence_class: synthetic ? "synthetic_verified" : "provider_response", identity_basis: "company_id from authenticated shipment detail", scope_introspection: "unavailable" } };
  },
  async fetchPage(ctx, req) {
    const dataset = req.dataset as Dataset;
    if (!Object.prototype.hasOwnProperty.call(specs, dataset)) throw new InvalidProviderResponse(`unknown Shiprocket dataset ${req.dataset}`);
    credentialScope(ctx);
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1) throw new InvalidProviderResponse("invalid page size");
    const spec = specs[dataset];
    if (!spec.paged) {
      if (req.mode !== "full" || req.since || req.until) throw new InvalidProviderResponse("Shiprocket singleton/configuration dataset supports full reads only");
      const body = await get(ctx, spec.path);
      if (dataset === "channels") {
        if (!Array.isArray(body.data)) throw new InvalidProviderResponse("channels data[] missing");
        const offset = req.cursor === null ? 0 : isPlainObject(req.cursor) ? req.cursor.offset : NaN;
        if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new InvalidProviderResponse("invalid local channel collection cursor");
        const end = Math.min(offset + req.pageSize, body.data.length);
        return { records: body.data.slice(offset, end).map((x) => record(dataset, obj(x, "channel"), ctx)), nextCursor: end < body.data.length ? { offset: end } : null };
      }
      if (req.cursor !== null) throw new InvalidProviderResponse("balance snapshots do not accept cursors");
      const data = body.data ?? body;
      const balance = Array.isArray(data) && data.length === 1 ? obj(data[0], "balance row") : obj(data, "balance");
      return { records: [record(dataset, balance, ctx)], nextCursor: null };
    }
    const { page, q } = requestPage(req, dataset);
    const body = await get(ctx, `${spec.path}?${q}`);
    const items = dataset === "pickup_locations" ? obj(body.data, "pickup data").shipping_address : body.data;
    if (!Array.isArray(items)) throw new InvalidProviderResponse(`Shiprocket ${dataset} data[] missing`);
    const limit = Math.min(req.pageSize, descriptors.find((d) => d.key === dataset)!.pagination.maxPageSize);
    if (items.length > limit) throw new InvalidProviderResponse("Shiprocket page exceeds requested bounded size");
    const records: SourceRecordInput[] = [];
    for (const item of items) {
      const raw = obj(item, dataset);
      if (dataset !== "tracking") { records.push(record(dataset, raw, ctx)); continue; }
      assertScope(raw, ctx);
      const id = identifier(raw.id);
      const tracking = await get(ctx, `/courier/track/shipment/${id}`);
      assertTrackingIdentity(tracking, raw, ctx);
      // Keep original native arrays and ordering, including repeated and corrected scans.
      records.push({ objectType: "tracking_observation", externalId: id, payload: tracking, completeness: "partial", provenance: { evidence_class: synthetic ? "synthetic_verified" : "provider_response", company_id: credentialScope(ctx), shipment_id: id, enumerated_by: "/shipments", missing_scans: "No intermediate scans inferred" } });
    }
    const result = pagination(body, page, dataset);
    const providerGap = result.hasMore && items.length === 0 && !result.truncated;
    const historicalDataset = dataset !== "pickup_locations";
    // A terminated unbounded provider listing is not proof of complete merchant history.
    const unboundedHistory = !synthetic && historicalDataset && req.mode === "full" && !req.since && !req.until;
    if (providerGap) throw new ResearchError("Shiprocket returned an empty intermediate page while reporting more historical records", "provider_pagination_gap", 502);
    for (const r of records) r.provenance = { ...r.provenance, history_coverage: req.since && req.until ? "explicit_provider_date_window" : dataset === "weight_discrepancies" ? "provider_default_recent_window" : historicalDataset ? "accessible_listing_only_not_complete_history" : "current_configuration" };
    return { records, ...result, truncated: result.truncated || unboundedHistory };
  },
  async fetchRecord(ctx, dataset, externalId) {
    identifier(externalId);
    if (!/^\d+$/.test(externalId)) throw new InvalidProviderResponse("Shiprocket detail IDs must be numeric");
    if (!["orders", "shipments", "tracking"].includes(dataset)) throw new InvalidProviderResponse("Detail reads supported for orders, shipments and tracking only");
    const detail = await ctx.http({ url: `${BASE}${dataset === "orders" ? "/orders/show" : "/shipments"}/${externalId}`, headers: { authorization: `Bearer ${credentialScope(ctx) && ctx.credentials.access_token}` } });
    if (detail.status === 404) return null;
    const raw = obj(checked(detail).data, "detail");
    if (identifier(raw.id) !== externalId) throw new InvalidProviderResponse("Shiprocket detail identity differs from requested record");
    assertScope(raw, ctx);
    if (dataset === "tracking") {
      if (identifier(raw.company_id, "company_id") !== credentialScope(ctx)) throw new AuthorizationRequired("tracking shipment company mismatch");
      const tracking = await get(ctx, `/courier/track/shipment/${externalId}`);
      assertTrackingIdentity(tracking, raw, ctx);
      return { objectType: "tracking_observation", externalId, payload: tracking, completeness: "partial", provenance: { evidence_class: synthetic ? "synthetic_verified" : "provider_response", shipment_id: externalId, company_id: credentialScope(ctx) } };
    }
    return { ...record(dataset as Dataset, raw, ctx), completeness: "detail" };
  },
  async health(ctx) { await this.validate(ctx); return { ok: true, detail: "Authenticated company identity rechecked; credential scope is not independently introspectable" }; },
  async revoke(ctx) {
    credentialScope(ctx);
    const response = await ctx.http({ method: "POST", purpose: "auth", url: `${BASE}/auth/logout`, headers: { authorization: `Bearer ${ctx.credentials.access_token}`, accept: "application/json" } });
    if (response.status === 202 || response.status === 401) return;
    checked(response);
    throw new InvalidProviderResponse("Shiprocket logout did not return its documented 202 confirmation");
  },
};
}

export const shiprocket = makeShiprocketAdapter(false);
export const syntheticShiprocket = makeShiprocketAdapter(true);

export interface ShiprocketLoginInput { email: string; password: string; companyId: string; writeAccessExceptionReference: string }
async function transientLogin(adapter: ResearchAdapter, ctx: Pick<AdapterContext, "http">, input: ShiprocketLoginInput): Promise<{ credentials: Credentials }> {
  if (!input.email || !input.email.includes("@") || input.email.length > 320 || !input.password || input.password.length > 4096)
    throw new AuthorizationRequired("Shiprocket API-user email and password are required for transient login");
  identifier(input.companyId, "expected company_id");
  if (!input.writeAccessExceptionReference?.trim()) throw new AuthorizationRequired("Approved broader-access exception reference required before login");
  const endpoint = adapter.manifest.endpoints.find((e) => e.path === `${ROOT}/auth/login`)!;
  const body = checked(await ctx.http({ method: "POST", purpose: "auth", url: `https://${endpoint.host}${ROOT}/auth/login`, headers: { "content-type": "application/json" }, body: JSON.stringify({ email: input.email, password: input.password }) }));
  if (typeof body.token !== "string" || !body.token) throw new InvalidProviderResponse("Shiprocket login token missing");
  // Login id is the API-user id. It is never promoted to merchant company identity.
  if (identifier(body.company_id, "login company_id") !== input.companyId) throw new AuthorizationRequired("Shiprocket login returned a different merchant company");
  const credentials = { access_token: body.token, company_id: input.companyId, write_access_exception_reference: input.writeAccessExceptionReference.trim() };
  await adapter.validate({ connection: { id: "transient", tenantId: "transient", externalAccountId: "pending", host: null }, credentials, http: ctx.http });
  return { credentials };
}
/** Worker-only transient exchange: caller must never seal or persist the input password. */
export const authenticateShiprocket = (ctx: Pick<AdapterContext, "http">, input: ShiprocketLoginInput) => transientLogin(shiprocket, ctx, input);
export const authenticateSyntheticShiprocket = (ctx: Pick<AdapterContext, "http">, input: ShiprocketLoginInput) => transientLogin(syntheticShiprocket, ctx, input);
