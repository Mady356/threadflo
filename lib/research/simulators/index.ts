/**
 * SYNTHETIC provider simulators for tests, benchmarks and local review of the research foundation.
 * All data is generated from a seed; nothing here is or resembles a real merchant's records.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { RawResponse, Transport } from "../http";
import { canonicalJson, RawNumber } from "../json";
import { LEDGER_HOST } from "../adapters/synthetic-ledger";
import { STOREFRONT_HOST } from "../adapters/synthetic-storefront";

type Obj = Record<string, any>;
type HttpResponse = RawResponse;
const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({ status, headers: { "content-type": "application/json", ...headers }, bytes: new TextEncoder().encode(canonicalJson(body)) });

/** A small binary PDF: header, a binary comment line (bytes ≥ 0x80 that are invalid UTF-8), id text, EOF. */
export function syntheticPdf(id: string) {
  return Buffer.concat([Buffer.from("%PDF-1.7\n%"), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0xff, 0x00, 0x80]), Buffer.from(`\n% SYNTHETIC invoice ${id}\n%%EOF\n`)]);
}

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const BIG = BigInt("9007199254740993"); // 2^53 + 1: cannot be represented as a JS number
const iso = (day: number) => new Date(Date.UTC(2026, 0, 1) + day * 3_600_000).toISOString();

export interface Faults {
  rateLimitNext?: number;
  serverErrorNext?: number;
  repeatCursorAfter?: number; // storefront: after N pages, return the same cursor again
  truncateAfter?: number; // storefront: mark truncated
  skipPage?: number; // ledger: when page N is requested, return page N+1
  overstateCount?: number; // add to reported totals
  stopEarlyAfterPages?: number; // claim no further pages while totals say otherwise
  expireTokens?: boolean;
}

export class StorefrontSim {
  orders = new Map<string, Obj>();
  products = new Map<string, Obj>();
  customers = new Map<string, Obj>();
  tombstones: Obj[] = [];
  tokens = new Set<string>(["synthetic-access-token"]);
  refresh = new Map<string, string>([["synthetic-refresh-token", "synthetic-access-token"]]);
  codes = new Set<string>(["synthetic-auth-code"]);
  faults: Faults = {};
  corruptChecksum = false;
  mutationsViaGet = 0;
  pagesServed = 0;
  requests: Array<{ method: string; path: string }> = [];
  clock = 1000;
  shop = { id: new RawNumber(String(BIG)), name: "Synthetic Saree House (SIMULATED)", currency: "INR", timezone: "Asia/Kolkata", scopes: ["read_orders", "read_products", "read_customers"] };

  constructor(readonly size = { orders: 120, products: 40, customers: 50 }, seed = 7) {
    const r = rng(seed);
    this.clock = Math.max(1000, size.orders + size.products + size.customers + 10); // server time is after every generated timestamp
    for (let i = 1; i <= size.customers; i++) {
      const id = String(BIG + BigInt(i * 10));
      this.customers.set(id, { id: new RawNumber(id), email: `synthetic.customer${i}@example.test`, phone: `+91 90000 ${String(10000 + i).slice(-5)}`, first_name: `Synthetic${i}`, tags: i % 3 ? [] : ["vip"], note: i % 4 === 0 ? null : i % 4 === 1 ? "" : undefined, created_at: iso(i), updated_at: iso(i) });
    }
    for (let i = 1; i <= size.products; i++) {
      const id = String(8_000_000_000 + i);
      this.products.set(id, {
        id: Number(id), title: `Synthetic Banarasi Saree ${i}`, vendor: `Synthetic Supplier ${1 + (i % 5)}`, product_type: i % 2 ? "Saree" : "Dupatta",
        variants: Array.from({ length: 1 + (i % 3) }, (_, v) => ({ id: Number(id) * 10 + v, sku: i % 9 === 0 ? null : `SYN-${String(i).padStart(4, "0")}-${v}`, barcode: i % 7 === 0 ? "" : `0089${String(i * 10 + v).padStart(6, "0")}`, price: new RawNumber((1999 + i * 25).toFixed(2)), inventory_quantity: Math.floor(r() * 10) })),
        created_at: iso(i), updated_at: iso(i + 1),
      });
    }
    for (let i = 1; i <= size.orders; i++) {
      const id = String(BIG + BigInt(100_000 + i));
      const lines = 1 + (i % 3);
      const customer = [...this.customers.values()][i % size.customers];
      this.orders.set(id, {
        id: new RawNumber(id), name: `#${1000 + i}`, currency: "INR",
        total_price: new RawNumber((2500 + i * 13.5).toFixed(2)), financial_status: i % 10 === 0 ? "refunded" : "paid",
        customer: customer && { id: customer.id, email: customer.email, first_name: customer.first_name },
        shipping_address: { city: ["Varanasi", "Surat", "Jaipur"][i % 3], zip: `2210${String(i % 100).padStart(2, "0")}`, address1: `${i} Synthetic Lane` },
        line_items: Array.from({ length: lines }, (_, l) => ({ id: Number(id.slice(-9)) * 10 + l, sku: `SYN-${String(1 + ((i + l) % size.products)).padStart(4, "0")}-0`, quantity: 1 + l, price: new RawNumber("1999.00"), tax_lines: [{ title: "IGST", rate: new RawNumber("0.05"), price: new RawNumber("99.95") }] })),
        discount_codes: i % 5 === 0 ? [{ code: "SYNTH10", amount: new RawNumber("250.00") }] : [],
        note_attributes: i % 4 === 0 ? [{ name: "gift", value: "yes" }] : [],
        cancelled_at: i % 17 === 0 ? iso(i + 5) : null,
        created_at: iso(i), updated_at: iso(i + 2),
      });
    }
  }

