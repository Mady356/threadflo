import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, ResearchError,
  TransientProviderError, type AdapterContext, type DatasetDescriptor, type HttpResponse, type PageRequest, type ResearchAdapter,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

import { RAZORPAY_AUTH, razorpayAccount, razorpayBearer, razorpayClientId, razorpayTokenRequest, revokeRazorpayTokens } from "./razorpay-oauth";

export { RAZORPAY_AUTH };
export const RAZORPAY_API = "api.razorpay.com";
const PAGE_SIZE = 100;
const MONEY_FIELDS = new Set(["amount", "amount_paid", "amount_due", "amount_refunded", "amount_deducted",
  "payment_amount", "payments_amount_received", "fee", "fees", "tax", "debit", "credit"]);
const MAX_OFFSET = 100_000;
const DAY = 86_400;
const MAX_DAYS = 31;

interface Collection {
  path: string;
  type: string;
  fields: string;
  window?: boolean;
  reconciliation?: boolean;
  singleResponse?: boolean;
}
const datasets = {
  orders: { path: "/v1/orders", type: "order", window: true,
    fields: "id entity amount amount_paid amount_due currency receipt status attempts created_at" },
  payments: { path: "/v1/payments", type: "payment", window: true,
    fields: "id entity amount currency status order_id invoice_id method amount_refunded refund_status captured fee tax error_code error_source error_step error_reason created_at" },
  refunds: { path: "/v1/refunds", type: "refund", window: true,
    fields: "id entity amount currency payment_id receipt created_at status batch_id speed_requested speed_processed" },
  disputes: { path: "/v1/disputes", type: "dispute", window: true,
    fields: "id entity payment_id amount currency amount_deducted reason_code status phase created_at respond_by" },
  settlements: { path: "/v1/settlements", type: "settlement", window: true,
    fields: "id entity amount currency status fees tax utr created_at" },
  settlement_reconciliation: { path: "/v1/settlements/recon/combined", type: "settlement_entry", reconciliation: true,
    fields: "entity_id type amount currency debit credit fee tax on_hold settled created_at settled_at posted_at credit_type settlement_id settlement_utr order_id order_receipt invoice_id payment_id refund_id dispute_id method" },
  payment_links: { path: "/v1/payment_links", type: "payment_link", singleResponse: true,
    fields: "id amount amount_paid currency status reference_id created_at updated_at expire_by accept_partial order_id upi_link" },
  qr_codes: { path: "/v1/payments/qr_codes", type: "qr", window: true,
    fields: "id entity type usage fixed_amount payment_amount payments_amount_received payments_count_received status created_at close_by closed_at" },
  invoices: { path: "/v1/invoices", type: "invoice",
    fields: "id entity receipt order_id payment_id status amount amount_paid amount_due currency created_at paid_at issued_at cancelled_at" },
  subscriptions: { path: "/v1/subscriptions", type: "subscription", window: true,
    fields: "id entity plan_id status total_count paid_count remaining_count created_at start_at end_at current_start current_end charge_at ended_at" },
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
function check(response: HttpResponse) {
  if (response.status === 401) throw new AuthorizationRequired();
  if (response.status === 403) throw new ResearchError("Razorpay denied the requested endpoint", "dataset_access_denied", 403);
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
  return check(await ctx.http({ url: url.toString(), headers: { authorization: `Bearer ${razorpayBearer(ctx.credentials.access_token)}` } }));
}
function boundAccount(ctx: AdapterContext) {
  const externalAccountId = razorpayAccount(ctx.credentials);
  if (!["pending", "contract", externalAccountId].includes(ctx.connection.externalAccountId))
    throw new AuthorizationRequired("Razorpay token belongs to a different merchant account");
  return externalAccountId;
}

async function identity(ctx: AdapterContext) {
  const externalAccountId = boundAccount(ctx);
  const response = object(parseLossless((await get(ctx, "/v1/payments", new URLSearchParams({ count: "1", skip: "0" }))).text));
  if (!Array.isArray(response.items)) throw new InvalidProviderResponse("Razorpay payment authorization probe did not return a collection");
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
    if (MONEY_FIELDS.has(key) && value != null &&
        !(typeof value === "number" && Number.isSafeInteger(value)) && !(value instanceof RawNumber && /^-?\d+$/.test(value.source)))
      throw new InvalidProviderResponse(`Razorpay ${key} is not an integer in source minor units`);
    if (key === "currency" && value != null && (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)))
      throw new InvalidProviderResponse("Invalid Razorpay currency code");
    if (value === null || value instanceof RawNumber || typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      selected[key] = value;
  }
  if (fields === datasets.payment_links.fields && Array.isArray(raw.payments)) {
    selected.payments = raw.payments.map((payment) => project(object(payment), "payment_id plink_id amount status method created_at"));
  } else if (fields === datasets.payment_links.fields && raw.payments === null) selected.payments = null;
  if (isPlainObject(raw.notes)) {
    const notes = Object.fromEntries(Object.entries(raw.notes).filter(([key, value]) =>
      key === "shopify_order_id" && typeof value === "string" && /^gid:\/\/shopify\/Order\/\d+$/.test(value)));
    if (Object.keys(notes).length) selected.notes = notes;
  }
  return selected;
}

