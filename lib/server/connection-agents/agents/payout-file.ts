/**
 * 18 · Payout file. The shop chooses the payout file it downloaded from Delhivery One, and sees which delivered
 * cash-on-delivery parcels are not in it. Waybill numbers, dates, references and amounts are kept on the parcels they
 * belong to; nothing else in the file is looked at. It marks no order paid.
 */
import { apart, bankMoney, count, money, shortDay, type Row, type View, type ViewAction } from "@/lib/connection-agents/lines";
import { WAYBILL, cutShort, dayCell, lastFour, moneyCell, readCourierFile, waybillCell, MOST_ROWS, type ColumnRule } from "../courier-file";
import type { AgentContext, AgentModule } from "../module";
import { ParcelsUnavailable, orderHref, ordersOfParcels, recordParcels, type ParcelNews, type ParcelOrder } from "../parcels";
import { chunks, shopifyWaybills } from "../waybills";

/**
 * https://help.delhivery.com/docs/cod-remittance (read 1 Jan 2027) names these on screen: Remittance Number, Remittance
 * Processed Date, Bank Transaction ID, Status, and for each AWB its COD amount. "Remittance Amount" there is the whole
 * payout, not one parcel's, so it is never taken for a parcel's amount. The file's own headings are not published.
 */
const RULES = {
  waybill: WAYBILL,
  amount: { label: "amount paid for each parcel (COD amount)", names: ["codamount", "codremittance", "codremittanceamount", "amountremittance", "amountpaid", "paidamount", "cod", "amount"], has: [["cod", "amount"], ["paid", "amount"]], not: ["total", "awaiting", "pending", "deduction"] },
  day: { label: "date it was paid (remittance processed date)", names: ["remittanceprocesseddate", "processeddate", "remittancedate", "paiddate", "paymentdate", "payoutdate", "settlementdate", "paidon", "remittanceon"], has: [["processed", "date"], ["remittance", "date"], ["payment", "date"], ["paid", "date"]] },
  reference: { label: "bank reference", names: ["banktransactionid", "bankreference", "bankreferencenumber", "utr", "utrnumber", "utrno", "transactionid", "remittancenumber", "remittanceid", "remittanceno"], has: [["utr"], ["bank", "transaction"], ["bank", "reference"]] },
  status: { label: "status", names: ["remittancestatus", "payoutstatus", "paymentstatus", "status"] },
} satisfies Record<string, ColumnRule>;
type Paid = { amount: number; at: string; reference: string | null };
const reference = (cell: string) => (/^[A-Za-z0-9][A-Za-z0-9/_-]{3,59}$/.test(cell) && /\d/.test(cell) ? cell : null);

type Stored = { waybill: string; order_ref: string | null; state: string; cash_on_delivery: boolean | null; collect: number | string | null; delivered_at: string | null; payout_state: string | null; payout_at: string | null; payout_amount: number | string | null };
const COLUMNS = "waybill,order_ref,state,cash_on_delivery,collect,delivered_at,payout_state,payout_at,payout_amount";
const parcels = (ctx: AgentContext, account: string) => ctx.db.from("courier_parcels").select(COLUMNS).eq("business_id", ctx.actor.businessId).eq("provider", "delhivery").eq("provider_account_id", account);