  /** Change one order (as a merchant would in the provider UI). */
  touchOrder(id: string, patch: Obj) {
    const o = this.orders.get(id)!;
    this.clock += 1;
    Object.assign(o, patch, { updated_at: iso(this.clock) });
    this.version++;
  }
  deleteOrder(id: string) {
    this.orders.delete(id);
    this.version++;
    this.clock += 1;
    this.tombstones.push({ id: new RawNumber(id), deleted: true, deleted_at: iso(this.clock), updated_at: iso(this.clock) });
  }

  private sortCache = new Map<string, { size: number; version: number; list: Obj[] }>();
  private version = 0;
  /** Objects in id order, cached between pages (the simulator must not dominate benchmark timings). */
  private sorted(name: string, store: Map<string, Obj>) {
    const hit = this.sortCache.get(name);
    if (hit && hit.size === store.size && hit.version === this.version) return hit.list;
    const key = (o: Obj) => BigInt(String(o.id instanceof RawNumber ? o.id.source : o.id));
    const list = [...store.values()].map((o) => [key(o), o] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, o]) => o);
    this.sortCache.set(name, { size: store.size, version: this.version, list });
    return list;
  }

  private summary(o: Obj) {
    // List endpoints omit nested tax lines: a summary projection, not a changed object.
    return { ...o, line_items: o.line_items.map(({ tax_lines: _t, ...l }: Obj) => l) };
  }

  handle(method: string, url: URL, headers: Record<string, string>, body?: string): HttpResponse {
    this.requests.push({ method, path: url.pathname });
    if (url.pathname === "/oauth/token" && method === "POST") {
      const b = JSON.parse(body || "{}");
      if (b.grant_type === "authorization_code" && this.codes.delete(b.code) && b.code_verifier) return this.issue("synthetic-refresh-token");
      if (b.grant_type === "refresh_token" && this.refresh.has(b.refresh_token)) return this.issue(b.refresh_token);
      return json(400, { error: "invalid_grant" });
    }
    if (url.pathname === "/oauth/revoke" && method === "POST") { this.tokens.delete(JSON.parse(body || "{}").token); return json(200, { ok: true }); }
    if (method !== "GET") return json(405, { error: "method not allowed" });
    const token = (headers.authorization || "").replace("Bearer ", "");
    if (this.faults.expireTokens || !this.tokens.has(token)) return json(401, { error: "invalid token" });
    if (this.faults.rateLimitNext) { this.faults.rateLimitNext--; return json(429, { error: "slow down" }, { "retry-after": "0" }); }
    if (this.faults.serverErrorNext) { this.faults.serverErrorNext--; return json(503, { error: "unavailable" }); }
    const parts = url.pathname.replace(/^\/v2\//, "").split("/");
    if (parts[0] === "shop") return json(200, this.shop);
    const store = (this as any)[parts[0]] as Map<string, Obj> | undefined;
    if (!store || !["orders", "products", "customers"].includes(parts[0])) return json(404, { error: "not found" });
    if (parts.length === 3 && parts[2] === "invoice.pdf") {
      if (!store.has(parts[1])) return json(404, {});
      const pdf = syntheticPdf(parts[1]);
      return { status: 200, headers: { "content-type": "application/pdf", "x-content-sha256": this.corruptChecksum ? "0".repeat(64) : createHash("sha256").update(pdf).digest("hex") }, bytes: new Uint8Array(pdf) };
    }
    // A provider endpoint that mutates on GET: never declared by the adapter, so the guard must refuse it.
    if (parts.length === 3 && parts[2] === "cancel") { const o = store.get(parts[1]); if (o) o.cancelled_at = iso(this.clock); this.mutationsViaGet++; return json(200, { cancelled: true }); }
    if (parts.length === 2) return store.has(parts[1]) ? json(200, { object: store.get(parts[1]) }) : json(404, {});
    const since = url.searchParams.get("updated_since");
    let all = this.sorted(parts[0], store);
    if (since) {
      all = all.filter((o) => o.updated_at >= since);
      if (parts[0] === "orders") all.push(...this.tombstones.filter((t) => t.updated_at >= since));
    }
    const limit = Number(url.searchParams.get("limit") || 50);
    const offset = Number(Buffer.from(url.searchParams.get("page_info") || "MA==", "base64url").toString() || 0);
    this.pagesServed++;
    const slice = all.slice(offset, offset + limit).map((o) => (parts[0] === "orders" && !o.deleted ? this.summary(o) : o));
    let next: string | null = offset + limit < all.length ? Buffer.from(String(offset + limit)).toString("base64url") : null;
    if (this.faults.repeatCursorAfter && this.pagesServed > this.faults.repeatCursorAfter) next = url.searchParams.get("page_info") || next;
    const stopEarly = this.faults.stopEarlyAfterPages && this.pagesServed >= this.faults.stopEarlyAfterPages;
    return json(200, {
      [parts[0]]: slice,
      next_page_info: stopEarly ? null : next,
      has_more: stopEarly && next !== null ? true : undefined,
      count: all.length + (this.faults.overstateCount ?? 0),
      truncated: this.faults.truncateAfter && this.pagesServed > this.faults.truncateAfter ? true : undefined,
      api_version: "2026-10",
      server_time: iso(this.clock),
    });
  }

  private issue(refreshToken: string) {
    const access = `synthetic-access-${Math.random().toString(36).slice(2)}`;
    this.tokens.add(access);
    this.refresh.set(refreshToken, access);
    return json(200, { access_token: access, refresh_token: refreshToken, expires_at: new Date(Date.now() + 3_600_000).toISOString() });
  }
}

