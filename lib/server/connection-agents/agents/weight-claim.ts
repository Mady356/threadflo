/**
 * 18 · Weight claim file. The shop chooses the weight file it downloaded from Delhivery One, sees the parcels charged
 * above the weight it entered when booking, and saves a file for its claim. Threadflo never sends the claim, and keeps
 * nothing from the file. Threadflo holds no packed weight for an item, so none is used.
 */
import { count, daysBetween, money, type Row, type View, type ViewAction } from "@/lib/connection-agents/lines";
import { WAYBILL, cutShort, dayCell, lastFour, moneyCell, readCourierFile, waybillCell, weightCell, type ColumnRule, type Unit } from "../courier-file";
import type { AgentContext, AgentModule } from "../module";
import { ParcelsUnavailable } from "../parcels";
import { chunks } from "../waybills";
import { columnsMissing, fileProblem } from "./payout-file";

/** Delhivery's own rules, not guesses of ours. https://help.delhivery.com/docs/weight-reconciliation and /billing-b2c (both updated 14 Dec 2026, read 1 Jan 2027). */
export const CLAIM_DAYS = 30, MOST_CLAIMS = 3000;
/** The same page names these on screen: AWB, Updated on, Declared wt., Charged wt., Cost and wt. diff. It does not list the headings of the file. */
const NOT = ["difference", "source", "volumetric", "dead", "basis", "type", "slab", "proof"];
const RULES = {
  waybill: WAYBILL,
  charged: { label: "charged weight", names: ["chargedweight", "chargeableweight", "billedweight"], has: [["charged", "weight"], ["billed", "weight"]], not: NOT },
  entered: { label: "declared weight", names: ["declaredweight", "manifestedweight", "enteredweight", "bookedweight", "declareddeadweight", "manifesteddeadweight"], has: [["declared", "weight"], ["manifested", "weight"], ["entered", "weight"]], not: NOT },
  extra: { label: "extra cost", names: ["costdifference", "extracost", "extracharge", "costandweightdifference", "differenceamount", "extraamount"], has: [["cost", "difference"], ["charge", "difference"], ["extra", "cost"]] },
  delivered: { label: "delivery date", names: ["deliverydate", "delivereddate", "deliveredon", "deliveredat", "dateofdelivery"], has: [["delivered"], ["delivery", "date"]], not: ["expected", "promised", "estimated", "status", "first", "attempt"] },
  length: { label: "length", names: ["length", "declaredlength", "l"] }, breadth: { label: "breadth", names: ["breadth", "width", "declaredbreadth", "declaredwidth", "b"] }, height: { label: "height", names: ["height", "declaredheight", "h"] },
} satisfies Record<string, ColumnRule>;
type Claim = { waybill: string; charged: number; entered: number; extra: number | null; delivered: string | null; box: [string, string, string] };

const choose = (label: string): ViewAction => ({ kind: "file", label, accept: ".csv,text/csv" });
const again = choose("Read another file");
const page = (rest: Omit<View, "title">): View => ({ title: "Weight claim file", context: "Delhivery", ...rest });
const problem = (status: string, top: string): View => page({ status, top, sections: [], actions: [again] });
const kilos = (grams: number) => `${Math.round(grams) / 1000} kg`;

/**
 * Grams, when the heading or the cell names the unit. With neither, whole numbers from 20 up are taken as grams, the
 * unit Delhivery One shows for these weights; anything smaller or with a decimal could be kilograms, so nothing is guessed.
 */
function toGrams(cells: string[], unit: Unit): (number | null)[] | null {
  const read = cells.map(weightCell);
  if (unit !== "kg" && unit !== "g" && read.some(one => one && !one.unit && one.value > 0 && (one.value < 20 || !Number.isInteger(one.value)))) return null;
  return read.map(one => one && Math.round(one.value * ((one.unit ?? unit) === "kg" ? 1000 : 1)));
}

/** The file for Delhivery One. Its own blank file could not be seen: its columns are described there only in words. */
export function claimFile(claims: Claim[]) {
  const lines = claims.map(one => [one.waybill, "Charged above the weight entered when booking", one.entered, one.charged, ...one.box].join(","));
  return ["AWB Number,Weight mismatch,Declared weight (g),Charged weight (g),Length (cm),Breadth (cm),Height (cm)", ...lines].join("\r\n") + "\r\n";
}

