/**
 * SYNTHETIC Zoho Books data centres and organizations for research tests. Nothing here is a real merchant.
 * Shapes follow Zoho Books API v3 as documented (organization_id on every call, page_context, Zoho-oauthtoken),
 * with documented-but-unconfirmed parts (accept=pdf, bill attachments) clearly simulated.
 */
import { createHash } from "node:crypto";
import type { RawResponse, Transport } from "../http";
import { ZOHO_DATA_CENTRES, type ZohoDc } from "../adapters/zoho";

type Obj = Record<string, any>;
const enc = (s: string) => new TextEncoder().encode(s);
const json = (status: number, body: unknown, headers: Record<string, string> = {}): RawResponse => ({ status, headers: { "content-type": "application/json", ...headers }, bytes: enc(JSON.stringify(body)) });
/** Money as Zoho sends it: JSON numbers with two decimals in the text (kept exact by the lossless parser). */
const money = (n: number) => ({ __raw: n.toFixed(2) });
const serialize = (o: unknown) => JSON.stringify(o, (_k, v) => (v && typeof v === "object" && "__raw" in v ? `@@${v.__raw}@@` : v)).replace(/"@@(-?[\d.]+)@@"/g, "$1");

export function syntheticAttachment(kind: "pdf" | "jpeg", id: string) {
  return kind === "pdf"
    ? Buffer.concat([Buffer.from("%PDF-1.6\n%"), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3]), Buffer.from(`\n% SYNTHETIC Zoho document ${id}\n%%EOF\n`)])
    : Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from(`JFIF SYNTHETIC scanned supplier bill ${id}`), Buffer.from([0xff, 0xd9])]);
}