export class LedgerSim {
  vouchers: Obj[] = [];
  ledgers: Obj[] = [];
  stock_items: Obj[] = [];
  keys = new Map([["synthetic-ledger-key", "SYNCO"]]);
  faults: Faults = {};
  requests: Array<{ method: string; path: string }> = [];

  constructor(readonly size = { vouchers: 130 }, seed = 11) {
    const r = rng(seed);
    for (let i = 1; i <= 25; i++) this.ledgers.push({ guid: `syn-ledger-${i}`, name: `Synthetic Party ${i}`, parent: i % 2 ? "Sundry Debtors" : "Sundry Creditors", gstin: i % 3 ? `09ABCDE${String(1000 + i).slice(-4)}F1Z${i % 9}` : null, opening_balance: new RawNumber(`${i * 100}.00`), altered_on: iso(i) });
    for (let i = 1; i <= 40; i++) this.stock_items.push({ guid: `syn-item-${i}`, name: `Synthetic Banarasi Saree ${i}`, alias: i % 9 === 0 ? null : `SYN-${String(i).padStart(4, "0")}-0`, part_no: `00${i}`, base_unit: "pcs", closing_qty: `${Math.floor(r() * 10)} pcs`, altered_on: iso(i) });
    for (let i = 1; i <= size.vouchers; i++) {
      // References follow storefront order names with deliberate gaps, duplicates and formatting variants.
      const ref = i % 11 === 0 ? null : i % 13 === 0 ? ` #${1000 + i} ` : i > 120 ? `#${1000 + i - 120}` : `#${1000 + i}`;
      this.vouchers.push({
        guid: `syn-voucher-${String(i).padStart(5, "0")}`, voucher_number: String(i).padStart(6, "0"), voucher_type: i % 6 === 0 ? "Credit Note" : "Sales",
        date: `2026-01-${String(1 + (i % 28)).padStart(2, "0")}`, reference: ref,
        party: { name: `Synthetic Party ${1 + (i % 25)}`, gstin: i % 4 ? `09ABCDE${String(1000 + (i % 25)).slice(-4)}F1Z1` : null },
        entries: [{ ledger: "Sales", amount: new RawNumber((2500 + i * 13.5).toFixed(2)), is_debit: false }, { ledger: `Synthetic Party ${1 + (i % 25)}`, amount: new RawNumber((2500 + i * 13.5).toFixed(2)), is_debit: true }],
        inventory: Array.from({ length: 1 + (i % 2) }, (_, l) => ({ item: `Synthetic Banarasi Saree ${1 + ((i + l) % 40)}`, qty: `${1 + l} pcs`, rate: new RawNumber("1999.00") })),
        ...(i % 5 === 0 ? {} : { narration: i % 5 === 1 ? null : i % 5 === 2 ? "" : `Synthetic narration ${i}` }),
        altered_on: iso(i),
      });
    }
  }

