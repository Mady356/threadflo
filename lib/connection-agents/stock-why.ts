/**
 * The likely reason Threadflo and Shopify count one item differently. Pure. Always "Likely", never fact, and nothing when no
 * reason fits. The one line without "Likely" only repeats the two counts.
 */
import type { StockDifference } from "@/lib/threadflo/stock-differences";

export type Evidence = {
  /** Pieces of this item sent on online orders with no sale recorded from the order, newest first. */
  sent: { order: string; pieces: number }[];
  /** Pieces of this item sold in the shops lately, on sales that were not recorded from an online order, less what came back. */
  sold: number;
};
const NAMED = 3;
const names = (orders: string[]) => orders.length === 1 ? `order ${orders[0]}` : orders.length <= NAMED ? `orders ${orders.slice(0, -1).join(", ")} and ${orders.at(-1)}` : `orders ${orders.slice(0, NAMED).join(", ")} and ${orders.length - NAMED} more`;

export function likely(difference: StockDifference, { sent, sold }: Evidence): string | null {
  const { kind, by, threadflo, shopify } = difference;
  if (threadflo === 0 && shopify > 0) return `No piece here. Shopify still sells ${shopify}.`;
  // Shopify took the piece off when it was ordered. Threadflo does when staff record the sale.
  if (kind === "fewer") {
    const pieces = sent.reduce((sum, one) => sum + one.pieces, 0);
    // More sent than are missing: some of those sales were recorded in Sell, so which order explains it cannot be told.
    if (!pieces || pieces > by) return null;
    return `Likely: ${pieces < by ? `${pieces} of the ${by}` : pieces} sent on ${names(sent.map(one => one.order))}, and no sale is recorded.`;
  }
  // Threadflo took the piece off at the counter. Nobody told Shopify.
  const extra = shopify - threadflo;
  return extra > 0 && sold >= extra ? `Likely: ${extra} sold in the shop since Shopify was last right.` : null;
}
