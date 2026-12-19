/**
 * Zoho Books research adapter (INT-RESEARCH-04). Read-only OAuth, separate from the accounting connector.
 *
 * - One registration per Zoho data centre ("zoho.books.in", "zoho.books.com", …): the shared endpoint guard
 *   then makes a connection physically unable to call another data centre's API or accounts host.
 * - READ scopes only; any CREATE/UPDATE/DELETE/ALL or full-access grant refuses the connection.
 *   The accounting connector's CREATE/UPDATE scope list is deliberately not reused.
 * - The organization is the connection's external account; every request carries exactly that organization_id.
 * - Endpoints and query parameter names are declared exactly; nothing else is reachable.
 *
 * Provider facts and their verification status: docs/integrations/research/tally-zoho/02-endpoints-permissions.md.
 */
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AccountIdentity, type AdapterContext, type DatasetDescriptor, type EndpointRule, type HttpResponse, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

/** Data centres (mirrors lib/integrations/accounting/providers/zoho-books/config.ts; adapters may not import it). */
export const ZOHO_DATA_CENTRES = {
  in: { name: "India", accounts: "accounts.zoho.in", api: "www.zohoapis.in" },
  com: { name: "United States", accounts: "accounts.zoho.com", api: "www.zohoapis.com" },
  eu: { name: "Europe", accounts: "accounts.zoho.eu", api: "www.zohoapis.eu" },
  au: { name: "Australia", accounts: "accounts.zoho.com.au", api: "www.zohoapis.com.au" },
  jp: { name: "Japan", accounts: "accounts.zoho.jp", api: "www.zohoapis.jp" },
  ca: { name: "Canada", accounts: "accounts.zohocloud.ca", api: "www.zohoapis.ca" },
  sa: { name: "Saudi Arabia", accounts: "accounts.zoho.sa", api: "www.zohoapis.sa" },
  ae: { name: "United Arab Emirates", accounts: "accounts.zoho.ae", api: "www.zohoapis.ae" },
} as const;
export type ZohoDc = keyof typeof ZOHO_DATA_CENTRES;

/** Module READ scopes. Mapping of items/locations/currencies to ZohoBooks.settings is documented by Zoho but unverified live. */
export const ZOHO_READ_MODULES = ["settings", "contacts", "invoices", "customerpayments", "creditnotes", "salesorders", "purchaseorders", "bills", "debitnotes", "vendorpayments", "expenses", "banking", "accountants"] as const;
export const ZOHO_READ_SCOPES = ZOHO_READ_MODULES.map((m) => `ZohoBooks.${m}.READ`);
const TRIAL_IDENTITY_SCOPES = ["ZohoBooks.settings.READ"];
const TRIAL_COLLECTION_SCOPES = [...TRIAL_IDENTITY_SCOPES, "ZohoBooks.invoices.READ"];
const requestedScopes = (stage?: "identity" | "collection") =>
  stage === "identity" ? TRIAL_IDENTITY_SCOPES : stage === "collection" ? TRIAL_COLLECTION_SCOPES : ZOHO_READ_SCOPES;

const ALL_MODULES = [...ZOHO_READ_MODULES, "estimates", "projects"];
export const ZOHO_FORBIDDEN_SCOPES = [
  ...ALL_MODULES.flatMap((m) => ["CREATE", "UPDATE", "DELETE", "ALL"].map((op) => `ZohoBooks.${m}.${op}`)),
  "ZohoBooks.fullaccess.all", "ZohoBooks.FullAccess.all", "ZohoInventory.FullAccess.all",
];