  handle(method: string, url: URL, headers: Record<string, string>): HttpResponse {
    this.requests.push({ method, path: url.pathname });
    if (method !== "GET") return json(405, { error: "read-only simulator" });
    if (this.faults.expireTokens || this.keys.get(headers["x-api-key"] ?? "") !== headers["x-company"]) return json(401, { error: "bad key" });
    if (this.faults.rateLimitNext) { this.faults.rateLimitNext--; return json(429, {}, { "retry-after": "0" }); }
    const name = url.pathname.replace(/^\/api\//, "");
    if (name === "company") return json(200, { company_guid: "syn-company-0001", name: "Synthetic Books Pvt Ltd (SIMULATED)", permissions: ["books.read", "books.write"], books_from: "2025-04-01" });
    const list = (this as any)[name] as Obj[] | undefined;
    if (!Array.isArray(list) || !["vouchers", "ledgers", "stock_items"].includes(name)) return json(404, {});
    const per = Number(url.searchParams.get("per_page") || 50);
    let page = Number(url.searchParams.get("page") || 1);
    if (this.faults.skipPage === page) page += 1;
    const totalPages = Math.max(1, Math.ceil(list.length / per));
    return json(200, { items: list.slice((page - 1) * per, page * per), page, total_pages: totalPages, total_count: list.length + (this.faults.overstateCount ?? 0) });
  }
}

/** In-process transport routing the synthetic hosts to simulators. Anything else is unreachable. */
export function simulatorTransport(sims: { storefront?: StorefrontSim; ledger?: LedgerSim }): Transport {
  return async (req) => {
    const url = new URL(req.url);
    if (url.hostname === STOREFRONT_HOST && sims.storefront) return sims.storefront.handle(req.method, url, req.headers ?? {}, req.body);
    if (url.hostname === LEDGER_HOST && sims.ledger) return sims.ledger.handle(req.method, url, req.headers ?? {});
    throw new Error(`simulator has no host ${url.hostname}`);
  };
}

let lastFaults = "";
/** Dev-only fault injection shared with the local worker through a file, so failures can be exercised from the UI. */
export function applyDevFaults(storefront: { faults: object; tokens: Set<string> }, ledger: { faults: object }) {
  const file = process.env.RESEARCH_DEV_FAULTS_FILE;
  if (!file) return;
  try {
    const raw = readFileSync(file, "utf8");
    if (raw === lastFaults) return; // apply each written fault set once so counters can run down
    lastFaults = raw;
    const f = JSON.parse(raw);
    storefront.faults = f.storefront ?? {};
    ledger.faults = f.ledger ?? {};
  } catch { /* no faults configured */ }
}
