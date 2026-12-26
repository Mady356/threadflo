import { UnknownBackup } from "./backup";
import type { Cell, Table } from "./sqlite";
/**
 * What a Vyapar backup says about a shop: its items, its people, and how much history stays behind. Vyapar does not
 * publish this layout. The names below come from backups other tools read (docs/integrations/vyapar-import.md), so a
 * backup without the tables we expect is refused instead of guessed at.
 */
export type OldItem = { id: number; name: string; code: string; category: string; unit: string; hsn: string; /** The sale price as typed in Vyapar. Null when it was never set. */ price: number | null; /** Vyapar's own mark for a price with or without tax. What each number means is not published, so the merchant is asked. */ taxed: string; /** GST percent on the item, when Vyapar has one. */ rate: number | null; stock: number | null };
export type OldPerson = { id: number; name: string; phone: string; gstin: string; state: string; address: string; /** Above zero they owe the shop; below zero the shop owes them. */ balance: number | null; buys: boolean; sells: boolean };
export type OldShop = { name: string; items: OldItem[]; people: OldPerson[]; sales: number; purchases: number; /** Not items or people to bring: kept to be shown, never dropped quietly. */ aside: { why: "service" | "hidden" | "walk-in"; name: string }[] };

const text = (v: Cell | undefined) => (v === null || v === undefined || v instanceof Uint8Array ? "" : String(v).replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim());
const number = (v: Cell | undefined) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
/** The first of these names the table has. */
const column = (t: Table | undefined, ...names: RegExp[]) => { for (const n of names) { const found = t?.columns.find((c) => n.test(c)); if (found) return found; } return ""; };

/** Table and column names only, for working out a layout we have not met. Never a value from the shop. */
export const outline = (tables: Table[]) => tables.map((t) => `${t.name}: ${t.columns.join(", ")}`).sort().join("\n");

