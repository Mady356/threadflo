import type { AgentContext } from "./module";

/**
 * What the books say of one online order, for the last line of "Where it is": "Invoice INV-204, paid 28 Dec", "Not yet".
 * Null: nothing is known, and the line is left out. Always null today: nothing stored here says which sale an online order
 * became, and an order's amount or date is not enough to be certain. Once that is stored, look up the sale's id and answer
 * `booksOfSale(ctx, sale)` from ./books, which already has the words.
 */
export async function booksStep(_ctx: AgentContext, _order: { id: string; name: string }): Promise<string | null> {
  return null;
}
