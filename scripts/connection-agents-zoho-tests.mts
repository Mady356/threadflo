/** Agents 23 to 25 on a shop's Zoho Books: what may be asked of Zoho, what is kept of its answers, and what each says. A made-up Zoho and a made-up database; no network. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { actor, business, entity, group, installFakeDatabase, noTokensRead, otherBusiness, stores, uuid } from "./connection-agents/fake-db.mts";

const fake = installFakeDatabase();
delete process.env.ZOHO_BOOKS_WRITES;
const { booksReads, BooksReadStop } = await import("../lib/integrations/accounting/providers/zoho-books/books-reads");
const { ZohoBooksClient } = await import("../lib/integrations/accounting/providers/zoho-books/client");
const { ZOHO_BOOKS_SCOPES } = await import("../lib/integrations/accounting/providers/zoho-books/config");
const { readBooks, bankLine, lastPayments, safeBankWords, BOOKS_CALLS_A_RUN, BOOKS_CALLS_A_DAY } = await import("../lib/server/connection-agents/books-reader");
const { linesFor, viewFor, listFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { courierPayouts, explain, madeOf, settlements } = await import("../lib/server/connection-agents/agents/bank-lines");
const { invoiceRows } = await import("../lib/server/connection-agents/agents/invoices-disagree");
const { billDifference } = await import("../lib/server/connection-agents/agents/supplier-bills");
const { booksOfSale } = await import("../lib/server/connection-agents/books");
const { booksStep } = await import("../lib/server/connection-agents/books-step");
const { salesDatabase } = await import("../lib/server/sales-database");

const ORG = "60000000001", now = new Date("2026-12-31T06:00:00Z"), at = now.toISOString(), connectionId = uuid(50);
// The screens ask with the real clock. It is held still, so these pass on any day.
mock.timers.enable({ apis: ["Date"], now });
const sale = uuid(61), sale2 = uuid(62), visit = uuid(71), bill = uuid(81), bill2 = uuid(82), party = uuid(91);
const connection = (over: object = {}) => ({ id: connectionId, business_id: business, provider: "zoho_books", status: "connected", provider_organization_id: ORG, api_domain: "https://www.zohoapis.in", accounts_server: "https://accounts.zoho.in", ...over });
const PRIVATE = { customer_name: "Meera Exampleperson", email: "meera@example.test", phone: "9800000000", payee: "Meera Exampleperson", account_name: "Example Bank 123456789012", vendor_name: "Ramesh Examplesupplier" };
const invoice = (id: string, over: object = {}) => ({ invoice_id: id, invoice_number: "SI-2056", status: "paid", date: "2026-12-01", total: 32000, balance: 0, currency_code: "INR", reference_number: "", last_payment_date: "2026-12-28", ...PRIVATE, ...over });
const zohoBill = (id: string, over: object = {}) => ({ bill_id: id, bill_number: "B-77", status: "open", date: "2026-12-02", total: 8840, balance: 8840, currency_code: "INR", vendor_id: "900", ...PRIVATE, ...over });
const line = (id: string, over: object = {}) => ({ transaction_id: id, date: "2026-12-28", amount: 18412, status: "uncategorized", debit_or_credit: "credit", currency_code: "INR", description: "NEFT SHIPROCKET PAYOUT", ...PRIVATE, ...over });

/** A made-up Zoho: the lists it holds, and every request it was sent. */
function madeUpZoho(lists: Record<string, any> = {}) {
  const asked: { method: string; url: URL; body: unknown }[] = [];
  const send = (async (input: any, init: any = {}) => {
    const url = new URL(String(input)), path = url.pathname.replace("/books/v3", "");
    asked.push({ method: init.method, url, body: init.body });
    assert.equal(url.origin, "https://www.zohoapis.in");
    assert.equal(url.searchParams.get("organization_id"), ORG);
    const answer = lists[path];
    if (typeof answer === "function") return answer(url, asked);
    if (answer === undefined) return /\/\d+$/.test(path) ? Response.json({ code: 1002, message: "Invoice of Meera Exampleperson does not exist." }, { status: 404 }) : Response.json({ code: 0, [path.slice(1)]: [], page_context: { has_more_page: false } });
    return Response.json({ code: 0, ...answer });
  }) as typeof fetch;
  return { asked, send, paths: () => asked.map(one => one.url.pathname.replace("/books/v3", "")) };
}
const listed = (key: string, rows: object[], more = false) => ({ [key]: rows, page_context: { has_more_page: more } });
const reads = (zoho: ReturnType<typeof madeUpZoho>, calls = 20, over: object = {}) => booksReads({ connection: connection() as any, calls, until: Number.MAX_SAFE_INTEGER, fetch: zoho.send, token: async () => "made-up", ...over });

