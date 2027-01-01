import type { AgentContext } from "./module";

/**
 * What the books say of one online order, for the last line of "Where it is": "Invoice INV-204, paid 28 Dec", "Not yet".
 * Null: nothing is known, and the line is left out. Nothing reads the books yet, so this always answers null.
 */
export async function booksStep(_ctx: AgentContext, _order: { id: string; name: string }): Promise<string | null> {
  return null;
}
