/**
 * The online agent's settings and limits, with no database, network or screen in them. The live app, the tests and the
 * made-up shop all run through here. What the agent is and is not: docs/agents/online-agent.md
 */
export type Girth = "bust" | "waist" | "hip";
export type SizeRow = { size: string } & Partial<Record<Girth, number>>;
/** The body measurement each size fits, in inches, smallest first. `words` say which pieces it is for: "kurta, suit". */
export type Chart = { name: string; words: string; rows: SizeRow[] };
export type Settings = {
  /** What shoppers see at the top of the chat. */
  name: string;
  /** Digits with the country code. Blank: the shop gives no number, so "Talk to a person" is not offered. */
  whatsapp: string;
  /** The owner allows the agent to say when a piece leaves the shop. Off until they switch it on. */
  sayWhen: boolean;
  /** Days until a piece that is in the shop leaves it. Blank: nothing is promised. */
  readyDays: number | null;
  /** The pieces this shop makes after an order, by words in their names ("lehenga, sherwani"), and the days until one leaves. */
  madeFor: string;
  madeDays: number | null;
  charts: Chart[];
};
export const EMPTY: Settings = { name: "", whatsapp: "", sayWhen: false, readyDays: null, madeFor: "", madeDays: null, charts: [] };

/** One line of a chat, as stored. `pieces` are the ones shown under the agent's words. */
export type Line = { who: "shopper" | "agent"; text: string; at: string; pieces?: { id: string; title: string; price: string }[] };
export type Wanted = { what: string; colour: string; detail: string };

/** What one shop may cost Threadflo in a day, in millionths of a US dollar (USD 1, about ₹93), and how much one chat or one visitor may ask. */
export const MOST = { /** Kept back for each question until its real cost is known. */ hold: 10_000, /** What one AI call counts when it was cut off and nobody can say what it cost. */ unknown: 2_500, dayCost: 1_000_000, dayOpens: 600, visitorOpens: 60, visitorAsks: 400, chatAsks: 40 };
export const LONGEST = 500;

export class NotRight extends Error {}
const ZONE = "Asia/Kolkata", DAY = 86_400_000;
/** The date in the shop. */
export const dayOf = (at: number | string) => new Date(at).toLocaleDateString("en-CA", { timeZone: ZONE });
/** The first moment of this month in the shop, and of the one before. */
export const monthStart = (now: number, back = 0) => { const [y, m] = dayOf(now).split("-").map(Number); return new Date(Date.UTC(y, m - 1 - back, 1) - 5.5 * 3_600_000).toISOString(); };
export const dayText = (at: number | string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: ZONE });
export const leavesBy = (days: number, now: number) => dayText(now + days * DAY);

/** The first letters of a text, never half an emoji: the database refuses half of one, and then nothing would be written down. */
export const cut = (t: string, most: number) => whole(t.slice(0, most));
const whole = (t: string) => t.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|\u0000/g, "");
/** Everything on its way into the database, made safe to store. */
export const storable = <T>(value: T): T => JSON.parse(JSON.stringify(value), (_, v) => (typeof v === "string" ? whole(v) : v));
const text = (value: unknown, most: number) => (typeof value === "string" ? cut(value.normalize("NFC").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, " ").replace(/\s+/g, " ").trim(), most).trim() : "");
const days = (value: unknown, what: string) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 180) throw new NotRight(`${what} must be a whole number of days, up to 180.`);
  return n;
};
/** An Indian number may be typed without 91. One that starts with + or 00 already says its country, and is never given another. */
export function phoneOf(value: unknown) {
  const typed = text(value, 40).replace(/\(\s*0\s*\)/, ""), plus = typed.lastIndexOf("+"), digits = typed.slice(plus + 1).replace(/\D/g, ""), saysCountry = plus >= 0 || digits.startsWith("00"), bare = plus >= 0 ? digits : digits.replace(/^0+/, "");
  if (!bare) return "";
  const full = !saysCountry && bare.length === 10 ? `91${bare}` : bare.replace(/^910(?=\d{10}$)/, "91");
  if (!/^[1-9]\d{9,14}$/.test(full)) throw new NotRight("That WhatsApp number does not look complete.");
  return full;
}
const RANGE: Record<Girth, [number, number]> = { bust: [20, 70], waist: [16, 70], hip: [20, 76] };
export function chartOf(value: unknown): Chart {
  const c = (value ?? {}) as Record<string, unknown>, name = text(c.name, 40), words = text(c.words, 120);
  if (!name) throw new NotRight("Give the size chart a name.");
  if (!words) throw new NotRight(`Say which pieces "${name}" is for, like kurta or lehenga.`);
  const rows = (Array.isArray(c.rows) ? c.rows : []).slice(0, 15).map((r): SizeRow => {
    const row: SizeRow = { size: text(r?.size, 12) };
    for (const girth of ["bust", "waist", "hip"] as const) {
      const given = r?.[girth];
      if (given === null || given === undefined || given === "") continue;
      const n = Number(given), [low, high] = RANGE[girth];
      if (!Number.isFinite(n) || n < low || n > high) throw new NotRight(`${name}, ${row.size || "a size"}: ${girth} should be in inches, between ${low} and ${high}.`);
      row[girth] = Math.round(n * 10) / 10;
    }
    return row;
  }).filter((r) => r.size && (r.bust ?? r.waist ?? r.hip) !== undefined);
  if (!rows.length) throw new NotRight(`"${name}" has no sizes yet.`);
  if (new Set(rows.map((r) => r.size.toLowerCase())).size !== rows.length) throw new NotRight(`"${name}" has the same size twice.`);
  for (const girth of ["bust", "waist", "hip"] as const) {
    const list = rows.map((r) => r[girth]).filter((n): n is number => n !== undefined);
    if (list.some((n, i) => i > 0 && n <= list[i - 1])) throw new NotRight(`"${name}": put the smallest size first. Each ${girth} should be bigger than the one before.`);
  }
  return { name, words, rows };
}
/** Settings as typed, checked. Anything unknown is dropped. */
export function settingsOf(value: unknown): Settings {
  const v = (value ?? {}) as Record<string, unknown>, name = text(v.name, 40);
  if (!name) throw new NotRight("Give the agent a name shoppers will see.");
  const charts = (Array.isArray(v.charts) ? v.charts : []).slice(0, 12).map(chartOf), madeFor = text(v.madeFor, 120), madeDays = days(v.madeDays, "Pieces made to order");
  if (madeDays !== null && !madeFor) throw new NotRight("Say which pieces you make after an order, like lehenga or sherwani.");
  const sayWhen = v.sayWhen === true, readyDays = days(v.readyDays, "Ready pieces");
  if (sayWhen && readyDays === null && madeDays === null) throw new NotRight("Type how many days a piece takes to leave the shop, or switch that off.");
  return { name, whatsapp: phoneOf(v.whatsapp), sayWhen, readyDays, madeFor, madeDays, charts };
}