type Saved = { documents: any[]; lines: any[] | null; finished: any[] };
let saved: Saved;
function start(on: string[], tables: Record<string, any[]> = {}, options: { released?: string; held?: object | null; toRead?: Record<string, any[]>; settings?: object } = {}) {
  process.env.THREADFLO_CONNECTION_AGENTS = options.released ?? business;
  fake.reset({ provider_connections: [{ business_id: business, provider: "shopify", account_id: "example.myshopify.com" }, { business_id: business, provider: "shiprocket", account_id: "s1" }, { business_id: business, provider: "razorpay", account_id: "acc_1" }], meta_ads_connections: [],
    accounting_connections: [connection()], business_groups: [{ id: group, auth_business_id: business, is_demo: false }], accounting_entity_links: [], accounting_financial_cache: [], sale_entries: [], purchase_entries: [], gateway_lines: [], courier_parcels: [], channel_orders: [], ...tables });
  saved = { documents: [], lines: null, finished: [] };
  fake.rpc.connection_agent_switches_of = () => Object.fromEntries(on.map(key => [key, { on: true, settings: options.settings ?? {} }]));
  fake.rpc.begin_books_reading = body => { assert.deepEqual([body.p_business, body.p_connection, body.p_org], [business, connectionId, ORG]); return options.held === undefined ? {} : options.held; };
  fake.rpc.finish_books_reading = body => { saved.finished.push(body); return null; };
  fake.rpc.record_books_documents = body => { saved.documents.push(...body.p_rows.map((row: any) => ({ kind: body.p_kind, ...row }))); return body.p_rows.length; };
  fake.rpc.replace_books_bank_lines = body => { saved.lines = body.p_rows; return body.p_rows.length; };
  fake.rpc.books_documents_to_read = body => options.toRead?.[body.p_kind] ?? [];
}
const read = (zoho: ReturnType<typeof madeUpZoho>, over: object = {}) => readBooks(business, { now, fetch: zoho.send, token: async () => "made-up", ...over });
const link = (type: string, local: string, remote: string) => ({ business_id: business, connection_id: connectionId, local_entity_type: type, local_entity_id: local, remote_entity_id: remote, sync_status: "synced" });
const ALL = ["invoices-disagree", "bank-lines", "supplier-bills"];

test("only these seven requests can be built, each a read the sign-in already allows, and the write lock still holds", async () => {
  const zoho = madeUpZoho({ "/invoices/1": { invoice: invoice("1") }, "/bills/2": { bill: zohoBill("2") } }), all = reads(zoho);
  assert.deepEqual(Object.keys(all).sort(), ["bill", "bills", "invoice", "invoices", "left", "paymentsMade", "paymentsReceived", "unexplainedBankLines", "used"]);
  await all.invoices(at, 1); await all.invoice("1"); await all.paymentsReceived("2026-12-01", 1); await all.bills(at, 1); await all.bill("2"); await all.paymentsMade(at, 1); await all.unexplainedBankLines("2026-12-01", 2);
  assert.deepEqual(zoho.paths(), ["/invoices", "/invoices/1", "/customerpayments", "/bills", "/bills/2", "/vendorpayments", "/banktransactions"]);
  assert.ok(zoho.asked.every(one => one.method === "GET" && one.body === undefined));
  assert.equal(zoho.asked[0].url.searchParams.get("last_modified_time"), "2026-12-31T06:00:00+0000");
  assert.deepEqual(["status", "date_start", "page", "per_page"].map(key => zoho.asked[6].url.searchParams.get(key)), ["uncategorized", "2026-12-01", "2", "200"]);
  for (const scope of ["invoices", "customerpayments", "bills", "vendorpayments", "banking"]) assert.ok(ZOHO_BOOKS_SCOPES.split(",").includes(`ZohoBooks.${scope}.READ`), scope);
  for (const wrong of ["../contacts", "1/status/sent", "", "1?x=1"]) await assert.rejects(all.invoice(wrong), BooksReadStop);
  assert.equal(zoho.asked.length, 7, "a made-up id never leaves the server");
  const client = new ZohoBooksClient({ fetch: zoho.send, attempts: 1 }), options = { path: "/invoices", organizationId: ORG, accessToken: "made-up", apiDomain: "https://www.zohoapis.in" };
  for (const write of [() => client.post({ ...options, body: {} }), () => client.put({ ...options, body: {} }), () => client.delete(options)]) await assert.rejects(write(), (error: any) => error.code === "writes_locked");
  assert.equal(zoho.asked.length, 7, "with a made-up Zoho passed in, the lock is the same");
});

test("calls are counted, one that fails is not tried again by itself, and a lost sign-in is tried once more", async () => {
  const zoho = madeUpZoho(), few = reads(zoho, 2);
  await few.invoices(at, 1); await few.bills(at, 1);
  await assert.rejects(few.invoices(at, 1), (error: any) => error.why === "limit");
  assert.deepEqual([zoho.asked.length, few.left()], [2, 0]);
  const busy = madeUpZoho({ "/invoices": () => Response.json({ code: 45, message: "slow down" }, { status: 429 }) });
  await assert.rejects(reads(busy).invoices(at, 1), (error: any) => error.why === "busy");
  assert.equal(busy.asked.length, 1);
  const out = madeUpZoho({ "/invoices": () => Response.json({ code: 57 }, { status: 401 }) }), tries = reads(out);
  await assert.rejects(tries.invoices(at, 1), (error: any) => error.why === "sign_in");
  assert.deepEqual([out.asked.length, tries.used()], [2, 2], "and the second try is counted");
  await assert.rejects(reads(madeUpZoho(), 20, { until: 5, clock: () => 6 }).invoices(at, 1), (error: any) => error.why === "limit", "no time left");
  await assert.rejects(reads(madeUpZoho()).invoice("9"), (error: any) => error.why === "gone" && !/Meera/.test(error.message), "Zoho's own message is not passed on");
});

