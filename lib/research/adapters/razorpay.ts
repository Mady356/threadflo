import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, ResearchError,
  TransientProviderError, type AdapterContext, type DatasetDescriptor, type HttpResponse, type ResearchAdapter,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

export const RAZORPAY_API = "api.razorpay-fixture.test";
export const RAZORPAY_AUTH = "auth.razorpay-fixture.test";
const PAGE_SIZE = 100;
const MAX_OFFSET = 100_000;
const DAY = 86_400;
const MAX_DAYS = 31;
const infoPath = "/fixture/token/info";
const documentPath = "/fixture/fee-invoices";

interface Collection {
  path: string;
  type: string;
  fields: string;
  window?: boolean;
  reconciliation?: boolean;
}
const datasets = {
  orders: { path: "/v1/orders", type: "order", window: true,
    fields: "id entity amount amount_paid amount_due currency receipt status attempts created_at" },
  payments: { path: "/v1/payments", type: "payment", window: true,
    fields: "id entity amount currency status order_id invoice_id method amount_refunded refund_status captured fee tax error_code error_source error_step error_reason created_at" },
  refunds: { path: "/v1/refunds", type: "refund", window: true,
    fields: "id entity amount currency payment_id receipt created_at status batch_id speed_requested speed_processed" },
  disputes: { path: "/v1/disputes", type: "dispute",
    fields: "id entity payment_id amount currency amount_deducted reason_code status phase created_at respond_by" },
  settlements: { path: "/v1/settlements", type: "settlement", window: true,
    fields: "id entity amount currency status fees tax utr created_at" },
  settlement_reconciliation: { path: "/v1/settlements/recon/combined", type: "settlement_entry", reconciliation: true,
    fields: "entity_id type amount currency debit credit fee tax on_hold settled created_at settled_at posted_at credit_type settlement_id settlement_utr order_id order_receipt invoice_id payment_id refund_id dispute_id method" },
  payment_links: { path: "/v1/payment_links", type: "payment_link",
    fields: "id amount amount_paid currency status reference_id created_at updated_at expire_by accept_partial order_id" },
  qr_codes: { path: "/v1/payments/qr_codes", type: "qr", window: true,
    fields: "id entity type usage fixed_amount payment_amount payments_amount_received payments_count_received status created_at close_by closed_at" },
  invoices: { path: "/v1/invoices", type: "invoice",
    fields: "id entity receipt order_id payment_id status amount amount_paid amount_due currency created_at paid_at issued_at cancelled_at" },
  subscriptions: { path: "/v1/subscriptions", type: "subscription", window: true,
    fields: "id entity plan_id status total_count paid_count remaining_count created_at start_at end_at current_start current_end charge_at ended_at" },
  transfers: { path: "/v1/transfers", type: "transfer",
    fields: "id entity source recipient amount currency amount_reversed status settlement_status recipient_settlement_id created_at processed_at" },
  fee_invoice_exports: { path: documentPath, type: "fee_invoice",
    fields: "id period currency fee tax total settlement_id" },
} satisfies Record<string, Collection>;

type JsonObject = Record<string, JsonValue>;
function object(value: unknown): JsonObject {
  if (!isPlainObject(value)) throw new InvalidProviderResponse("Razorpay expected an object");
  return value as JsonObject;
}
function idText(value: unknown): string {
  if (value instanceof RawNumber && /^\d+$/.test(value.source)) return value.source;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== "string" || !value || value.length > 200) throw new InvalidProviderResponse("Razorpay expected a source ID");
  return value;
}
function token(value: unknown): string {
  if (typeof value !== "string" || !/^rzp_fixture_[a-z0-9_-]+$/.test(value)) throw new AuthorizationRequired("Razorpay fixture partner token required");
  return value;
}
function check(response: HttpResponse) {
  if (response.status === 401 || response.status === 403) throw new AuthorizationRequired();
  if (response.status === 429) {
    const delay = Number(response.headers["retry-after"]);
    throw new RateLimited(Number.isFinite(delay) && delay > 0 ? Math.min(delay, 60) * 1000 : 1000);
  }
  if (response.status >= 500) throw new TransientProviderError(`Razorpay HTTP ${response.status}`);
  if (response.status !== 200) throw new InvalidProviderResponse(`Unexpected Razorpay HTTP ${response.status}`);
  return response;
}
async function get(ctx: AdapterContext, path: string, params?: URLSearchParams) {
  const url = new URL(path, `https://${RAZORPAY_API}`);
  if (params) url.search = params.toString();
  return check(await ctx.http({ url: url.toString(), headers: { authorization: `Bearer ${token(ctx.credentials.access_token)}` } }));
}
async function identity(ctx: AdapterContext) {
  const body = object(parseLossless((await get(ctx, infoPath)).text));
  const externalAccountId = idText(body.razorpay_account_id);
  if (!/^acc_[a-zA-Z0-9_]+$/.test(externalAccountId)) throw new InvalidProviderResponse("Razorpay account ID is invalid");
  if (typeof body.scope !== "string" || body.scope.trim() !== "read_only")
    throw new ResearchError("Razorpay requires an exclusively read_only grant", "write_permission_refused", 403);
  if (!["pending", "contract", externalAccountId].includes(ctx.connection.externalAccountId))
    throw new AuthorizationRequired("Razorpay token belongs to a different merchant account");
  return { externalAccountId, displayName: `Razorpay ${externalAccountId}`, grantedPermissions: ["read_only"] };
}