export class ZohoOrgSim {
  data: Record<string, Obj[]> = {};
  profile: Obj;
  modified = new Map<string, string>();
  constructor(readonly orgId: string, readonly name: string, seed = 1) {
    this.profile = { organization_id: orgId, name, currency_code: "INR", fiscal_year_start_month: "april", time_zone: "Asia/Kolkata", contact_name: "Synthetic Profile Contact", language_code: "en", is_org_active: true, tax_id_label: "GSTIN", tax_id_value: "27ABCDE9999F1Z9", org_address: { city: "Synthetic City", country: "India" } };
    const iso = (d: number) => new Date(Date.UTC(2025, 3, 1) + d * 86_400_000).toISOString().replace(".000Z", "+0530");
    const day = (d: number) => iso(d).slice(0, 10);
    this.data.currencies = [{ currency_id: "4600000000000097", currency_code: "INR", is_base_currency: true }];
    this.data.taxes = [{ tax_id: "4600000000000301", tax_name: "IGST5", tax_percentage: 5, tax_specific_type: "igst" }];
    this.data.locations = [{ location_id: "4600000000000501", location_name: "Main Warehouse (synthetic)", type: "general", is_primary: true }, { location_id: "4600000000000502", location_name: "Store Front (synthetic)", type: "general", is_primary: false }];
    this.data.chartofaccounts = ["Sales", "Cost of Goods Sold", "Inventory Asset", "Rent Expense", "Courier Charges", "Advertising", "Payment Gateway Fees", "Job Work Charges", "Razorpay Clearing", "HDFC Current (synthetic)"]
      .map((n, i) => ({ account_id: `46000000000006${String(i).padStart(2, "0")}`, account_name: n, account_type: i < 1 ? "income" : i < 3 ? "cost_of_goods_sold" : i < 8 ? "expense" : "bank" }));
    const items = [["SAR-RED-01", "Banarasi Saree Red", 2400, 1500, "AC-1001", 12], ["SAR-GRN-02", "Banarasi Saree Green", 2480, 1550, "AC-1002", 6], ["DUP-IND-04", "Cotton Dupatta Indigo", 480, 300, "", 40], ["", "Gift Wrap (service, no SKU)", 50, 0, "", 0], ["DUP-IND-04", "Cotton Dupatta Indigo v2", 480, 290, "AC-1005", 5]] as const;
    this.data.items = items.map(([sku, name, rate, cost, article, stock], i) => ({
      item_id: `46000000000010${String(i).padStart(2, "0")}`, name, sku, rate: money(rate), purchase_rate: money(cost), hsn_or_sac: sku ? "5208" : "998599", item_type: sku ? "inventory" : "service", status: "active",
      custom_fields: article ? [{ customfield_id: "4600000000000901", label: "Article Code", value: article }] : [],
      locations: sku ? [{ location_id: "4600000000000501", location_stock_on_hand: money(stock - 2), location_available_stock: money(stock - 3) }, { location_id: "4600000000000502", location_stock_on_hand: money(2), location_available_stock: money(2) }] : [],
      created_time: iso(i), last_modified_time: iso(i + 1),
    }));
    this.data.pricebooks = [{ pricebook_id: "4600000000001501", name: "Wholesale (synthetic)", pricebook_type: "fixed_percentage", percentage: 10 }];
    this.data.contacts = Array.from({ length: 6 }, (_, i) => ({
      contact_id: `46000000000020${String(i).padStart(2, "0")}`, contact_name: i < 4 ? `Synthetic Buyer ${i + 1}` : `Synthetic Mill ${i - 3}`, contact_type: i < 4 ? "customer" : "vendor",
      email: `zoho.contact${i}@example.test`, phone: `+91 90000 3000${i}`, gst_no: i % 2 ? `27ABCPD${3000 + i}Q1Z${i}` : "", outstanding_receivable_amount: money(0), created_time: iso(i), last_modified_time: iso(i + 2),
    }));
    const line = (item: number, q: number) => ({ line_item_id: `4600000000003${item}${q}0`, item_id: this.data.items[item].item_id, sku: this.data.items[item].sku, name: this.data.items[item].name, quantity: q, rate: this.data.items[item].rate, item_total: money(q * (items[item][2] as number)), location_id: "4600000000000501", tax_id: "4600000000000301" });
    this.data.salesorders = [{ salesorder_id: "4600000000004001", salesorder_number: "SO-00001", date: day(40), customer_id: "4600000000002000", reference_number: "SHOPIFY #2001", status: "fulfilled", total: money(5040), line_items: [line(0, 2)], created_time: iso(40), last_modified_time: iso(41) }];
    const invoice = (n: number, cust: number, d: number, items: Array<[number, number]>, ref: string, notes: string, status = "paid", balance?: number) => {
      const sub = items.reduce((t, [i, q]) => t + q * (this.data.items[i].rate.__raw * 1), 0);
      return { invoice_id: `46000000000050${String(n).padStart(2, "0")}`, invoice_number: `INV-${String(n).padStart(5, "0")}`, date: day(d), customer_id: this.data.contacts[cust].contact_id, customer_name: this.data.contacts[cust].contact_name,
        reference_number: ref, notes, status, total: money(sub * 1.05), balance: money(balance ?? (status === "paid" ? 0 : sub * 1.05)), location_id: "4600000000000501", salesperson_name: n % 2 ? "Synthetic Staff A" : "",
        line_items: items.map(([i, q]) => line(i, q)), created_time: iso(d), last_modified_time: iso(d + 1) };
    };
    this.data.invoices = [
      invoice(1, 0, 41, [[0, 2]], "SHOPIFY #2001", "Razorpay pay_ZSYN0000000001"),
      invoice(2, 1, 45, [[2, 5]], "SHOPIFY #2002", "Razorpay pay_ZSYN0000000002; Shiprocket AWB 77665544", "partially_paid", 1520),
      invoice(3, 2, 50, [[1, 1]], "", "Counter sale (fully credited)", "paid", 0),
      invoice(4, 3, 52, [[0, 1]], "", "Voided duplicate", "void", 0),
      invoice(5, 0, 60, [[1, 2], [2, 1]], "AMAZON-405-SYN", "Marketplace order", "paid"),
    ];
    this.data.creditnotes = [{ creditnote_id: "4600000000006001", creditnote_number: "CN-00001", date: day(55), customer_id: this.data.contacts[2].contact_id, reference_number: "INV-00003 return", status: "closed", total: money(2604), balance: money(0),
      invoices_credited: [{ invoice_id: "4600000000005003", amount_applied: money(2604) }], line_items: [line(1, 1)], created_time: iso(55), last_modified_time: iso(55) }];
    this.data.customer_payments = [
      { payment_id: "4600000000007001", payment_number: "PMT-1", date: day(42), customer_id: this.data.contacts[0].contact_id, amount: money(5040), bank_charges: money(100.8), payment_mode: "Razorpay", reference_number: "pay_ZSYN0000000001", account_id: "4600000000000608", invoices: [{ invoice_id: "4600000000005001", amount_applied: money(5040) }], created_time: iso(42), last_modified_time: iso(42) },
      { payment_id: "4600000000007002", payment_number: "PMT-2", date: day(46), customer_id: this.data.contacts[1].contact_id, amount: money(1000), bank_charges: money(20), payment_mode: "Razorpay", reference_number: "pay_ZSYN0000000002", account_id: "4600000000000608", invoices: [{ invoice_id: "4600000000005002", amount_applied: money(1000) }], created_time: iso(46), last_modified_time: iso(46) },
      { payment_id: "4600000000007003", payment_number: "PMT-3", date: day(61), customer_id: this.data.contacts[0].contact_id, amount: money(5292), bank_charges: money(0), payment_mode: "Bank Transfer", reference_number: "UTR-SYN-889", account_id: "4600000000000609", invoices: [{ invoice_id: "4600000000005005", amount_applied: money(5292) }], created_time: iso(61), last_modified_time: iso(61) },
    ];
    this.data.purchaseorders = [{ purchaseorder_id: "4600000000008001", purchaseorder_number: "PO-00001", date: day(5), vendor_id: this.data.contacts[4].contact_id, status: "billed", total: money(15960), line_items: [line(0, 6), line(1, 4)], created_time: iso(5), last_modified_time: iso(9) }];
    this.data.bills = [
      { bill_id: "4600000000009001", bill_number: "MILL1/0091", date: day(9), vendor_id: this.data.contacts[4].contact_id, vendor_name: "Synthetic Mill 1", status: "partially_paid", total: money(15960), balance: money(5960), purchaseorder_ids: ["4600000000008001"], has_attachment: true, line_items: [line(0, 6), line(1, 4)], created_time: iso(9), last_modified_time: iso(9) },
      { bill_id: "4600000000009002", bill_number: "MILL2-77", date: day(30), vendor_id: this.data.contacts[5].contact_id, vendor_name: "Synthetic Mill 2", status: "open", total: money(6300), balance: money(6300), has_attachment: false, line_items: [line(2, 20)], created_time: iso(30), last_modified_time: iso(30) },
    ];
    this.data.vendorcredits = [{ vendor_credit_id: "4600000000009501", vendor_credit_number: "VC-1", bills_credited: [], date: day(35), vendor_id: this.data.contacts[4].contact_id, total: money(300), balance: money(300), status: "open", created_time: iso(35), last_modified_time: iso(35) }];
    this.data.vendorpayments = [{ payment_id: "4600000000010001", payment_number: "VP-1", date: day(20), vendor_id: this.data.contacts[4].contact_id, amount: money(10000), paid_through_account_id: "4600000000000609", bills: [{ bill_id: "4600000000009001", amount_applied: money(10000) }], created_time: iso(20), last_modified_time: iso(20) }];
    const expense = (n: number, d: number, acct: number, amount: number, desc: string, extra: Obj = {}) => ({ expense_id: `46000000000110${n}`, date: day(d), account_id: this.data.chartofaccounts[acct].account_id, account_name: this.data.chartofaccounts[acct].account_name, total: money(amount), description: desc, location_id: "4600000000000501", created_time: iso(d), last_modified_time: iso(d), ...extra });
    this.data.expenses = [expense(1, 30, 3, 35000, "Rent May", { expense_receipt_name: "synthetic-rent-receipt.jpg" }), expense(2, 51, 4, 950, "Delhivery AWB 1234567890123", { customer_id: this.data.contacts[1].contact_id, is_billable: false }), expense(3, 52, 5, 5000, "Meta ads SYN-CAMP-7", { reporting_tags: [{ tag_name: "Channel", tag_option_name: "Online" }] }), expense(4, 70, 7, 2400, "Job work - Synthetic Karigar (no item link)")];
    this.data.journals = [{ journal_id: "4600000000012001", entry_number: "JV-1", journal_date: day(43), reference_number: "setl_ZSYN0001", notes: "Razorpay settlement", total: money(5040), line_items: [{ account_id: "4600000000000609", debit_or_credit: "debit", amount: money(4939.2) }, { account_id: "4600000000000606", debit_or_credit: "debit", amount: money(100.8) }, { account_id: "4600000000000608", debit_or_credit: "credit", amount: money(5040) }], created_time: iso(43), last_modified_time: iso(43) }];
    this.data.bankaccounts = [{ account_id: "4600000000000608", account_name: "Razorpay Clearing", account_type: "bank", balance: money(0) }, { account_id: "4600000000000609", account_name: "HDFC Current (synthetic)", account_type: "bank", account_number: "XXXXXX0001", balance: money(260000) }];
    this.data.banktransactions = [{ transaction_id: "4600000000013001", date: day(43), amount: money(4939.2), transaction_type: "deposit", reference_number: "setl_ZSYN0001", debit_or_credit: "debit", account_id: "4600000000000609", status: "matched" }];
    void seed;
  }
  /** The merchant edits an invoice in Zoho. */
  edit(list: string, id: string, idKey: string, patch: Obj) {
    const o = this.data[list].find((x) => x[idKey] === id)!;
    Object.assign(o, patch, { last_modified_time: "2025-09-01T10:00:00+0530" });
  }
}