test("nothing is read while none of the three is released, on and connected", async () => {
  const zoho = madeUpZoho();
  start(ALL, {}, { released: "" });
  assert.equal(await read(zoho), null);
  assert.equal(fake.calls.length, 0, "not released: the database is not asked either");
  start(ALL, {}, { released: `${business}:cash-owed,${otherBusiness}` });
  assert.equal(await read(zoho), null);
  assert.equal(fake.calls.length, 0);
  start(["cash-owed"]);
  assert.equal(await read(zoho), null, "released, and none of the three is on");
  assert.ok(!fake.calls.some(call => call.path.includes("accounting_connections")), "the sign-in is not looked at");
  start(ALL, { accounting_connections: [connection({ status: "disconnected" })] });
  assert.equal(await read(zoho), null);
  start(ALL, {}, { held: null });
  assert.equal(await read(zoho), null, "another reading has just started");
  start(ALL, { business_groups: [{ id: group, auth_business_id: business, is_demo: true }] });
  assert.equal(await read(zoho), null);
  assert.equal(zoho.asked.length, 0);
});

test("only what a switched-on one needs is asked for", async () => {
  for (const [key, paths] of [["bank-lines", ["/banktransactions"]], ["invoices-disagree", ["/customerpayments", "/invoices"]], ["supplier-bills", ["/vendorpayments", "/bills"]]] as const) {
    const zoho = madeUpZoho();
    start([key]);
    assert.equal((await read(zoho))?.finished, true);
    assert.deepEqual(zoho.paths(), paths, key);
  }
});

test("a name, an e-mail address, a phone number and an account number in Zoho's answer reach neither the store nor a line", async () => {
  const words = "UPI/MEERA EXAMPLEPERSON/meera@example.test/9800000000/A/c 1234 5678 9012/UTR12345678901 RAZORPAY SETTLEMENT";
  const zoho = madeUpZoho({
    "/customerpayments": listed("customer_payments", [{ payment_id: "5", date: "2026-12-28", amount: 20000, invoice_number: "SI-2056", ...PRIVATE }]), "/invoices": listed("invoices", [invoice("1", { notes: words }), invoice("2", { invoice_number: "SI-9999" })]),
    "/vendorpayments": listed("vendorpayments", [{ payment_id: "6", date: "2026-12-20", bill_numbers: "B-77", ...PRIVATE }]), "/bills": listed("bills", [zohoBill("7", { balance: 0, status: "paid" })]), "/bills/7": { bill: zohoBill("7", { balance: 0, status: "paid", payments: [{ date: "2026-12-20", ...PRIVATE }] }) },
    "/banktransactions": listed("banktransactions", [line("11", { description: words, reference_number: "UTR12345678901" })]) });
  start(ALL, { accounting_entity_links: [link("sales_invoice", sale, "1"), link("purchase_entry", bill, "7")], gateway_lines: [{ business_id: business, bank_reference: "UTR12345678901", happened_at: at }] });
  const done = await read(zoho);
  assert.equal(done?.finished, true);
  assert.deepEqual(saved.documents.filter(row => row.kind === "invoice"), [{ kind: "invoice", id: "1", localId: sale, tie: "link", number: "SI-2056", state: "paid", total: 32000, due: 0, paidOn: "2026-12-28", paidAmount: 20000 }], "the one Threadflo cannot tie is dropped");
  assert.deepEqual(saved.documents.filter(row => row.kind === "bill").at(-1), { kind: "bill", id: "7", localId: bill, tie: "link", number: "B-77", state: "paid", total: 8840, due: 0, paidOn: "2026-12-20", paidAmount: null });
  assert.deepEqual(saved.lines, [{ id: "11", day: "2026-12-28", amount: 18412, way: null, words: "UPI RAZORPAY SETTLEMENT", reference: "UTR12345678901" }], "the reference is Razorpay's own, already known");
  const sent = JSON.stringify(fake.calls.filter(call => call.path.includes("/rpc/")).map(call => call.body));
  assert.doesNotMatch(sent, /meera|exampleperson|ramesh|examplesupplier|@|98000|(?<!UTR)123456789012|5678 9012|56789012/i);
  assert.ok(!fake.calls.some(call => /meera|ramesh/i.test(call.path)), "nor do they reach a look-up");
});

test("the words of a bank line: only known ones, no digit, at most 120 characters", () => {
  assert.equal(safeBankWords("NEFT CR-HDFC0001234-BIGFOOT RETAIL SOLUTIONS PVT LTD-998877665544"), "NEFT BIGFOOT RETAIL SOLUTIONS PVT LTD");
  assert.equal(safeBankWords("Kavita 98-76-54-32-10"), null);
  assert.equal(safeBankWords(undefined), null);
  assert.ok(safeBankWords("settlement ".repeat(60))!.length <= 120);
  const plain = new Map<string, string>();
  assert.equal(bankLine(line("1", { amount: -500 }), plain)?.way, "out");
  assert.equal(bankLine(line("1", { transaction_type: "deposit" }), plain)?.way, "in");
  assert.equal(bankLine(line("1"), plain)?.way, null, "debit or credit alone does not say, because Zoho's page does not");
  for (const wrong of [{ date: "soon" }, { amount: 0 }, { amount: "x" }, { currency_code: "USD" }, { transaction_id: "abc" }]) assert.equal(bankLine(line("1", wrong), plain), null, JSON.stringify(wrong));
});

