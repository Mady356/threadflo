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
  type AdapterContext, type DatasetDescriptor, type EndpointRule, type HttpResponse, type ResearchAdapter, type SourceRecordInput,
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
const ALL_MODULES = [...ZOHO_READ_MODULES, "estimates", "projects"];
export const ZOHO_FORBIDDEN_SCOPES = [
  ...ALL_MODULES.flatMap((m) => ["CREATE", "UPDATE", "DELETE", "ALL"].map((op) => `ZohoBooks.${m}.${op}`)),
  "ZohoBooks.fullaccess.all", "ZohoBooks.FullAccess.all", "ZohoInventory.FullAccess.all",
];

type Ds = { key: string; label: string; path: string; list: string; id: string; detail?: string; range?: boolean; doc?: "pdf" | "attachment"; listTier?: "summary" | "detail"; note?: string };
export const ZOHO_DATASETS: Ds[] = [
  { key: "organization", label: "Organization profile (currency, fiscal year, plan, GSTIN)", path: "/organizations", list: "organizations", id: "organization_id", listTier: "detail" },
  { key: "currencies", label: "Currencies", path: "/settings/currencies", list: "currencies", id: "currency_id", listTier: "detail" },
  { key: "taxes", label: "Taxes", path: "/settings/taxes", list: "taxes", id: "tax_id", listTier: "detail" },
  { key: "locations", label: "Locations / branches / warehouses", path: "/locations", list: "locations", id: "location_id", listTier: "detail" },
  { key: "chart_of_accounts", label: "Chart of accounts", path: "/chartofaccounts", list: "chartofaccounts", id: "account_id", detail: "chart_of_account" },
  { key: "items", label: "Items (SKU, HSN, rates, per-location stock where enabled)", path: "/items", list: "items", id: "item_id", detail: "item" },
  { key: "pricebooks", label: "Price lists", path: "/pricebooks", list: "pricebooks", id: "pricebook_id", listTier: "detail", note: "path name per Zoho navigation 'Price Lists'; unverified" },
  { key: "contacts", label: "Customers and vendors", path: "/contacts", list: "contacts", id: "contact_id", detail: "contact" },
  { key: "salesorders", label: "Sales orders", path: "/salesorders", list: "salesorders", id: "salesorder_id", detail: "salesorder", range: true },
  { key: "invoices", label: "Invoices", path: "/invoices", list: "invoices", id: "invoice_id", detail: "invoice", range: true, doc: "pdf" },
  { key: "creditnotes", label: "Credit notes", path: "/creditnotes", list: "creditnotes", id: "creditnote_id", detail: "creditnote", range: true },
  { key: "customerpayments", label: "Customer payments and invoice allocations", path: "/customerpayments", list: "customerpayments", id: "payment_id", detail: "payment", range: true },
  { key: "purchaseorders", label: "Purchase orders", path: "/purchaseorders", list: "purchaseorders", id: "purchaseorder_id", detail: "purchaseorder", range: true },
  { key: "bills", label: "Vendor bills (with original uploaded attachment)", path: "/bills", list: "bills", id: "bill_id", detail: "bill", range: true, doc: "attachment" },
  { key: "vendorcredits", label: "Vendor credits", path: "/vendorcredits", list: "vendor_credits", id: "vendor_credit_id", detail: "vendor_credit", range: true },
  { key: "vendorpayments", label: "Vendor payments and bill allocations", path: "/vendorpayments", list: "vendorpayments", id: "payment_id", detail: "vendorpayment", range: true },
  { key: "expenses", label: "Expenses", path: "/expenses", list: "expenses", id: "expense_id", detail: "expense", range: true },
  { key: "journals", label: "Manual journals", path: "/journals", list: "journals", id: "journal_id", detail: "journal", range: true },
  { key: "bankaccounts", label: "Bank and gateway clearing accounts", path: "/bankaccounts", list: "bankaccounts", id: "account_id", listTier: "detail" },
  { key: "banktransactions", label: "Bank transactions", path: "/banktransactions", list: "banktransactions", id: "transaction_id", range: true, listTier: "detail" },
];

const LIST_QUERY = ["organization_id", "page", "per_page", "date_start", "date_end"];

