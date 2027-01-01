/**
 * What Zoho Books said, as books-reader.ts stored it. Reading only, from Threadflo's own database: nothing here calls Zoho.
 * Every amount and date is Zoho's word and is shown as such.
 */
import { shortDay } from "@/lib/connection-agents/lines";
import { ZOHO_REGIONS } from "@/lib/integrations/accounting/providers/zoho-books/config";
import type { AgentContext } from "./module";

export type BooksDocument = { id: string; localId: string; tie: "link" | "reference" | "number"; number: string | null; state: string; total: number | null; due: number | null; paidOn: string | null; paidAmount: number | null; readAt: string };
export type BankLine = { id: string; day: string; amount: number; way: "in" | "out" | null; words: string | null; reference: string | null };
export class BooksUnavailable extends Error { constructor() { super("What Zoho Books said could not be read."); } }

type Row = { remote_id: string; retrieved_at: string; normalized: Record<string, unknown> };
const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const stored = (ctx: AgentContext, kind: string) => ctx.db.from("accounting_financial_cache").select("remote_id,retrieved_at,normalized").eq("business_id", ctx.actor.businessId).eq("provider", "zoho_books")
  .eq("organization_id", ctx.connected.get("zoho_books") ?? "").eq("remote_type", kind);

/**
 * The Zoho record of each of these Threadflo records, by Threadflo's own id. Where two Zoho records were tied to one of ours
 * and no single one is the surest, there is no entry: it is not guessed.
 */
export async function documentsOf(ctx: AgentContext, kind: "invoice" | "bill", ids: string[]): Promise<Map<string, BooksDocument>> {
  const found = new Map<string, BooksDocument>();
  if (!ids.length || !ctx.connected.has("zoho_books")) return found;
  const { data, error } = await stored(ctx, "books_" + kind).in("normalized->>localId", ids).limit(1000);
  if (error) throw new BooksUnavailable();
  const all = ((data ?? []) as Row[]).map(row => ({ ...(row.normalized as unknown as BooksDocument), id: row.remote_id, readAt: row.retrieved_at, total: number(row.normalized.total), due: number(row.normalized.due), paidAmount: number(row.normalized.paidAmount) }));
  for (const id of ids) {
    const mine = all.filter(one => one.localId === id), best = (["link", "reference", "number"] as const).map(tie => mine.filter(one => one.tie === tie)).find(some => some.length);
    if (best?.length === 1) found.set(id, best[0]);
  }
  return found;
}
/** A record that stands in the books: not a draft, not cancelled, and with its amounts known. */
const STANDS = new Set(["sent", "open", "overdue", "unpaid", "viewed", "partially_paid", "paid"]);
export const stands = (one: BooksDocument | undefined): one is BooksDocument & { total: number; due: number } => Boolean(one && STANDS.has(one.state) && one.total !== null && one.due !== null);
export const paidThere = (one: BooksDocument) => one.state === "paid" && one.due === 0;
export const same = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);

/** Newest first. `readAt`: when the last reading that reached the end of the list was. */
export async function bankLines(ctx: AgentContext): Promise<{ lines: BankLine[]; readAt: string | null; unfinished: boolean }> {
  const [lines, state] = await Promise.all([stored(ctx, "books_bank_line").limit(1000), stored(ctx, "books_reading").limit(1)]);
  if (lines.error || state.error) throw new BooksUnavailable();
  const rows = (lines.data ?? []) as Row[], reading = ((state.data ?? []) as Row[])[0]?.normalized as { startedAt?: string; finishedAt?: string } | undefined;
  return { readAt: rows[0]?.retrieved_at ?? reading?.finishedAt ?? null, unfinished: Boolean(reading?.startedAt && (!reading.finishedAt || Date.parse(reading.finishedAt) < Date.parse(reading.startedAt))),
    lines: rows.map(row => ({ id: row.remote_id, day: String(row.normalized.on), amount: Number(row.normalized.amount), way: (row.normalized.way ?? null) as BankLine["way"], words: (row.normalized.words ?? null) as string | null, reference: (row.normalized.reference ?? null) as string | null }))
      .sort((a, b) => b.day.localeCompare(a.day) || a.id.localeCompare(b.id)) };
}

/** Zoho Books for the region the shop signed in to. Null when the region is not one Threadflo knows. */
export async function booksAddress(ctx: AgentContext): Promise<string | null> {
  const { data, error } = await ctx.db.from("accounting_connections").select("api_domain").eq("business_id", ctx.actor.businessId).eq("provider", "zoho_books").limit(1);
  const api = error ? null : ((data ?? []) as { api_domain: string | null }[])[0]?.api_domain, region = Object.values(ZOHO_REGIONS).find(one => one.api === api);
  return region ? region.accounts.replace("//accounts.", "//books.") : null;
}

/** "Invoice INV-204, paid 28 Dec", for a sale whose invoice Zoho holds. For "In the books", once a sale is tied to an online order. */
export async function booksOfSale(ctx: AgentContext, sale: string): Promise<string | null> {
  if (!ctx.on.has("invoices-disagree")) return null;
  const one = (await documentsOf(ctx, "invoice", [sale])).get(sale);
  if (!stands(one)) return null;
  const name = one.number ? "Invoice " + one.number : "Invoiced";
  return paidThere(one) ? `${name}, paid${one.paidOn ? " " + shortDay(one.paidOn, ctx.now) : ""}` : `${name}, not paid yet`;
}
