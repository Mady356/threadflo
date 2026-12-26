/**
 * An approved record, written out as the start of a purchase, a sales order or a production order. The record's own id
 * becomes the new one's id, so the same record can never be made twice. Only what was plainly said is filled in; the rest
 * goes into the note, in the words it was approved with. Nothing here saves an order, moves stock or owes anyone money.
 */
import { emptyOrder, type ProductionOrder } from "@/lib/production/orders";
import { newVoucher, type VoucherDefaults } from "@/lib/threadflo/data";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { totalOf, type Field, type ItemRow } from "./model";

type Record_ = Pick<ItemRow, "id" | "person" | "phone" | "said_at" | "data">;

const UNITS: [RegExp, string][] = [[/^(m|mtrs?|met(er|re)s?)$/i, "m"], [/^(kgs?|kilos?)$/i, "kg"], [/^(g|gms?|grams?)$/i, "g"], [/^(l|ltrs?|lit(er|re)s?)$/i, "l"], [/^(pcs?|pieces?|nos?)$/i, "pcs"]];
/** "60 m", "4 pieces", "20 ivory kurtas". Anything less plain, such as "60-70 m" or "2 dozen", is not read as a number. */
export function readQuantity(text: string | null): { quantity: number; unit: string; name: string } | null {
  const m = /^\s*(\d[\d,]*(?:\.\d{1,3})?)\s*(?:$|(?=[a-z]))(.*)$/i.exec(text ?? ""); if (!m) return null;
  const quantity = Number(m[1].replaceAll(",", "")), [first = "", ...rest] = m[2].trim().split(/\s+/), unit = UNITS.find(([is]) => is.test(first))?.[1];
  if (!(quantity > 0) || /\d/.test(m[2]) || /^(dozens?|doz|sets?|pairs?|thaans?|bales?|x|to|or|se|k)$/i.test(first) || (!unit || unit === "pcs") && !Number.isInteger(quantity)) return null;
  return { quantity, unit: unit ?? "pcs", name: (unit ? rest.join(" ").replace(/^of\s+/i, "") : m[2]).trim() };
}
/** "₹300 a metre", "150 per piece", "₹900". A range, or a price for the lot, is not a rate. */
export function readRate(text: string | null): number | null {
  const m = /^\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:$|(?:\/|per|an?|each)\s*([a-z]*)\s*$)/i.exec(text ?? "");
  return m && !/^(lot|total|all|lump)$/i.test(m[2] ?? "") ? Number(m[1].replaceAll(",", "")) : null;
}
const GENERIC = /^(quantity|qty|pieces?|pcs)$/i, isQuantity = (f: Field) => f.key === "quantity" || GENERIC.test(f.label), isRate = (f: Field) => f.key === "rate" || /^(rate|price)$/i.test(f.label), isDue = (f: Field) => /^(due|expected|needed by|deliver(y|ed) by)$/i.test(f.label);
const isoDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : "");

/** The parts every kind shares. `note` holds each thing said that has no box of its own in the form. */
function read(item: Record_, design: string | null) {
  const fields = item.data.fields ?? [], amounts = fields.filter(isQuantity), rates = fields.filter(isRate), used = new Set<Field>();
  const lines = amounts.map((f) => { const q = readQuantity(f.value); if (q) used.add(f); return { name: (GENERIC.test(f.label) ? q?.name || design : f.label) || "", quantity: q?.quantity ?? null, unit: q?.unit ?? "pcs" }; });
  // One rate belongs to one line. With several of either, a person matches them.
  const rate = lines.length === 1 && rates.length === 1 ? readRate(rates[0].value) : null; if (rate !== null) used.add(rates[0]);
  const due = fields.find(isDue), date = isoDate(due?.value ?? null); if (due && date) used.add(due);
  const said = new Date(item.said_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
  return { lines, rate, date, note: (leave: (f: Field) => boolean = () => false) => [`From WhatsApp, ${said}.`, ...fields.filter((f) => f.value && !used.has(f) && !leave(f)).map((f) => `${f.label}: ${f.value}.`), ...(rates.length && !rates.some((r) => r.value) ? ["No price was agreed."] : [])].join(" ") };
}
const lineId = (id: string, n: number) => `${id.slice(0, 24)}${(BigInt(`0x${id.slice(24)}`) ^ BigInt(n + 1)).toString(16).padStart(12, "0")}`;

export function purchaseFrom(item: Record_, where: VoucherDefaults, supplier: { id: string; name: string } | null): VoucherDocument {
  const r = read(item, null), doc = newVoucher(where, "pe"), total = totalOf(item.data);
  Object.assign(doc, { id: item.id, history: [{ title: "Approved in WhatsApp", detail: item.data.title }] });
  Object.assign(doc.h, { purchase_manual_entry: true, supplier_name: supplier?.name ?? item.person, supplier_phone: item.phone ?? "", party: supplier?.id ?? "", purchase_supplier_state: supplier ? "matched" : "new", remarks: r.note() });
  // The total stays in the note. The bill decides it, with tax, when it comes.
  if (total && !String(doc.h.remarks).includes(total)) doc.h.remarks += ` Total: ${total}.`;
  doc.lines = r.lines.map((l, n) => ({ id: lineId(item.id, n), pid: "", code: "", name: l.name, qty: l.quantity ?? "", unit: l.unit, rate: r.rate ?? "", ...(l.quantity === null || r.rate === null ? { ocrUnresolved: true } : {}) }));
  return doc;
}
export function salesOrderFrom(item: Record_, entity: string, design: string | null, customer: { id: string; name: string; phone: string } | null): SalesOrder {
  const r = read(item, design), instructions = r.note();
  return { id: item.id, entity, reference: "", revision: 0, status: "open", customer: customer ?? { id: "", name: item.person, phone: item.phone ?? "" }, neededBy: r.date,
    // A quantity nobody said stays 0: the form will not save it until a person fills it in.
    lines: (r.lines.length ? r.lines : [{ name: design ?? "", quantity: null, unit: "pcs" }]).map((l, n) => ({ id: lineId(item.id, n), kind: "custom", name: l.name || item.data.title.slice(0, 500), code: "", colour: "", size: "", quantity: l.quantity ?? 0, unit: l.unit, estimatedRate: r.rate ?? 0, fulfilment: "Later", instructions: n ? "" : instructions, instructionVersion: 1, invoiced: 0, cancelled: 0 })) };
}
/** A production order is a plan: it has no karigar and no rate, so both go in the note for when the work is handed over. */
export function productionOrderFrom(item: Record_, entity: string, design: string | null): ProductionOrder {
  const r = read(item, design), work = item.data.fields?.find((f) => /^work$/i.test(f.label)), karigar = item.data.fields?.some((f) => f.label === "Karigar"), blank = emptyOrder(entity), rate = r.rate !== null ? ` Rate: ${item.data.fields!.find(isRate)!.value}.` : "";
  const note = `${r.note((f) => f === work)}${karigar ? "" : ` Karigar: ${item.person}.`}${rate}`;
  return { ...blank, id: item.id, reference: `PRD/${item.id.replaceAll("-", "").slice(0, 16).toUpperCase()}`, workType: work?.value?.slice(0, 120) ?? "", due: r.date,
    items: (r.lines.length ? r.lines : [{ name: design ?? "", quantity: null, unit: "pcs" }]).map((l, n) => ({ id: lineId(item.id, n), description: l.name, quantity: l.quantity ?? 0, unit: l.unit, instructions: { text: n ? "" : note, version: 1, attachmentIds: [] } })) };
}
