/**
 * Finds the ordered pieces that came from a chat. The chat put a short code on the line when the shopper pressed "Add to bag",
 * so nothing is guessed: no code, no fee. The query asks for no customer, address, phone, email or note, and changes nothing.
 */
import type { Bought } from "./fees";
import { cut } from "./rules";

/** Hidden from the shopper at checkout (Shopify hides properties that start with _), shown to the shop on its own order. */
export const LINE_CODE = "_threadflo_chat";
export type Query = <T>(text: string, variables: Record<string, unknown>) => Promise<T>;
export const ORDERS = `query ThreadfloAgentOrders($after: String, $filter: String!) {
  orders(first: 10, after: $after, sortKey: UPDATED_AT, query: $filter) { pageInfo { hasNextPage endCursor } nodes {
    id name createdAt processedAt updatedAt cancelledAt test currencyCode displayFinancialStatus returnStatus fulfillments(first: 10) { createdAt status }
    lineItems(first: 25) { nodes { id title quantity currentQuantity unfulfilledQuantity product { id } customAttributes { key value } discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount currencyCode } } } }
  } }
}`;
type Order = {
  id: string; name: string; createdAt: string; processedAt: string | null; updatedAt: string; cancelledAt: string | null; test: boolean; currencyCode: string; displayFinancialStatus: string | null; returnStatus: string;
  fulfillments: { createdAt: string; status: string }[];
  lineItems: { nodes: { id: string; title: string; quantity: number; currentQuantity: number; unfulfilledQuantity: number; product: { id: string } | null; customAttributes: { key: string; value: string | null }[]; discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: string; currencyCode: string } } }[] };
};
const paise = (amount: string) => { const m = /^(\d{1,9})(?:\.(\d{1,4}))?$/.exec(amount); return m ? Number(m[1]) * 100 + Math.round(Number(`0.${m[2] ?? 0}`) * 100) : null; };

/** Rupee orders only for now: the fee and the shop's limit are in rupees. */
export function boughtFrom(o: Order): Bought[] {
  if (o.test || o.currencyCode !== "INR") return [];
  const sent = o.fulfillments.filter((f) => f.status === "SUCCESS").map((f) => f.createdAt).sort().pop() ?? null, reduced = o.lineItems.nodes.some((l) => l.currentQuantity < l.quantity);
  // Money or goods came back and no line says which piece it was for: that may be this one, so it waits, and then brings no fee.
  const unclear = !reduced && (o.displayFinancialStatus === "PARTIALLY_REFUNDED" || o.returnStatus === "RETURNED" || o.returnStatus === "INSPECTION_COMPLETE");
  return o.lineItems.nodes.flatMap((l): Bought[] => {
    const ref = l.customAttributes.find((a) => a.key === LINE_CODE)?.value ?? "", each = paise(l.discountedUnitPriceAfterAllDiscountsSet.shopMoney.amount);
    if (!/^[a-z0-9]{12}$/.test(ref) || each === null || !l.product) return [];
    return [{ ref, line: l.id, order: o.id, name: cut(o.name, 60), product: l.product.id, title: cut(l.title, 200), orderedAt: o.processedAt ?? o.createdAt, sentAt: l.unfulfilledQuantity > 0 ? null : sent, quantity: l.quantity, kept: Math.max(0, Math.min(l.currentQuantity, l.quantity)), each,
      paid: o.displayFinancialStatus === "PAID" || o.displayFinancialStatus === "PARTIALLY_REFUNDED", returning: unclear || o.returnStatus === "RETURN_REQUESTED" || o.returnStatus === "IN_PROGRESS", cancelled: o.cancelledAt !== null }];
  });
}
type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Order[] } };
const OVERLAP = 10 * 60_000;
/**
 * Every order changed since `since`, oldest change first. When time runs out it says where it stopped, and the next reading asks
 * the same question from there, so a day with thousands of changes is finished in turns instead of starting over for ever.
 */
export async function readBought(query: Query, at: { since: string; cursor: string | null }, until: number) {
  const filter = `updated_at:>='${new Date(Date.parse(at.since) - OVERLAP).toISOString()}'`, seen = new Set<string>(), found = new Map<string, Bought>();
  let after = at.cursor, upTo = at.since;
  for (;;) {
    const { orders }: Page = await query<Page>(ORDERS, { after, filter });
    for (const o of orders.nodes) { for (const b of boughtFrom(o)) found.set(b.line, b); if (Date.parse(o.updatedAt) > Date.parse(upTo)) upTo = o.updatedAt; }
    const next: string | null = orders.pageInfo.hasNextPage ? orders.pageInfo.endCursor : null, bought = [...found.values()];
    if (!next) return { bought, upTo, cursor: null };
    if (seen.has(next)) throw Error("Shopify repeated a page of orders");
    if (Date.now() >= until) return { bought, upTo, cursor: next };
    seen.add(next); after = next;
  }
}