test("a payment listed twice counts once, and one for two invoices gives no amount", () => {
  const pay = (payment_id: string, date: string, amount: number, invoice_numbers: string) => ({ payment_id, date, amount, invoice_numbers });
  const last = lastPayments([pay("1", "2026-12-20", 500, "A-1"), pay("1", "2026-12-20", 500, "A-1"), pay("2", "2026-12-28", 700, "A-1"), pay("3", "2026-12-28", 50, "A-1"), pay("4", "2026-12-27", 900, "B-1, B-2"), pay("5", "2026-01-01", 1, "C-1")], "2026-12-01");
  assert.deepEqual([...last], [["A-1", { on: "2026-12-28", amount: 750 }], ["B-1", { on: "2026-12-27", amount: null }], ["B-2", { on: "2026-12-27", amount: null }]]);
});

test("a Zoho record is tied by a link, by Threadflo's own reference, or by number and date, and never on less", async () => {
  const one = { business_group_id: group, status: "confirmed" };
  const zoho = madeUpZoho({
    "/invoices": listed("invoices", [invoice("1"), invoice("2", { invoice_number: "X-1", reference_number: "SATVASEEKR-SALE-" + sale2 }), invoice("3", { invoice_number: "SI-3", date: "2026-12-03" }), invoice("4", { invoice_number: "SI-3", date: "2026-12-09" }), invoice("5", { invoice_number: "SI-5" }), invoice("6", { invoice_number: "SI-5" }),
      invoice("7", { invoice_number: "SI-7" }), invoice("8", { invoice_number: "SI-8", currency_code: "USD" }), invoice("9", { invoice_number: "X-9", reference_number: "SATVASEEKR-SALE-" + uuid(999) })]),
    "/bills": listed("bills", [zohoBill("20"), zohoBill("21", { vendor_id: "901" })]) });
  start(["invoices-disagree", "supplier-bills"], { accounting_entity_links: [link("sales_invoice", sale, "1"), link("sales_invoice", uuid(67), "700"), link("supplier", party, "900")],
    sale_entries: [{ id: sale2, invoice_number: "ours", sale_date: "2026-12-01", ...one }, { id: uuid(63), invoice_number: "SI-3", sale_date: "2026-12-03", ...one }, { id: uuid(65), invoice_number: "SI-5", sale_date: "2026-12-01", ...one }, { id: uuid(67), invoice_number: "SI-7", sale_date: "2026-12-01", ...one },
      { id: uuid(68), invoice_number: "SI-8", sale_date: "2026-12-01", ...one }, { id: uuid(69), invoice_number: "SI-3", sale_date: "2026-12-09", business_group_id: uuid(98), status: "confirmed" }],
    purchase_entries: [{ id: bill, invoice_number: "B-77", invoice_date: "2026-12-02", supplier_id: party, ...one }, { id: bill2, invoice_number: "B-77", invoice_date: "2026-12-02", supplier_id: uuid(92), ...one }] });
  await read(zoho);
  assert.deepEqual(saved.documents.map(row => [row.id, row.localId, row.tie]), [["1", sale, "link"], ["2", sale2, "reference"], ["3", uuid(63), "number"], ["20", bill, "number"]],
    "left out: another date, two with one number, one linked elsewhere, another currency, a reference that is not ours, a supplier that is not linked");
});

test("one reading never asks more than its limit, keeps what it read, and the next goes on from there", async () => {
  const zoho = madeUpZoho({ "/banktransactions": listed("banktransactions", [line("1")], true), "/customerpayments": listed("customerpayments", [], true), "/invoices": (url: URL) => Response.json({ code: 0, ...listed("invoices", [invoice(url.searchParams.get("page")!)], true) }), "/vendorpayments": listed("vendorpayments", [], true), "/bills": listed("bills", [], true) });
  const toRead = { invoice: Array.from({ length: 50 }, (_, i) => ({ remote_id: String(500 + i), local_id: uuid(500 + i) })) };
  start(ALL, { accounting_entity_links: [1, 2, 3, 4, 5].map(n => link("sales_invoice", uuid(600 + n), String(n))) }, { toRead });
  let done = await read(zoho);
  assert.deepEqual([done?.calls, done?.finished, zoho.asked.length], [BOOKS_CALLS_A_RUN, false, BOOKS_CALLS_A_RUN]);
  assert.equal(saved.documents.filter(row => Number(row.id) < 10).length, 5, "the pages that were read are stored");
  const { p_calls, p_progress, p_finished } = saved.finished[0];
  assert.deepEqual([p_calls, p_finished, p_progress.invoices.page], [20, null, 6]);
  const next = madeUpZoho({ "/invoices": listed("invoices", [invoice("99")]) });
  start(["invoices-disagree"], {}, { held: { calls: 20, progress: p_progress } });
  done = await read(next);
  const asked = next.asked.find(one => one.url.pathname.endsWith("/invoices"))!;
  assert.deepEqual([asked.url.searchParams.get("page"), asked.url.searchParams.get("last_modified_time")], ["6", p_progress.invoices.since.slice(0, 19) + "+0000"]);
  assert.equal(done?.finished, true);
  assert.deepEqual(saved.finished[0].p_progress.invoices, { until: at }, "then only what changed since");
  const spent = madeUpZoho();
  start(ALL, {}, { held: { calls: BOOKS_CALLS_A_DAY } });
  assert.deepEqual([(await read(spent))?.calls, spent.asked.length], [0, 0], "the day's limit");
  start(ALL, {}, { held: { calls: BOOKS_CALLS_A_DAY - 1 } });
  assert.equal((await read(spent, { calls: 1000 }))?.calls, 1);
});