const QR_PAYMENTS_PATH = "/v1/payments/qr_codes/{id}/payments";
const QR_PAYMENTS_DATASET: DatasetDescriptor = {
  key: "qr_payments", label: "QR payments", objectTypes: ["qr_payment"],
  identity: { field: "qr_id + id", scope: "account", semantics: "QR source ID and related payment ID" },
  pagination: { kind: "offset", maxPageSize: PAGE_SIZE, reportsTotal: false },
  history: { available: true, note: "Payment created-at window on visible QR codes; coverage and retention are account-dependent." },
  incremental: { supported: false, note: "Payment created-at is not a change feed." },
  deletion: { semantics: "unknown", note: "Absence never establishes deletion." }, listCompleteness: "summary", consistency: "none",
};

function offset(value: JsonValue): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_OFFSET)
    throw new InvalidProviderResponse("Invalid Razorpay offset");
  return value;
}

async function qrPayments(ctx: AdapterContext, req: PageRequest, count: number) {
  if (req.mode === "incremental") throw new InvalidProviderResponse("QR payments have no incremental feed");
  const cursor = req.cursor === null ? null : object(req.cursor);
  const qrOffset = offset(cursor?.qrOffset ?? 0);
  const skip = offset(cursor?.skip ?? 0);
  const end = req.mode === "range" ? epoch(req.until) : (cursor ? offsetDate(cursor.end) : Math.floor(Date.now() / 1000 / DAY) * DAY);
  const start = req.mode === "range" ? epoch(req.since) : end - MAX_DAYS * DAY;
  if (end <= start || end - start > MAX_DAYS * DAY || (cursor && (cursor.start !== start || cursor.end !== end)))
    throw new InvalidProviderResponse("Invalid Razorpay QR payment window");
  const snapshot = { start, end };
  let qrId = cursor?.qrId ?? null;
  if (qrId === null) {
    const qrCodes = object(parseLossless((await get(ctx, datasets.qr_codes.path,
      new URLSearchParams({ count: "1", skip: String(qrOffset) }))).text)).items;
    if (!Array.isArray(qrCodes) || qrCodes.length > 1) throw new InvalidProviderResponse("Invalid Razorpay QR parent collection");
    if (qrCodes.length === 0) return { records: [], nextCursor: null, apiVersion: "v1" };
    qrId = idText(object(qrCodes[0]).id);
  }
  if (typeof qrId !== "string" || !/^qr_[a-zA-Z0-9_]+$/.test(qrId))
    throw new InvalidProviderResponse("Invalid Razorpay QR source ID");
  const params = new URLSearchParams({ count: String(count), skip: String(skip), from: String(start), to: String(end - 1) });
  const path = QR_PAYMENTS_PATH.replace("{id}", qrId);
  const items = object(parseLossless((await get(ctx, path, params)).text)).items;
  if (!Array.isArray(items) || items.length > count) throw new InvalidProviderResponse("Invalid Razorpay QR payments collection");
  const parentId = qrId;
  const records = items.map((value) => {
    const payment = object(value);
    return { objectType: "qr_payment", externalId: JSON.stringify([parentId, idText(payment.id)]),
      payload: project(payment, datasets.payments.fields), completeness: "summary" as const,
      provenance: { path: QR_PAYMENTS_PATH, qrId: parentId, windowStart: iso(start), windowEndExclusive: iso(end) } };
  });
  const morePayments = items.length === count;
  const truncated = morePayments ? skip + count > MAX_OFFSET : qrOffset >= MAX_OFFSET;
  const nextCursor = truncated ? null : morePayments
    ? { ...snapshot, qrOffset, qrId: parentId, skip: skip + count } : { ...snapshot, qrOffset: qrOffset + 1, qrId: null, skip: 0 };
  return { records, nextCursor, apiVersion: "v1", ...(truncated ? { truncated: true } : {}) };
}
function offsetDate(value: JsonValue) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < DAY || value > 253402300799)
    throw new InvalidProviderResponse("Invalid Razorpay date cursor");
  return value;
}