const LISTS: Record<string, string> = { "/settings/currencies": "currencies", "/settings/taxes": "taxes", "/locations": "locations", "/chartofaccounts": "chartofaccounts", "/items": "items", "/pricebooks": "pricebooks", "/contacts": "contacts", "/salesorders": "salesorders", "/invoices": "invoices", "/creditnotes": "creditnotes", "/customerpayments": "customer_payments", "/purchaseorders": "purchaseorders", "/bills": "bills", "/vendorcredits": "vendorcredits", "/vendorpayments": "vendorpayments", "/expenses": "expenses", "/journals": "journals", "/bankaccounts": "bankaccounts", "/banktransactions": "banktransactions" };
const DETAIL: Record<string, [string, string]> = { items: ["item", "item_id"], contacts: ["contact", "contact_id"], salesorders: ["salesorder", "salesorder_id"], invoices: ["invoice", "invoice_id"], creditnotes: ["creditnote", "creditnote_id"], customer_payments: ["payment", "payment_id"], purchaseorders: ["purchaseorder", "purchaseorder_id"], bills: ["bill", "bill_id"], vendorcredits: ["vendor_credit", "vendor_credit_id"], vendorpayments: ["vendorpayment", "payment_id"], expenses: ["expense", "expense_id"], journals: ["journal", "journal_id"], chartofaccounts: ["chart_of_account", "account_id"] };
/** List endpoints return summaries: nested lines/allocations only on detail. */
const SUMMARY_OMIT = ["line_items", "invoices", "bills", "invoices_credited", "bills_credited", "custom_fields", "locations"];