/** Delivered with cash to collect, says Delhivery, and in no payout file read so far. Only those delivered by `until`: a later one cannot be in an older payout. */
async function notPaid(ctx: AgentContext, account: string, until: string, inFile: Set<string> = new Set()) {
  const { data, error } = await parcels(ctx, account).eq("state", "delivered").order("delivered_at", { ascending: false }).limit(1000);
  if (error) throw new ParcelsUnavailable();
  return ((data ?? []) as Stored[]).filter(one => one.cash_on_delivery === true && one.payout_state !== "paid" && !inFile.has(one.waybill) && (!one.delivered_at || one.delivered_at <= until));
}
const title = (one: { waybill: string; order_ref: string | null }, orders: Map<string, ParcelOrder>) => orders.get(one.order_ref ?? "")?.name ?? (one.order_ref || "Not on an order here");
const href = (one: { order_ref: string | null }, orders: Map<string, ParcelOrder>) => { const order = orders.get(one.order_ref ?? ""); return order && { href: orderHref(order.id) }; };
const ending = (waybill: string) => "waybill ending " + lastFour(waybill);
const missingRows = (ctx: AgentContext, list: Stored[], orders: Map<string, ParcelOrder>): Row[] => list.map(one => {
  const order = orders.get(one.order_ref ?? ""), due = one.collect !== null ? Number(one.collect) : order?.total;
  return { title: title(one, orders), detail: [one.delivered_at ? `Delivered ${shortDay(one.delivered_at, ctx.now)}` : "Delivered", ending(one.waybill)].join(" · "), ...(due !== undefined && { value: money(due) }), ...href(one, orders) };
});
const SHOWN = 100;
const capped = (rows: Row[]) => rows.length > SHOWN ? [...rows.slice(0, SHOWN), { title: `${rows.length - SHOWN} more`, detail: "Not shown here" }] : rows;
const END_OF_DAY = 11.5 * 3_600_000 + 29 * 60_000 + 59_000;

const choose = (label: string): ViewAction => ({ kind: "file", label, accept: ".csv,text/csv" });
const again = [choose("Read another file")];
const page = (rest: Omit<View, "title" | "context"> & { context?: string }): View => ({ title: "Payout file", context: "Delhivery", ...rest });
const problem = (status: string, top: string): View => page({ status, top, sections: [], bottom: "Nothing was kept from this file.", actions: again });
/** Shared with the weight file: why a file could not be read at all. */
export const fileProblem = (kind: "excel" | "unreadable" | "no_waybill" | "too_long"): [string, string] => ({
  excel: ["This is an Excel file", "Threadflo reads CSV files here. In Delhivery One, choose CSV. If it gives only Excel, open the file, save it as CSV and choose that."] as [string, string],
  unreadable: ["This file could not be read", "Choose the CSV file you downloaded from Delhivery One."] as [string, string],
  no_waybill: ["A column is missing", `Threadflo could not find this column: ${WAYBILL.label}.`] as [string, string],
  too_long: ["This file is too long", `Threadflo reads up to ${MOST_ROWS.toLocaleString("en-IN")} parcels at once. Download a shorter period.`] as [string, string],
})[kind];
export const columnsMissing = (labels: string[], twice: string[]) => [labels.length ? `Threadflo could not find ${labels.length === 1 ? "this column" : "these columns"}: ${labels.join("; ")}.` : "",
  twice.length ? `More than one column could be ${twice.join("; ")}. Keep only the right one.` : ""].filter(Boolean).join(" ");

/** Each parcel the file says was paid. A line said to be still waiting, or that cannot be read, is counted and not used. */
function paidRows(file: Exclude<ReturnType<typeof readCourierFile<keyof typeof RULES>>, { problem: string }>, above: Partial<Record<"day" | "reference", string>>) {
  const paid = new Map<string, Paid>(), seen = new Set<string>(), out = { paid, waiting: 0, unread: 0, short: 0 };
  for (const row of file.rows) {
    const cell = (key: keyof typeof RULES) => { const at = file.at[key]; return at ? (row[at.column] ?? "").trim() : ""; };
    const raw = cell("waybill");
    if (!raw) continue; // a total, or an empty line
    if (cutShort(raw)) { out.short += 1; continue; }
    const waybill = waybillCell(raw), amount = moneyCell(cell("amount")), status = cell("status").toLowerCase();
    if (!waybill) { if (/\d{6}/.test(raw)) out.unread += 1; continue; }
    if (/pending|schedul|future|hold|fail|unpaid|not (?:paid|processed|completed)|in ?process|process?ing/.test(status)) { out.waiting += 1; continue; }
    const at = dayCell(cell("day")) ?? above.day ?? null, ref = reference(cell("reference")) ?? above.reference ?? null;
    if (amount === null || amount < 0 || !at) { out.unread += 1; continue; }
    // The same line twice is one payment. Two different ones for a parcel are two parts of it.
    const line = [waybill, amount, at, ref].join("|");
    if (seen.has(line)) continue;
    seen.add(line);
    const before = paid.get(waybill);
    paid.set(waybill, before ? { amount: Math.round((before.amount + amount) * 100) / 100, at: at > before.at ? at : before.at, reference: at > before.at ? ref ?? before.reference : before.reference ?? ref } : { amount, at, reference: ref });
  }
  return out;
}

