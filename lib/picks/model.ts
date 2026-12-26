import { customerMobile } from "@/lib/threadflo/customer-details";
/** What the screens, her page and the server share about picks: the words, the days and what may be typed. Pure. */
export const MOST = 12, DAYS_OPEN = 30;
/** Here where she would come, somewhere else in the shop, or none left. How many is never on her page. */
export type State = "here" | "elsewhere" | "gone";
export type Part = "morning" | "afternoon" | "evening" | "later";
export type Coming = { day: string | null; part: Part };
export type PicksShop = { name: string; whatsapp: string; address: string };

/** The page anyone with the link reads. Everything on it is public: add nothing here that the family should not see. */
export type PicksPage =
  | { closed: true; shop: { name: string; whatsapp: string } }
  | { closed: false; code: string; shop: PicksShop; video: boolean; today: string; coming: Coming | null; items: { n: number; name: string; price: string; state: State; hearts: number; photo: string | null }[] };
export type PicksAnswer = { do: "open" } | { do: "heart"; n: number; on: boolean } | { do: "coming"; day: string | null; part: Part };

/** One piece on the Send picks screen. `photo` is our own signed-in address. */
export type Offered = { id: string; name: string; price: number | null; from: boolean; here: number; elsewhere: number; photo: string | null };
export type PicksOffer = { items: Offered[]; shop: PicksShop | null; /** To start from, the first time. */ suggest: { name: string; address: string }; canSetShop: boolean };
export type PicksRow = { id: string; customer: string; pieces: number; hearts: number; opened: string | null; coming: Coming | null; sent: string };
export type PicksDetail = PicksRow & { customerId: string; phone: string; opens: number; comingSaid: string | null; expires: string; closed: boolean; link: string; items: { n: number; name: string; hearts: number; here: number; elsewhere: number; photo: string | null }[] };
export type PicksChange =
  | { do: "send"; id: string; location: string; customer: string; items: string[]; prices: boolean; video: boolean }
  | { do: "shop"; shop: PicksShop } | { do: "stop"; id: string };

/** No letters or numbers that look alike when read out: 31 of them, 12 long, so a link cannot be guessed. */
export const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789", CODE = /^[a-hjkmnp-z2-9]{12}$/;
export const codeFrom = (bytes: Uint8Array) => { let code = ""; for (const b of bytes) if (b < 248 && code.length < 12) code += ALPHABET[b % 31]; return code; };

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const priceWords = (price: number | null, from: boolean) => (price === null ? "Ask for the price" : `${from ? "From " : ""}${rupees(price)}`);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const STATE: Record<State, string> = { here: "Here today", elsewhere: "Ask before you come", gone: "Gone" };
export const stateOf = (here: number, elsewhere: number): State => (here > 0 ? "here" : elsewhere > 0 ? "elsewhere" : "gone");
/** For the shop only. */
export const stockWords = (here: number, elsewhere: number) => (here > 0 ? `${here} in the shop` : elsewhere > 0 ? `${elsewhere} in another place` : "none left");

const ZONE = "Asia/Kolkata", utc = (day: string) => new Date(`${day}T00:00:00Z`);
/** Shops and their days are in India, wherever the family is. */
export const indiaDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
export const indiaHour = (at: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hour12: false }).format(at)) % 24;
export const addDays = (day: string, n: number) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000);
const say = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(utc(day));
export const weekday = (day: string) => say(day, { weekday: "long" }), shortDay = (day: string) => `${say(day, { weekday: "short" })} ${say(day, { day: "numeric" })}`, longDay = (day: string) => say(day, { day: "numeric", month: "long" });
export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value).getTime()) && utc(value).toISOString().slice(0, 10) === value;
/** As far ahead as a day can be chosen. */
export const FURTHEST = 90;
export const comingProblem = (c: Coming, today: string) => (!["morning", "afternoon", "evening", "later"].includes(c.part) || (c.part === "later") !== (c.day === null) || (c.day !== null && (!isDay(c.day) || daysBetween(today, c.day) < 0 || daysBetween(today, c.day) > FURTHEST)) ? "Choose a day from today." : "");