function endpoints(dc: ZohoDc): EndpointRule[] {
  const { api, accounts } = ZOHO_DATA_CENTRES[dc];
  const rules: EndpointRule[] = [
    { host: api, method: "GET", path: "/books/v3/organizations" },
    { host: accounts, method: "POST", path: "/oauth/v2/token", purpose: "auth" },
    { host: accounts, method: "POST", path: "/oauth/v2/token/revoke", purpose: "auth", query: ["token"] },
  ];
  for (const d of ZOHO_DATASETS) {
    if (d.key === "organization") continue;
    rules.push({ host: api, method: "GET", path: `/books/v3${d.path}`, query: d.range ? LIST_QUERY : LIST_QUERY.slice(0, 3) });
    // The shared guard applies the first rule matching a path, so the PDF form (accept=pdf) shares the detail rule.
    if (d.detail) rules.push({ host: api, method: "GET", path: `/books/v3${d.path}/{id}`, query: d.doc === "pdf" ? ["organization_id", "accept"] : ["organization_id"], ...(d.doc === "pdf" ? { maxBytes: 25 * 1024 * 1024 } : {}) });
    if (d.doc === "attachment") rules.push({ host: api, method: "GET", path: `/books/v3${d.path}/{id}/attachment`, query: ["organization_id"], purpose: "document", maxBytes: 25 * 1024 * 1024 });
  }
  return rules;
}

export const objectTypeOf = (key: string) => key.endsWith("ies") ? `${key.slice(0, -3)}y` : key.endsWith("xes") ? key.slice(0, -2) : key.replace(/s$/, "");
const descriptor = (d: Ds): DatasetDescriptor => ({
  key: d.key, label: d.label, objectTypes: [objectTypeOf(d.key)],
  identity: { field: d.id, semantics: "Zoho record id (string), unique within the organization", scope: "account" },
  pagination: { kind: "page", maxPageSize: 200, reportsTotal: false },
  history: { available: true, note: d.range ? "all history the plan retains; date_start/date_end range reads supported" : "current list" },
  incremental: { supported: false, note: "a documented last-modified filter could not be confirmed; changes are detected by repeated scans and version comparison" },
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
    // 44 per-minute, 45 daily, 1070 concurrency. Daily exhaustion is surfaced to the engine as a bounded wait.
    const after = Number(res.headers["retry-after"] ?? 0) * 1000;
    throw new RateLimited(Math.min(after || (code === 45 ? 60_000 : 2_000), 60_000));
  }
  if (res.status >= 500) throw new TransientProviderError(`Zoho ${res.status}`);
  if (res.status !== 200 || !isPlainObject(body) || (code !== null && code !== 0)) throw new InvalidProviderResponse(`Zoho returned ${res.status}${code !== null ? ` code ${code}` : ""}`);
  return body as Record<string, any>;
}