async function read(ctx: AgentContext, text: string): Promise<View> {
  const account = ctx.connected.get("delhivery");
  if (!account) return problem("Delhivery is not connected", "Connect Delhivery first.");
  const file = readCourierFile(text, RULES);
  if ("problem" in file) return problem(...fileProblem(file.problem));
  // A receipt may say the day and the reference once, above the list: "Remittance processed date, 28 Dec 2026".
  const above: { day?: string; reference?: string } = {};
  for (const [name = "", value = ""] of file.above) {
    const flat = name.toLowerCase().replace(/[^a-z]/g, "");
    if (/date$/.test(flat) && /processed|remittance|paid|payment|payout/.test(flat)) above.day ??= dayCell(value) ?? undefined;
    if (/^(?:bank(?:transactionid|reference)|utr)/.test(flat)) above.reference ??= reference(value) ?? undefined;
  }
  const needed = (["amount", "day"] as const).filter(key => !file.at[key] && !(key === "day" && above.day)), both = file.twice.filter(key => key === "waybill" || needed.some(one => one === key));
  const lacking = needed.filter(key => !file.twice.includes(key));
  if (lacking.length || both.length) return problem("A column is missing", columnsMissing(lacking.map(key => RULES[key].label), both.map(key => RULES[key].label)));
  const { paid, waiting, unread, short } = paidRows(file, above);
  const notes = [waiting ? `${count(waiting, "parcel")} in the file ${waiting === 1 ? "is" : "are"} not paid yet, and ${waiting === 1 ? "is" : "are"} left out.` : "", unread ? `${count(unread, "line")} could not be read, and ${unread === 1 ? "is" : "are"} left out.` : "",
    short ? `${count(short, "waybill number")} ${short === 1 ? "was" : "were"} cut short by a spreadsheet program. Download the file again and choose it without opening it first.` : ""].filter(Boolean);
  if (!paid.size) return problem("No paid parcel in this file", notes.join(" ") || "Choose the payout file you downloaded from Delhivery One.");

  const known = new Map<string, Stored>();
  for (const part of chunks([...paid.keys()], 200)) {
    const { data, error } = await parcels(ctx, account).in("waybill", part);
    if (error) throw new ParcelsUnavailable();
    for (const one of (data ?? []) as Stored[]) known.set(one.waybill, one);
  }
  const sent = known.size < paid.size ? await shopifyWaybills(ctx.db, ctx.actor.businessId, ctx.connected.get("shopify"), ctx.now) : new Map<string, string>();
  const mine = [...paid].flatMap(([waybill, one]) => { const have = known.get(waybill), ref = have?.order_ref ?? sent.get(waybill) ?? null; return have || ref ? [{ waybill, order_ref: ref, ...one, collect: have?.collect ?? null }] : []; });
  const orders = await ordersOfParcels(ctx, mine);
  const news: ParcelNews[] = mine.map(one => ({ ref: one.waybill, waybill: one.waybill, ...(one.order_ref && { orderRef: one.order_ref }), payoutState: "paid", payoutAt: one.at, ...(one.reference && { payoutReference: one.reference }), payoutAmount: one.amount }));
  for (const part of chunks(news, 500)) await recordParcels(ctx.db, { business: ctx.actor.businessId, provider: "delhivery", account, source: "file", parcels: part, at: ctx.now });

  const days = [...new Set([...paid.values()].map(one => one.at))].sort(), from = shortDay(days[0], ctx.now), to = shortDay(days.at(-1)!, ctx.now);
  const missing = await notPaid(ctx, account, new Date(Date.parse(days.at(-1)!) + END_OF_DAY).toISOString(), new Set(paid.keys())), late = await ordersOfParcels(ctx, missing);
  const matched = mine.filter(one => orders.has(one.order_ref ?? "")), strangers = paid.size - matched.length;
  // What should have come is what Delhivery said it would collect. Without that, nothing is compared.
  const other = mine.filter(one => one.collect !== null && Math.abs(Number(one.collect) - one.amount) >= 0.01), references = [...new Set([...paid.values()].flatMap(one => one.reference ?? []))];
  return page({
    context: `Delhivery · paid ${from === to ? from : `${from} to ${to}`}`,
    top: [`Read from the file you downloaded from Delhivery One. ${count(paid.size, "parcel")}, ${bankMoney([...paid.values()].reduce((sum, one) => sum + one.amount, 0))}.`, references.length === 1 ? `Reference ending ${lastFour(references[0])}.` : "", ...notes].filter(Boolean).join(" "),
    sections: [{ heading: missing.length ? `${missing.length} delivered, not in this payout` : "Nothing delivered is missing from this payout", rows: capped(missingRows(ctx, missing, late)) },
      ...(other.length ? [{ heading: `${other.length} paid a different amount`, rows: capped(other.map(one => { const [due, came] = apart(Number(one.collect), one.amount); return { title: title(one, orders), detail: `${due} to collect, says Delhivery · ${ending(one.waybill)}`, value: came, ...href(one, orders) }; })) }] : [])],
    bottom: [matched.length ? `${count(matched.length, "parcel")} ${matched.length === 1 ? "matches its order" : "match their orders"}.` : "", strangers ? `${count(strangers, "parcel")} ${strangers === 1 ? "is" : "are"} not on any order Threadflo knows.` : "", "Threadflo never marks an order paid."].filter(Boolean).join(" "),
    actions: again,
  });
}