type Ds = { key: string; label: string; path: string; list: string; id: string; detail?: string; range?: boolean; doc?: "pdf" | "attachment" | "receipt"; listTier?: "summary" | "detail"; unpaged?: boolean; note?: string };
export const ZOHO_DATASETS: Ds[] = [
  { key: "organization", label: "Organization profile (currency, fiscal year, business configuration)", path: "/organizations", list: "organizations", id: "organization_id", detail: "organization", listTier: "detail" },
  { key: "currencies", label: "Currencies", path: "/settings/currencies", list: "currencies", id: "currency_id", listTier: "detail" },
  { key: "taxes", label: "Taxes", path: "/settings/taxes", list: "taxes", id: "tax_id", listTier: "detail" },
  { key: "locations", label: "Locations / branches / warehouses", path: "/locations", list: "locations", id: "location_id", listTier: "detail", unpaged: true },
  { key: "chart_of_accounts", label: "Chart of accounts", path: "/chartofaccounts", list: "chartofaccounts", id: "account_id", detail: "chart_of_account" },
  { key: "items", label: "Items (SKU, HSN, rates, per-location stock where enabled)", path: "/items", list: "items", id: "item_id", detail: "item" },
  { key: "pricebooks", label: "Price lists", path: "/pricebooks", list: "pricebooks", id: "pricebook_id", listTier: "detail", note: "path name per Zoho navigation 'Price Lists'; unverified" },
  { key: "contacts", label: "Customers and vendors", path: "/contacts", list: "contacts", id: "contact_id", detail: "contact" },
  { key: "salesorders", label: "Sales orders", path: "/salesorders", list: "salesorders", id: "salesorder_id", detail: "salesorder", range: true },
  { key: "invoices", label: "Invoices", path: "/invoices", list: "invoices", id: "invoice_id", detail: "invoice", range: true, doc: "pdf" },
  { key: "creditnotes", label: "Credit notes", path: "/creditnotes", list: "creditnotes", id: "creditnote_id", detail: "creditnote", range: true },
  { key: "customerpayments", label: "Customer payments and invoice allocations", path: "/customerpayments", list: "customer_payments", id: "payment_id", detail: "payment" },
  { key: "purchaseorders", label: "Purchase orders", path: "/purchaseorders", list: "purchaseorders", id: "purchaseorder_id", detail: "purchaseorder", range: true },
  { key: "bills", label: "Vendor bills (with original uploaded attachment)", path: "/bills", list: "bills", id: "bill_id", detail: "bill", range: true, doc: "attachment" },
  { key: "vendorcredits", label: "Vendor credits", path: "/vendorcredits", list: "vendorcredits", id: "vendor_credit_id", detail: "vendor_credit", range: true },
  { key: "vendorpayments", label: "Vendor payments and bill allocations", path: "/vendorpayments", list: "vendorpayments", id: "payment_id", detail: "vendorpayment", range: true },
  { key: "expenses", label: "Expenses", path: "/expenses", list: "expenses", id: "expense_id", detail: "expense", range: true, doc: "receipt" },
  { key: "journals", label: "Manual journals", path: "/journals", list: "journals", id: "journal_id", detail: "journal", range: true },
  { key: "bankaccounts", label: "Bank and gateway clearing accounts", path: "/bankaccounts", list: "bankaccounts", id: "account_id", listTier: "detail" },
  { key: "banktransactions", label: "Bank transactions", path: "/banktransactions", list: "banktransactions", id: "transaction_id", range: true, listTier: "detail" },
];

type ZohoOAuth = NonNullable<ResearchAdapter["oauth"]> & {
  listAccounts(ctx: AdapterContext): Promise<AccountIdentity[]>;
};
const ZOHO_ID = /^\d{1,30}$/;

function verifiedPermissions(scope: unknown, expected?: string[]): string[] {
  if (typeof scope !== "string" || !scope.trim()) throw new AuthorizationRequired("Zoho did not return verifiable granted scopes");
  const found = [...new Set(scope.split(/[,\s]+/).filter(Boolean))];
  if (found.some((permission) => !ZOHO_READ_SCOPES.includes(permission))) {
    throw new AuthorizationRequired("Zoho granted write access or permissions outside the research READ allowlist");
  }
  if (expected && (found.length !== expected.length || expected.some((permission) => !found.includes(permission)))) throw new AuthorizationRequired("Zoho granted incomplete research READ scopes");
  return found;
}

function confirmApiDomain(value: unknown, host: string) {
  if (value !== `https://${host}` && value !== `https://${host}/`) {
    throw new AuthorizationRequired(value ? "token identifies another Zoho data centre or API environment" : "Zoho did not confirm the regional API domain");
  }
}