export class ZohoBooksSim {
  orgs = new Map<string, { dc: ZohoDc; org: ZohoOrgSim }>();
  tokens = new Map<string, { dc: ZohoDc; orgs: string[]; scope: string }>();
  refresh = new Map<string, { dc: ZohoDc; orgs: string[]; scope: string }>(); // refresh token → grant
  codes = new Map<string, { dc: ZohoDc; orgs: string[]; scope: string }>();
  requests: Array<{ method: string; host: string; path: string; query: string }> = [];
  rateLimitNext = 0; dailyLimitNext = 0; retryAfter = "0"; expireAll = false; returnApiDomain?: string; brokenPageContext = false;
  addOrg(dc: ZohoDc, org: ZohoOrgSim) { this.orgs.set(org.orgId, { dc, org }); }
  /** A consent screen grant: which DC and organizations it covers, and the scopes Zoho reports. */
  grant(code: string, dc: ZohoDc, orgs: string[], scope: string) { this.codes.set(code, { dc, orgs, scope }); }

  handle(method: string, url: URL, headers: Record<string, string>, body?: string): RawResponse {
    this.requests.push({ method, host: url.hostname, path: url.pathname, query: url.search });
    const dc = (Object.keys(ZOHO_DATA_CENTRES) as ZohoDc[]).find((k) => ZOHO_DATA_CENTRES[k].api === url.hostname || ZOHO_DATA_CENTRES[k].accounts === url.hostname)!;
    if (url.hostname === ZOHO_DATA_CENTRES[dc].accounts) {
      if (url.pathname === "/oauth/v2/token/revoke") {
        const token = url.searchParams.get("token") ?? "";
        const grant = this.refresh.get(token);
        if (!grant) return json(400, { error: "invalid_token" });
        this.refresh.delete(token);
        for (const [access, issuedGrant] of this.tokens) if (issuedGrant === grant) this.tokens.delete(access);
        return json(200, { status: "success" });
      }
      const p = new URLSearchParams(body ?? "");
      if (p.get("grant_type") === "authorization_code") {
        const g = this.codes.get(p.get("code") ?? "");
        if (!g || g.dc !== dc || !p.get("code_verifier")) return json(400, { error: "invalid_code" });
        this.codes.delete(p.get("code")!);
        const access = `1000.synthetic-${this.tokens.size}`, refresh = `1000.synthetic-refresh-${this.tokens.size}`;
        this.tokens.set(access, g); this.refresh.set(refresh, g);
        return json(200, { access_token: access, refresh_token: refresh, api_domain: this.returnApiDomain ?? `https://${ZOHO_DATA_CENTRES[dc].api}`, token_type: "Bearer", expires_in: 3600, scope: g.scope });
      }
      if (p.get("grant_type") === "refresh_token") {
        const g = this.refresh.get(p.get("refresh_token") ?? "");
        if (!g) return json(400, { error: "invalid_code" });
        const access = `1000.synthetic-r${this.tokens.size}`;
        this.tokens.set(access, g);
        return json(200, { access_token: access, api_domain: `https://${ZOHO_DATA_CENTRES[dc].api}`, expires_in: 3600 });
      }
      return json(400, { error: "unsupported_grant_type" });
    }
    if (method !== "GET") return json(405, { code: 5, message: "Invalid URL" });
    const tok = this.tokens.get((headers.authorization ?? "").replace("Zoho-oauthtoken ", ""));
    if (!tok || this.expireAll) return json(401, { code: 57, message: "You are not authorized to perform this operation" });
    if (tok.dc !== dc) return json(401, { code: 57, message: "Invalid token for this data centre" });
    if (this.rateLimitNext) { this.rateLimitNext--; return json(429, { code: 44, message: "API calls per minute exceeded" }, { "retry-after": this.retryAfter }); }
    if (this.dailyLimitNext) { this.dailyLimitNext--; return json(429, { code: 45, message: "Daily API limit exceeded" }); }
    const path = url.pathname.replace(/^\/books\/v3/, "");
    if (path === "/organizations") {
      const list = tok.orgs.map((id) => this.orgs.get(id)!).filter((o) => o && o.dc === dc).map(({ org }) => ({ organization_id: org.orgId, name: org.name, currency_code: "INR", fiscal_year_start_month: 3, plan_name: "PROFESSIONAL", gst_no: "27ABCDE9999F1Z9" }));
      return json(200, { code: 0, message: "success", organizations: list });
    }
    const profileId = /^\/organizations\/(\d+)$/.exec(path)?.[1];
    if (profileId) {
      const profileOrg = this.orgs.get(profileId);
      if (!profileOrg || profileOrg.dc !== dc || !tok.orgs.includes(profileId)) return json(401, { code: 57, message: "No access to this organization profile" });
      return json(200, { code: 0, message: "success", organization: profileOrg.org.profile });
    }
    const orgId = url.searchParams.get("organization_id") ?? "";
    const o = this.orgs.get(orgId);
    if (!o || o.dc !== dc || !tok.orgs.includes(orgId)) return json(401, { code: 57, message: "You are not authorized to access this organization" });
    const org = o.org;
    if (path === "/invoices/pdf") {
      const invoiceId = url.searchParams.get("invoice_ids") ?? "";
      if (!org.data.invoices.some((invoice) => invoice.invoice_id === invoiceId)) return json(404, { code: 1002, message: "Invoice does not exist" });
      return { status: 200, headers: { "content-type": "application/pdf", "x-organization-id": orgId, "x-record-id": invoiceId }, bytes: syntheticAttachment("pdf", invoiceId) };
    }
    const listPath = Object.keys(LISTS).find((p) => path === p || path.startsWith(`${p}/`));
    if (!listPath) return json(404, { code: 5, message: "Invalid URL" });
    const key = LISTS[listPath];
    const rest = path.slice(listPath.length).split("/").filter(Boolean);
    const detail = DETAIL[key];
    if (rest.length) {
      const rec = detail && org.data[key].find((x) => x[detail[1]] === rest[0]);
      if (!rec) return json(404, { code: 1002, message: "Record does not exist" });
      if (rest[1] === "receipt" && key === "expenses") {
        if (!rec.expense_receipt_name) return json(404, { code: 1002, message: "Receipt does not exist" });
        const b = syntheticAttachment("jpeg", rest[0]);
        return { status: 200, headers: { "content-type": "image/jpeg", "x-organization-id": orgId, "x-record-id": rest[0] }, bytes: b };
      }
      if (rest[1] === "attachment") {
        if (!rec.has_attachment) return json(200, { code: 0, message: "No attachment" });
        const b = syntheticAttachment("jpeg", rest[0]);
        return { status: 200, headers: { "content-type": "image/jpeg", "x-content-sha256": createHash("sha256").update(b).digest("hex") }, bytes: new Uint8Array(b) };
      }
      return { status: 200, headers: { "content-type": "application/json" }, bytes: enc(serialize({ code: 0, message: "success", [detail[0]]: rec })) };
    }
    let rows = org.data[key];
    const ds = url.searchParams.get("date_start"), de = url.searchParams.get("date_end");
    const dateOf = (r: Obj) => r.date ?? r.journal_date ?? "";
    if (ds) rows = rows.filter((r) => dateOf(r) >= ds);
    if (de) rows = rows.filter((r) => dateOf(r) <= de);
    const unpaged = key === "locations";
    if (unpaged && (url.searchParams.has("page") || url.searchParams.has("per_page"))) return json(400, { code: 5, message: "Locations has no paging parameters" });
    const page = Number(url.searchParams.get("page") ?? 1), per = unpaged ? rows.length : Number(url.searchParams.get("per_page") ?? 200);
    const slice = rows.slice((page - 1) * per, page * per).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !SUMMARY_OMIT.includes(k))));
    const pc = unpaged || this.brokenPageContext ? undefined : { page, per_page: per, has_more_page: page * per < rows.length };
    return { status: 200, headers: { "content-type": "application/json" }, bytes: enc(serialize({ code: 0, message: "success", [key]: slice, page_context: pc })) };
  }
}

export function zohoTransport(sim: ZohoBooksSim, fallback?: Transport): Transport {
  const hosts = new Set<string>(Object.values(ZOHO_DATA_CENTRES).flatMap((d) => [d.api, d.accounts]));
  return async (req, limits) => {
    const url = new URL(req.url);
    if (hosts.has(url.hostname)) return sim.handle(req.method, url, req.headers ?? {}, req.body);
    if (fallback) return fallback(req, limits);
    throw new Error(`no simulator for ${url.hostname}`);
  };
}