test("a failure half way leaves the old bank lines, and one list Zoho refuses does not stop the others", async () => {
  const half = madeUpZoho({ "/banktransactions": (url: URL) => url.searchParams.get("page") === "1" ? Response.json({ code: 0, ...listed("banktransactions", [line("1")], true) }) : Response.json({}, { status: 500 }), "/invoices": listed("invoices", [invoice("1")]) });
  start(["bank-lines", "invoices-disagree"], { accounting_entity_links: [link("sales_invoice", sale, "1")] });
  const done = await read(half);
  assert.equal(saved.lines, null, "half a list replaces nothing");
  assert.deepEqual([done?.finished, done?.invoices], [false, 1]);
  const busy = madeUpZoho({ "/banktransactions": () => Response.json({}, { status: 429 }) });
  start(["bank-lines", "invoices-disagree"]);
  await read(busy);
  assert.equal(busy.asked.length, 1, "asked to slow down, it stops");
});

test("an invoice a newer payment names is asked for, and a linked one Zoho no longer has is asked for once", async () => {
  const zoho = madeUpZoho({ "/customerpayments": listed("customerpayments", [{ payment_id: "5", date: "2026-12-28", amount: 20000, invoice_number: "SI-2056" }]), "/invoices/1": { invoice: invoice("1") } });
  start(["invoices-disagree"], { accounting_financial_cache: [{ ...stored("books_invoice", "1", { localId: sale, tie: "link", number: "SI-2056", paidOn: "2026-11-20" }), "normalized->>number": "SI-2056" }] }, { toRead: { invoice: [{ remote_id: "8", local_id: sale2 }] } });
  await read(zoho);
  assert.deepEqual(zoho.paths(), ["/customerpayments", "/invoices", "/invoices/1", "/invoices/8"]);
  assert.deepEqual(saved.documents.map(row => [row.id, row.state, row.paidAmount]), [["1", "paid", 20000], ["8", "gone", null]]);
});

function stored(kind: string, id: string, normalized: Record<string, any>, over: object = {}) {
  return { business_id: business, provider: "zoho_books", organization_id: ORG, remote_type: kind, remote_id: id, retrieved_at: at, normalized, "normalized->>localId": normalized.localId, ...over };
}
const theirs = (over: object = {}) => ({ id: "1", localId: sale, tie: "link" as const, number: "SI-2056", state: "paid", total: 32000, due: 0, paidOn: "2026-12-28", paidAmount: 20000, readAt: at, ...over });
const ours = (over: object = {}) => ({ id: visit, total: 32000, due: 20000, settledOtherwise: [32000], changedAt: "2026-12-01T00:00:00Z", ...over });

test("23 · what is said of an invoice, and when nothing is", () => {
  const paid = { kind: "row", title: "Zoho Books says paid", detail: "₹20,000 on 28 Dec · still open here", value: "Check", href: `/sales?visit=${visit}&action=payment`, instead: "payment-reminder" };
  assert.deepEqual(invoiceRows(ours(), theirs(), now), [paid]);
  assert.deepEqual(invoiceRows(ours(), theirs({ paidAmount: null }), now), [{ ...paid, detail: "Last paid 28 Dec · still open here" }]);
  assert.deepEqual(invoiceRows(ours(), theirs({ paidAmount: null, paidOn: null }), now), [{ ...paid, detail: "Still open here" }]);
  const open = theirs({ state: "overdue", due: 20000 });
  assert.deepEqual(invoiceRows(ours({ due: 0 }), open, now), [{ kind: "row", title: "Still open in Zoho Books", detail: "₹20,000 to pay there · nothing to pay here" }]);
  assert.deepEqual(invoiceRows(ours({ due: 0, changedAt: "2026-12-31T07:00:00Z" }), open, now), [], "paid here after Zoho was last read: not known");
  assert.deepEqual(invoiceRows(ours(), open, now), [], "both say it is open");
  assert.deepEqual(invoiceRows(ours({ due: 0 }), theirs(), now), [], "both say it is paid");
  assert.deepEqual(invoiceRows(ours(), theirs({ state: "overdue", due: 20000, total: 32600 }), now), [{ kind: "row", title: "Totals differ", detail: "₹32,600 in Zoho Books, ₹32,000 here" }]);
  assert.deepEqual(invoiceRows(ours({ settledOtherwise: [31000] }), theirs({ state: "overdue", due: 1, total: 31000 }), now), [], "a return counted once there is no difference");
  for (const none of [undefined, theirs({ state: "draft" }), theirs({ state: "void" }), theirs({ state: "gone", total: null, due: null })]) assert.deepEqual(invoiceRows(ours(), none as any, now), []);
});