function epoch(text: string | undefined) {
  if (!text || !/^\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z)?$/.test(text))
    throw new InvalidProviderResponse("Razorpay range boundaries must be ISO UTC dates or timestamps");
  const ms = Date.parse(text);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== text.slice(0, 10))
    throw new InvalidProviderResponse("Invalid Razorpay range date");
  return Math.ceil(ms / 1000);
}
function iso(seconds: number) { return new Date(seconds * 1000).toISOString(); }

function project(raw: JsonObject, fields: string): JsonObject {
  const selected: JsonObject = {};
  for (const key of fields.split(" ")) {
    const value = raw[key];
    if (value === null || value instanceof RawNumber || typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      selected[key] = value;
  }
  if (isPlainObject(raw.notes)) {
    const notes = Object.fromEntries(Object.entries(raw.notes).filter(([key, value]) =>
      key === "shopify_order_id" && typeof value === "string" && /^gid:\/\/shopify\/Order\/\d+$/.test(value)));
    if (Object.keys(notes).length) selected.notes = notes;
  }
  return selected;
}

function descriptors(): DatasetDescriptor[] {
  return Object.entries<Collection>(datasets).map(([key, d]) => ({
    key, label: key.replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase()), objectTypes: [d.type],
    identity: d.reconciliation
      ? { field: "settlement_id + type + entity_id + currency", scope: "account", semantics: "Settlement membership with source entity type, ID and currency" }
      : { field: "id", scope: "account", semantics: "Opaque source ID, scoped to the confirmed merchant" },
    pagination: { kind: "offset", maxPageSize: PAGE_SIZE, reportsTotal: false },
    history: { available: Boolean(d.window || d.reconciliation), note: d.window || d.reconciliation ? "Bounded API date reads. Account retention is unverified." : "Provider-visible list. History and entitlements unverified." },
    incremental: { supported: false, note: "Created-date windows are not change capture. Re-scan for changed source records." },
    deletion: { semantics: "unknown", note: "Absence never proves deletion. Refunds and adjustments are independent records." },
    consistency: "none", listCompleteness: "summary",
    ...(key === "fee_invoice_exports" ? { documents: true } : {}),
  }));
}

