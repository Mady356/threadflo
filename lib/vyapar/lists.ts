import { gstinState } from "@/lib/tax/gst";
import { gstStates } from "@/lib/tax/states";
import { customerMobile } from "@/lib/threadflo/customer-details";
import { maxCsvRows, masterLists, type MasterKind } from "@/lib/threadflo/master-csv";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import type { OldItem, OldPerson, OldShop } from "./shop";
/**
 * The merchant's choices, and the lists they make for Threadflo's own import (lib/server/master-csv.ts), which checks
 * every row again and saves it. Only items and people are made. Old sales, purchases, stock and balances never are:
 * stock and balances go in a sheet to check by hand (HQ decision BRG-007, 19 Nov 2026).
 */
export type Price = "with" | "add" | "blank";
export type Choices = { items: boolean; customers: boolean; suppliers: boolean; /** Threadflo keeps prices with GST. One answer for each way Vyapar marked them. */ price: Record<string, Price>; /** People with no sale or purchase yet. */ others: "customer" | "supplier" | "leave" };
export type Lists = Record<MasterKind, string[][]>;
/** Something in Vyapar that Threadflo would refuse. The row still comes in, without it. */
export type LeftOut = { what: "price" | "hsn" | "phone" | "gstin"; name: string; value: string };

const GENERIC = /^(general|default|none|others?)$/i, cut = (s: string, n: number) => (s.length > n ? s.slice(0, n).trim() : s);
const paise = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const stateOf = (name: string) => { const key = (s: string) => s.toLowerCase().replaceAll("&", "and").replace(/[^a-z]/g, ""), want = key(name); return want ? Object.keys(gstStates).find((code) => key(gstStates[code]) === want) ?? "" : ""; };
/** Vyapar's short unit names, in the spelling Threadflo uses. An unknown one stays as it is. */
const unitOf = (u: string) => (/^(nos?\.?|numbers?|units?)$/i.test(u) ? "pcs" : quantityUnit(u));

/** The ways this shop's prices are marked, the most used first, each with an item to ask about. */
export function priceKinds(shop: OldShop) {
  const kinds = new Map<string, OldItem[]>(); for (const i of shop.items) if (i.price !== null) { const same = kinds.get(i.taxed); if (same) same.push(i); else kinds.set(i.taxed, [i]); }
  return [...kinds].sort((a, b) => b[1].length - a[1].length).map(([kind, items]) => ({ kind, count: items.length, example: items.find((i) => i.rate) ?? items[0], noRate: items.filter((i) => priceOf(i, "add") === null).length }));
}
export function priceOf(item: OldItem, price: Price): number | null {
  if (item.price === null || price === "blank") return null;
  if (price === "with") return paise(item.price);
  return item.rate === null || item.rate < 0 || item.rate > 40 ? null : paise(item.price * (1 + item.rate / 100));
}
export const roleOf = (p: OldPerson, others: Choices["others"]) => ({ customer: p.buys || (!p.sells && others === "customer"), supplier: p.sells || (!p.buys && others === "supplier") });
export const unknownPeople = (shop: OldShop) => shop.people.filter((p) => !p.buys && !p.sells);

export function makeLists(shop: OldShop, choose: Choices): { lists: Lists; without: LeftOut[] } {
  const without: LeftOut[] = [], lists: Lists = { supplier: [], customer: [], items: [] };
  const row = (kind: MasterKind, cells: Record<string, string>) => lists[kind].push(masterLists[kind].headers.map((h) => cells[h] ?? ""));
  if (choose.items) for (const i of shop.items) {
    const how = choose.price[i.taxed] ?? "blank", price = priceOf(i, how), hsn = /^\d{4}(\d{2}){0,2}$/.test(i.hsn) ? i.hsn : "";
    if (i.price !== null && price === null && how === "add") without.push({ what: "price", name: i.name, value: String(i.price) });
    if (i.hsn && !hsn) without.push({ what: "hsn", name: i.name, value: i.hsn });
    row("items", { Name: i.name, Code: i.code, Category: GENERIC.test(i.category) ? "" : cut(i.category, 80), HSN: hsn, Unit: cut(unitOf(i.unit), 20), Price: price === null ? "" : String(price) });
  }
  for (const p of shop.people) {
    const role = roleOf(p, choose.others), asCustomer = choose.customers && role.customer, asSupplier = choose.suppliers && role.supplier; if (!asCustomer && !asSupplier) continue;
    const mobile = customerMobile(p.phone), landline = p.phone.replace(/^\+/, ""), office = !mobile && /^[\d ()-]{7,40}$/.test(landline) && landline.replace(/\D/g, "").length >= 7 ? landline : "", gstin = gstinState(p.gstin) ? p.gstin : "", state = gstin ? "" : stateOf(p.state);
    if (p.gstin && !gstin) without.push({ what: "gstin", name: p.name, value: p.gstin });
    // What does not fit its own box is kept in the note, so nothing is lost.
    const note = (phone: string) => cut(["From Vyapar.", p.phone && !phone ? `Phone there: ${p.phone}.` : "", p.gstin && !gstin ? `GSTIN there: ${p.gstin}.` : ""].filter(Boolean).join(" "), 500);
    const shared = { Name: p.name, City: cut(p.address, 500), GSTIN: gstin, State: state };
    if (asCustomer) { if (p.phone && !mobile) without.push({ what: "phone", name: p.name, value: p.phone }); row("customer", { ...shared, Phone: mobile ?? "", Notes: note(mobile ?? "") }); }
    if (asSupplier) { const phone = mobile ?? office; if (p.phone && !phone && !asCustomer) without.push({ what: "phone", name: p.name, value: p.phone }); row("supplier", { ...shared, Phone: phone, Notes: note(phone) }); }
  }
  return { lists, without };
}

/** Small enough that one slow phone call to the server never holds up the rest. */
export const PART = Math.min(200, maxCsvRows);
/** Our own server reads this, so no cell is dressed up for Excel. */
const csv = (rows: readonly (readonly string[])[]) => rows.map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\r\n") + "\r\n";
export type Part = { kind: MasterKind; file: string; csv: string; rows: number };
/** Suppliers and customers first, so an item can be bought from someone who is already there. */
export const partsOf = (lists: Lists): Part[] => (["supplier", "customer", "items"] as const).flatMap((kind) => Array.from({ length: Math.ceil(lists[kind].length / PART) }, (_, n) => { const rows = lists[kind].slice(n * PART, (n + 1) * PART); return { kind, file: `Vyapar ${masterLists[kind].label.toLowerCase()} ${n + 1}.csv`, csv: csv([masterLists[kind].headers, ...rows]), rows: rows.length }; }));

/** Stock and balances as Vyapar had them, to check against the shelves and the books. It is saved on this device only. */
export function sheetToCheck(shop: OldShop): (string | number)[][] {
  const stock = shop.items.filter((i) => i.stock !== null && i.stock !== 0), owed = shop.people.filter((p) => p.balance !== null && Math.abs(p.balance) >= 0.005);
  return [["Check these before you rely on them. Nothing here has been added to Threadflo."], [], ["Stock in Vyapar"], ["Item", "Code", "Unit", "Quantity in Vyapar", "Counted in the shop"], ...stock.map((i) => [i.name, i.code, unitOf(i.unit) || "pcs", i.stock!, ""]), [], ["Balances in Vyapar"], ["Name", "Phone", "They owe you", "You owe them", "Agreed"], ...owed.map((p) => [p.name, p.phone, p.balance! > 0 ? paise(p.balance!) : "", p.balance! < 0 ? paise(-p.balance!) : "", ""])];
}
