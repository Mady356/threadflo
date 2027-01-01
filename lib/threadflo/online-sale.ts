/**
 * The sale of an online order, ready for staff to confirm on the Sell screen that is already there. Pure.
 * It is an ordinary draft: staff choose each exact piece, say how it was paid and press the same button as for any sale.
 * It never holds a customer. The order's number stays on it, so that confirming it also says which order it was for.
 */
import type { CatalogueItem } from "@/lib/server/sales-catalogue";
import type { SalesVisit } from "./sales-visit";
import { pieceFits } from "./shop-choice";
import type { VoucherDocument, VoucherLine } from "./voucher-config";

/** One matched item of a sent order. `here`: free pieces in this shop, null when none was ever recorded. `options`: the choice sold online. */
export type SaleItem = { id: string; name: string; quantity: number; total: number; item: string; options: Record<string, string>; here: number | null; unsure: number };
/** What the screen "Record sale" of one online order shows. */
export type OnlineSale = {
  order: { id: string; gid: string; name: string; payment: string; sentAt: string | null; total: number; currency: string; moreLines: boolean };
  items: SaleItem[];
  /** Not matched to an item, so they cannot be put into the sale. */
  unmatched: { id: string; name: string; quantity: number; total: number; matchable: boolean }[];
  /** The sale already recorded for it. */
  recorded: { visit: string; at: string } | null;
  /** A sale of this order this person began and has not confirmed. */
  draft: string | null;
  canMatch: boolean;
};

const paisa = (value: number) => Math.round(value * 100) / 100;
/** What the items come to on the bill, at what the customer paid for each. */
export const itemsTotal = (sale: OnlineSale) => paisa(sale.items.reduce((sum, item) => sum + paisa(item.total / item.quantity) * item.quantity, 0));

/** The size and colour to ask for: the one free choice here that is what the shop sold. With none or several, staff choose. */
export function choiceOf(item: SaleItem, found: CatalogueItem): { requestedColour?: string; requestedSize?: string } {
  const fits = [...new Map((found.variants ?? []).filter(one => pieceFits({ pieceSize: one.size, pieceColour: one.colour }, undefined, item.options) === "yes").map(one => [JSON.stringify([one.colour, one.size]), one])).values()];
  return { requestedColour: (fits.length === 1 && fits[0].colour) || undefined, requestedSize: (fits.length === 1 && fits[0].size) || undefined };
}

/**
 * The draft. `line` makes an ordinary line of the Sell screen from an item. `price`: this person may set a price, so the
 * one paid online is kept whatever the label on the piece says. For anyone else a price that differs from the shop's own
 * stays on the line and Sell asks for a manager, as it does today.
 */
export function saleOfOrder(sale: OnlineSale, input: { document: VoucherDocument; items: CatalogueItem[]; line: (item: CatalogueItem) => VoucherLine; operator: string; now: Date; price: boolean }): SalesVisit {
  if (sale.recorded) throw Error(`A sale is already recorded for order ${sale.order.name}.`);
  const lines = sale.items.map(item => {
    const found = input.items.find(one => one.product.id === item.item);
    if (!found) throw Error(`${item.name} could not be opened. Nothing was saved. Try again.`);
    const line: VoucherLine = { ...input.line(found), ...choiceOf(item, found), qty: item.quantity, handover: "Take now", handoverExplicit: false }, paid = paisa(item.total / item.quantity);
    // Nothing is converted: an order in another currency keeps the shop's own price.
    if (sale.order.currency === "INR" && (input.price || line.priceKnown === false || paisa(Number(line.rate)) !== paid))
      Object.assign(line, { rate: paid, priceKnown: true, priceOverridden: true, priceOrigin: `Paid online · order ${sale.order.name}` });
    return line;
  });
  if (!lines.length) throw Error("None of this order’s items is matched to an item yet.");
  const at = input.now.toISOString(), document = { ...input.document, h: { ...input.document.h, tax_inclusive: true, // GST goes by the state a piece was delivered to, and Threadflo never reads the buyer's address. So "collected here" is not
    // filled in as it is for a counter sale: Sell asks, and the sale cannot be recorded until staff have said.
    supply_mode: "", draft_state: "parked", draft_name: `Online order ${sale.order.name}`,
    online_order_id: sale.order.gid, online_order_name: sale.order.name, online_order_items: [...new Set(sale.items.map(item => item.item))].join(",") }, lines };
  return { id: document.id, revision: 0, status: "active", createdAt: at, updatedAt: at, operator: input.operator, document, context: { buyingFor: "", age: "", occasion: "", budget: "" }, reactions: {}, requests: [],
    filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0, payments: [], noPurchaseReason: "" };
}

/** Where to go once the draft is saved. A cart already open is kept: Sell itself asks before it puts that one aside. */
export const openSale = (visit: string, name: string, open: string | null) => "/sales?" + new URLSearchParams(open && open !== visit ? { visit: open, resumeDraft: visit, resumeName: `online order ${name}` } : { visit });
