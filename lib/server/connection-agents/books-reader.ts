/**
 * Reads Zoho Books for one business and stores what agents 23 to 25 need. `readBooks` is the one function to call: from
 * the Zoho screen's "Test connection", and from the timer (readers/timer.ts). It reads nothing unless one of the three is released,
 * switched on and connected, and then only the part that agent needs. Safe to repeat, and safe to stop half way: what was
 * read is kept, and the next reading goes on from there.
 *
 * Kept: amounts, dates, states, Zoho's own ids and document numbers. Never kept: any name, e-mail address, phone number or
 * account number. Each record is built here from named fields; nothing Zoho sent is passed along whole.
 */
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import type { AccountingConnection } from "@/lib/integrations/accounting/types";
import { BooksReadStop, booksReads, type BooksPage, type BooksReads, type BooksRow } from "@/lib/integrations/accounting/providers/zoho-books/books-reads";
import { agentInfo, agentsOf, settingsOf } from "@/lib/connection-agents/registry";
import { releasedAgents } from "@/lib/connection-agents/release";
import { salesDatabase } from "@/lib/server/sales-database";
import { businessToday } from "@/lib/threadflo/business-calendar";
import type { Db } from "./module";
import { inTurn, releasedFor } from "./readers/turns";

/** Zoho allows 100 calls a minute and, on its free plan, 1,000 a day. First guesses of ours. */
export const BOOKS_CALLS_A_RUN = 20, BOOKS_CALLS_A_DAY = 200;
/** The timer leaves 3 hours between two readings of a shop: 8 readings of 20 calls are 160 a day, and 40 are left for a person who presses Test connection. */
export const TIMER_SECONDS_BETWEEN = 3 * 3_600;
const SECONDS_A_RUN = 25, SECONDS_BETWEEN = 60, FIRST_READ_DAYS = 180, OVERLAP_DAYS = 7, DAY = 86_400_000;
const PAGES = { bank: 3, paymentsReceived: 2, invoices: 5, paymentsMade: 1, bills: 4 };