function zohoAdapter(dc: ZohoDc): ResearchAdapter {
  const { api, accounts, name } = ZOHO_DATA_CENTRES[dc];
  const base = `https://${api}/books/v3`;
  const org = (ctx: AdapterContext) => {
    const id = ctx.connection.externalAccountId;
    if (!/^\d{1,30}$/.test(id)) throw new InvalidProviderResponse("connection is not bound to a Zoho organization");
    return id;
  };
  const get = (ctx: AdapterContext, path: string, query: Record<string, string> = {}) =>
    ctx.http({ url: `${base}${path}?${new URLSearchParams(query)}`, headers: { authorization: `Zoho-oauthtoken ${ctx.credentials.access_token}`, accept: "application/json" } });
  const idText = (v: unknown) => (v instanceof RawNumber ? v.source : String(v ?? ""));
  const toRecord = (d: Ds, raw: Record<string, any>, completeness: SourceRecordInput["completeness"]): SourceRecordInput => {
    const status = String(raw.status ?? "").toLowerCase();
    return {
      objectType: objectTypeOf(d.key), externalId: idText(raw[d.id]), payload: raw as JsonValue, completeness,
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
      adapterVersion: "0.1.0",
      contractVersion: RESEARCH_CONTRACT_VERSION,
      synthetic: false,
      kind: "api",
      auth: {
        method: "oauth2", requiredPermissions: ZOHO_READ_SCOPES, forbiddenPermissions: ZOHO_FORBIDDEN_SCOPES, readOnlyCredentials: "yes",
        notes: "Research-only OAuth client and READ scopes; separate from the accounting connector. Granted scopes are checked when Zoho reports them in the token response (unverified live).",
      },
      endpoints: endpoints(dc),
      rateLimit: { requestsPerSecond: 1.5, maxRetries: 4, baseBackoffMs: 1000 },
      capabilities: { oauth: true, fetchRecord: true, documents: true, health: false, revoke: true, discoverDatasets: false },
      datasets: ZOHO_DATASETS.map(descriptor),
      sensitivePaths: ["email", "phone", "mobile", "contact_persons", "billing_address", "shipping_address", "address", "bank_account_number", "account_number", "ifsc", "pan_no", "gst_no", "customer_name", "vendor_name", "card"],
      limitations: [
        "Multiple organizations under one grant are refused (contract v1 has no post-OAuth account selection).",
        "No incremental reads: a last-modified filter could not be confirmed in current documentation.",
        "Financial reports (P&L, balance sheet, trial balance, aging) have no confirmed Books API; merchant-exported files are the supported route.",
        "Warehouse batches, serials, transfer orders and inventory adjustments belong to Zoho Inventory (separate API, not built).",
        "Daily API limits by plan (1,000–10,000 calls) bound how much history one connection can read per day.",
      ],
    },

    async validate(ctx) {
      const body = check(await get(ctx, "/organizations"));
      const orgs = Array.isArray(body.organizations) ? body.organizations : [];
      const pinned = /^\d+$/.test(ctx.connection.externalAccountId) ? orgs.filter((o: any) => idText(o.organization_id) === ctx.connection.externalAccountId) : orgs;
      if (pinned.length !== 1) throw new InvalidProviderResponse(pinned.length === 0 ? "the grant has no access to the connected organization" : "the grant covers several organizations; connect one organization per grant");
      const o = pinned[0];
      return {
        externalAccountId: idText(o.organization_id), displayName: String(o.name ?? "Zoho organization"),
        grantedPermissions: String(ctx.credentials.scope ?? "").split(/[,\s]+/).filter(Boolean),
        metadata: { dataCentre: dc, currency: o.currency_code ?? null, plan: o.plan_name ?? null, fiscalYearStartMonth: o.fiscal_year_start_month ?? null },
      };
    },

    async fetchPage(ctx, req) {
      const d = requireDs(req.dataset);
      if (req.mode === "incremental") throw new InvalidProviderResponse("incremental reads are not supported for Zoho Books");
      if (d.key === "organization") {
        const body = check(await get(ctx, "/organizations"));
        const mine = (body.organizations ?? []).filter((o: any) => idText(o.organization_id) === org(ctx));
        return { records: mine.map((o: any) => toRecord(d, o, "detail")), nextCursor: null, expectedTotal: mine.length };
      }
      const page = typeof req.cursor === "number" ? req.cursor : 1;
      const q: Record<string, string> = { organization_id: org(ctx), page: String(page), per_page: String(Math.min(req.pageSize, 200)) };
      if (req.mode === "range") {
        if (!d.range) throw new InvalidProviderResponse(`${d.key} has no date range reads`);
        if (req.since) q.date_start = req.since.slice(0, 10);
        if (req.until) q.date_end = req.until.slice(0, 10);
      }
      const body = check(await get(ctx, d.path, q));
      const items = body[d.list];
      if (!Array.isArray(items)) throw new InvalidProviderResponse(`Zoho page missing ${d.list}[]`);
      const pc = body.page_context;
      if (!isPlainObject(pc) || typeof pc.has_more_page !== "boolean") throw new InvalidProviderResponse("Zoho pagination could not be verified (page_context.has_more_page)");
      for (const r of items) if (!isPlainObject(r) || !idText(r[d.id])) throw new InvalidProviderResponse(`Zoho ${d.key} object without ${d.id}`);
      return {
        records: items.map((r: any) => toRecord(d, r, d.listTier ?? "summary")),
        nextCursor: pc.has_more_page ? page + 1 : null,
        page: { number: page },
      };
    },

    async fetchRecord(ctx, dataset, externalId) {
      const d = requireDs(dataset);
      if (!d.detail) throw new InvalidProviderResponse(`${dataset} has no detail endpoint`);
      if (!/^\d{1,30}$/.test(externalId)) throw new InvalidProviderResponse("Zoho ids are numeric");
      const res = await get(ctx, `${d.path}/${externalId}`, { organization_id: org(ctx) });
      if (res.status === 404) return null;
      const body = check(res);
      if (!isPlainObject(body[d.detail])) throw new InvalidProviderResponse(`Zoho detail missing ${d.detail}`);
      return toRecord(d, body[d.detail], "detail");
    },

    async fetchDocument(ctx, ref) {
      const d = requireDs(ref.dataset);
      if (!d.doc || !/^\d{1,30}$/.test(ref.externalId)) return null;
      const res = d.doc === "pdf"
        ? await get(ctx, `${d.path}/${ref.externalId}`, { organization_id: org(ctx), accept: "pdf" })
        : await get(ctx, `${d.path}/${ref.externalId}/attachment`, { organization_id: org(ctx) });
      if (res.status === 404) return null;
      if (res.status !== 200) check(res);
      const type = String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      if (type === "application/json") { check(res); return null; } // JSON instead of bytes: no attachment
      const allowed: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };
      if (!allowed[type]) throw new InvalidProviderResponse(`unexpected document type ${type || "(none)"}`);
      const sha = res.headers["x-content-sha256"];
      return {
        filename: `${objectTypeOf(d.key)}-${ref.externalId}${d.doc === "pdf" ? "-provider-generated" : "-original-attachment"}.${allowed[type]}`,
        mediaType: type, bytes: res.bytes,
        ...(sha ? { checksum: { algorithm: "sha256" as const, value: sha } } : {}),
      };
    },

    async revoke(ctx) {
      if (!ctx.credentials.refresh_token) return;
      await ctx.http({ method: "POST", purpose: "auth", url: `https://${accounts}/oauth/v2/token/revoke?${new URLSearchParams({ token: ctx.credentials.refresh_token })}` });
    },

    async refreshCredentials(ctx) {
      if (!ctx.credentials.refresh_token) throw new AuthorizationRequired("no refresh token");
      const res = await ctx.http({ method: "POST", purpose: "auth", url: `https://${accounts}/oauth/v2/token`, headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: ctx.credentials.refresh_token, client_id: process.env.ZOHO_RESEARCH_CLIENT_ID ?? "", client_secret: process.env.ZOHO_RESEARCH_CLIENT_SECRET ?? "" }).toString() });
      if (res.status !== 200) throw new AuthorizationRequired("refresh rejected");
      const t = JSON.parse(res.text);
      if (!t.access_token) throw new AuthorizationRequired("refresh returned no access token");
      if (t.api_domain && new URL(t.api_domain).hostname !== api) throw new AuthorizationRequired("refresh returned a different data centre");
      return { credentials: { ...ctx.credentials, access_token: t.access_token }, expiresAt: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : undefined };
    },

    oauth: {
      authorizationUrl: ({ state, redirectUri, codeChallenge }) =>
        `https://${accounts}/oauth/v2/auth?${new URLSearchParams({ scope: ZOHO_READ_SCOPES.join(","), client_id: process.env.ZOHO_RESEARCH_CLIENT_ID ?? "", response_type: "code", access_type: "offline", prompt: "consent", redirect_uri: redirectUri, state, code_challenge: codeChallenge, code_challenge_method: "S256" })}`,
      async exchangeCode({ code, redirectUri, codeVerifier, http }) {
        // The research OAuth client is distinct from ZOHO_CLIENT_ID (accounting); its secret stays server-side.
        const clientId = process.env.ZOHO_RESEARCH_CLIENT_ID ?? "", clientSecret = process.env.ZOHO_RESEARCH_CLIENT_SECRET ?? "";
        const res = await http({ method: "POST", purpose: "auth", url: `https://${accounts}/oauth/v2/token`, headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: codeVerifier }).toString() });
        if (res.status !== 200) throw new AuthorizationRequired("authorization code rejected");
        const t = JSON.parse(res.text);
        if (!t.access_token || !t.refresh_token) throw new AuthorizationRequired("Zoho did not return offline tokens");
        if (t.api_domain && new URL(t.api_domain).hostname !== api) throw new AuthorizationRequired(`the account belongs to another Zoho data centre (${new URL(t.api_domain).hostname})`);
        // Only tokens are stored; the OAuth client secret stays in server configuration.
        return { credentials: { access_token: t.access_token, refresh_token: t.refresh_token, scope: String(t.scope ?? "") }, expiresAt: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : undefined };
      },
    },
  };
}

export const zohoResearchAdapters = (Object.keys(ZOHO_DATA_CENTRES) as ZohoDc[]).map(zohoAdapter);