test("23 · on the invoice screen, with the same balance that screen shows", async () => {
  const tables = { sales_visits: [{ id: visit, business_id: business, company_entity_id: entity, sale_id: sale, status: "confirmed", total: "32000.00", paid: "12000.00", returned: "0", updated_at: "2026-12-01T00:00:00Z" }], accounting_financial_cache: [stored("books_invoice", "1", theirs())] };
  const show = (role = "staff", id = visit) => linesFor(actor(role), "invoice", entity, new URLSearchParams({ invoice: id }), MODULES, stores);
  start(["invoices-disagree"], tables);
  fake.rpc.sales_v2_financial_state = body => { assert.equal(body.p_visit, visit); return { version: 1, adjusted: 0, balanceDue: 20000 }; };
  const [row] = await show();
  assert.deepEqual([row.agent, row.kind === "row" && row.title, row.kind === "row" && row.instead], ["invoices-disagree", "Zoho Books says paid", "payment-reminder"]);
  assert.match(row.kind === "row" ? row.detail : "", /^₹20,000 on 28 Dec/);
  assert.ok(noTokensRead(fake));
  assert.ok(fake.calls.filter(call => !call.path.includes("/rpc/")).every(call => call.path.includes(`business_id=eq.${business}`)));
  assert.deepEqual(await show("staff", "not-an-id"), []);
  fake.rpc.sales_v2_financial_state = () => ({ version: 1, adjusted: 20000, balanceDue: 0 });
  assert.deepEqual(await show(), [], "a correction here settled it");
  fake.broken.add("sales_v2_financial_state");
  assert.deepEqual(await show(), [], "the balance cannot be had: nothing is said, and the reminder stays");
  start(["invoices-disagree"], { ...tables, accounting_financial_cache: [stored("books_invoice", "1", theirs(), { organization_id: "other" })] });
  assert.deepEqual(await show(), [], "another set of books");
  start(["invoices-disagree"], { ...tables, accounting_financial_cache: [stored("books_invoice", "1", theirs({ tie: "number" })), stored("books_invoice", "2", theirs({ tie: "number" }))] });
  assert.deepEqual(await show(), [], "two Zoho invoices for one of ours: not guessed");
  start([], tables);
  assert.deepEqual(await show(), []);
});

const parcel = (n: number, over: object = {}) => ({ business_id: business, provider: "shiprocket", provider_account_id: "s1", parcel_ref: "p" + n, waybill: String(n), courier: null, order_ref: "#10" + n, cash_on_delivery: true, collect: "1000.00", state: "delivered", delivered_at: "2026-12-19T08:00:00Z", payout_state: "paid", payout_at: "2026-12-27T05:00:00Z", payout_reference: "SRPAY1", payout_amount: null, state_at: at, observed_at: at, ...over });
const gateway = (ref: string, over: object = {}) => ({ business_id: business, line_ref: ref, kind: "payment", payment_ref: null, order_ref: "20" + ref, amount: "1000.00", fee: "23.60", tax: "3.60", state: "captured", happened_at: "2026-12-28T05:00:00Z", settlement_ref: "setl_1", settled_at: "2026-12-30T05:00:00Z", bank_reference: "UTR88101234", observed_at: at, ...over });
const bank = (id: string, amount: number, over: object = {}) => ({ id, day: "2026-12-28", amount, way: null, words: null, reference: null, ...over });
const numbers = (rows: any[]) => rows.map(row => ({ ...row, collect: row.collect === null ? null : Number(row.collect), amount: Number(row.amount), fee: row.fee === null ? null : Number(row.fee) })) as any[];

test("24 · only an exact sum explains a line, and one rupee off does not", () => {
  const payouts = courierPayouts(numbers([parcel(1), parcel(2, { collect: "747.50" }), parcel(3, { payout_state: "due", payout_reference: null })]), now);
  assert.deepEqual(payouts.map(one => [one.amount, one.parts.length, one.name]), [[1747.5, 2, "Shiprocket"]]);
  const fits = (amount: number, over: object = {}, days = 3) => explain([bank("1", amount, over)], payouts, days).size;
  assert.equal(fits(1747.5), 1);
  for (const near of [1746.5, 1748.5, 1747, 1747.49]) assert.equal(fits(near), 0, String(near));
  assert.equal(fits(1747.5, { way: "out" }), 0, "money out is no payout");
  assert.equal(fits(1747.5, { day: "2026-12-31" }), 0, "too many days apart");
  assert.equal(fits(1747.5, { day: "2026-12-31" }, 4), 1, "the shop's own number of days");
  assert.equal(fits(1747.5, { day: "2026-12-31", reference: "sr-pay1" }), 1, "the payout's own reference settles it");
  assert.equal(fits(1747.5, { reference: "SOMETHINGELSE" }), 0, "another payout's reference");
  assert.equal(fits(1746.5, { reference: "SRPAY1" }), 0, "the reference alone is not enough");
  assert.equal(explain([bank("1", 1747.5), bank("2", 1747.5)], payouts, 3).size, 0, "two lines fit one payout: neither is explained");
  assert.equal(explain([bank("1", 1747.5)], [...payouts, { ...payouts[0], key: "other", reference: "B" }], 3).size, 0, "two payouts fit one line");
  assert.deepEqual([...explain([bank("1", 1747.5), bank("2", 1747.5, { reference: "SRPAY1" })], payouts, 3).keys()], ["2"]);
  assert.equal(courierPayouts(numbers([parcel(1), parcel(2, { collect: null })]), now).length, 0, "one amount is not known, so the sum is not");
});

