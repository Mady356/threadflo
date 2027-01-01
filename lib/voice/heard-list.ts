import type { HeardItem } from "./understand";

/**
 * The heard list (docs/voice-entry.md). In Sales and Production a line must point to real stock, so speech never adds
 * anything by itself: each thing heard is shown with the stock that matches it, and a person taps the right one.
 */
export type Candidate<T = unknown> = { id: string; name: string; detail: string; value: T };
export type HeardRow = { key: string; description: string; quantity: number | null; unit: string | null; unclear: boolean };
export const heardRows = (items: HeardItem[]): HeardRow[] => items.map((item, index) => ({ key: `heard-${index}`, description: item.description, quantity: item.quantity, unit: item.unit, unclear: item.unclear }));

/** Words worth searching for, longest first. Counts, units and filler are left out so "two red kurta pieces" finds kurtas. */
const FILLER = new Set(["pcs", "pc", "piece", "pieces", "nos", "no", "meter", "meters", "metre", "metres", "mtr", "kg", "set", "sets", "pair", "pairs", "the", "a", "an", "of", "and", "for", "with", "wala", "wali", "wale", "ka", "ki", "ke", "ek", "do"]);
export const searchWords = (description: string) => [...new Set(description.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((word) => word.length > 1 && !FILLER.has(word) && !/^\d+$/.test(word)))].sort((a, b) => b.length - a.length);

/**
 * What to search for, widest last: everything said, then the two longest words, then the longest word alone. The caller
 * stops at the first search that finds something, so a precise description gives a short list and a loose one still finds stock.
 */
export function searchPlan(description: string): string[] {
  const words = searchWords(description), full = description.replace(/\s+/g, " ").trim();
  return [...new Set([full, words.slice(0, 2).join(" "), words[0] || ""].filter(Boolean))];
}
export async function findCandidates<T>(description: string, search: (query: string) => Promise<Candidate<T>[]>, limit = 6): Promise<{ query: string; found: Candidate<T>[] }> {
  for (const query of searchPlan(description)) { const found = await search(query); if (found.length) return { query, found: found.slice(0, limit) }; }
  return { query: description, found: [] };
}
/** How many to add when the row is tapped: what was said, or one when no count was heard. Never more than is there. */
export const quantityFor = (row: Pick<HeardRow, "quantity">, available: number) => Math.max(1, Math.min(row.quantity && row.quantity > 0 ? row.quantity : 1, available > 0 ? available : 1));