export const razorpay: ResearchAdapter = {
  manifest: {
    id: "synthetic.razorpay-research", displayName: "Razorpay payments research (synthetic)", adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: true, kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read_only"], forbiddenPermissions: ["read_write"],
      readOnlyCredentials: "yes", notes: "Fixture partner OAuth only. Ordinary API keys are refused." },
    endpoints: [
      { host: RAZORPAY_AUTH, method: "POST", path: "/token", purpose: "auth" },
      { host: RAZORPAY_API, method: "GET", path: infoPath },
      ...Object.values<Collection>(datasets).map((d) => ({ host: RAZORPAY_API, method: "GET" as const, path: d.path,
        query: d.reconciliation ? ["year", "month", "day", "count", "skip"] : d.window ? ["count", "skip", "from", "to"] : ["count", "skip"] })),
      { host: RAZORPAY_API, method: "GET", path: `${documentPath}/{id}/original.pdf`, purpose: "document" },
    ],
    rateLimit: { requestsPerSecond: 1000, maxRetries: 2, baseBackoffMs: 5 },
    capabilities: { oauth: true, fetchRecord: false, documents: true, health: false, revoke: false, discoverDatasets: false },
    datasets: descriptors(),
    sensitivePaths: ["customer_id", "email", "contact", "vpa", "card", "bank", "notes", "utr", "settlement_utr", "receipt", "order_receipt", "reference_id", "recipient"],
    limitations: [
      "Fixture-only partner OAuth. Token identity and fee-invoice export endpoints are synthetic stand-ins.",
      "GET shapes alone do not prove product enablement or partner entitlement. POS and original billing export access require discovery.",
      "Field projection omits customer, card, banking and arbitrary note values. Native amounts remain in source minor units.",
    ],
  },
  validate: identity,
  async fetchPage(ctx, req) {
    const def: Collection | undefined = Object.hasOwn(datasets, req.dataset) ? datasets[req.dataset as keyof typeof datasets] : undefined;
    if (!def || req.mode === "incremental" || (req.mode === "range" && !def.window && !def.reconciliation))
      throw new InvalidProviderResponse("Unsupported Razorpay dataset or collection mode");
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1) throw new InvalidProviderResponse("Invalid Razorpay page size");
    const count = Math.min(PAGE_SIZE, req.pageSize);
    const cursor = req.cursor === null ? null : object(req.cursor);
    const skip = cursor?.skip ?? 0;
    if (typeof skip !== "number" || !Number.isSafeInteger(skip) || skip < 0 || skip > MAX_OFFSET)
      throw new InvalidProviderResponse("Invalid Razorpay offset");
    const params = new URLSearchParams({ count: String(count), skip: String(skip) });
    let start = 0, end = 0, day = 0;
    if (def.window || def.reconciliation) {
      const midnight = Math.floor(Date.now() / 1000 / DAY) * DAY;
      if (req.mode === "range") {
        start = epoch(req.since);
        end = epoch(req.until);
      } else {
        end = typeof cursor?.end === "number" ? cursor.end : midnight;
        start = end - (def.reconciliation ? DAY : MAX_DAYS * DAY);
      }
      if (!Number.isSafeInteger(end) || end <= start || end - start > MAX_DAYS * DAY ||
          (def.reconciliation && (start % DAY !== 0 || end % DAY !== 0)) ||
          (cursor && (cursor.start !== start || cursor.end !== end)))
        throw new InvalidProviderResponse("Invalid Razorpay date window (maximum 31 days, UTC day boundaries for settlement reconciliation)");
      if (def.reconciliation) {
        const currentDay = cursor?.day ?? start;
        if (typeof currentDay !== "number" || !Number.isSafeInteger(currentDay) || currentDay < start || currentDay >= end || currentDay % DAY !== 0)
          throw new InvalidProviderResponse("Invalid Razorpay settlement day");
        day = currentDay;
        const [year, month, date] = iso(day).slice(0, 10).split("-");
        params.set("year", year);
        params.set("month", month);
        params.set("day", date);
      } else {
        params.set("from", String(start));
        params.set("to", String(end - 1));
      }
    }
    await identity(ctx);
    const body = object(parseLossless((await get(ctx, def.path, params)).text));
    const items = req.dataset === "payment_links" ? body.payment_links : body.items;
    if (!Array.isArray(items) || items.length > count) throw new InvalidProviderResponse("Invalid Razorpay collection");
    const records = items.map((value) => {
      const raw = object(value);
      const externalId = def.reconciliation ? JSON.stringify([raw.settlement_id === null ? null : idText(raw.settlement_id), idText(raw.type), idText(raw.entity_id), idText(raw.currency)]) : idText(raw.id);
      const payload = project(raw, def.fields);
      return {
        objectType: def.type, externalId, payload, completeness: "summary" as const,
        sourceCreatedAt: typeof raw.created_at === "number" && Number.isSafeInteger(raw.created_at) && raw.created_at >= 0 && raw.created_at <= 253402300799 ? iso(raw.created_at) : undefined,
        provenance: { path: def.path, ...(end ? { windowStart: iso(start), windowEndExclusive: iso(end) } : {}), ...(day ? { reportDate: iso(day).slice(0, 10) } : {}) },
      };
    });
    const truncated = items.length === count && skip + count > MAX_OFFSET;
    const position = { skip: skip + count, ...(end ? { start, end } : {}), ...(def.reconciliation ? { day } : {}) };
    const nextCursor = items.length === count && !truncated ? position
      : def.reconciliation && !truncated && day + DAY < end ? { skip: 0, start, end, day: day + DAY } : null;
    return { records, nextCursor: nextCursor as JsonValue, apiVersion: "v1", ...(truncated ? { truncated: true } : {}) };
  },
  async fetchDocument(ctx, { dataset, externalId }) {
    if (dataset !== "fee_invoice_exports" || !/^fixture_fee_[a-z0-9_-]+$/.test(externalId)) return null;
    await identity(ctx);
    const response = await get(ctx, `${documentPath}/${externalId}/original.pdf`);
    const value = response.headers["x-fixture-sha256"];
    if (!/^[a-f0-9]{64}$/.test(value ?? "")) throw new InvalidProviderResponse("Fixture invoice checksum is missing");
    return { bytes: response.bytes, filename: `${externalId}.pdf`, mediaType: "application/pdf", checksum: { algorithm: "sha256", value } };
  },
  oauth: {
    authorizationUrl({ state, redirectUri, codeChallenge }) {
      const params = new URLSearchParams({ client_id: "threadflo-razorpay-fixture", response_type: "code", scope: "read_only", state,
        redirect_uri: redirectUri, code_challenge: codeChallenge, code_challenge_method: "S256" });
      return `https://${RAZORPAY_AUTH}/authorize?${params}`;
    },
    async exchangeCode({ code, redirectUri, codeVerifier, http }) {
      const response = await http({ method: "POST", purpose: "auth", url: `https://${RAZORPAY_AUTH}/token`,
        headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "authorization_code", code,
          redirect_uri: redirectUri, code_verifier: codeVerifier }) });
      const data = object(parseLossless(check(response).text));
      if (data.scope !== "read_only") throw new ResearchError("Razorpay refused an excessive or missing grant", "write_permission_refused", 403);
      return { credentials: { access_token: token(data.access_token) } };
    },
  },
};
