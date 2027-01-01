/**
 * A made-up Shiprocket and the few tables its reader uses, both in memory. No network: the database's address is the only one
 * the real fetch answers, and Shiprocket is a function handed to the reader. Every name, number and address below is invented.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { business } from "./fake-db.mts";

Object.assign(process.env, { PROVIDER_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex") });
export type Row = Record<string, any>;
export const account = "1234567", email = "threadflo@example.test", password = "made-up-password-9", newsId = "0f0e0d0c-1111-4222-8333-abcdefabcdef";
/** What a buyer could be known by. None of it may ever be stored, logged or put in an error. */
export const BUYER = { customer_name: "Meena Madeup", customer_email: "meena@example.test", customer_phone: "9000012345", customer_alternate_phone: "9000054321", customer_address: "14 Invented Lane", customer_address_2: "Near Nowhere Temple", customer_city: "Sampleville", customer_pincode: "400099" };
export const private_ = ["Meena", "meena@", "9000012345", "9000054321", "Invented Lane", "Nowhere", "Sampleville", "400099"];

export const database = {
  tables: {} as Record<string, Row[]>, calls: [] as { table: string; method: string; body: any }[], switches: {} as Record<string, { on: boolean }>, saved: [] as Row[], weights: [] as Row[], wallets: [] as Row[], asked: [] as Row[], broken: new Set<string>(),
  reset(switches: Record<string, { on: boolean }> = { "failed-deliveries": { on: true } }) {
    database.tables = { provider_connections: [], accounting_connections: [], meta_ads_connections: [], courier_parcels: [], courier_news_addresses: [] };
    database.calls = []; database.switches = switches; database.saved = []; database.weights = []; database.wallets = []; database.asked = []; database.broken = new Set();
  },
};
const snake: Record<string, string> = { ref: "parcel_ref", orderRef: "order_ref", stateAt: "state_at", failureReason: "failure_reason", payoutState: "payout_state", cashOnDelivery: "cash_on_delivery" };
const functions: Record<string, (body: Row) => unknown> = {
  connection_agent_switches_of: () => database.switches,
  // The store's own rules are tested on a real Postgres (connection-agents-shiprocket-reading-db-tests.mts). Here: the newest news of where a parcel is wins, and nothing known is lost.
  record_courier_parcels: body => {
    for (const news of body.p_parcels as Row[]) {
      assert.equal(new Set((body.p_parcels as Row[]).map(one => one.ref)).size, body.p_parcels.length, "one parcel once in each save");
      database.saved.push({ ...news, source: body.p_source });
      const held = database.tables.courier_parcels.find(row => row.parcel_ref === news.ref), row: Row = held ?? { business_id: body.p_business, provider: body.p_provider, provider_account_id: body.p_account, state: "unknown" }, { state, stateWords, stateAt, failureReason, ...rest } = news;
      if (!held) database.tables.courier_parcels.push(row);
      for (const [key, value] of Object.entries(rest)) if (value !== null) row[snake[key] ?? key] = value;
      if (state && state !== "unknown" && (stateAt ?? body.p_observed_at) >= (row.state_at ?? "")) Object.assign(row, { state, state_words: stateWords, state_at: stateAt ?? body.p_observed_at, failure_reason: failureReason ?? null });
    }
    return body.p_parcels.length;
  },
  record_courier_weight_differences: body => { database.weights.push(body); return body.p_rows.length; },
  record_courier_wallet: body => { database.wallets.push(body); return null; },
  courier_parcels_to_ask: body => database.tables.courier_parcels.filter(row => row.state === "delivered" && row.cash_on_delivery && row.payout_state !== "paid" && !database.asked.some(one => one.p_refs.includes(row.parcel_ref))).map(row => row.parcel_ref).slice(0, body.p_limit),
  courier_parcels_asked: body => { database.asked.push(body); return null; },
  make_courier_news_address: body => { const row = database.tables.courier_news_addresses[0]; if (row) row.token_hash = body.p_token_hash; else database.tables.courier_news_addresses.push({ id: newsId, business_id: body.p_business, provider: "shiprocket", provider_account_id: body.p_account, token_hash: body.p_token_hash, made_at: new Date().toISOString(), last_news_at: null }); return newsId; },
  forget_courier: body => { for (const name of ["provider_connections", "courier_parcels", "courier_news_addresses"]) database.tables[name] = database.tables[name].filter(row => row.business_id !== body.p_business); return null; },
};
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input?.url ?? input)), table = url.pathname.split("/").pop()!, method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) : null;
  assert.equal(url.host, "127.0.0.1:59997", "nothing outside the made-up database is ever called: " + url.host);
  database.calls.push({ table, method, body });
  if (database.broken.has(table)) return Response.json({ message: "down" }, { status: 500 });
  if (url.pathname.includes("/rpc/")) { assert.ok(functions[table], "unexpected function " + table); return Response.json(functions[table](body) ?? null); }
  const rows = database.tables[table]; assert.ok(rows, "unexpected table " + table);
  const filters = [...url.searchParams].filter(([key]) => !["select", "order", "limit", "offset", "on_conflict", "columns"].includes(key));
  const found = rows.filter(row => filters.every(([key, want]) => {
    const [, op, value] = /^(eq|in|lt|gte)\.(.*)$/s.exec(want) ?? assert.fail(`unexpected filter ${key}=${want}`);
    return op === "eq" ? String(row[key]) === value : op === "lt" ? String(row[key]) < value : op === "gte" ? String(row[key]) >= value : value.slice(1, -1).split(",").map((one: string) => one.replace(/^"|"$/g, "")).includes(String(row[key]));
  }));
  if (method === "PATCH") { for (const row of found) Object.assign(row, body); return new Response(null, { status: 204 }); }
  if (method === "DELETE") { database.tables[table] = rows.filter(row => !found.includes(row)); return new Response(null, { status: 204 }); }
  if (method === "POST") { const held = rows.find(row => row.business_id === body.business_id && row.provider === body.provider); if (held) Object.assign(held, body); else rows.push({ ...body }); return new Response(null, { status: 201 }); }
  return Response.json(String(init.headers?.Accept ?? new Headers(init.headers).get("accept")).includes("pgrst.object") ? found[0] ?? null : found);
}) as typeof fetch;

