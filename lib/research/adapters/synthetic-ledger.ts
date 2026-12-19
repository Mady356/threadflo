/**
 * SYNTHETIC adapter: an accounting-like provider used to prove the research foundation.
 * API key auth + page-number pagination + vouchers/ledgers/stock items with decimal amounts.
 * No incremental reads, no deletion visibility, no documents. Never a real provider.
 */
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AdapterContext, type HttpResponse, type ResearchAdapter,
} from "../contract";
import { isPlainObject, parseLossless, type JsonValue } from "../json";

export const LEDGER_HOST = "books.synthetic-ledger.test";

function check(res: HttpResponse) {
  if (res.status === 401 || res.status === 403) throw new AuthorizationRequired("API key rejected");
  if (res.status === 429) throw new RateLimited(Number(res.headers["retry-after"] ?? "1") * 1000);
  if (res.status >= 500) throw new TransientProviderError(`ledger ${res.status}`);
  if (res.status !== 200) throw new InvalidProviderResponse(`ledger returned ${res.status}`);
  const body = parseLossless(res.text);
  if (!isPlainObject(body)) throw new InvalidProviderResponse("ledger body is not an object");
  return body as Record<string, JsonValue>;
}

const get = (ctx: AdapterContext, path: string) =>
  ctx.http({ url: `https://${LEDGER_HOST}/api${path}`, headers: { "x-api-key": ctx.credentials.api_key, "x-company": ctx.credentials.company_code } }).then(check);

const TYPES: Record<string, { objectType: string; idField: string }> = {
  vouchers: { objectType: "voucher", idField: "guid" },
  ledgers: { objectType: "ledger", idField: "guid" },
  stock_items: { objectType: "stock_item", idField: "guid" },
};

export const syntheticLedger: ResearchAdapter = {
  manifest: {
    id: "synthetic.ledger",
    displayName: "Synthetic Ledger (simulated accounting)",
    adapterVersion: "1.0.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: true,
    kind: "api",
    auth: { method: "api_key", requiredPermissions: ["books.read"], readOnlyCredentials: "no", credentialFields: ["api_key", "company_code"], notes: "Simulated keys are full-access; the request allowlist (GET only) is the enforced read-only boundary." },
    endpoints: [
      { host: LEDGER_HOST, method: "GET", path: "/api/company" },
      ...Object.keys(TYPES).map((d) => ({ host: LEDGER_HOST, method: "GET" as const, path: `/api/${d}`, query: ["page", "per_page"] })),
    ],
    rateLimit: { requestsPerSecond: 1000, maxRetries: 2, baseBackoffMs: 10 },
    capabilities: { oauth: false, fetchRecord: false, documents: false, health: true, revoke: false, discoverDatasets: false },
    datasets: Object.entries(TYPES).map(([key, t]) => ({
      key,
      label: key.replace("_", " "),
      objectTypes: [t.objectType],
      identity: { field: t.idField, semantics: "GUID stable across edits; voucher numbers may repeat across voucher types", scope: "account" as const },
      pagination: { kind: "page" as const, maxPageSize: 100, reportsTotal: true },
      history: { available: true, note: "only the loaded financial years" },
      incremental: { supported: false as const, note: "no change feed; repeat full scans and compare versions" },
      deletion: { semantics: "invisible" as const, note: "deleted vouchers simply disappear; absence from a complete scan is not proof of deletion" },
      listCompleteness: "detail" as const,
      consistency: "none" as const,
    })),
    sensitivePaths: ["party.gstin", "party.address", "bank_details"],
    limitations: ["Synthetic simulator only.", "No incremental reads; deletions are not observable.", "Amounts are decimal strings or exact numbers in source units (INR)."],
  },

  async validate(ctx) {
    if (!ctx.credentials.api_key || !ctx.credentials.company_code) throw new AuthorizationRequired("API key and company code are required");
    const c = await get(ctx, "/company");
    return { externalAccountId: String(c.company_guid), displayName: String(c.name), grantedPermissions: Array.isArray(c.permissions) ? c.permissions.map(String) : [], metadata: { books_from: c.books_from ?? null } };
  },

  async fetchPage(ctx, req) {
    const t = TYPES[req.dataset];
    if (!t) throw new InvalidProviderResponse(`unknown dataset ${req.dataset}`);
    const page = typeof req.cursor === "number" ? req.cursor : 1;
    const body = await get(ctx, `/${req.dataset}?page=${page}&per_page=${req.pageSize}`);
    const items = body.items;
    if (!Array.isArray(items) || typeof body.page !== "number") throw new InvalidProviderResponse("ledger page missing items[] or page");
    const totalPages = typeof body.total_pages === "number" ? body.total_pages : undefined;
    return {
      records: items.map((raw) => {
        if (!isPlainObject(raw) || typeof raw[t.idField] !== "string") throw new InvalidProviderResponse(`ledger object without ${t.idField}`);
        return { objectType: t.objectType, externalId: raw[t.idField] as string, payload: raw, completeness: "detail" as const, sourceUpdatedAt: typeof raw.altered_on === "string" ? raw.altered_on : undefined };
      }),
      page: { number: body.page, totalPages },
      nextCursor: totalPages !== undefined && body.page < totalPages ? body.page + 1 : null,
      expectedTotal: typeof body.total_count === "number" ? body.total_count : undefined,
    };
  },

  async health(ctx) {
    await get(ctx, "/company");
    return { ok: true, detail: "company endpoint reachable" };
  },
};