/** Whether one of the owner's words ("kurta, suit") is in a piece's name. */
export const isFor = (title: string, words: string) => { const t = ` ${title.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ")} `; return words.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean).some((w) => t.includes(` ${w}`)); };
/** The chart for a piece, by the words the owner gave. Two charts for one piece is a doubt, so neither is used. */
export function chartFor(title: string, charts: Chart[]): Chart | null { const fits = charts.filter((c) => isFor(title, c.words)); return fits.length === 1 ? fits[0] : null; }

/** Where 0 stands in each Indian script, and in Arabic and Persian. */
const ZEROS = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0660, 0x06f0];
const latin = (t: string) => t.replace(/\p{Nd}/gu, (d) => { const code = d.codePointAt(0)!, zero = ZEROS.find((z) => code >= z && code < z + 10); return zero ? String(code - zero) : d; });
const thousands = (t: string) => t.replace(/\b\d{1,3}(?:,\d{2,3})*,\d{3}\b/g, (n) => n.replaceAll(",", ""));
/** Any script's digits as 0 to 9, and 4,999 or 1,25,000 without the commas. "36,30,38" stays three measurements. */
export const plainDigits = (t: string) => thousands(latin(t));
/** An Indian mobile however it is spaced, or any run of nine or more digits (cards, accounts). "65,000 - 90,000" is a budget, and "36 30 38 40 42" is a body. */
function findsSomeone(m: string) {
  const groups = thousands(m).split(/\D+/).filter(Boolean), all = groups.join("");
  if (groups.length === 2 && groups.every((n) => n.length <= 6 && Number(n) % 50 === 0)) return false;
  return /^(?:0|91|0091)?[6-9]\d{9}$/.test(all) || groups.some((g) => g.length >= 9) || (all.length >= 12 && groups.some((g) => g.length >= 4));
}
/** Phone, card and bank numbers, emails and payment ids go before anything is stored or sent to the AI. Measurements, budgets and pincodes stay. */
export const mask = (t: string) => t
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email removed]")
  .replace(/\b[\w.-]{2,}@[a-z]{2,}\b/gi, "[payment id removed]")
  .replace(/\+?\d(?:[\s().,/-]{0,3}\d){8,22}/g, (m) => (findsSomeone(m) ? "[number removed]" : m));
/** What a shopper typed, as it is kept and used. */
export const said = (value: unknown) => cut(mask(latin(text(value, 1000))), LONGEST);

/** The page a request came from. Blank unless it is an ordinary secure address, so nothing else can match a store. */
export function hostOf(origin: string | null) { try { const url = new URL(origin ?? ""); return url.protocol === "https:" && !url.port ? url.hostname.toLowerCase() : ""; } catch { return ""; } }
/** The shop's own WhatsApp, opened by the shopper. Threadflo sends nothing. */
export const waLink = (number: string, words: string) => (number ? `https://wa.me/${number}?text=${encodeURIComponent(words)}` : null);

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const priceText = (minor: number, currency: string) => (currency === "INR" ? rupees(minor) : `${currency} ${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0 })}`);