export function readShop(tables: Table[]): OldShop {
  const table = (name: RegExp, ...has: RegExp[]) => tables.find((t) => name.test(t.name)) ?? (has.length ? tables.find((t) => has.every((h) => t.columns.some((c) => h.test(c)))) : undefined);
  const items = table(/^kb_items?$/i, /^item_name$/i, /sale.*price/i), people = table(/^kb_names?$/i, /^full_name$/i, /phone/i), deals = table(/^kb_transactions?$/i, /^txn_type$/i, /^txn_name_id$/i);
  const itemName = column(items, /^item_name$/i), itemId = column(items, /^item_id$/i), personName = column(people, /^full_name$/i, /^name$/i), personId = column(people, /^name_id$/i), dealType = column(deals, /^txn_type$/i), dealWith = column(deals, /^txn_name_id$/i);
  if (!items || !people || !deals || !itemName || !itemId || !personName || !personId || !dealType || !dealWith) throw new UnknownBackup(outline(tables));

  /** A small list looked up by number: categories, units, tax rates. Missing is fine. */
  const list = (name: RegExp, id: RegExp, ...value: RegExp[]) => { const t = table(name), key = column(t, id), v = column(t, ...value), out = new Map<number, Cell>(); if (t && key && v) for (const r of t.rows()) { const n = number(r[key]); if (n !== null) out.set(n, r[v]); } return out; };
  const categories = list(/^kb_item_categor(y|ies)$/i, /^item_category_id$|^category_id$/i, /^item_category_name$|^category_name$/i), units = list(/^kb_item_units?$/i, /^unit_id$/i, /^unit_short_name$/i, /^unit_name$/i), taxes = list(/^kb_tax_codes?$/i, /^tax_code_id$|^tax_id$/i, /^tax_rate$/i);

  // Vyapar has one list of parties. Who they are is in what was done with them: 1 sale, 2 purchase, 3 money in, 4 money out.
  const buys = new Set<number>(), sells = new Set<number>(); let sales = 0, purchases = 0;
  for (const r of deals.rows()) { const kind = number(r[dealType]), who = number(r[dealWith]); if (kind === 1) sales++; if (kind === 2) purchases++; if (who !== null && (kind === 1 || kind === 3)) buys.add(who); if (who !== null && (kind === 2 || kind === 4)) sells.add(who); }

  const aside: OldShop["aside"] = [], c = { code: column(items, /^item_code$/i), hsn: column(items, /hsn/i), price: column(items, /^item_sale_unit_price$/i, /^(?!.*(whole|purchase|min)).*sale.*price$/i), taxed: column(items, /^item_tax_type$/i), tax: column(items, /^item_tax_id$/i), type: column(items, /^item_type$/i), active: column(items, /^item_is_active$/i), category: column(items, /^category_id$/i, /^item_category_id$/i), unit: column(items, /^base_unit_id$/i), stock: column(items, /^item_stock_quantity$/i) };
  const known = (rows: Record<string, Cell>[], key: string) => Boolean(key) && rows.some((r) => number(r[key]) === 1);
  const itemRows = [...items.rows()], typed = known(itemRows, c.type), out: OldItem[] = [];
  for (const r of itemRows) {
    const name = text(r[itemName]), id = number(r[itemId]); if (!name || id === null) continue;
    if (c.active && number(r[c.active]) === 0) { aside.push({ why: "hidden", name }); continue; }
    if (typed && ![1, null].includes(number(r[c.type]))) { aside.push({ why: "service", name }); continue; }
    const price = c.price ? number(r[c.price]) : null, tax = c.tax ? number(r[c.tax]) : null;
    out.push({ id, name, code: c.code ? text(r[c.code]) : "", hsn: c.hsn ? text(r[c.hsn]) : "", category: c.category ? text(categories.get(number(r[c.category]) ?? NaN)) : "", unit: c.unit ? text(units.get(number(r[c.unit]) ?? NaN)) : "", price: price && price > 0 ? price : null, taxed: c.taxed ? text(r[c.taxed]) : "", rate: tax === null ? null : number(taxes.get(tax)), stock: c.stock ? number(r[c.stock]) : null });
  }
  const p = { phone: column(people, /^phone_number$/i, /phone/i), gstin: column(people, /^name_gstin_number$/i, /gstin/i), state: column(people, /^name_state$/i, /state$/i), address: column(people, /^address$/i, /^(?!.*ship).*address$/i), balance: column(people, /^amount$/i), type: column(people, /^name_type$/i) };
  const personRows = [...people.rows()], sorted = known(personRows, p.type), who: OldPerson[] = [];
  for (const r of personRows) {
    const name = text(r[personName]), id = number(r[personId]); if (!name || id === null) continue;
    // The same table holds expense and income headings such as Rent. They are not people.
    if (sorted && ![1, null].includes(number(r[p.type]))) continue;
    if (/^cash (sale|purchase)s?$/i.test(name)) { aside.push({ why: "walk-in", name }); continue; }
    who.push({ id, name, phone: text(r[p.phone]), gstin: text(r[p.gstin]).toUpperCase().replace(/\s/g, ""), state: text(r[p.state]), address: text(r[p.address]), balance: p.balance ? number(r[p.balance]) : null, buys: buys.has(id), sells: sells.has(id) });
  }
  // Nor is it published which way round a balance runs, so the shop's own buyers and sellers settle it.
  const vote = who.reduce((n, x) => n + (x.buys === x.sells ? 0 : Math.sign(x.balance ?? 0) * (x.buys ? 1 : -1)), 0);
  if (vote < 0) for (const x of who) if (x.balance) x.balance = -x.balance;
  const firms = table(/^kb_firms?$/i), firm = column(firms, /^firm_name$/i), by = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { name: firms && firm ? text(firms.rows().next().value?.[firm]) : "", items: out.sort(by), people: who.sort(by), sales, purchases, aside };
}