function oauthClient(dc: ZohoDc) {
  const suffix = dc.toUpperCase();
  const clientId = process.env[`ZOHO_RESEARCH_CLIENT_ID_${suffix}`] ?? process.env.ZOHO_RESEARCH_CLIENT_ID;
  if (!clientId || clientId === process.env.ZOHO_CLIENT_ID) throw new AuthorizationRequired("A separate Zoho research OAuth client must be registered");
  return { clientId, secret: process.env[`ZOHO_RESEARCH_CLIENT_SECRET_${suffix}`] ?? process.env.ZOHO_RESEARCH_CLIENT_SECRET };
}

const LIST_QUERY = ["organization_id", "page", "per_page", "date_start", "date_end"];

function endpoints(dc: ZohoDc): EndpointRule[] {
  const { api, accounts } = ZOHO_DATA_CENTRES[dc];
  const rules: EndpointRule[] = [
    { host: api, method: "GET", path: "/books/v3/organizations" },
    { host: api, method: "GET", path: "/books/v3/organizations/{id}" },
    { host: accounts, method: "POST", path: "/oauth/v2/token", purpose: "auth" },
    { host: accounts, method: "POST", path: "/oauth/v2/token/revoke", purpose: "auth", query: ["token"] },
  ];
  for (const d of ZOHO_DATASETS) {
    if (d.key === "organization") continue;
    rules.push({ host: api, method: "GET", path: `/books/v3${d.path}`, query: d.unpaged ? ["organization_id"] : d.range ? LIST_QUERY : LIST_QUERY.slice(0, 3) });
    // Put the literal PDF route before the generic detail path for the v1 endpoint guard.
    if (d.doc === "pdf") rules.push({ host: api, method: "GET", path: "/books/v3/invoices/pdf", query: ["organization_id", "invoice_ids"], purpose: "document", maxBytes: 25 * 1024 * 1024 });
    if (d.detail) rules.push({ host: api, method: "GET", path: `/books/v3${d.path}/{id}`, query: ["organization_id"] });
    if (d.doc === "attachment" || d.doc === "receipt") rules.push({ host: api, method: "GET", path: `/books/v3${d.path}/{id}/${d.doc}`, query: ["organization_id"], purpose: "document", maxBytes: 25 * 1024 * 1024 });
  }
  return rules;
}

export const objectTypeOf = (key: string) => key.endsWith("ies") ? `${key.slice(0, -3)}y` : key.endsWith("xes") ? key.slice(0, -2) : key.replace(/s$/, "");
const descriptor = (d: Ds): DatasetDescriptor => ({
  key: d.key, label: d.label, objectTypes: [objectTypeOf(d.key)],
  identity: { field: d.id, semantics: "Zoho record id (string), unique within the organization", scope: "account" },
  pagination: { kind: d.unpaged || d.key === "organization" ? "none" : "page", maxPageSize: 200, reportsTotal: false },
  history: { available: true, rangeSupported: !!d.range, note: d.range ? "all history the plan retains; date_start/date_end range reads supported" : "current list" },
  incremental: { supported: false, note: d.key === "invoices" ? "Zoho documents last_modified_time filtering, but a snapshot or advancing cursor has not been verified. Repeated full scans preserve observations." : "No reliable modification feed verified. Repeated full scans preserve observations." },
  deletion: { semantics: d.key === "invoices" || d.key === "bills" ? "status_field" : "invisible", note: "voided documents keep status 'void'; deleted records disappear and are not reported" },
  listCompleteness: d.listTier ?? "summary",
  consistency: "none",
  documents: !!d.doc,
});

function check(res: HttpResponse) {
  const body = res.text ? (() => { try { return parseLossless(res.text); } catch { return null; } })() : null;
  const code = isPlainObject(body) && typeof body.code === "number" ? body.code : null;
  if (res.status === 401) throw new AuthorizationRequired();
  if (res.status === 429 || code === 44 || code === 45 || code === 1070) {
    // Preserve the provider's entire wait. The shared worker durably defers long waits and
    // rejects waits over its supported bound; clipping here would retry before permission.
    const value = res.headers["retry-after"];
    let after = code === 45 ? 60_000 : 2_000;
    if (value !== undefined) {
      const text = value.trim();
      if (/^\d+(?:\.\d+)?$/.test(text)) after = Number(text) * 1000;
      else if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) after = Math.max(0, Date.parse(text) - Date.now());
      else throw new InvalidProviderResponse("Zoho returned an invalid Retry-After");
      if (!Number.isFinite(after) || after < 0) throw new InvalidProviderResponse("Zoho returned an invalid Retry-After");
    }
    throw new RateLimited(after);
  }
  if (res.status >= 500) throw new TransientProviderError(`Zoho ${res.status}`);
  if (res.status !== 200 || !isPlainObject(body) || (code !== null && code !== 0)) throw new InvalidProviderResponse(`Zoho returned ${res.status}${code !== null ? ` code ${code}` : ""}`);
  return body as Record<string, any>;
}