/** The last payout the shop read in, and what it had paid by then. Null: no file was ever read. */
async function last(ctx: AgentContext) {
  const account = ctx.connected.get("delhivery");
  if (!account) return null;
  const { data, error } = await parcels(ctx, account).eq("payout_state", "paid").order("payout_at", { ascending: false }).limit(1000);
  if (error) throw new ParcelsUnavailable();
  const rows = ((data ?? []) as Stored[]).filter(one => one.payout_at).sort((a, b) => (a.payout_at! < b.payout_at! ? 1 : -1)), at = rows[0]?.payout_at;
  return at ? { at, rows: rows.filter(one => one.payout_at === at), missing: await notPaid(ctx, account, new Date(Date.parse(at) + END_OF_DAY).toISOString()) } : null;
}

export const agent: AgentModule = {
  async count(ctx) {
    const found = await last(ctx);
    return found?.missing.length ? `${found.missing.length} not paid out` : null;
  },
  views: {
    async list(ctx): Promise<View> {
      const found = await last(ctx);
      if (!found) return page({ top: "Download the payout file from Delhivery One, then choose it here. Threadflo matches each parcel to its order. It keeps waybill numbers, dates, references and amounts, and nothing else.", sections: [],
        bottom: "Threadflo never marks an order paid.", actions: [choose("Choose the payout file")] });
      const orders = await ordersOfParcels(ctx, found.missing);
      return page({ context: `Delhivery · last payout read ${shortDay(found.at, ctx.now)}`, top: `${count(found.rows.length, "parcel")} on your orders, ${bankMoney(found.rows.reduce((sum, one) => sum + Number(one.payout_amount ?? 0), 0))}.`,
        sections: [{ heading: found.missing.length ? `${found.missing.length} delivered, in no payout file you read` : "Nothing delivered is missing", rows: capped(missingRows(ctx, found.missing, orders)) }], bottom: "Threadflo never marks an order paid.", actions: again });
    },
  },
  file: async (ctx, view, file) => (view === "list" ? read(ctx, file.text) : null),
};
