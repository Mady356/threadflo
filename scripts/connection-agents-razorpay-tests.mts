/**
 * Razorpay: what can be asked of it, what is kept of its answers, and the four lines that use them (19 to 22).
 * A made-up Razorpay and a made-up database. No network: any other address fails the test.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { actor, business, entity, installFakeDatabase, noTokensRead, otherBusiness, stores, userId, uuid } from "./connection-agents/fake-db.mts";

Object.assign(process.env, { PROVIDER_TOKEN_ENCRYPTION_KEY: "a made-up passphrase for tests", RAZORPAY_OAUTH_CLIENT_ID: "made-up-client", RAZORPAY_OAUTH_CLIENT_SECRET: "made-up-secret", RAZORPAY_OAUTH_REDIRECT_URI: "https://app.example.test/callback" });
const fake = installFakeDatabase(), readsOnly = globalThis.fetch;
// The connection's own row is also written. Everything else stays with the made-up database, which refuses a write.
const patches: any[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input.url ?? input)), method = init.method ?? "GET";
  if (!url.pathname.endsWith("/provider_connections") || method === "GET") return readsOnly(input, init);
  const match = (row: any) => [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || String(row[key]) === value.slice(3));
  const rows = fake.tables.provider_connections;
  if (method === "PATCH") { const body = JSON.parse(init.body); patches.push(body); for (const row of rows.filter(match)) Object.assign(row, body); }
  else if (method === "DELETE") fake.tables.provider_connections = rows.filter(row => !match(row));
  else assert.fail("unexpected " + method);
  return new Response(null, { status: 204 });
}) as typeof fetch;

const provider = await import("../lib/integrations/providers/razorpay");
const { razorpayPath } = provider;
const { seal } = await import("../lib/integrations/providers/store");
const { readRazorpayPayments, plainOrder, reasonWords, rupees } = await import("../lib/server/connection-agents/readers/razorpay");
const { linesFor, viewFor, listFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { matching } = await import("../lib/server/connection-agents/agents/check-payment");
const { sentRow } = await import("../lib/server/connection-agents/agents/online-payments");
const { proofOf, toAnswer } = await import("../lib/server/connection-agents/agents/questioned-payments");
const { troubles } = await import("../lib/server/connection-agents/agents/refunds-not-sent");
type GatewayLine = import("../lib/server/connection-agents/gateway").GatewayLine;

const shop = "example-caps.myshopify.com", account = "acc_Made1Up", created = "2026-12-01T05:00:00.000Z";
const NOW = new Date("2027-01-01T10:40:00Z"), sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const daysAgo = (days: number, from = new Date()) => new Date(from.getTime() - days * 86_400_000).toISOString();
const SNAKE: Record<string, string> = { ref: "line_ref", paymentRef: "payment_ref", orderRef: "order_ref", happenedAt: "happened_at", settlementRef: "settlement_ref", settledAt: "settled_at", bankReference: "bank_reference", answerBy: "answer_by" };
const KEPT = ["line_ref", "kind", "payment_ref", "order_ref", "amount", "fee", "tax", "method", "state", "happened_at", "settlement_ref", "settled_at", "bank_reference", "answer_by", "reason"];
const ALL = ["check-payment", "online-payments", "questioned-payments", "refunds-not-sent"];

function start(on: string[], tables: Record<string, any[]> = {}, released = business, settings: Record<string, object> = {}) {
  process.env.THREADFLO_CONNECTION_AGENTS = released;
  patches.length = 0;
  fake.reset({ provider_connections: [{ business_id: business, provider: "razorpay", connected_by: userId, account_id: account, account_name: null, access_ciphertext: seal("made.up.token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null, granted_scope: ["read_only"],
    last_read_at: created, last_read_summary: { mode: "test" }, last_error: null, created_at: created, updated_at: created }, { business_id: business, provider: "shopify", account_id: shop }],
    accounting_connections: [], meta_ads_connections: [], gateway_lines: [], channel_orders: [], courier_parcels: [], ...tables });
  fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true, settings: settings[key] ?? {} }]));
  fake.rpc.sales_v2_financial_state = () => ({ version: 1, adjusted: 0, balanceDue: fake.tables.sales_visits?.[0]?.owed ?? 0, adjustments: [], adjustmentCredits: [] });
  // As record_gateway_lines does it: what is known is not replaced by nothing, and one line twice in a call is refused.
  fake.rpc.record_gateway_lines = body => {
    assert.deepEqual([body.p_business, body.p_account], [business, account]);
    assert.equal(new Set(body.p_lines.map((one: any) => one.ref)).size, body.p_lines.length, "the same line twice in one save would be refused by the database");
    for (const one of body.p_lines) {
      const row = Object.fromEntries(Object.entries(one).map(([key, value]) => [SNAKE[key] ?? key, value]));
      assert.ok(Object.keys(row).every(key => KEPT.includes(key)), "only known columns: " + Object.keys(row));
      const before = fake.tables.gateway_lines.find(item => item.line_ref === row.line_ref);
      if (before) Object.assign(before, row); else fake.tables.gateway_lines.push({ business_id: business, provider: "razorpay", provider_account_id: account, ...Object.fromEntries(KEPT.map(key => [key, null])), observed_at: body.p_observed_at, ...row });
    }
    return body.p_lines.length;
  };
}
const row = () => fake.tables.provider_connections.find(one => one.provider === "razorpay")!, held = (ref: string) => fake.tables.gateway_lines.find(one => one.line_ref === ref);

// ---- A made-up Razorpay. Every answer carries what a real one would of the payer. ----
const SECRETS = ["asha.made.up@example.test", "+919876500001", "9876500001", "asha@madeupbank", "Asha Invented", "12 Made Up Lane", "700001", "4111", "MADEUPRRN1"];
const payer = { email: SECRETS[0], contact: SECRETS[1], vpa: SECRETS[3], card: { name: SECRETS[4], last4: SECRETS[7] }, upi: { vpa: SECRETS[3] }, acquirer_data: { rrn: SECRETS[8] }, description: `Order for ${SECRETS[4]}, ${SECRETS[5]}`, customer_id: "cust_Made1" };
const notes = (order?: unknown) => ({ name: SECRETS[4], address: SECRETS[5], pin: SECRETS[6], phone: SECRETS[2], ...(order !== undefined && { shopify_order_id: order }) });
type World = { payments: any[]; refunds: any[]; disputes: any[]; settlements: any[]; settled: any[] };
const pay = (n: string, at: string, amount: number, more: object = {}) => ({ id: "pay_" + n, entity: "payment", amount, currency: "INR", status: "captured", method: "upi", fee: Math.round(amount * .0236), tax: Math.round(amount * .0036), created_at: sec(at), notes: notes(), ...payer, ...more });
const back = (n: string, payment: string, at: string, amount: number, status: string) => ({ id: "rfnd_" + n, entity: "refund", amount, currency: "INR", payment_id: "pay_" + payment, status, created_at: sec(at), notes: notes(), receipt: SECRETS[4], acquirer_data: { arn: SECRETS[8] } });
const asked = (n: string, payment: string, at: string, amount: number, by: string | null, more: object = {}) => ({ id: "disp_" + n, entity: "dispute", payment_id: "pay_" + payment, amount, currency: "INR", status: "open", phase: "chargeback", reason_code: "goods_not_received", reason_description: "Goods not received", respond_by: by && sec(by), created_at: sec(at), evidence: { summary: SECRETS[4] }, ...more });
const inBank = (item: any, setl: string, at: string, more: object = {}) => ({ entity_id: item.id, type: item.id.startsWith("pay") ? "payment" : "refund", debit: 0, credit: 0, amount: item.amount, currency: "INR", fee: item.fee ?? 0, tax: item.tax ?? 0, on_hold: false, settled: true, created_at: item.created_at, settled_at: sec(at),
  settlement_id: "setl_" + setl, settlement_utr: "MADEUP" + setl, payment_id: item.payment_id ?? null, order_id: "order_x", order_receipt: null, method: "upi", notes: notes(), description: SECRETS[4], card_issuer: "MADE", ...more });
const sending = (n: string, at: string, amount: number, status = "processed") => ({ id: "setl_" + n, entity: "settlement", amount, status, fees: 0, tax: 0, utr: "MADEUP" + n, created_at: sec(at) });

function madeUpRazorpay(world: Partial<World>) {
  const all: World = { payments: [], refunds: [], disputes: [], settlements: [], settled: [], ...world }, calls: { method: string; url: string }[] = [];
  let failAfter = Infinity, answer: (() => Response) | null = null;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const http = (async (input: any, init: any = {}) => {
    const url = new URL(String(input)), at = url.searchParams, page = (items: any[]) => json({ entity: "collection", count: items.length, items: items.slice(Number(at.get("skip") || 0), Number(at.get("skip") || 0) + Number(at.get("count"))) });
    calls.push({ method: init.method ?? "GET", url: url.href });
    assert.equal(url.origin, "https://api.razorpay.com"); assert.equal(init.headers.authorization, "Bearer made.up.token"); assert.equal(init.body, undefined);
    if (calls.length > failAfter) return answer ? answer() : json({ error: { description: `Payer ${SECRETS[0]} ${SECRETS[1]}` } }, 500);
    const one = /^\/v1\/payments\/(pay_\w+)$/.exec(url.pathname);
    if (one) { const found = all.payments.find(item => item.id === one[1]); return found ? json(found) : json({ error: { description: "The id provided does not exist" } }, 400); }
    if (url.pathname === "/v1/settlements/recon/combined") return page(all.settled.filter(item => { const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(item.settled_at * 1000)).split("-"); return y === at.get("year") && m === at.get("month"); }));
    const kind = /^\/v1\/(payments|refunds|disputes|settlements)$/.exec(url.pathname)?.[1] as keyof World | undefined;
    assert.ok(kind, "an address nobody listed: " + url.pathname);
    return page([...all[kind]].filter(item => !at.has("from") || (item.created_at >= Number(at.get("from")) && item.created_at <= Number(at.get("to")))).sort((a, b) => b.created_at - a.created_at));
  }) as typeof fetch;
  return { all, calls, http, fail(after: number, with_: (() => Response) | null = null) { failAfter = calls.length + after; answer = with_; }, mend() { failAfter = Infinity; answer = null; } };
}
const read = (world: ReturnType<typeof madeUpRazorpay>, options: object = {}) => readRazorpayPayments(business, { http: world.http, now: NOW, ...options });

// ---- What can be asked ----
test("only the listed reads can be built, and only GET reaches Razorpay's records", () => {
  const page = { from: 1_790_000_000, to: 1_790_086_400, count: 100, skip: 200 };
  assert.equal(razorpayPath({ read: "latest", of: "payments" }), "/v1/payments?count=1");
  assert.equal(razorpayPath({ read: "latest", of: "settlements" }), "/v1/settlements?count=1");
  for (const list of ["payments", "refunds", "disputes", "settlements"] as const) assert.equal(razorpayPath({ read: list, ...page }), `/v1/${list}?from=1790000000&to=1790086400&count=100&skip=200`);
  assert.equal(razorpayPath({ read: "payment", id: "pay_Made1" }), "/v1/payments/pay_Made1");
  assert.equal(razorpayPath({ read: "settled", year: 2027, month: 1, count: 500, skip: 0 }), "/v1/settlements/recon/combined?year=2027&month=01&count=500&skip=0");
  const wrong: any[] = [{ read: "orders", ...page }, { read: "customers", ...page }, { read: "latest", of: "refunds" }, { read: "latest", of: "payments/pay_1/capture" }, { read: "payment", id: "pay_1/refund" }, { read: "payment", id: "pay_1?x=1" }, { read: "payment", id: "../refunds" }, { read: "payment", id: "order_1" }, { read: "payment" },
    { read: "disputes/disp_1/accept", ...page }, { read: "__proto__", ...page }, { read: "constructor" }, {}, { read: "payments", ...page, count: 101 }, { read: "payments", ...page, count: 0 }, { read: "payments", ...page, skip: -1 }, { read: "payments", ...page, from: 1.5 }, { read: "payments", ...page, to: "1&x=1" }, { read: "settled", year: 2027, month: 13, count: 1, skip: 0 }, { read: "settled", year: 2027, month: 1, count: 1001, skip: 0 }];
  for (const ask of wrong) assert.throws(() => razorpayPath(ask), (error: any) => error.code === "read_only", JSON.stringify(ask));
  // In the file itself: three places send anything. Two are sign-in's own, at auth.razorpay.com; the third is a GET of razorpayPath.
  const source = readFileSync(new URL("../lib/integrations/providers/razorpay.ts", import.meta.url), "utf8");
  assert.deepEqual([...source.matchAll(/\bhttp\(`([^`]+)`, \{ method: "([A-Z]+)"/g)].map(found => found[2] + " " + found[1]).sort(), ["GET ${API}${razorpayPath(ask)}", "POST ${AUTH}/revoke", "POST ${AUTH}/token"]);
  assert.equal([...source.matchAll(/\b(?:http|fetch)\(/g)].length, 3, "and there is no fourth");
  assert.equal([...source.matchAll(/\$\{API\}/g)].length, 1);
  assert.doesNotMatch(source, /"(?:PUT|PATCH|DELETE)"/);
});

test("paise become rupees, and nothing but a whole number of paise is an amount", () => {
  assert.deepEqual([149800, 1, 99, 0, 41_302_05].map(rupees), [1498, .01, .99, 0, 41302.05]);
  for (const wrong of [1.5, "149800", null, undefined, NaN, -100, Number.MAX_SAFE_INTEGER + 1]) assert.equal(rupees(wrong), undefined, String(wrong));
});

test("only a value that is plainly an order number is one", () => {
  for (const [given, kept] of [["#1042", "#1042"], ["1042", "1042"], [1042, "1042"], [" #CAP1042 ", "#CAP1042"], ["5550001042123", "5550001042123"], ["gid://shopify/Order/5550001042123", "5550001042123"]] as const) assert.equal(plainOrder(given), kept, String(given));
  for (const wrong of [...SECRETS, "+91 98765 00001", "09876500001", "919876500001", "#9876500001", "1042 for Asha", "ASHA1042", "#Asha Invented", "", null, {}, ["1042"], 1.5, "1".repeat(30)]) if (wrong !== "4111" && wrong !== "700001") assert.equal(plainOrder(wrong), undefined, String(wrong));
  assert.equal(reasonWords(`Not received. Write to ${SECRETS[0]} or +91 98765-00001, card 4111 1111 1111 1111`), "Not received. Write to or , card");
  assert.equal(reasonWords("x".repeat(300))!.length, 200);
  assert.equal(reasonWords("  "), undefined); assert.equal(reasonWords({ a: 1 }), undefined);
});

// ---- The reader ----
test("nothing is asked of Razorpay, and nothing stored, while its lines are off", async () => {
  const world = madeUpRazorpay({ payments: [pay("A", "2026-12-30T05:00:00Z", 149800)] });
  start(ALL, {}, "");
  assert.deepEqual(await read(world), { ran: false });
  assert.equal(fake.calls.length, 0, "not released: the database is not asked either");
  start(ALL, {}, otherBusiness); assert.deepEqual(await read(world), { ran: false });
  start([]); assert.deepEqual(await read(world), { ran: false }, "released, and switched off by the owner");
  start(["failed-deliveries", "orders-need-you"]); assert.deepEqual(await read(world), { ran: false }, "another connection's line does not start it");
  start(["check-payment"], {}, `${business}:failed-deliveries`); assert.deepEqual(await read(world), { ran: false }, "switched on, and no longer released");
  start(ALL); fake.broken.add("connection_agent_switches_of"); assert.deepEqual(await read(world), { ran: false });
  assert.equal(world.calls.length, 0); assert.deepEqual(fake.tables.gateway_lines, []); assert.deepEqual(patches, []);
});

const ordinary = () => {
  const a = pay("A", "2026-12-28T05:00:00Z", 149800, { notes: notes("#1042") }), b = pay("B", "2026-12-28T06:00:00Z", 74900), old = pay("Old", "2026-10-10T05:00:00Z", 349900, { notes: notes("gid://shopify/Order/5550001019") }), fresh = pay("C", "2027-01-01T08:32:00Z", 2000000);
  return madeUpRazorpay({ payments: [a, b, old, fresh, pay("Usd", "2026-12-29T05:00:00Z", 5000, { currency: "USD" }), pay("Failed", "2026-12-29T05:00:00Z", 100, { status: "failed", fee: null, tax: null })],
    refunds: [back("R1", "A", "2026-12-29T05:00:00Z", 149800, "failed"), back("R2", "B", "2026-12-20T05:00:00Z", 10000, "processed")],
    disputes: [asked("D1", "Old", "2026-12-30T05:00:00Z", 349900, "2027-01-06T12:00:00Z"), asked("D2", "Gone", "2026-12-30T05:00:00Z", 5000, null)],
    settlements: [sending("S1", "2026-12-30T05:00:00Z", 219397)],
    settled: [inBank(a, "S1", "2026-12-30T05:00:00Z"), inBank(b, "S1", "2026-12-30T05:00:00Z", { order_receipt: "1041" }), { ...inBank(b, "S1", "2026-12-30T05:00:00Z"), entity_id: "trf_1", type: "transfer" }, { ...inBank(b, "S1", "2026-12-30T05:00:00Z"), entity_id: "pay_Hold", settled: false }] });
};

test("a whole first reading: what is kept, in rupees, and how each thing joins its order", async () => {
  const world = ordinary(); start(ALL);
  const run = await read(world);
  assert.equal(run.ran && run.complete, true);
  const { observed_at: _, business_id: __, provider: ___, provider_account_id: ____, ...a } = held("pay_A");
  assert.deepEqual(a, { line_ref: "pay_A", kind: "payment", payment_ref: null, order_ref: "#1042", amount: 1498, fee: 35.35, tax: 5.39, method: "upi", state: "captured", happened_at: "2026-12-28T05:00:00.000Z", settlement_ref: "setl_S1", settled_at: "2026-12-30T05:00:00.000Z", bank_reference: "MADEUPS1", answer_by: null, reason: null });
  assert.equal(held("pay_B").order_ref, "1041", "the order's receipt is on the settlement line");
  assert.deepEqual([held("pay_C").settlement_ref, held("pay_C").amount], [null, 20000], "not sent to the bank yet");
  assert.equal(held("pay_Usd"), undefined, "cents are not paise"); assert.equal(held("pay_Failed").state, "failed"); assert.equal(held("trf_1"), undefined); assert.equal(held("pay_Hold"), undefined);
  assert.deepEqual([held("rfnd_R1").state, held("rfnd_R1").payment_ref, held("rfnd_R1").order_ref, held("rfnd_R1").amount], ["failed", "pay_A", "#1042", 1498]);
  assert.deepEqual([held("disp_D1").order_ref, held("disp_D1").amount, held("disp_D1").answer_by, held("disp_D1").reason], ["5550001019", 3499, "2027-01-06T12:00:00.000Z", "Goods not received"], "its payment is older than the reading, so it was asked for by itself");
  assert.equal(held("disp_D2").order_ref, null, "Razorpay no longer has that payment");
  assert.deepEqual([held("setl_S1").kind, held("setl_S1").amount, held("setl_S1").bank_reference], ["settlement", 2193.97, "MADEUPS1"]);
  const from = sec(NOW.toISOString()) - 30 * 86400;
  assert.ok(world.calls.some(call => call.url.includes(`/v1/payments?from=${from}&to=${sec(NOW.toISOString())}`)), "the last 30 days");
  assert.deepEqual([row().last_read_at, row().last_read_summary, row().last_error], ["2027-01-01T10:40:00.000Z", { mode: "test", linesReadAt: "2027-01-01T10:40:00.000Z", linesLeft: null }, null]);
  assert.ok(world.calls.every(call => call.method === "GET"));
  const before = structuredClone(fake.tables.gateway_lines);
  await read(world);
  assert.deepEqual(fake.tables.gateway_lines, before, "the same again changes nothing");
});

test("nothing of the payer reaches the store, the connection, a log, an error or a screen", async () => {
  const world = ordinary(), logged: string[] = [], real = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  // The worst case: private things under the names an order number would have.
  for (const [i, secret] of SECRETS.filter(one => !["4111", "700001"].includes(one)).entries()) { const one = pay("P" + i, "2026-12-31T05:00:00Z", 2000000, { notes: notes(secret), method: secret }); world.all.payments.push(one); world.all.settled.push(inBank(one, "S1", "2026-12-31T05:00:00Z", { order_receipt: secret, ...(secret !== SECRETS[8] && { settlement_utr: secret }) })); }
  world.all.disputes.push(asked("D3", "A", "2026-12-31T05:00:00Z", 100, "2027-01-09T05:00:00Z", { reason_description: `Call ${SECRETS[1]} or ${SECRETS[0]}` }));
  start([...ALL, "orders-need-you"], { channel_orders: [order("1042", "REFUNDED")], sales_visits: [invoice(20000)] });
  for (const key of Object.keys(real) as (keyof typeof real)[]) console[key] = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  const errors: string[] = [], screens: unknown[] = [];
  try {
    await read(world);
    for (const slot of ["sales_orders", "online_order", "invoice"] as const) screens.push(await linesFor(actor(), slot, entity, new URLSearchParams({ id: "5550001042", invoice: visit }), MODULES, stores));
    for (const [key, view, params] of [["check-payment", "look", { invoice: visit }], ["online-payments", "list", {}], ["questioned-payments", "list", {}], ["questioned-payments", "one", { ref: "disp_D3" }]] as const) { const found = await viewFor(actor(), key, view, new URLSearchParams(params as any), entity, MODULES, stores); assert.ok(found, key); screens.push(found); }
    for (const [after, answer] of [[0, null], [3, null], [1, () => new Response(`<html>${SECRETS[0]}</html>`)], [1, () => new Response(JSON.stringify({ items: SECRETS[1] }))], [0, () => { throw Error("socket closed while sending " + SECRETS[1]); }]] as const) {
      world.fail(after, answer as any); await read(world).then(() => assert.fail(), error => errors.push(String(error?.message) + String(error?.stack))); world.mend();
    }
  } finally { Object.assign(console, real); }
  const everything = JSON.stringify([fake.tables.gateway_lines, row().last_read_summary, row().last_error, patches, screens, fake.calls.filter(call => call.path.includes("/rpc/"))]) + errors.join() + logged.join();
  for (const secret of SECRETS.filter(one => one !== "4111")) assert.ok(!everything.includes(secret), "found: " + secret);
  assert.doesNotMatch(everything, /vpa|email|contact|acquirer|cust_/);
  assert.equal(errors.length, 5);
});

test("a run that stops half way goes on from there, and only a finished one moves the date", async () => {
  const world = madeUpRazorpay({ payments: Array.from({ length: 250 }, (_, i) => pay("N" + i, new Date(NOW.getTime() - (i + 1) * 3_600_000).toISOString(), 10000 + i)) });
  start(ALL);
  const first = await read(world, { most: 2 });
  assert.deepEqual([first.ran && first.complete, first.ran && first.calls, world.calls.length], [false, 2, 2], "never more calls than allowed");
  assert.equal(fake.tables.gateway_lines.length, 200);
  assert.deepEqual([row().last_read_at, row().last_read_summary.linesReadAt], [created, undefined], "not finished, so not read");
  // A payment made meanwhile must not push one of the others off the page it goes on with.
  world.all.payments.push(pay("New", "2027-01-01T11:00:00Z", 999));
  const later = new Date("2027-01-01T12:00:00Z");
  world.fail(1);
  await assert.rejects(read(world, { now: later }), /could not be read \(500\)/);
  assert.equal(row().last_read_at, created); assert.match(row().last_error, /^Razorpay could not be read \(500\)$/);
  world.mend();
  const done = await read(world, { now: later });
  assert.equal(done.ran && done.complete, true);
  assert.equal(fake.tables.gateway_lines.length, 250, "every one, and not yet the new one");
  assert.equal(row().last_read_at, "2027-01-01T10:40:00.000Z", "read up to when the reading began");
  await read(world, { now: later });
  assert.ok(held("pay_New")); assert.equal(row().last_read_at, later.toISOString()); assert.equal(row().last_error, null);
});

test("a page cut short by the limit is finished next time, with what was found already held", async () => {
  const old = Array.from({ length: 5 }, (_, i) => pay("Old" + i, "2026-09-01T05:00:00Z", 10000, { notes: notes("#10" + i) })), world = madeUpRazorpay({ payments: old, disputes: old.map((_, i) => asked("D" + i, "Old" + i, "2026-12-30T05:00:00Z", 10000, null)) });
  start(ALL);
  // Payments, two months, settlements, refunds, questioned payments: six, then two of the five old payments.
  const first = await read(world, { most: 8 });
  assert.deepEqual([first.ran && first.complete, held("disp_D0").order_ref, held("disp_D4").order_ref], [false, "#100", null]);
  const second = await read(world, { most: 8 });
  assert.deepEqual([second.ran && second.complete, second.ran && second.calls, held("disp_D4").order_ref], [true, 4, "#104"]);
});

test("later readings overlap, and look again at what was not finished until it is", async () => {
  const a = pay("A", "2026-12-20T05:00:00Z", 149800), world = madeUpRazorpay({ payments: [a], refunds: [back("R1", "A", "2026-12-15T05:00:00Z", 100, "pending")], disputes: [asked("D1", "A", "2026-12-12T05:00:00Z", 100, "2027-01-20T05:00:00Z")] });
  start(ALL); await read(world);
  const next = async (iso: string) => { world.calls.length = 0; await read(world, { now: new Date(iso) }); const from = (list: string) => Number(new URL(world.calls.find(call => call.url.includes(`/v1/${list}?from`))!.url).searchParams.get("from")); return [from("payments"), from("refunds"), from("disputes")]; };
  assert.deepEqual(await next("2027-01-02T10:40:00Z"), ["2026-12-20T05:00:00Z", "2026-12-15T05:00:00Z", "2026-12-12T05:00:00Z"].map(sec));
  world.all.settled.push(inBank(a, "S9", "2027-01-02T05:00:00Z")); world.all.refunds[0].status = "processed"; world.all.disputes[0].status = "won"; a.status = "refunded";
  await next("2027-01-03T10:40:00Z");
  assert.deepEqual([held("pay_A").settlement_ref, held("pay_A").state, held("rfnd_R1").state, held("disp_D1").state], ["setl_S9", "refunded", "processed", "won"], "a settlement line does not undo that the payment was refunded");
  const overlap = sec("2027-01-01T10:40:00Z");
  assert.deepEqual(await next("2027-01-04T10:40:00Z"), [overlap, overlap, overlap], "all finished: two days before the last reading");
  assert.ok(world.calls.length <= 6);
});

test("a reading after the shop disconnected, or signed in again, writes nothing over it", async () => {
  const world = ordinary(); start(ALL);
  fake.rpc.record_gateway_lines = () => { row().created_at = "2027-01-01T10:39:00.000Z"; return 1; };
  await read(world);
  assert.equal(row().last_read_at, created, "another sign-in's row is left alone");
  start(ALL); fake.tables.provider_connections = [];
  assert.deepEqual(await read(world), { ran: false }); await assert.rejects(provider.readNow(business, world.http), (error: any) => error.code === "not_connected", "and the button says so");
});

test("disconnecting removes what was read, and still works where the database update is not there", async () => {
  const quiet = (async () => new Response("{}")) as typeof fetch;
  start(ALL); const forgotten: unknown[] = []; fake.rpc.forget_gateway = body => { forgotten.push(body); fake.tables.provider_connections = []; return null; };
  await provider.disconnect(business, quiet);
  assert.deepEqual(forgotten, [{ p_business: business }]);
  start([]); const before = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => String(input.url ?? input).endsWith("/rpc/forget_gateway") ? new Response(JSON.stringify({ code: "PGRST202", message: "no such function" }), { status: 404 }) : before(input, init)) as typeof fetch;
  try { await provider.disconnect(business, quiet); } finally { globalThis.fetch = before; }
  assert.equal(fake.tables.provider_connections.some(one => one.provider === "razorpay"), false);
  start([]); fake.broken.add("forget_gateway");
  await assert.rejects(provider.disconnect(business, quiet), /Could not remove what was read/);
});

test("the plain check of the connection is as it was, and keeps the reader's place", async () => {
  const world = ordinary(); start([]);
  await provider.readNow(business, world.http);
  assert.deepEqual(world.calls.map(call => call.url.replace("https://api.razorpay.com", "")).sort(), ["/v1/payments?count=1", "/v1/settlements?count=1"]);
  assert.deepEqual(Object.keys(row().last_read_summary).sort(), ["latestPaymentAt", "latestSettlementAt", "mode"]);
  row().last_read_summary.linesReadAt = created; await provider.readNow(business, world.http);
  assert.equal(row().last_read_summary.linesReadAt, created); assert.deepEqual(fake.tables.gateway_lines, []);
});

// ---- The four lines ----
const visit = uuid(70);
function invoice(owed: number, over: object = {}) { return { id: visit, business_id: business, company_entity_id: entity, status: "confirmed", total: 32000, returned: 0, paid: 12000, owed, document: { document: { h: { issued_invoice_number: "SI-2056", customer_name: "Meera Invented" } } }, ...over }; }
function order(number: string, status: string, over: object = {}) { return { business_id: business, provider: "shopify", provider_account_id: shop, external_order_id: "gid://shopify/Order/555000" + number, order_name: "#" + number, placed_at: "2026-12-08T05:00:00Z", financial_status: status, fulfilment_status: "FULFILLED", outstanding: "0.00", tracking: [], ...over }; }
const line = (ref: string, kind: GatewayLine["kind"], over: Partial<GatewayLine> = {}): GatewayLine & { business_id: string } => ({ business_id: business, line_ref: ref, kind, payment_ref: null, order_ref: null, amount: 1498, fee: null, tax: null, method: "upi", state: "captured", happened_at: daysAgo(1), settlement_ref: null, settled_at: null, bank_reference: null, answer_by: null, reason: null, observed_at: daysAgo(0), ...over });
const ask = (slot: "invoice" | "sales_orders" | "online_order", params: Record<string, string> = {}, role = "owner") => linesFor(actor(role), slot, entity, new URLSearchParams(params), MODULES, stores);
const open = (key: string, view: string, params: Record<string, string> = {}, role = "owner") => viewFor(actor(role), key, view, new URLSearchParams(params), entity, MODULES, stores);

test("19 · one row on an invoice with money outstanding, and none otherwise", async () => {
  start(["check-payment"], { sales_visits: [invoice(20000)] });
  assert.deepEqual(await ask("invoice", { invoice: visit }, "staff"), [{ kind: "row", title: "Says it is paid?", detail: "Look for the payment in Razorpay", value: "Look", href: `/more/integrations/tells/view?agent=check-payment&view=look&invoice=${visit}&entity=${entity}`, agent: "check-payment" }]);
  for (const [why, visits] of [["paid", [invoice(0)]], ["a draft", [invoice(20000, { status: "active" })]], ["another store", [invoice(20000, { company_entity_id: uuid(4) })]], ["another business", [invoice(20000, { business_id: otherBusiness })]]] as const) { start(["check-payment"], { sales_visits: [...visits] }); assert.deepEqual(await ask("invoice", { invoice: visit }), [], why); assert.equal(await open("check-payment", "look", { invoice: visit }), null, why); }
  assert.deepEqual(await ask("invoice", { invoice: "not-an-id" }), []);
  start([], { sales_visits: [invoice(20000)] }); assert.deepEqual(await ask("invoice", { invoice: visit }), []);
});

test("19 · a payment of that amount, never called the customer's, and how many days back", async () => {
  const two = line("pay_Made3391", "payment", { amount: 20000, happened_at: "2027-01-01T08:32:00Z" });
  assert.equal(matching([two], 20000, 7, NOW).length, 1);
  assert.equal(matching([{ ...two, happened_at: "2026-12-24T18:31:00Z" }], 20000, 7, NOW).length, 1, "the first minute of the seventh day back, in India");
  assert.equal(matching([{ ...two, happened_at: "2026-12-24T18:29:00Z" }], 20000, 7, NOW).length, 0, "a minute before it");
  for (const over of [{ amount: 19999.99 }, { amount: 20000.01 }, { state: "failed" }, { state: "refunded" }, { state: "created" }, { happened_at: "2027-01-01T10:41:00Z" }, { kind: "refund" as const }]) assert.equal(matching([{ ...two, ...over }], 20000, 7, NOW).length, 0, JSON.stringify(over));
  start(["check-payment"], { sales_visits: [invoice(20000)], channel_orders: [order("1042", "PAID")], gateway_lines: [{ ...two, happened_at: new Date(Date.now() - 60_000).toISOString() }, line("pay_Made7777", "payment", { amount: 20000, order_ref: "1042" }), line("pay_x", "payment", { amount: 20000, happened_at: daysAgo(9) }), { ...line("pay_y", "payment", { amount: 20000 }), business_id: otherBusiness }] });
  row().last_read_summary = { linesReadAt: new Date().toISOString() };
  const found = (await open("check-payment", "look", { invoice: visit }))!;
  assert.equal(found.context, "SI-2056"); assert.deepEqual([found.status, found.open, found.sections[0].heading], ["Found · 2 payments of this amount", true, undefined]);
  assert.match(found.sections[0].rows![0].detail, /^(?:Today|Yesterday), \d+:\d\d [ap]m · reference ending 3391$/); assert.equal(found.sections[0].rows![0].title, "₹20,000 · UPI");
  assert.match(found.sections[0].rows![1].detail, /reference ending 7777 · for online order #1042$/);
  assert.match(found.bottom!, /does not mark the invoice paid\. Record the payment if this one is the customer’s\.$/); assert.doesNotMatch(JSON.stringify(found), /\b(?:she|her|hers)\b|Meera/i);
  assert.deepEqual(found.actions!.map(one => one.label), ["Record payment", "Read Razorpay again"]);
  assert.deepEqual(found.actions!.map(one => one.kind === "link" && one.href), [`/sales/record-sale?visit=${visit}&action=payment`, "/more/integrations/razorpay/again?" + new URLSearchParams({ back: `/more/integrations/tells/view?agent=check-payment&view=look&invoice=${visit}&entity=${entity}` })]);
  const staff = (await open("check-payment", "look", { invoice: visit }, "staff"))!;
  assert.deepEqual(staff.actions!.map(one => one.label), ["Record payment"]); assert.match(staff.bottom!, /An owner or admin can read it again/);
  fake.tables.gateway_lines = [];
  const none = (await open("check-payment", "look", { invoice: visit }))!;
  assert.deepEqual([none.status, none.open, none.sections.map(one => one.heading)], ["Nothing for ₹20,000 in the last 7 days", false, ["Payment"]]); assert.match(none.bottom!, /^Razorpay last read: today, /);
  row().last_read_summary = {};
  assert.equal((await open("check-payment", "look", { invoice: visit }))!.status, "Razorpay has not been read yet");
  start(["check-payment"], { sales_visits: [invoice(20000)], gateway_lines: [line("pay_x", "payment", { amount: 20000, happened_at: daysAgo(9) })] }, business, { "check-payment": { lookDays: 10 } });
  assert.match((await open("check-payment", "look", { invoice: visit }))!.status!, /^Found · 1 payment /, "the shop's own number of days");
});

test("20 · what was sent to the bank, for which orders, less which fees, and what has not gone", async () => {
  const s = (ref: string, at: string, amount: number, state = "processed") => line(ref, "settlement", { amount, state, happened_at: at, method: null, bank_reference: "MADEUP" + ref.slice(-4) });
  const p = (ref: string, settlement: string | null, amount: number, fee: number, order_ref: string | null) => line(ref, "payment", { amount, fee, settlement_ref: settlement, order_ref });
  const one = s("setl_8810", "2026-12-30T05:00:00Z", 2194), pays = [p("pay_1", "setl_8810", 1498, 35, "#1042"), p("pay_2", "setl_8810", 749, 18, "1041")];
  assert.deepEqual(sentRow(one, pays, [], NOW), { title: "30 Dec 2026 · ₹2,194.00", detail: "2 orders · ₹2,247.00 less ₹53.00 fees", value: "Ref 8810" });
  assert.equal(sentRow(one, [...pays.slice(1), { ...pays[0], order_ref: "1041" }], [], NOW).detail.split(" · ")[0], "1 order", "one order paid in two parts, its number written two ways");
  assert.equal(sentRow(one, [pays[0], { ...pays[1], order_ref: null }], [], NOW).detail.split(" · ")[0], "2 payments", "not every payment names an order");
  assert.equal(sentRow({ ...one, amount: 1395 }, pays, [line("rfnd_1", "refund", { amount: 749 })], NOW).detail, "2 orders · ₹2,247.00 less ₹53.00 fees and ₹749.00 refunds · ₹50.00 less for other reasons, see Razorpay");
  assert.equal(sentRow(one, [], [], NOW).detail, "Threadflo has not read which payments these were");
  start(["online-payments"], { gateway_lines: [one, s("setl_8654", "2026-12-27T05:00:00Z", 500, "failed"), s("setl_9999", "2026-12-31T05:00:00Z", 600, "created"), ...pays, p("pay_3", null, 6000, 141, null), p("pay_4", null, 200, 5, null), { ...p("pay_5", null, 900, 0, null), state: "failed" }, { ...p("pay_6", null, 900, 0, null), state: "refunded" }] });
  row().last_read_summary = { linesReadAt: new Date().toISOString() };
  const list = (await open("online-payments", "list"))!;
  assert.equal(list.top, "₹6,200 from 2 payments has not been sent to your bank yet, before fees.");
  assert.deepEqual(list.sections.map(part => [part.heading, part.rows!.length]), [["Razorpay says these did not go", 1], ["On the way to your bank", 1], ["Sent to your bank", 1]]);
  assert.match(list.bottom!, /^Fees include GST\. The reference is the one on your bank statement\.$/); assert.match(list.context!, /^Razorpay · updated \d/);
  assert.equal((await listFor(actor(), "razorpay", MODULES, stores)).find(item => item.key === "online-payments")!.count, "₹6,200 not sent yet");
  for (const role of ["manager", "staff"]) assert.equal(await open("online-payments", "list", {}, role), null, role);
});

test("21 · a questioned payment: the row, the date to answer by, and the edge of it", async () => {
  const until = (answer_by: string | null, state = "open") => toAnswer({ state, answer_by }, NOW);
  assert.deepEqual([until(NOW.toISOString()), until("2027-01-01T10:39:59Z"), until(null), until("2027-01-06T12:00:00Z", "under_review"), until("2027-01-06T12:00:00Z", "lost")], [true, false, true, false, false]);
  const by = daysAgo(-5), q = (over: Partial<GatewayLine> = {}) => line("disp_D1", "dispute", { payment_ref: "pay_1", amount: 3499, state: "open", answer_by: by, reason: "Goods not received", happened_at: daysAgo(2), ...over });
  const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(new Date(by));
  const paid = (order_ref: string | null) => line("pay_1", "payment", { order_ref, amount: 3499, happened_at: "2026-12-08T04:59:00Z" });
  // However the number was written at Razorpay, it is the same order.
  for (const written of ["#1019", "1019", "5550001019"]) {
    const tables = { channel_orders: [order("1019", "PAID")], gateway_lines: [q(), paid(written)] };
    start(["questioned-payments", "orders-need-you"], tables);
    const [needs, ...rest] = await ask("sales_orders"); assert.deepEqual(rest, [], "said once: the list behind the first row holds it");
    start(["questioned-payments"], tables); const [mine] = await ask("sales_orders");
    assert.deepEqual([needs.kind === "row" && needs.title, needs.kind === "row" && needs.detail], ["1 online order needs you", "1 questioned payment"]);
    assert.ok(mine.kind === "row"); assert.equal(mine.title, "A bank is questioning ₹3,499"); assert.match(mine.detail, new RegExp(`^Order #1019 · answer by ${day}`)); assert.equal(mine.value, undefined, "the arrow is enough"); assert.match(mine.href!, /view=one&ref=disp_D1$/);
  }
  assert.deepEqual(await ask("sales_orders", {}, "manager"), [], "the shop's money: not there for anyone else, in the gathered list either");
  for (const view of ["list", "one"]) assert.equal(await open("questioned-payments", view, { ref: "disp_D1" }, "staff"), null);
  // The same order could not be delivered, and that is the reason "Orders that need you" gives for it. The bank's date must still be seen.
  const failed = { business_id: business, provider: "shiprocket", provider_account_id: "sr-1", parcel_ref: "p1", order_ref: "#1019", state: "failed", state_at: daysAgo(1), observed_at: NOW.toISOString() };
  start(["questioned-payments", "orders-need-you", "failed-deliveries"], { channel_orders: [{ ...order("1019", "PAID"), total: "3499.00", currency: "INR", payment_methods: ["UPI"] }], gateway_lines: [q(), paid("#1019")], courier_parcels: [failed] });
  fake.tables.provider_connections.push({ business_id: business, provider: "shiprocket", account_id: "sr-1" });
  assert.deepEqual((await ask("sales_orders")).map(one => one.kind === "row" && [one.agent, one.detail.split(" · ")[0]]), [["orders-need-you", "1 failed delivery"], ["questioned-payments", "Order #1019"]]);
  start(["questioned-payments"], {});
  fake.tables.gateway_lines = [q(), q({ line_ref: "disp_D2", payment_ref: "pay_Zz99", amount: 100, answer_by: daysAgo(-9) }), q({ line_ref: "disp_D3", answer_by: daysAgo(1) }), q({ line_ref: "disp_D4", state: "under_review" }), q({ line_ref: "disp_D5", state: "won" })];
  const [several] = await ask("sales_orders"); assert.ok(several.kind === "row"); assert.equal(several.title, "Banks are questioning 2 payments"); assert.match(several.detail, new RegExp(`^₹3,599 in all · first: answer by ${day}`));
  const list = (await open("questioned-payments", "list"))!;
  assert.deepEqual(list.sections.map(part => [part.heading, part.rows!.length]), [["2 to answer", 2], ["The date to answer has passed", 1], ["With the bank now", 1]]);
  assert.equal(list.sections[0].rows![1].title, "Payment ending Zz99", "an order Threadflo cannot name is not guessed");
  assert.equal((await listFor(actor(), "razorpay", MODULES, stores)).find(item => item.key === "questioned-payments")!.count, "2 to answer");
  assert.doesNotMatch(JSON.stringify([several, list]), /dispute/i);
});

test("21 · its page: what the bank says, the proof, and the courier's word kept as the courier's", async () => {
  const by = daysAgo(-5), parcel = { business_id: business, provider: "shiprocket", parcel_ref: "p1", waybill: "MADEUPWB1", courier: "Delhivery", order_ref: "1019", state: "delivered", picked_up_at: "2026-12-10T05:00:00Z", delivered_at: "2026-12-12T05:00:00Z", observed_at: "2026-12-12T06:00:00Z" };
  const lines = [line("disp_D1", "dispute", { payment_ref: "pay_1", amount: 3499, state: "open", answer_by: by, reason: "Goods not received", happened_at: "2026-12-30T05:00:00Z" }), line("pay_1", "payment", { order_ref: "#1019", amount: 3499, happened_at: "2026-12-08T04:59:00Z" }), line("rfnd_1", "refund", { payment_ref: "pay_1", amount: 100, state: "processed", happened_at: "2026-12-20T05:00:00Z" })];
  start(["questioned-payments"], { channel_orders: [order("1019", "PAID")], gateway_lines: lines, courier_parcels: [parcel] });
  const page = (await open("questioned-payments", "one", { ref: "disp_D1" }))!, facts = new Map(page.sections[1].values);
  assert.equal(page.context, "Order #1019 · ₹3,499"); assert.match(page.status!, /^Answer by /); assert.equal(page.open, true);
  assert.deepEqual(page.sections[0].values!.slice(0, 2), [["Reason", "Goods not received"], ["Amount", "₹3,499"]]);
  assert.match(facts.get("Order placed")!, /^8 Dec/); assert.match(facts.get("Sent")!, /^10 Dec.* · Delhivery, through Shiprocket$/); assert.match(facts.get("Delivered")!, /^12 Dec.*, says the courier$/); assert.match(facts.get("Refunded")!, /^₹100, .*says Razorpay$/);
  assert.match(page.bottom!, /^If nobody answers by .+, ₹3,499 is taken back\. Send the proof in Razorpay\. Threadflo cannot\.$/);
  assert.deepEqual(page.actions!.map(one => one.label), ["Copy the proof", "Open Razorpay"]);
  const copy = page.actions![0]; assert.ok(copy.kind === "copy"); assert.match(copy.text, /^Order #1019 · ₹3,499\.00\nRazorpay payment: pay_1\n[\s\S]*Waybill number: MADEUPWB1\nDelivered: 12 Dec.*says the courier/); assert.doesNotMatch(copy.text, /</);
  fake.broken.add("courier_parcels"); assert.match((await open("questioned-payments", "one", { ref: "disp_D1" }))!.bottom!, /courier says could not be read just now/); fake.broken.clear();
  fake.tables.gateway_lines = [{ ...lines[0], payment_ref: "pay_gone" }]; assert.match((await open("questioned-payments", "one", { ref: "disp_D1" }))!.bottom!, /could not tell which online order/);
  fake.tables.gateway_lines = [{ ...lines[0], answer_by: daysAgo(1) }]; const passed = (await open("questioned-payments", "one", { ref: "disp_D1" }))!; assert.match(passed.status!, /^The date to answer was /); assert.equal(passed.open, false); assert.doesNotMatch(passed.bottom!, /If nobody answers/);
  for (const ref of ["disp_None", "pay_1", ""]) assert.equal(await open("questioned-payments", "one", { ref }), null, ref);
  const shown = { id: "1", name: "#1", placedAt: "2026-12-08T05:00:00Z", payment: "PAID", sent: false, tracking: [] };
  assert.deepEqual(proofOf({ line: lines[0], payment: null, order: shown }, [], [], NOW).map(([label]) => label), ["Order placed"], "nothing known, nothing claimed");
  assert.deepEqual(proofOf({ line: lines[0], payment: null, order: { ...shown, sent: true } }, [], [], NOW)[1], ["Sent", "Marked sent in Shopify"]);
});

test("22 · which refunds have not gone: failed and not sent again, or waiting too long", () => {
  const r = (ref: string, state: string, happened_at: string, over: Partial<GatewayLine> = {}) => line(ref, "refund", { payment_ref: "pay_1", state, happened_at, amount: 749, ...over });
  const found = (refunds: GatewayLine[], days = 3) => troubles(refunds, days, NOW).map(one => one.refund.line_ref + ":" + one.why), failed = r("a", "failed", "2026-12-29T05:00:00Z"), at = "2026-12-30T05:00:00Z";
  assert.deepEqual(found([failed]), ["a:failed"]);
  assert.deepEqual(found([failed, r("b", "processed", at)]), [], "sent again");
  assert.deepEqual(found([failed, r("b", "pending", at)]), [], "sent again and waiting, for two days");
  assert.deepEqual(found([failed, r("b", "processed", "2026-12-28T05:00:00Z")]), ["a:failed"], "one before it is another refund");
  assert.deepEqual(found([failed, r("b", "processed", at, { amount: 748 })]), ["a:failed"], "less than was owed");
  assert.deepEqual(found([failed, r("b", "processed", at, { payment_ref: "pay_2" })]), ["a:failed"]);
  assert.deepEqual(found([failed, r("c", "failed", "2026-12-29T06:00:00Z"), r("b", "processed", at)]), ["c:failed"], "one sent again settles one failed");
  const waiting = (iso: string, days = 3) => found([r("w", "pending", iso)], days).length;
  assert.deepEqual([waiting("2026-12-29T18:29:00Z"), waiting("2026-12-29T18:31:00Z"), waiting("2026-12-29T18:31:00Z", 2), waiting("2026-12-29T18:29:00Z", 4)], [1, 0, 1, 0], "three India days, and the shop's own number");
  assert.deepEqual(found([r("p", "processed", "2026-12-01T05:00:00Z"), r("s", "settled", "2026-12-01T05:00:00Z")]), []);
});

test("22 · on a refunded online order, and among the orders that need someone", async () => {
  const refund = line("rfnd_1", "refund", { payment_ref: "pay_1", state: "failed", amount: 749, happened_at: daysAgo(3) });
  for (const written of ["#1027", "1027", "5550001027"]) {
    start(["refunds-not-sent", "orders-need-you"], { channel_orders: [order("1027", "REFUNDED")], gateway_lines: [line("pay_1", "payment", { order_ref: written, amount: 749 }), refund] });
    const mine = (await ask("online_order", { id: "5550001027" }, "staff")).filter(one => one.agent === "refunds-not-sent");
    assert.ok(mine[0]?.kind === "values", written); assert.equal(mine[0].heading, "Refund"); assert.deepEqual(mine[0].values[0], ["Shopify says", "Refunded"]); assert.match(mine[0].values[1][1], /^Refund of .+ failed · not sent again$/);
    assert.equal(mine[0].note, "The customer has not had the money back. Send the refund again in Razorpay or Shopify."); assert.deepEqual([mine[1].kind, mine[1].kind === "action" && mine[1].label], ["action", "Open Razorpay"]);
    const [needs] = await ask("sales_orders"); assert.ok(needs.kind === "row"); assert.equal(needs.detail, "1 refund not sent");
    const list = (await open("orders-need-you", "list"))!; assert.deepEqual([list.sections[0].rows![0].title, list.sections[0].rows![0].value, list.sections[0].rows![0].href], ["#1027", "₹749", "/sales/orders/online/order?id=5550001027"]);
  }
  fake.tables.gateway_lines[1] = { ...refund, state: "pending" };
  const [slow] = (await ask("online_order", { id: "5550001027" })).filter(one => one.agent === "refunds-not-sent"); assert.ok(slow.kind === "values"); assert.match(slow.values[1][1], /^Waiting since .+ · 3 days$/); assert.match(slow.note!, /before you send it again/);
  for (const status of ["PAID", "PENDING", null]) {
    fake.tables.channel_orders = [order("1027", status as string)]; fake.tables.gateway_lines[1] = refund;
    assert.equal((await ask("online_order", { id: "5550001027" })).some(one => one.agent === "refunds-not-sent"), false, "Shopify does not show it as refunded: " + status);
    assert.deepEqual(await ask("sales_orders"), []);
  }
  assert.ok(noTokensRead(fake), "no screen ever asks for the stored sign-in");
});

test("no words of the trade, and none of the words kept off screens", async () => {
  start(ALL, { sales_visits: [invoice(20000)], channel_orders: [order("1027", "REFUNDED")], gateway_lines: [line("pay_1", "payment", { order_ref: "1027", amount: 20000 }), line("rfnd_1", "refund", { payment_ref: "pay_1", state: "failed" }), line("disp_1", "dispute", { payment_ref: "pay_1", state: "open", answer_by: daysAgo(-3) }), line("setl_1", "settlement", { state: "processed" })] });
  const all = JSON.stringify([await ask("sales_orders"), await ask("online_order", { id: "5550001027" }), await open("check-payment", "look", { invoice: visit }), await open("online-payments", "list"), await open("questioned-payments", "list"), await open("questioned-payments", "one", { ref: "disp_1" })].flat()).replace(/"(?:href|agent|text|back)":"[^"]*"/g, "");
  assert.doesNotMatch(all, /\b(?:agents?|disputes?|settlements?|chargeback|captured|UTR|webhook|sync|scope)\b/i);
});