type Kind = "invoice" | "bill";
export type BooksDocumentNews = { id: string; localId: string; tie: "link" | "reference" | "number"; number: string | null; state: string; total: number | null; due: number | null; paidOn: string | null; paidAmount: number | null };
export type BankLineNews = { id: string; day: string; amount: number; way: "in" | "out" | null; words: string | null; reference: string | null };
type Place = { since?: string; page?: number; until?: string };
type Progress = { invoices?: Place; bills?: Place; paymentsMade?: string };
export type BooksReading = { started: boolean; finished: boolean; calls: number; invoices: number; bills: number; bankLines: number };

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const idOf = (value: unknown) => (/^\d{1,40}$/.test(text(value)) ? text(value) : null);
const dayOf = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(value)) && Number.isFinite(Date.parse(text(value))) ? text(value) : null);
const amountOf = (value: unknown) => (text(value) !== "" && Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) / 100 : null);
const stateOf = (value: unknown) => (/^[a-z_]{1,40}$/.test(text(value).toLowerCase()) ? text(value).toLowerCase() : null);
/** A document number: it must hold a digit and nothing a sentence, a name with spaces or an e-mail address needs. */
const numberOf = (value: unknown) => (/^(?=.*\d)[A-Za-z0-9/_.#-]{1,40}$/.test(text(value)) ? text(value) : null);
const inRupees = (row: BooksRow) => !text(row.currency_code) || text(row.currency_code) === "INR";

/**
 * The words of a bank line that are safe to keep. A bank's description often holds the payer's name, UPI address and
 * account number, and no rule can tell a name from another word. So only words on this list are kept, and no digit at all.
 */
const WORDS = new Set(("neft imps upi rtgs ach nach ecs inb cms mmt tpt pos atm cash deposit withdrawal withdrawn transfer payment payout payouts settlement settlements remittance cod cheque chq clearing interest charge charges fee fees gst tax tds " +
  "refund reversal emi loan salary rent insurance electricity credit debit bank razorpay shiprocket bigfoot delhivery bluedart dtdc ekart xpressbees shadowfax amazon flipkart myntra meesho shopify paytm phonepe cashfree payu stripe google facebook meta software retail solutions logistics private pvt limited ltd").split(" "));
export const safeBankWords = (raw: unknown) => text(raw).split(/[^A-Za-z]+/).filter(word => WORDS.has(word.toLowerCase())).join(" ").slice(0, 120).trim() || null;

/** Zoho's page does not say what "debit" and "credit" mean on a bank line, so only a stated kind of line or a minus settles the way. Null: not known. */
const IN = new Set(["deposit", "sales_without_invoices", "expense_refund", "interest_income", "other_income", "owner_contribution"]), OUT = new Set(["expense", "owner_drawings", "card_payment"]);
const wayOf = (row: BooksRow) => { const kind = text(row.transaction_type).toLowerCase(); return Number(row.amount) < 0 || OUT.has(kind) ? "out" as const : IN.has(kind) ? "in" as const : null; };

const letters = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** `known`: bank references couriers and Razorpay already gave. Found in the line, that reference is kept; the line's own numbers are not. */
export function bankLine(row: BooksRow, known: Map<string, string>): BankLineNews | null {
  const id = idOf(row.transaction_id), day = dayOf(row.date), amount = amountOf(row.amount);
  if (!id || !day || !amount || !inRupees(row)) return null;
  const said = [row.description, row.reference_number].map(text), found = [...known].filter(([key]) => said.some(part => letters(part).includes(key)));
  return { id, day, amount: Math.abs(amount), way: wayOf(row), words: safeBankWords(row.description), reference: found.length === 1 ? found[0][1] : null };
}

const fail = (what: string): never => { throw Error("Books: " + what + " could not be read."); };
const rowsOf = <T>(answer: { data: unknown; error: unknown }, what: string): T[] => (answer.error ? fail(what) : ((answer.data ?? []) as T[]));
const LOCAL = { invoice: { link: "sales_invoice", table: "sale_entries", date: "sale_date", columns: "id,invoice_number,sale_date", mark: "SALE" }, bill: { link: "purchase_entry", table: "purchase_entries", date: "invoice_date", columns: "id,invoice_number,invoice_date,supplier_id", mark: "PUR" } } as const;
type Tie = { localId: string; tie: BooksDocumentNews["tie"] };
type Shop = { db: Db; business: string; group: string; connection: AccountingConnection };
type Link = { local_entity_id: string; remote_entity_id: string };

/**
 * Which of Threadflo's own records each Zoho record is. Three ways, the surest first: a link the shop reviewed or a posting
 * made; the reference Threadflo writes on what it posts; or the same number on the same date, when only one record here has
 * them. A bill's number is the supplier's own, so it counts only when that supplier is linked too. Nothing else is tied,
 * and a Zoho record with no tie is dropped.
 */
async function tie(shop: Shop, kind: Kind, rows: BooksRow[]): Promise<Map<string, Tie>> {
  const found = new Map<string, Tie>(), local = LOCAL[kind], { db } = shop;
  const records = rows.map(row => ({ id: idOf(row[kind + "_id"]), number: text(row[kind + "_number"]), day: dayOf(row.date), vendor: text(row.vendor_id),
    reference: new RegExp(`^SATVASEEKR-${local.mark}-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$`, "i").exec(text(row.reference_number))?.[1].toLowerCase() ?? null })).filter((one): one is typeof one & { id: string } => Boolean(one.id));
  const links = async (type: string, column: "remote_entity_id" | "local_entity_id", values: string[]) => values.length
    ? rowsOf<Link>(await db.from("accounting_entity_links").select("local_entity_id,remote_entity_id").eq("business_id", shop.business).eq("connection_id", shop.connection.id).eq("local_entity_type", type).eq("sync_status", "synced").in(column, values), "links") : [];
  for (const link of await links(local.link, "remote_entity_id", records.map(one => one.id))) found.set(link.remote_entity_id, { localId: link.local_entity_id, tie: "link" });
  const rest = records.filter(one => !found.has(one.id)), references = [...new Set(rest.flatMap(one => one.reference ?? []))], numbers = [...new Set(rest.filter(one => one.number && one.day).map(one => one.number))];
  const own = (column: string, values: string[]) => db.from(local.table).select(local.columns).eq("business_group_id", shop.group).eq("status", "confirmed").in(column, values).limit(1000);
  type Own = { id: string; invoice_number: string; sale_date?: string; invoice_date?: string; supplier_id?: string | null };
  const [byReference, byNumber] = await Promise.all([references.length ? own("id", references) : { data: [], error: null }, numbers.length ? own("invoice_number", numbers) : { data: [], error: null }]);
  const referenced = new Set(rowsOf<Own>(byReference, "records").map(one => one.id)), numbered = rowsOf<Own>(byNumber, "records");
  // A full page may be missing the second record with the same number, so then none is taken on its number.
  const suppliers = kind === "bill" ? new Map((await links("supplier", "local_entity_id", [...new Set(numbered.flatMap(one => one.supplier_id ?? []))])).map(link => [link.local_entity_id, link.remote_entity_id])) : null;
  const guesses = new Map<string, Tie>();
  for (const one of rest) {
    if (one.reference) { if (referenced.has(one.reference)) guesses.set(one.id, { localId: one.reference, tie: "reference" }); continue; }
    const same = numbered.length < 1000 && one.day ? numbered.filter(row => row.invoice_number === one.number && String(row[local.date as "sale_date"]).slice(0, 10) === one.day && (!suppliers || (one.vendor !== "" && suppliers.get(row.supplier_id ?? "") === one.vendor))) : [];
    if (same.length === 1) guesses.set(one.id, { localId: same[0].id, tie: "number" });
  }
  // A record here that is linked to another Zoho record is that one, whatever the numbers say. Nor can two be one.
  const taken = new Set((await links(local.link, "local_entity_id", [...new Set([...guesses.values()].map(one => one.localId))])).map(link => link.local_entity_id));
  const times = new Map<string, number>();
  for (const one of guesses.values()) times.set(one.localId, (times.get(one.localId) ?? 0) + 1);
  for (const [id, one] of guesses) if (!taken.has(one.localId) && times.get(one.localId) === 1) found.set(id, one);
  return found;
}

/** One Zoho invoice or bill as it is stored. Null: not in rupees, or Zoho's answer is not what its pages say. */
export function booksDocument(kind: Kind, row: BooksRow, to: Tie, paid?: { on: string; amount: number | null }): BooksDocumentNews | null {
  const id = idOf(row[kind + "_id"]), total = amountOf(row.total), due = amountOf(row.balance), state = stateOf(row.status);
  if (!id || total === null || due === null || !state || !inRupees(row)) return null;
  const payments = kind === "bill" && Array.isArray(row.payments) ? (row.payments as BooksRow[]).flatMap(one => dayOf(one.date) ?? []).sort() : [];
  const paidOn = kind === "invoice" ? dayOf(row.last_payment_date) ?? paid?.on ?? null : payments.at(-1) ?? null;
  return { id, ...to, number: numberOf(row[kind + "_number"]), state, total, due, paidOn, paidAmount: paid && paid.on === paidOn ? paid.amount : null };
}

/** The last payment for each invoice number. The same payment listed twice counts once; one payment for several invoices gives the day and no amount. */
export function lastPayments(rows: BooksRow[], fromDay: string) {
  const seen = new Set<string>(), last = new Map<string, { on: string; amount: number | null }>();
  for (const row of rows) {
    const id = idOf(row.payment_id), on = dayOf(row.date), amount = amountOf(row.amount);
    if (!id || seen.has(id) || !on || on < fromDay) continue;
    seen.add(id);
    const numbers = text(row.invoice_numbers ?? row.invoice_number).split(",").map(one => one.trim()).filter(Boolean);
    for (const number of numbers) {
      const held = last.get(number), mine = numbers.length === 1 && inRupees(row) ? amount : null;
      if (!held || on > held.on) last.set(number, { on, amount: mine });
      // Two payments on one day: together they are what was paid that day, when both are known.
      else if (on === held.on) held.amount = held.amount === null || mine === null ? null : Math.round((held.amount + mine) * 100) / 100;
    }
  }
  return last;
}

/** The three, as far as they are released and switched on for this business. Nothing is asked of the database while none is released. */
async function wanted(db: Db, business: string) {
  const released = releasedAgents(business), mine = agentsOf("zoho_books").filter(info => released.has(info.key));
  if (!mine.length) return null;
  const { data, error } = await db.rpc("connection_agent_switches_of", { p_business: business });
  if (error || !data || typeof data !== "object") return null;
  const stored = data as Record<string, { on?: boolean; settings?: Record<string, unknown> }>, on = new Set(mine.filter(info => stored[info.key]?.on === true).map(info => info.key));
  return on.size ? { on, bankDays: settingsOf(agentInfo("bank-lines")!, stored["bank-lines"]?.settings).lookBackDays } : null;
}

async function knownReferences(db: Db, business: string) {
  const [gateway, parcels] = await Promise.all([
    db.from("gateway_lines").select("bank_reference").eq("business_id", business).order("happened_at", { ascending: false }).limit(1000),
    db.from("courier_parcels").select("payout_reference").eq("business_id", business).eq("payout_state", "paid").order("payout_at", { ascending: false }).limit(1000),
  ]);
  const known = new Map<string, string>();
  for (const raw of [...rowsOf<{ bank_reference: string | null }>(gateway, "references").map(row => row.bank_reference), ...rowsOf<{ payout_reference: string | null }>(parcels, "references").map(row => row.payout_reference)])
    // A short reference could be part of any other number.
    if (raw && letters(raw).length >= 6) known.set(letters(raw), raw.slice(0, 80));
  return known;
}

export type ReadBooksOptions = { now?: Date; calls?: number; fetch?: typeof fetch; token?: (connection: AccountingConnection) => Promise<string>; clock?: () => number; /** Seconds since the last reading began, or this one does not start. */ gap?: number };
/** Null: none of the three is on for this business, it is not connected, or another reading has just started. It never throws for what Zoho answers. */
export async function readBooks(business: string, options: ReadBooksOptions = {}): Promise<BooksReading | null> {
  if (!agentsOf("zoho_books").some(info => releasedAgents(business).has(info.key))) return null;
  const db = salesDatabase(), want = await wanted(db, business);
  if (!want) return null;
  const connection = await getAccountingConnection(business, "zoho_books");
  if (!connection || connection.status !== "connected" || !connection.provider_organization_id || !connection.api_domain) return null;
  const { data: group, error } = await db.from("business_groups").select("id,is_demo").eq("auth_business_id", business).maybeSingle();
  if (error || !group || (group as { is_demo?: boolean }).is_demo) return null;
  const now = options.now ?? new Date(), at = now.toISOString(), clock = options.clock ?? Date.now, scope = { p_business: business, p_connection: connection.id, p_org: connection.provider_organization_id };
  const begun = await db.rpc("begin_books_reading", { ...scope, p_at: at, p_day: businessToday(undefined, now), p_gap: options.gap ?? SECONDS_BETWEEN });
  if (begun.error) fail("the last reading");
  if (!begun.data) return null;
  const held = begun.data as { calls?: number; progress?: Progress }, progress: Progress = { ...held.progress };
  const calls = Math.max(Math.min(options.calls ?? BOOKS_CALLS_A_RUN, BOOKS_CALLS_A_RUN, BOOKS_CALLS_A_DAY - (held.calls ?? 0)), 0);
  const zoho = booksReads({ connection, calls, until: clock() + SECONDS_A_RUN * 1000, fetch: options.fetch, token: options.token, clock });
  const shop: Shop = { db, business, group: String((group as { id: string }).id), connection }, done: BooksReading = { started: true, finished: false, calls: 0, invoices: 0, bills: 0, bankLines: 0 };
  try {
    let whole = true;
    // One list Zoho will not give does not stop the others. Too many calls, no time left or a lost sign-in stops them all.
    const part = async (key: string, read: () => Promise<boolean>) => {
      if (!want.on.has(key)) return;
      try { whole = (await read()) && whole; }
      catch (stop) { if (!(stop instanceof BooksReadStop) || (stop.why !== "refused" && stop.why !== "gone")) throw stop; whole = false; }
    };
    await part("bank-lines", async () => { done.bankLines = await readBankLines(shop, zoho, scope, at, dayBefore(now, want.bankDays)); return true; });
    await part("invoices-disagree", () => readInvoices(shop, zoho, scope, now, progress, done));
    await part("supplier-bills", () => readBills(shop, zoho, scope, now, progress, done));
    done.finished = whole;
  } catch (stop) {
    if (!(stop instanceof BooksReadStop)) throw stop;
  } finally {
    done.calls = zoho.used();
    const ended = await db.rpc("finish_books_reading", { p_business: business, p_started: at, p_calls: done.calls, p_progress: progress, p_finished: done.finished ? at : null });
    if (ended.error) done.finished = false;
  }
  return done;
}

/** The timer's work for Zoho Books. One read in the last 3 hours is passed over, so those that had no time go first next time. */
export const readBooksDue = async (until: number, options: ReadBooksOptions = {}) => inTurn(releasedFor("zoho_books"), until, async business => Boolean(await readBooks(business, { gap: TIMER_SECONDS_BETWEEN, ...options })));

const dayBefore = (now: Date, days: number) => businessToday(undefined, new Date(now.getTime() - days * DAY));
type Scope = { p_business: string; p_connection: string; p_org: string };

/** Newest first, up to three pages. The stored list is replaced whole, and only after every page is in. */
async function readBankLines(shop: Shop, zoho: BooksReads, scope: Scope, at: string, fromDay: string) {
  const known = await knownReferences(shop.db, shop.business), lines = new Map<string, BankLineNews>();
  for (let page = 1; page <= PAGES.bank; page++) {
    const { rows, more } = await zoho.unexplainedBankLines(fromDay, page);
    for (const row of rows) {
      const line = text(row.status) && text(row.status).toLowerCase() !== "uncategorized" ? null : bankLine(row, known);
      if (line && line.day >= fromDay) lines.set(line.id, line);
    }
    if (!more) break;
  }
  const { data, error } = await shop.db.rpc("replace_books_bank_lines", { ...scope, p_at: at, p_rows: [...lines.values()] });
  if (error) fail("bank lines");
  return Number(data ?? 0);
}

const record = async (shop: Shop, scope: Scope, kind: Kind, at: string, rows: BooksDocumentNews[]) => {
  if (!rows.length) return 0;
  const { data, error } = await shop.db.rpc("record_books_documents", { ...scope, p_kind: kind, p_at: at, p_rows: rows });
  if (error) fail("invoices and bills");
  return Number(data ?? 0);
};
type Stored = { remote_id: string; normalized: { localId: string; tie: Tie["tie"]; number: string | null; paidOn: string | null; due: number | null } };
const storedBy = async (shop: Shop, kind: Kind, column: "normalized->>number" | "remote_id", values: string[]) => values.length
  ? rowsOf<Stored>(await shop.db.from("accounting_financial_cache").select("remote_id,normalized").eq("business_id", shop.business).eq("provider", "zoho_books").eq("organization_id", shop.connection.provider_organization_id!).eq("remote_type", "books_" + kind).in(column, values), "what was read before") : [];

/** Goes through one list of changed records, a page at a time, keeping its place. True: the whole list was read. */
async function changed(place: Place | undefined, now: Date, pages: number, ask: (since: string, page: number) => Promise<BooksPage>, keep: (rows: BooksRow[]) => Promise<void>, save: (place: Place) => void) {
  const going = place?.page && place.since && place.until ? { since: place.since, page: place.page, until: place.until } : null;
  // A week over again each time: a sale recorded here after its Zoho invoice was read is still found.
  const since = going?.since ?? new Date((place?.until ? Date.parse(place.until) : now.getTime() - (FIRST_READ_DAYS - OVERLAP_DAYS) * DAY) - OVERLAP_DAYS * DAY).toISOString(), until = going?.until ?? now.toISOString();
  for (let page = going?.page ?? 1, asked = 0; asked < pages; page++, asked++) {
    const { rows, more } = await ask(since, page);
    await keep(rows);
    save(more ? { since, page: page + 1, until } : { until });
    if (!more) return true;
  }
  return false;
}

/** Records asked for one at a time: a payment names them, or they are linked and were never read. True: none is left waiting. */
async function singles(shop: Shop, zoho: BooksReads, scope: Scope, kind: Kind, at: string, asked: Map<string, Tie>, paid?: Map<string, { on: string; amount: number | null }>) {
  let stored = 0;
  const { data, error } = await shop.db.rpc("books_documents_to_read", { p_business: shop.business, p_connection: shop.connection.id, p_kind: kind, p_limit: BOOKS_CALLS_A_RUN });
  if (error) fail("links");
  for (const row of (data ?? []) as { remote_id: string; local_id: string }[]) if (!asked.has(row.remote_id)) asked.set(row.remote_id, { localId: row.local_id, tie: "link" });
  for (const [id, to] of asked) {
    if (zoho.left() <= 0) return { stored, whole: false };
    try {
      const row = await (kind === "invoice" ? zoho.invoice(id) : zoho.bill(id)), news = idOf(row[kind + "_id"]) === id ? booksDocument(kind, row, to, paid?.get(text(row[kind + "_number"]))) : null;
      // An answer that cannot be used is kept as such, so it is not asked for again each time.
      stored += await record(shop, scope, kind, at, [news ?? { id, ...to, number: null, state: "unusable", total: null, due: null, paidOn: null, paidAmount: null }]);
    } catch (stop) {
      if (!(stop instanceof BooksReadStop) || stop.why !== "gone") throw stop;
      stored += await record(shop, scope, kind, at, [{ id, ...to, number: null, state: "gone", total: null, due: null, paidOn: null, paidAmount: null }]);
    }
  }
  return { stored, whole: true };
}

async function readInvoices(shop: Shop, zoho: BooksReads, scope: Scope, now: Date, progress: Progress, done: BooksReading) {
  const at = now.toISOString(), last = progress.invoices?.page ? undefined : progress.invoices?.until, fromDay = dayBefore(last ? new Date(last) : now, last ? OVERLAP_DAYS : FIRST_READ_DAYS), payments: BooksRow[] = [];
  for (let page = 1; page <= PAGES.paymentsReceived; page++) {
    const { rows, more } = await zoho.paymentsReceived(fromDay, page);
    // Only these four fields are held, even in memory. A payment also carries the payer's name.
    payments.push(...rows.map(({ payment_id, date, amount, invoice_number, invoice_numbers, currency_code }) => ({ payment_id, date, amount, invoice_number, invoice_numbers, currency_code })));
    if (!more) break;
  }
  const paid = lastPayments(payments, fromDay), read = new Set<string>();
  const whole = await changed(progress.invoices, now, PAGES.invoices, zoho.invoices, async rows => {
    const ties = await tie(shop, "invoice", rows);
    const news = rows.flatMap(row => { const to = ties.get(text(row.invoice_id)); return to ? booksDocument("invoice", row, to, paid.get(text(row.invoice_number))) ?? [] : []; });
    for (const one of news) read.add(one.id);
    done.invoices += await record(shop, scope, "invoice", at, news);
  }, place => { progress.invoices = place; });
  // Zoho's pages do not say that a payment counts as a change to its invoice, so an invoice a newer payment names is asked for.
  const named = [...paid.keys()].filter(number => numberOf(number)).slice(0, 200), again = new Map<string, Tie>();
  for (const row of await storedBy(shop, "invoice", "normalized->>number", named))
    if (!read.has(row.remote_id) && (row.normalized.paidOn ?? "") < (paid.get(row.normalized.number ?? "")?.on ?? "")) again.set(row.remote_id, { localId: row.normalized.localId, tie: row.normalized.tie });
  const rest = await singles(shop, zoho, scope, "invoice", at, again, paid);
  done.invoices += rest.stored;
  return whole && rest.whole;
}

async function readBills(shop: Shop, zoho: BooksReads, scope: Scope, now: Date, progress: Progress, done: BooksReading) {
  const at = now.toISOString(), since = new Date((progress.paymentsMade ? Date.parse(progress.paymentsMade) : now.getTime()) - OVERLAP_DAYS * DAY).toISOString(), again = new Map<string, Tie>(), fresh = new Set<string>();
  const numbers = new Map<string, string>();
  for (let page = 1; page <= PAGES.paymentsMade; page++) {
    const { rows, more } = await zoho.paymentsMade(since, page);
    for (const row of rows) for (const number of text(row.bill_numbers).split(",").map(one => one.trim())) { const on = dayOf(row.date); if (numberOf(number) && on && on > (numbers.get(number) ?? "")) numbers.set(number, on); }
    if (!more) break;
  }
  const whole = await changed(progress.bills, now, PAGES.bills, zoho.bills, async rows => {
    const ties = await tie(shop, "bill", rows), news = rows.flatMap(row => { const to = ties.get(text(row.bill_id)); return to ? booksDocument("bill", row, to) ?? [] : []; });
    const before = new Map((await storedBy(shop, "bill", "remote_id", news.map(one => one.id))).map(row => [row.remote_id, row.normalized]));
    // The list does not say when a bill was paid; the bill itself does. It is asked for only when something was paid since.
    for (const one of news) {
      const old = before.get(one.id);
      if (old && Number(old.due) === one.due) one.paidOn = old.paidOn;
      if (one.due! < one.total! && !one.paidOn) again.set(one.id, { localId: one.localId, tie: one.tie });
      fresh.add(one.id);
    }
    done.bills += await record(shop, scope, "bill", at, news);
  }, place => { progress.bills = place; });
  // A bill's number is only a hint of which one to ask for. What is stored is what Zoho answers for that bill's own id.
  for (const row of await storedBy(shop, "bill", "normalized->>number", [...numbers.keys()].slice(0, 200)))
    if (!fresh.has(row.remote_id) && (row.normalized.paidOn ?? "") < (numbers.get(row.normalized.number ?? "") ?? "")) again.set(row.remote_id, { localId: row.normalized.localId, tie: row.normalized.tie });
  const rest = await singles(shop, zoho, scope, "bill", at, again);
  done.bills += rest.stored;
  if (rest.whole) progress.paymentsMade = at;
  return whole && rest.whole;
}
