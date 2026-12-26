/** What the screens and the server share about "Show your shop on Google": names a buyer can read, and why an item waits. */
export type Stock = "in" | "few" | "out";
export type Why = "metres" | "price" | "prices" | "photo" | "small";
/** One thing a buyer can walk in and buy: a design, or one colour or size of it. */
export type GoogleItem = { id: string; /** On Google. */ name: string; /** In Threadflo. */ title: string; /** The name still reads like a code, so a person has to write it. */ rename: boolean; shown: boolean; price: number | null; stock: Stock; why: Why | ""; /** Our own signed-in photo address. */ photo: string | null };
export type GoogleView = {
  branch: string;
  shop: { places: string[]; storeCode: string; paused: boolean; /** When Google last opened the links. */ lookedAt: string | null; links: { items: string; stock: string } | null };
  places: { id: string; name: string }[];
  items: GoogleItem[];
  left: { why: Why; count: number }[];
  /** Items in the shop whose photo was not looked at, because the list is very long. */
  unchecked: number;
};
export type GoogleChange = { do: "show"; items: { id: string; name: string }[] } | { do: "stop"; items: string[] } | { do: "shop"; places?: string[]; storeCode?: string } | { do: "pause" | "resume" };
export const WHY: Record<Why, string> = { photo: "Needs a new photo", small: "Photo is too small", price: "No price", prices: "Pieces have different prices", metres: "Not sold by the piece or set" };
export const STOCK: Record<Stock, string> = { in: "In the shop", few: "Only a few left", out: "Not in the shop now" };
/** Google calls one or two pieces "limited". The number itself is never sent. */
export const stockOf = (pieces: number): Stock => (pieces >= 3 ? "in" : pieces >= 1 ? "few" : "out");

export const NAME_MOST = 70;
const spaced = (s: string) => s.normalize("NFC").replace(/[\u0000-\u001f\u007f<>\s]+/g, " ").trim();
const sentence = (s: string) => s.charAt(0).toLocaleUpperCase("en-IN") + s.slice(1);
/** Google refuses names in capitals. */
export const tidy = (name: string) => { const s = spaced(name); return /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s) && s.length > 3 ? sentence(s.toLocaleLowerCase("en-IN")) : s; };
/** Said back to the person who typed it. Empty when the name is fine. */
export function nameProblem(name: string): string {
  const s = tidy(name);
  if (s.length < 3) return "Write what a buyer would call it, such as Maroon silk saree.";
  if (s.length > NAME_MOST) return `Keep it under ${NAME_MOST} letters.`;
  if (/\d[\d\s-]{5,}/.test(s) || /https?:|www\.|@/i.test(s)) return "Leave out codes, phone numbers and links.";
  return "";
}

const COMMON = /^(new|the|shree|shri|sri|sree|jai|silk|silks|cotton|saree|sarees|sari|kurti|kurtis|suit|suits|lehenga|fabric|fabrics|textile|textiles|fashion|fashions|creation|creations|design|designs|house|ethnic|wedding|royal|made)$/i;
/** "Sarees" to "Saree". */
const one = (word: string) => (/sses$/i.test(word) ? word.slice(0, -2) : /ies$/i.test(word) ? `${word.slice(0, -3)}y` : /[^su]s$/i.test(word) ? word.slice(0, -1) : word);
const known = (s: string) => (/^(uncategori[sz]ed|general|other|others|none|n\/?a|unknown|-)$/i.test(s.trim()) ? "" : s.trim());
/**
 * The name to offer: the item's own when a buyer could read it, else one made from its colour, fabric and category.
 * `rename` when neither works, so a code or a supplier's name is never offered.
 */
export function offerName(item: { title: string; colour: string; fabric: string; category: string; size: string }, suppliers: string[] = []): { name: string; rename: boolean } {
  const title = tidy(item.title), words = title.split(" "), colour = known(item.colour).toLocaleLowerCase("en-IN"), size = known(item.size), has = (s: string, part: string) => s.toLocaleLowerCase("en-IN").includes(part.toLocaleLowerCase("en-IN"));
  const theirs = suppliers.map((s) => s.trim().split(/\s+/)[0] ?? "").filter((w) => w.length >= 4 && !COMMON.test(w)), end = size && !has(title, size) ? `, size ${size}` : "";
  if (words.length >= 2 && !/[\d_#/\\|]/.test(title) && !theirs.some((w) => words.some((x) => x.toLowerCase() === w.toLowerCase()))) {
    const name = title + (colour && !has(title, colour) ? `, ${colour}` : "") + end; if (!nameProblem(name)) return { name, rename: false };
  }
  const category = one(known(item.category)).toLocaleLowerCase("en-IN"), fabric = known(item.fabric).toLocaleLowerCase("en-IN"), parts = [colour, has(category, fabric) ? "" : fabric, category].filter(Boolean);
  const made = sentence(parts.join(" ")) + (size ? `, size ${size}` : "");
  return category && parts.length > 1 && !/\d/.test(parts.join("")) && !nameProblem(made) ? { name: made, rename: false } : { name: "", rename: true };
}