test("24 · a settlement is its payments less fees and refunds", () => {
  const pays = numbers([gateway("1"), gateway("2")]), [one] = settlements(pays, numbers([gateway("3", { kind: "refund", amount: "500.00", fee: null })]), now);
  assert.deepEqual([one.amount, one.fees, one.refunds, one.reference, madeOf(one)], [1452.8, 47.2, 500, "UTR88101234", "Razorpay · 2 orders less ₹47.20 fees and ₹500.00 refunds"]);
  assert.equal(madeOf(settlements(numbers([gateway("1"), gateway("2", { order_ref: null })]), [], now)[0]), "Razorpay · 2 payments less ₹47.20 fees");
  assert.deepEqual(settlements(numbers([gateway("1", { fee: null })]), [], now), [], "a fee that is not known");
  assert.deepEqual(settlements(numbers([gateway("1", { settlement_ref: null })]), [], now), [], "not sent to the bank yet");
});

test("24 · the list, one line with its orders, and the list to copy", async () => {
  const cache = [bank("1", 3000), bank("2", 1952.8, { day: "2026-12-30", reference: "UTR88101234" }), bank("3", 5000, { day: "2026-12-31", words: "NEFT" })].map(({ id, day, ...rest }) => stored("books_bank_line", id, { on: day, ...rest }));
  const tables = { accounting_financial_cache: cache, courier_parcels: [parcel(1), parcel(2), parcel(3)], gateway_lines: [gateway("1"), gateway("2")], channel_orders: [{ business_id: business, provider: "shopify", provider_account_id: "example.myshopify.com", external_order_id: "gid://shopify/Order/5551", order_name: "#101", total: "1000", outstanding: "0", currency: "INR", payment_methods: [] }] };
  const open = (view: string, params: Record<string, string> = {}, role = "owner") => viewFor(actor(role), "bank-lines", view, new URLSearchParams(params), entity, MODULES, stores);
  start(["bank-lines"], tables);
  const list = (await open("list"))!, rows = list.sections[0].rows!;
  assert.deepEqual([list.title, list.context, list.sections[0].heading], ["Unexplained bank lines", "Zoho Books · 3 not matched", "3 lines"]);
  assert.deepEqual(rows.map(row => [row.title.replace(" 2026", ""), row.detail, row.value]), [["31 Dec · ₹5,000.00", "Threadflo cannot explain this one · NEFT", undefined], ["30 Dec · ₹1,952.80", "Razorpay · 2 orders less ₹47.20 fees", undefined], ["28 Dec · ₹3,000.00", "Shiprocket’s payout for 3 orders", undefined]]);
  assert.match(list.bottom!, /^Match them in Zoho Books\. Threadflo changes nothing there\./);
  assert.deepEqual(list.actions, [{ kind: "link", label: "Open Zoho Books", href: "https://books.zoho.in", external: true }]);
  const one = (await open("line", { line: "1" }))!;
  assert.deepEqual([one.title, one.context!.replace(" 2026", "")], ["Bank line", "₹3,000.00 on 28 Dec · Shiprocket’s payout"]); assert.match((await open("line", { line: "2" }))!.context!, /^₹1,952\.80 on 30 Dec.* · Razorpay’s payout$/);
  assert.equal(one.top, "3 delivered cash-on-delivery orders add up to this line, to the rupee.");
  assert.deepEqual(one.sections[0].rows!.map(row => [row.title, row.value, row.href]), [["#101", "₹1,000.00", "/sales/orders/online/order?id=5551"], ["#102", "₹1,000.00", undefined], ["#103", "₹1,000.00", undefined]]);
  const copy = one.actions![0];
  assert.ok(copy.kind === "copy" && copy.label === "Copy the list" && /Shiprocket’s payout\n#101\t₹1,000\.00\tDelivered 19 Dec/.test(copy.text) && copy.text.endsWith("Total\t₹3,000.00"));
  assert.match((await open("line", { line: "2" }))!.top!, /^2 orders, less ₹47\.20 fees, add up to this line/);
  for (const none of ["3", "77", ""]) assert.equal(await open("line", { line: none }), null, "a line that is not explained has no page");
  assert.equal((await listFor(actor(), "zoho_books", MODULES, stores)).find(row => row.key === "bank-lines")?.count, "3 not matched");
  for (const role of ["manager", "staff"]) { assert.equal(await open("list", {}, role), null, role); assert.equal(await open("line", { line: "1" }, role), null, role); }
  assert.ok(noTokensRead(fake));
  start(["bank-lines"], { accounting_financial_cache: cache });
  assert.deepEqual((await open("list"))!.sections[0].rows!.map(row => row.value), [undefined, undefined, undefined], "no courier and no Razorpay stored: the lines still show");
  for (const table of ["courier_parcels", "gateway_lines"]) fake.broken.add(table);
  assert.equal((await open("list"))!.sections[0].rows!.length, 3, "nor does one that cannot be read hide them");
  start(["bank-lines"]);
  assert.equal((await open("list"))!.sections[0].heading, "Not read yet");
  start([], tables);
  assert.equal(await open("list"), null);
});

test("25 · one row on a supplier, for owners and admins only", async () => {
  const held = (over: object = {}) => ({ total: 9240, paid: 0, returned: 0, corrections: 0, ...over }), books = (over: object = {}) => theirs({ localId: bill, state: "open", total: 8840, due: 8840, paidOn: null, paidAmount: null, ...over });
  assert.equal(billDifference(held(), books(), now), "₹8,840 there, ₹9,240 here");
  assert.equal(billDifference(held(), books({ total: 9240.4 }), now), "₹9,240.40 there, ₹9,240.00 here", "a difference is never written as two equal amounts");
  assert.equal(billDifference(held(), books({ total: 9240, due: 0, state: "paid", paidOn: "2026-12-12" }), now), "paid there 12 Dec, ₹9,240 due here");
  assert.equal(billDifference(held({ paid: 9240 }), books({ total: 9240, due: 0, state: "paid" }), now), null);
  assert.equal(billDifference(held({ corrections: -400 }), books(), now), null, "the correction explains it");
  assert.equal(billDifference(held({ returned: 400 }), books(), now), null);
  for (const state of ["draft", "void", "gone"]) assert.equal(billDifference(held(), books({ state }), now), null, state);
  const purchase = (id: string, over: object = {}) => ({ id, business_group_id: group, company_entity_id: entity, supplier_id: party, status: "confirmed", invoice_number: "B-77", invoice_date: "2026-12-02", total: "9240.00", purchase_line_items: [], ...over });
  const tables = { purchase_entries: [purchase(bill), purchase(bill2, { invoice_number: "B-78" })], purchase_payments: [], purchase_returns: [], purchase_amount_adjustments: [], purchase_invoice_receipts: [{ purchase_id: bill, business_id: business, "document->h->>company_entity_id": entity, header: { vchr: "PUR-1042" } }],
    accounting_financial_cache: [stored("books_bill", "7", books())] };
  const show = (role = "owner") => linesFor(actor(role), "supplier", entity, new URLSearchParams({ party }), MODULES, stores);
  start(["supplier-bills"], tables);
  assert.deepEqual(await show(), [{ agent: "supplier-bills", kind: "row", title: "Zoho Books differs", detail: "PUR-1042 is ₹8,840 there, ₹9,240 here", href: `/r/${bill}?return=${encodeURIComponent("/more/parties/" + party)}` }]);
  for (const role of ["manager", "staff"]) assert.deepEqual(await show(role), [], role);
  start(["supplier-bills"], { ...tables, accounting_financial_cache: [stored("books_bill", "7", books()), stored("books_bill", "8", books({ localId: bill2, total: 9240, due: 0, state: "paid" }))] });
  const [row] = await show();
  assert.ok(row.kind === "row" && row.detail === "PUR-1042 is ₹8,840 there, ₹9,240 here · and 1 more bill" && row.href?.includes("view=bills"));
  const page = (role: string) => viewFor(actor(role), "supplier-bills", "bills", new URLSearchParams({ party }), entity, MODULES, stores);
  assert.deepEqual((await page("admin"))?.sections[0].rows?.map(one => [one.title, one.detail]), [["PUR-1042", "₹8,840 there, ₹9,240 here"], ["Bill B-78", "paid there, ₹9,240 due here"]]);
  assert.equal(await page("manager"), null);
  start(["supplier-bills"], { ...tables, accounting_financial_cache: [stored("books_bill", "7", books({ total: 9240, due: 9240 }))] });
  assert.deepEqual(await show(), []);
});

test("in the books: what Zoho holds for one sale, and nothing without a tie", async () => {
  start(["invoices-disagree"], { accounting_financial_cache: [stored("books_invoice", "1", theirs({ number: "INV-204" }))] });
  const ctx = { actor: actor(), db: salesDatabase(), entity, entities: [entity], now, settings: {}, connected: new Map([["zoho_books", ORG]]) as any, on: new Set(["invoices-disagree"]), needs: async () => [] };
  assert.equal(await booksStep(ctx, { id: "5551", name: "#101" }), null, "Shopify is not connected here, so there is no tie");
  assert.equal(await booksOfSale(ctx, sale), "Invoice INV-204, paid 28 Dec");
  assert.equal(await booksOfSale(ctx, sale2), null);
  assert.equal(await booksOfSale({ ...ctx, on: new Set() }, sale), null);
});