function descriptors(): DatasetDescriptor[] {
  return Object.entries<Collection>(datasets).map(([key, d]) => ({
    key, label: key.replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase()), objectTypes: [d.type],
    identity: d.reconciliation
      ? { field: "settlement_id + type + entity_id + currency", scope: "account", semantics: "Settlement membership with source entity type, ID and currency" }
      : { field: "id", scope: "account", semantics: "Opaque source ID, scoped to the confirmed merchant" },
    pagination: { kind: d.singleResponse ? "none" : "offset", maxPageSize: PAGE_SIZE, reportsTotal: false },
    history: { available: Boolean(d.window || d.reconciliation), note: d.window || d.reconciliation ? "Bounded API date reads. Account retention is unverified." : "Provider-visible list. History and entitlements unverified." },
    incremental: { supported: false, note: "Created-date windows are not change capture. Re-scan for changed source records." },
    deletion: { semantics: "unknown", note: "Absence never proves deletion. Refunds and adjustments are independent records." },
    consistency: "none", listCompleteness: "summary",
  }));
}

export const razorpay: ResearchAdapter = {
  manifest: {
    id: "razorpay.research", displayName: "Razorpay payments research", adapterVersion: "0.2.0",
    contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: false, kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read_only"], forbiddenPermissions: ["read_write"],
      readOnlyCredentials: "yes", notes: "Razorpay partner OAuth. Ordinary API keys are refused." },
    endpoints: [
      { host: RAZORPAY_AUTH, method: "POST", path: "/token", purpose: "auth" },
      { host: RAZORPAY_AUTH, method: "POST", path: "/revoke", purpose: "auth" },
      { host: RAZORPAY_API, method: "GET", path: QR_PAYMENTS_PATH, query: ["count", "skip", "from", "to"] },
      ...Object.values<Collection>(datasets).map((d) => ({ host: RAZORPAY_API, method: "GET" as const, path: d.path,
        query: d.singleResponse ? [] : d.reconciliation ? ["year", "month", "day", "count", "skip"] : d.window ? ["count", "skip", "from", "to"] : ["count", "skip"] })),
    ],
    rateLimit: { requestsPerSecond: 5, maxRetries: 2, baseBackoffMs: 500 },
    capabilities: { oauth: true, fetchRecord: false, documents: false, health: false, revoke: true, discoverDatasets: false },
    datasets: [...descriptors(), QR_PAYMENTS_DATASET],
    sensitivePaths: ["customer_id", "email", "contact", "vpa", "card", "bank", "notes", "utr", "settlement_utr", "receipt", "order_receipt", "reference_id", "recipient"],
    limitations: [
      "Merchant identity is derived from partner OAuth issuance and bound through token rotation. Use authorized file upload for original fee invoices.",
      "GET shapes alone do not prove product enablement or partner entitlement. POS and original billing export access require discovery.",
      "Field projection omits customer, card, banking and arbitrary note values. Native amounts remain in source minor units.",
    ],
  },
  validate: identity,
  async fetchPage(ctx, req) {
    if (!Number.isSafeInteger(req.pageSize) || req.pageSize < 1) throw new InvalidProviderResponse("Invalid Razorpay page size");
    const count = Math.min(PAGE_SIZE, req.pageSize);
    boundAccount(ctx);
    if (req.dataset === QR_PAYMENTS_DATASET.key) return qrPayments(ctx, req, count);
    const def: Collection | undefined = Object.hasOwn(datasets, req.dataset) ? datasets[req.dataset as keyof typeof datasets] : undefined;
    if (!def || req.mode === "incremental" || (req.mode === "range" && !def.window && !def.reconciliation))
      throw new InvalidProviderResponse("Unsupported Razorpay dataset or collection mode");
    const cursor = req.cursor === null ? null : object(req.cursor);
    if (def.singleResponse && cursor) throw new InvalidProviderResponse("This Razorpay collection has no verified pagination cursor");
    const skip = offset(cursor?.skip ?? 0);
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
    const body = object(parseLossless((await get(ctx, def.path, def.singleResponse ? undefined : params)).text));
    const items = req.dataset === "payment_links" ? body.payment_links : body.items;
    if (!Array.isArray(items) || (!def.singleResponse && items.length > count)) throw new InvalidProviderResponse("Invalid Razorpay collection");
    const records = items.slice(0, count).map((value) => {
      const raw = object(value);
      const externalId = def.reconciliation ? JSON.stringify([raw.settlement_id === null ? null : idText(raw.settlement_id), idText(raw.type), idText(raw.entity_id), idText(raw.currency)]) : idText(raw.id);
      const payload = project(raw, def.fields);
      return {
        objectType: def.type, externalId, payload, completeness: "summary" as const,
        sourceCreatedAt: typeof raw.created_at === "number" && Number.isSafeInteger(raw.created_at) && raw.created_at >= 0 && raw.created_at <= 253402300799 ? iso(raw.created_at) : undefined,
        provenance: { path: def.path, ...(end ? { windowStart: iso(start), windowEndExclusive: iso(end) } : {}), ...(day ? { reportDate: iso(day).slice(0, 10) } : {}) },
      };
    });
    if (def.singleResponse) return { records, nextCursor: null, apiVersion: "v1", ...(items.length > count ? { truncated: true } : {}) };
    const truncated = items.length === count && skip + count > MAX_OFFSET;
    const position = { skip: skip + count, ...(end ? { start, end } : {}), ...(def.reconciliation ? { day } : {}) };
    const nextCursor = items.length === count && !truncated ? position
      : def.reconciliation && !truncated && day + DAY < end ? { skip: 0, start, end, day: day + DAY } : null;
    return { records, nextCursor: nextCursor as JsonValue, apiVersion: "v1", ...(truncated ? { truncated: true } : {}) };
  },
  async refreshCredentials(ctx) {
    boundAccount(ctx);
    const rotated = await razorpayTokenRequest(ctx.http, { grant_type: "refresh_token", refresh_token: ctx.credentials.refresh_token }, ctx.credentials);
    await identity({ ...ctx, credentials: rotated.credentials });
    return rotated;
  },
  async revoke(ctx) {
    boundAccount(ctx);
    await revokeRazorpayTokens(ctx.http, ctx.credentials);
  },
  oauth: {
    authorizationUrl({ state, redirectUri }) {
      const params = new URLSearchParams({ client_id: razorpayClientId(), response_type: "code", scope: "read_only", state, redirect_uri: redirectUri });
      return `https://${RAZORPAY_AUTH}/authorize?${params}`;
    },
    async exchangeCode({ code, redirectUri, http }) {
      return razorpayTokenRequest(http, { grant_type: "authorization_code", code, redirect_uri: redirectUri, mode: "test" });
    },
  },
};