function zohoAdapter(dc: ZohoDc): ResearchAdapter & { oauth: ZohoOAuth } {
  const { api, accounts, name } = ZOHO_DATA_CENTRES[dc];
  const base = `https://${api}/books/v3`;
  const org = (ctx: AdapterContext) => {
    const id = ctx.connection.externalAccountId;
    if (!ZOHO_ID.test(id)) throw new InvalidProviderResponse("connection is not bound to a Zoho organization");
    return id;
  };
  const get = (ctx: AdapterContext, path: string, query: Record<string, string> = {}) =>
    ctx.http({ url: `${base}${path}?${new URLSearchParams(query)}`, headers: { authorization: `Zoho-oauthtoken ${ctx.credentials.access_token}`, accept: "application/json" } });
  const idText = (v: unknown) => (v instanceof RawNumber ? v.source : String(v ?? ""));
  const fenceOrg = (raw: Record<string, unknown>, expected: string) => {
    if (Object.hasOwn(raw, "organization_id") && idText(raw.organization_id) !== expected)
      throw new InvalidProviderResponse("Zoho response belongs to a different organization");
  };
  const accountsFor = async (ctx: AdapterContext): Promise<AccountIdentity[]> => {
    const grantedPermissions = verifiedPermissions(ctx.credentials.scope);
    const body = check(await get(ctx, "/organizations"));
    if (!Array.isArray(body.organizations)) throw new InvalidProviderResponse("Zoho organizations list is missing");
    const seen = new Set<string>();
    return body.organizations.flatMap((entry: unknown) => {
      if (!isPlainObject(entry)) throw new InvalidProviderResponse("Zoho organization entry is invalid");
      const id = idText(entry.organization_id);
      if (!ZOHO_ID.test(id) || seen.has(id)) throw new InvalidProviderResponse("Zoho organization identity is missing or duplicated");
      seen.add(id);
      if (entry.is_org_active === false) return [];
      return [{
        externalAccountId: id, displayName: String(entry.name ?? "Zoho organization"), grantedPermissions,
        metadata: {
          dataCentre: dc,
          currency: typeof entry.currency_code === "string" ? entry.currency_code : null,
          plan: typeof entry.plan_name === "string" ? entry.plan_name : null,
          fiscalYearStartMonth: typeof entry.fiscal_year_start_month === "number" ? entry.fiscal_year_start_month : null,
        },
      }];
    });
  };
  const readDetail = async (ctx: AdapterContext, d: Ds, externalId: string) => {
    if (!d.detail || !ZOHO_ID.test(externalId)) throw new InvalidProviderResponse("Invalid Zoho detail identity");
    const organizationId = org(ctx);
    if (d.key === "organization" && externalId !== organizationId) throw new InvalidProviderResponse("Zoho organization profile must match the bound account");
    const response = await get(ctx, `${d.path}/${externalId}`, d.key === "organization" ? {} : { organization_id: organizationId });
    if (response.status === 404) return null;
    const body = check(response);
    const detail = body[d.detail];
    if (!isPlainObject(detail) || idText(detail[d.id]) !== externalId)
      throw new InvalidProviderResponse("Zoho detail identity does not match the requested record");
    fenceOrg(body, organizationId);
    fenceOrg(detail, organizationId);
    return detail;
  };
  const toRecord = (d: Ds, raw: Record<string, any>, completeness: SourceRecordInput["completeness"]): SourceRecordInput => {
    const status = String(raw.status ?? "").toLowerCase();
    // Zoho's top-level *_url fields (e.g. invoice_url on zohosecurepay.com) are signed customer portal/payment links:
    // a fresh link on every request (which defeats version deduplication) and a capability URL to the customer's
    // document. Only their names are kept, as provenance. Observed in the first actual trial (29 Nov 2026).
    const links = Object.keys(raw).filter((key) => /_url$/.test(key) && typeof raw[key] === "string");
    const payload = links.length ? Object.fromEntries(Object.entries(raw).filter(([key]) => !links.includes(key))) : raw;
    return {
      objectType: objectTypeOf(d.key), externalId: idText(raw[d.id]), payload: payload as JsonValue, completeness,
      ...(links.length ? { provenance: { omitted_signed_links: links.sort() } } : {}),
      state: status === "void" || status === "cancelled" ? "cancelled" : "present",
      sourceCreatedAt: typeof raw.created_time === "string" ? raw.created_time : undefined,
      sourceUpdatedAt: typeof raw.last_modified_time === "string" ? raw.last_modified_time : undefined,
    };
  };
  const requireDs = (key: string) => { const d = ZOHO_DATASETS.find((x) => x.key === key); if (!d) throw new InvalidProviderResponse(`unknown Zoho dataset ${key}`); return d; };

  return {
    manifest: {
      id: `zoho.books.${dc}`,
      displayName: `Zoho Books (${name} data centre)`,
      adapterVersion: "0.1.1",
      contractVersion: RESEARCH_CONTRACT_VERSION,
      synthetic: false,
      kind: "api",
      auth: {
        method: "oauth2", requiredPermissions: ZOHO_READ_SCOPES, forbiddenPermissions: ZOHO_FORBIDDEN_SCOPES, readOnlyCredentials: "yes",
        notes: "Research-only OAuth client and READ scopes; separate from the accounting connector. Connect requires provider-reported granted scopes matching the exact research allowlist.",
      },
      endpoints: endpoints(dc),
      rateLimit: { requestsPerSecond: 1.5, maxRetries: 4, baseBackoffMs: 1000 },
      capabilities: { oauth: true, fetchRecord: true, documents: true, health: false, revoke: true, discoverDatasets: false },
      datasets: ZOHO_DATASETS.map(descriptor),
      identifierSemantics: [...new Set(ZOHO_DATASETS.map((dataset) => dataset.id))].map((path) => ({ path, kind: "provider_id" as const, pattern: "^[0-9]{1,30}$" })),
      sensitivePaths: ["email", "phone", "mobile", "fax", "contact_name", "company_id_value", "associated_users", "contact_persons", "billing_address", "shipping_address", "address", "bank_account_number", "account_number", "ifsc", "pan_no", "gst_no", "customer_name", "vendor_name", "card"],
      limitations: [
        "Organization selection requires the shared worker-backed OAuth account chooser.",
        "Initial consent requires provider-reported effective READ permissions; their availability is unverified because official token examples omit scope. Missing proof refuses connection.",
        "Currencies and other paged datasets refuse missing termination metadata; some official response examples do not provide enough evidence to prove a complete live scan.",
        "Invoice modification filtering is documented. Safe watermark advancement across mutable pages and deletion evidence remain unverified.",
        "Financial reports (P&L, balance sheet, trial balance, aging) have no confirmed Books API; merchant-exported files are the supported route.",
        "Warehouse batches, serials, transfer orders and inventory adjustments belong to Zoho Inventory (separate API, not built).",
        "Daily API limits by plan (1,000–10,000 calls) bound how much history one connection can read per day.",
      ],
    },

    async validate(ctx) {
      const accounts = await accountsFor(ctx);
      const pinned = ZOHO_ID.test(ctx.connection.externalAccountId);
      if (pinned) {
        const account = accounts.find((entry) => entry.externalAccountId === ctx.connection.externalAccountId);
        if (!account) throw new AuthorizationRequired("the grant has no access to the connected organization");
        return account;
      }
      if (accounts.length !== 1) throw new AuthorizationRequired(accounts.length ? "the grant covers several organizations; select an authorized organization" : "the grant has no authorized organization");
      return accounts[0];
    },

    async fetchPage(ctx, req) {
      const d = requireDs(req.dataset);
      if (req.mode === "incremental") throw new InvalidProviderResponse("incremental reads are not supported for Zoho Books");
      if (d.key === "organization") {
        const profile = await readDetail(ctx, d, org(ctx));
        if (!profile || profile.is_org_active === false) throw new AuthorizationRequired("the connected Zoho organization is unavailable");
        return { records: [toRecord(d, profile, "detail")], nextCursor: null, expectedTotal: 1 };
      }
      if (d.unpaged && req.cursor !== null) throw new InvalidProviderResponse("Zoho unpaged dataset received a cursor");
      const page = typeof req.cursor === "number" ? req.cursor : 1;
      const q: Record<string, string> = d.unpaged
        ? { organization_id: org(ctx) }
        : { organization_id: org(ctx), page: String(page), per_page: String(Math.min(req.pageSize, 200)) };
      if (req.mode === "range") {
        if (!d.range) throw new InvalidProviderResponse(`${d.key} has no date range reads`);
        if (req.since) q.date_start = req.since.slice(0, 10);
        if (req.until) q.date_end = req.until.slice(0, 10);
      }
      const body = check(await get(ctx, d.path, q));
      fenceOrg(body, q.organization_id);
      const items = body[d.list];
      if (!Array.isArray(items)) throw new InvalidProviderResponse(`Zoho page missing ${d.list}[]`);
      const pc = body.page_context;
      if (!d.unpaged && (!isPlainObject(pc) || typeof pc.has_more_page !== "boolean")) throw new InvalidProviderResponse("Zoho pagination could not be verified (page_context.has_more_page)");
      if (d.unpaged && pc !== undefined) throw new InvalidProviderResponse("Zoho unpaged response unexpectedly contains pagination; completeness must be reverified");
      for (const row of items) {
        if (!isPlainObject(row) || !ZOHO_ID.test(idText(row[d.id]))) throw new InvalidProviderResponse(`Zoho ${d.key} object without ${d.id}`);
        fenceOrg(row, q.organization_id);
        if (req.mode === "range" && (typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
          (q.date_start && row.date < q.date_start) || (q.date_end && row.date > q.date_end)))
          throw new InvalidProviderResponse("Zoho returned a record outside the requested date window");
      }
      return {
        records: items.map((r: any) => toRecord(d, r, d.listTier ?? "summary")),
        nextCursor: !d.unpaged && pc.has_more_page ? page + 1 : null,
        ...(d.unpaged ? { expectedTotal: items.length } : { page: { number: page } }),
      };
    },

    async fetchRecord(ctx, dataset, externalId) {
      const d = requireDs(dataset);
      const detail = await readDetail(ctx, d, externalId);
      return detail ? toRecord(d, detail, "detail") : null;
    },

    async fetchDocument(ctx, ref) {
      const d = requireDs(ref.dataset);
      if (!d.doc || !ZOHO_ID.test(ref.externalId)) return null;
      if (!(await readDetail(ctx, d, ref.externalId))) return null;
      const boundOrg = org(ctx);
      const res = d.doc === "pdf"
        ? await get(ctx, "/invoices/pdf", { organization_id: boundOrg, invoice_ids: ref.externalId })
        : await get(ctx, `${d.path}/${ref.externalId}/${d.doc}`, { organization_id: boundOrg });
      if ((res.headers["x-organization-id"] !== undefined && res.headers["x-organization-id"] !== boundOrg) ||
        (res.headers["x-record-id"] !== undefined && res.headers["x-record-id"] !== ref.externalId))
        throw new InvalidProviderResponse("Zoho document identity does not match the requested record");
      if (res.status === 404) return null;
      if (res.status !== 200) check(res);
      const type = String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      if (type === "application/json") { check(res); return null; } // JSON instead of bytes: no attachment
      const allowed: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };
      if (!res.bytes?.length || (d.doc === "pdf" && type !== "application/pdf") || !allowed[type]) throw new InvalidProviderResponse(`unexpected document type ${type || "(none)"}`);
      const sha = res.headers["x-content-sha256"];
      return {
        filename: `${objectTypeOf(d.key)}-${ref.externalId}${d.doc === "pdf" ? "-provider-generated" : d.doc === "receipt" ? "-original-receipt" : "-original-attachment"}.${allowed[type]}`,
        mediaType: type, bytes: res.bytes,
        ...(sha ? { checksum: { algorithm: "sha256" as const, value: sha } } : {}),
      };
    },

    async revoke(ctx) {
      if (!ctx.credentials.refresh_token) return;
      const result = await ctx.http({ method: "POST", purpose: "auth", url: `https://${accounts}/oauth/v2/token/revoke?${new URLSearchParams({ token: ctx.credentials.refresh_token })}` });
      if (result.status < 200 || result.status >= 300 || (result.text && JSON.parse(result.text).error)) throw new AuthorizationRequired("Zoho did not confirm token revocation");
    },

    async refreshCredentials(ctx) {
      const refreshToken = ctx.credentials.refresh_token;
      if (!refreshToken) throw new AuthorizationRequired("no refresh token");
      const { clientId, secret } = oauthClient(dc);
      if (!secret) throw new AuthorizationRequired("Zoho research client secret is unavailable");
      const res = await ctx.http({ method: "POST", purpose: "auth", url: `https://${accounts}/oauth/v2/token`, headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, client_secret: secret }).toString() });
      if (res.status !== 200) throw new AuthorizationRequired("refresh rejected");
      const t = JSON.parse(res.text);
      if (typeof t.access_token !== "string" || !t.access_token) throw new AuthorizationRequired("refresh returned no access token");
      confirmApiDomain(t.api_domain, api);
      // Zoho documents replacement of the access token using the existing refresh token.
      // A replacement refresh grant requires independent evidence of its permissions.
      const rotated = t.refresh_token !== undefined && t.refresh_token !== refreshToken;
      if (rotated && (typeof t.refresh_token !== "string" || !t.refresh_token)) throw new AuthorizationRequired("invalid Zoho refresh grant");
      const scope = verifiedPermissions(t.scope ?? (rotated ? undefined : ctx.credentials.scope), verifiedPermissions(ctx.credentials.scope)).join(",");
      const credentials = { ...ctx.credentials, access_token: t.access_token, refresh_token: rotated ? t.refresh_token : refreshToken, scope };
      const allowed = await accountsFor({ ...ctx, credentials });
      if (!allowed.some((account) => account.externalAccountId === org(ctx))) throw new AuthorizationRequired("the refreshed grant does not cover the bound Zoho organization");
      return { credentials, expiresAt: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : undefined };
    },

    oauth: {
      callbackKind: "zoho",
      listAccounts: accountsFor,
      authorizationUrl: ({ state, redirectUri, codeChallenge, trialStage }) =>
        `https://${accounts}/oauth/v2/auth?${new URLSearchParams({ scope: requestedScopes(trialStage).join(","), client_id: oauthClient(dc).clientId, response_type: "code", access_type: "offline", prompt: "consent", redirect_uri: redirectUri, state, code_challenge: codeChallenge, code_challenge_method: "S256" })}`,
      async exchangeCode({ code, callback, redirectUri, codeVerifier, http, trialStage }) {
        if (callback && (callback.kind !== "zoho" || (callback.location && callback.location !== (dc === "com" ? "us" : dc)) ||
          (callback.accountsServer && new URL(callback.accountsServer).origin !== `https://${accounts}`))) {
          throw new AuthorizationRequired("the OAuth callback identifies another Zoho data centre");
        }
        // The research OAuth client is distinct from ZOHO_CLIENT_ID (accounting); its secret stays server-side.
        const { clientId, secret } = oauthClient(dc);
        if (!secret) throw new AuthorizationRequired("Zoho research client secret is unavailable");
        const res = await http({ method: "POST", purpose: "auth", url: `https://${accounts}/oauth/v2/token`, headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, client_secret: secret, code_verifier: codeVerifier }).toString() });
        if (res.status !== 200) throw new AuthorizationRequired("authorization code rejected");
        const t = JSON.parse(res.text);
        if (typeof t.access_token !== "string" || !t.access_token || typeof t.refresh_token !== "string" || !t.refresh_token) throw new AuthorizationRequired("Zoho did not return offline tokens");
        confirmApiDomain(t.api_domain, api);
        // Only tokens are stored; the OAuth client secret stays in server configuration.
        return { credentials: { access_token: t.access_token, refresh_token: t.refresh_token, scope: verifiedPermissions(t.scope, requestedScopes(trialStage)).join(",") }, expiresAt: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : undefined };
      },
    },
  };
}

export const zohoResearchAdapters = (Object.keys(ZOHO_DATA_CENTRES) as ZohoDc[]).map(zohoAdapter);