async function read(ctx: AgentContext, text: string): Promise<View> {
  const file = readCourierFile(text, RULES);
  if ("problem" in file) return problem(...fileProblem(file.problem));
  const needed = (["charged", "entered"] as const).filter(key => !file.at[key]), lacking = needed.filter(key => !file.twice.includes(key)), both = file.twice.filter(key => key === "waybill" || needed.some(one => one === key));
  if (needed.length || both.length) return problem("A column is missing", columnsMissing(lacking.map(key => RULES[key].label), both.map(key => RULES[key].label)));
  const cell = (row: string[], key: keyof typeof RULES) => { const at = file.at[key]; return at ? (row[at.column] ?? "").trim() : ""; };
  const rows = file.rows.filter(row => cell(row, "waybill")), charged = toGrams(rows.map(row => cell(row, "charged")), file.at.charged!.unit), entered = toGrams(rows.map(row => cell(row, "entered")), file.at.entered!.unit);
  if (!charged || !entered) return problem("The weights have no unit", "Threadflo cannot tell whether the weights in this file are in kg or in grams. Write the unit in the heading, such as “Charged weight (g)”, and choose the file again.");

  const claims = new Map<string, Claim>();
  let unread = 0, short = 0;
  // A box size is passed on only as the shop's own file gives it, in cm. What Delhivery measured is never put in its place.
  const side = (row: string[], key: "length" | "breadth" | "height") => { const value = cell(row, key).replace(/\s*cms?$/i, ""); return file.at[key]?.unit !== "other" && /^\d{1,3}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0 ? value : ""; };
  rows.forEach((row, i) => {
    const raw = cell(row, "waybill"), waybill = waybillCell(raw);
    if (cutShort(raw)) { short += 1; return; }
    if (!waybill) { if (/\d{6}/.test(raw)) unread += 1; return; }
    const was = charged[i], said = entered[i];
    if (!was || !said) { unread += 1; return; }
    if (was > said) claims.set(waybill, { waybill, charged: was, entered: said, extra: moneyCell(cell(row, "extra")), delivered: dayCell(cell(row, "delivered")), box: [side(row, "length"), side(row, "breadth"), side(row, "height")] });
  });

  // The delivery day is Delhivery's: from the file, or from the parcels Threadflo already follows.
  const state = new Map<string, string>(), account = ctx.connected.get("delhivery");
  if (account) for (const part of chunks([...claims.keys()], 200)) {
    const { data, error } = await ctx.db.from("courier_parcels").select("waybill,state,delivered_at").eq("business_id", ctx.actor.businessId).eq("provider", "delhivery").eq("provider_account_id", account).in("waybill", part);
    if (error) throw new ParcelsUnavailable();
    for (const one of (data ?? []) as { waybill: string; state: string; delivered_at: string | null }[]) { state.set(one.waybill, one.state); claims.get(one.waybill)!.delivered ??= one.delivered_at; }
  }
  const all = [...claims.values()], old = all.filter(one => one.delivered && daysBetween(one.delivered, ctx.now) > CLAIM_DAYS), early = all.filter(one => !one.delivered && !["delivered", "unknown"].includes(state.get(one.waybill) ?? "unknown"));
  const open = all.filter(one => !old.includes(one) && !early.includes(one)).sort((a, b) => (b.extra ?? 0) - (a.extra ?? 0) || (b.charged - b.entered) - (a.charged - a.entered)), ready = open.slice(0, MOST_CLAIMS);
  const undated = ready.filter(one => !one.delivered).length, unboxed = ready.some(one => one.box.some(value => !value));
  const row = (one: Claim): Row => ({ title: "Waybill ending " + lastFour(one.waybill), detail: `Charged ${kilos(one.charged)} · entered ${kilos(one.entered)}${one.delivered ? "" : " · delivery day not known"}`, ...(one.extra !== null && Math.round(one.extra) > 0 && { value: money(one.extra) }) });
  const left = [old.length ? `${count(old.length, "parcel")} ${old.length === 1 ? "was" : "were"} delivered more than ${CLAIM_DAYS} days ago. That is too old to claim, so ${old.length === 1 ? "it is" : "they are"} left out.` : "",
    early.length ? `${count(early.length, "parcel")} ${early.length === 1 ? "is" : "are"} not delivered yet, and ${early.length === 1 ? "is" : "are"} left out.` : "", unread ? `${count(unread, "line")} could not be read, and ${unread === 1 ? "is" : "are"} left out.` : "",
    short ? `${count(short, "waybill number")} ${short === 1 ? "was" : "were"} cut short by a spreadsheet program. Download the file again and choose it without opening it first.` : "",
    open.length > ready.length ? `Delhivery One takes ${MOST_CLAIMS.toLocaleString("en-IN")} at once. ${open.length - ready.length} more are left out.` : ""].filter(Boolean);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(ctx.now);
  return page({
    context: `Delhivery · last ${CLAIM_DAYS} days`, top: ["Parcels charged above the weight you entered when you booked them.", ...left].join(" "),
    sections: [{ heading: ready.length ? `${ready.length} to claim` : "Nothing to claim", rows: [...ready.slice(0, 100).map(row), ...(ready.length > 100 ? [{ title: `${ready.length - 100} more`, detail: "In the file, not shown here" }] : [])] }],
    bottom: ready.length ? [unboxed ? "The box size is empty where your file did not give it. Fill in the length, breadth and height before you upload." : "", undated ? `Check the delivery day of ${undated === 1 ? "the one" : `the ${undated}`} marked “not known”.` : "",
      "Upload the file in Delhivery One, under Billing. If its own blank file has other headings, copy these columns into it.", `Delhivery takes claims up to ${CLAIM_DAYS} days after delivery. Threadflo never sends the claim.`].filter(Boolean).join(" ") : "Threadflo never sends a claim.",
    actions: ready.length ? [{ kind: "download", label: "Download the claim file", name: `delhivery-weight-claims-${day}.csv`, text: claimFile(ready) }, again] : [again],
  });
}

export const agent: AgentModule = {
  views: {
    list: async () => page({ top: "In Delhivery One, open Finance, then Weight Reconciliation, and press Download CSV. Then choose that file here. Threadflo lists the parcels charged above the weight you entered, and keeps nothing from the file.", sections: [],
      bottom: "Threadflo never sends the claim. You upload it in Delhivery One.", actions: [choose("Choose the weight file")] }),
  },
  file: async (ctx, view, file) => (view === "list" ? read(ctx, file.text) : null),
};