/** "Sunday afternoon", "this evening", "14 February, morning". Null once the day has passed. */
export function whenWords({ day, part }: Coming, today: string): string | null {
  if (day === null) return "soon"; const away = daysBetween(today, day);
  return away < 0 ? null : away === 0 ? `this ${part}` : away < 7 ? `${weekday(day)} ${part}` : `${longDay(day)}, ${part}`;
}
export const comingWords = (c: Coming | null, today: string) => { const when = c && whenWords(c, today); return when ? `Coming ${when}` : ""; };

/** What she sends the shop, from her own WhatsApp. She reads it and presses send. */
export function comeMessage(shop: string, c: Coming, today: string, link: string) {
  const away = c.day === null ? -1 : daysBetween(today, c.day), when = c.day === null ? "" : away === 0 ? ` this ${c.part}` : away < 7 ? ` on ${weekday(c.day)} ${c.part}` : ` on ${longDay(c.day)}, in the ${c.part}`;
  return `Hello ${shop}, we would like to come${when} to see the pieces you sent. ${link}`;
}
export const videoMessage = (shop: string, link: string) => `Hello ${shop}, could you show us these pieces on a video call? ${link}`;
export const likeItMessage = (shop: string, piece: string) => `Hello ${shop}, do you have one like the ${piece}?`;
export const newOnesMessage = (shop: string) => `Hello ${shop}, could you send me new picks?`;

const TITLE = /^(mr|mrs|ms|miss|dr|smt|shri|shree|sri|kumari|prof|m\/s)\.?$/i, FIRM = /[&/\d]|\b(textiles?|traders?|trading|stores?|sarees?|saris?|fashions?|boutique|enterprises?|garments?|collections?|creations?|silks?|house|emporium|company|co|ltd|pvt|llp|sons|brothers|bros|shop|centre|center|mart|agency|agencies|walk-?in|customer)\b/i;
/** "Aditi ji", or nothing for a firm or a name we would get wrong. */
export function callHer(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean); if (!words.length || FIRM.test(name)) return "";
  if (TITLE.test(words[0])) return words.length > 1 ? `${words.slice(0, 2).join(" ")} ji` : "";
  return words[0].replace(/[^\p{L}\p{M}'-]/gu, "").length > 1 ? `${words[0]} ji` : "";
}
/** What the shop's own WhatsApp opens with. Staff can change any word there. */
export const sendMessage = (customer: string, pieces: number, link: string) => { const her = callHer(customer); return `Namaste${her ? ` ${her}` : ""}, ${pieces === 1 ? "yeh raha aapki pasand ka piece" : `yeh rahe aapki pasand ke ${pieces} pieces`}: ${link}`; };
/** Ten digits as we keep them. Without a number, WhatsApp asks which chat. */
export const whatsappLink = (phone: string, text = "") => { const ten = customerMobile(phone); return `https://wa.me/${ten ? `91${ten}` : ""}${text ? `?text=${encodeURIComponent(text)}` : ""}`; };
export const mapLink = (shop: { name: string; address: string }) => `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: `${shop.name}, ${shop.address}` })}`;

const spaced = (s: unknown) => (typeof s === "string" ? s.normalize("NFC").replace(/[\u0000-\u001f\u007f<>\s]+/g, " ").trim() : "");
/** Tidied, or the reason it cannot be saved. */
export function shopFrom(value: unknown): PicksShop | string {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>, name = spaced(v.name), address = spaced(v.address), whatsapp = customerMobile(v.whatsapp);
  if (name.length < 2 || name.length > 80) return "Write the shop's name, up to 80 letters.";
  if (!whatsapp) return "Enter the shop's 10-digit WhatsApp number.";
  if (address.length < 5 || address.length > 200) return "Write the address a customer would look for, up to 200 letters.";
  return { name, whatsapp, address };
}
/** One line under the customer's name in Draft Sales. */
export function rowWords(row: PicksRow, today: string) {
  const coming = comingWords(row.coming, today), opened = row.opened && indiaDay(new Date(row.opened)), ago = opened ? daysBetween(opened, today) : 0;
  return `${coming || (opened ? `Opened ${ago <= 0 ? "today" : ago === 1 ? "yesterday" : longDay(opened)}` : "Not opened yet")} · ${plural(row.pieces, "piece")}`;
}
