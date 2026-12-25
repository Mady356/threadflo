import { stockOf, type Stock } from "./model";
/**
 * The two files Google reads: what the items are, and which are in the shop. RSS 2.0 with Google's own names, as in
 * support.google.com/merchants/answer/14779112 (items) and /14819809 (stock). They never hold a count, a cost, a
 * supplier, a code of the shop's or anything about a customer.
 */
export type Entry = { key: string; name: string; /** Same for every colour and size of a design. */ group: string; category: string; fabric: string; colour: string; size: string; occasion: string; price: number; pieces: number; photo: string };
const AVAILABLE: Record<Stock, string> = { in: "in_stock", few: "limited_availability", out: "out_of_stock" };
/** Characters XML cannot hold are dropped: one bad letter would make Google refuse the whole file. */
const safe = (s: string) => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const tag = (name: string, value: string) => (value ? `<g:${name}>${safe(value)}</g:${name}>` : "");
const rupees = (n: number) => `${n.toFixed(2)} INR`;
const file = (title: string, link: string, items: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n<title>${safe(title)}</title>\n<link>${safe(link)}</link>\n<description>${safe(title)}</description>\n${items.map((i) => `<item>${i}</item>\n`).join("")}</channel>\n</rss>\n`;
const spaced = (s: string) => s.replaceAll("_", " ").replace(/\s+/g, " ").trim();

export function itemsFile(shop: string, link: string, entries: Entry[]): string {
  const sizes = new Map<string, number>(); for (const e of entries) sizes.set(e.group, (sizes.get(e.group) ?? 0) + 1);
  return file(`${shop}: items`, link, entries.map((e) => {
    const facts = ([["Fabric", e.fabric], ["Colour", e.colour], ["Size", e.size], ["For", e.occasion]] as const).filter(([, v]) => v).map(([k, v]) => `${k}: ${spaced(v)}.`);
    return [tag("id", e.key), tag("title", e.name), tag("description", [`${e.name}.`, ...facts, `Sold at ${shop}.`].join(" ")), tag("image_link", e.photo), tag("condition", "new"), tag("price", rupees(e.price)),
      // Made or bought in small lots, so there is no barcode or brand to give. Google asks shops to say so instead of guessing.
      tag("identifier_exists", "no"), tag("product_type", spaced(e.category)), tag("color", spaced(e.colour).slice(0, 40)), tag("size", spaced(e.size).slice(0, 100)), tag("material", spaced(e.fabric).slice(0, 200)), sizes.get(e.group)! > 1 ? tag("item_group_id", e.group) : "",
      // In the shop only: these need a website or paid ads, which this does not set up.
      ...["Shopping_ads", "Display_ads", "Free_listings"].map((d) => tag("excluded_destination", d))].join("");
  }));
}
export const stockFile = (shop: string, link: string, code: string, entries: Entry[]): string => file(`${shop}: in the shop`, link, code ? entries.map((e) => [tag("store_code", code), tag("id", e.key), tag("availability", AVAILABLE[stockOf(e.pieces)]), tag("price", rupees(e.price))].join("")) : []);