/** The made-up Shiprocket: lists, single orders, and how it answers a token. */
export const shiprocket = {
  orders: [] as Row[], single: {} as Record<string, Row>, failed: {} as Record<string, Row[]>, weights: [] as Row[], balance: "212.40" as unknown, pageSize: 200, good: new Set<string>(), password, company: account, status: {} as Record<string, number>, asked: [] as string[], logins: 0,
  reset() { Object.assign(shiprocket, { orders: [], single: {}, failed: {}, weights: [], balance: "212.40", pageSize: 200, good: new Set(["token-made-up-1"]), password, company: account, status: {}, asked: [], logins: 0 }); },
  http: (async (input: any, init: any) => {
    const url = new URL(String(input)), path = url.pathname.replace("/v1/external", ""), q = url.searchParams;
    assert.equal(url.origin, "https://apiv2.shiprocket.in"); assert.equal(init.redirect, "error"); assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.method, path.startsWith("/auth/") ? "POST" : "GET", "nothing but signing in and out is posted");
    shiprocket.asked.push(`${path}${q.size ? "?" + q : ""}`);
    const forced = Object.entries(shiprocket.status).find(([start]) => path.startsWith(start)); if (forced) return Response.json({ message: `${BUYER.customer_phone} ${BUYER.customer_name}` }, { status: forced[1] });
    if (path === "/auth/login") { shiprocket.logins += 1; const login = JSON.parse(init.body); if (login.email !== email || login.password !== shiprocket.password) return Response.json({ message: "wrong " + login.password }, { status: 403 }); const token = `token-made-up-${shiprocket.logins + 100}`; shiprocket.good.add(token); return Response.json({ token, company_id: shiprocket.company, id: 9 }); }
    const token = String(new Headers(init.headers).get("authorization")).replace("Bearer ", "");
    if (path === "/auth/logout") { shiprocket.good.delete(token); return new Response("ok", { status: 202 }); }
    if (!shiprocket.good.has(token)) return Response.json({ message: "Token has expired" }, { status: 401 });
    const pageOf = (rows: Row[], size: number) => { const number = Number(q.get("page") ?? 1); return { data: rows.slice((number - 1) * size, number * size), meta: { pagination: { total: rows.length, total_pages: Math.max(Math.ceil(rows.length / size), 1), current_page: number } } }; };
    if (path === "/shipments") return Response.json({ data: [{ status: "IN TRANSIT", ...BUYER }], meta: { pagination: { total: 1248 } } });
    if (path === "/orders") return Response.json(pageOf(shiprocket.orders, shiprocket.pageSize));
    if (path === "/ndr/all") return Response.json(pageOf(shiprocket.failed[q.get("status")!] ?? [], 100));
    if (path === "/billing/discrepancy") return Response.json({ status: 200, data: shiprocket.weights.slice((Number(q.get("page")) - 1) * 100, Number(q.get("page")) * 100) });
    if (path === "/account/details/wallet-balance") return Response.json({ data: { balance_amount: shiprocket.balance } });
    const one = /^\/orders\/show\/(\d+)$/.exec(path); assert.ok(one, "no such question: " + path);
    return shiprocket.single[one[1]] ? Response.json({ data: shiprocket.single[one[1]] }) : Response.json({ message: "no" }, { status: 400 });
  }) as typeof fetch,
};
/** One made-up order as the order list gives it, with everything in it that must be dropped. */
export const order = (id: number, over: Row = {}): Row => ({ id, channel_order_id: `#${id - 9000}`, ...BUYER, status: "IN TRANSIT", status_code: 20, payment_method: "cod", cod: 1, total: 1498, is_return: 0, rto_risk: "High", updated_at: "30 Dec 2026, 04:10 PM", created_at: "26 Dec 2026, 11:00 AM",
  shipments: [{ id: id + 50_000, courier: "Delhivery Surface", awb: `AWB${id}`, weight: "0.5", delivered_date: null, rto_delivered_date: "0000-00-00 00:00:00" }], ...over });
