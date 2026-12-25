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
  /** Days until a piece that is in the shop leaves it, and until one still to be made leaves it. Blank: nothing is promised. */
  readyDays: number | null;
  madeDays: number | null;
  charts: Chart[];
};
export const EMPTY: Settings = { name: "", whatsapp: "", readyDays: null, madeDays: null, charts: [] };

/** One line of a chat, as stored. `pieces` are the ones shown under the agent's words. */
export type Line = { who: "shopper" | "agent"; text: string; at: string; pieces?: { id: string; title: string; price: string }[] };
export type Wanted = { what: string; colour: string; detail: string };

/** What one shop may cost Threadflo in a day, in millionths of a US dollar (USD 1, about ₹93), and how much one chat or one visitor may ask. */
export const MOST = { dayCost: 1_000_000, dayOpens: 600, visitorOpens: 60, visitorAsks: 400, chatAsks: 40 };
export const LONGEST = 500;

export class NotRight extends Error {}
const ZONE = "Asia/Kolkata", DAY = 86_400_000;
/** The date in the shop. */
export const dayOf = (at: number | string) => new Date(at).toLocaleDateString("en-CA", { timeZone: ZONE });
/** The first moment of this month in the shop, and of the one before. */
export const monthStart = (now: number, back = 0) => { const [y, m] = dayOf(now).split("-").map(Number); return new Date(Date.UTC(y, m - 1 - back, 1) - 5.5 * 3_600_000).toISOString(); };
export const dayText = (at: number | string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: ZONE });
export const leavesBy = (days: number, now: number) => dayText(now + days * DAY);

const text = (value: unknown, most: number) => (typeof value === "string" ? value.normalize("NFC").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
const days = (value: unknown, what: string) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 180) throw new NotRight(`${what} must be a whole number of days, up to 180.`);
  return n;
};
/** An Indian number may be typed without 91. */
export function phoneOf(value: unknown) {
  const digits = text(value, 40).replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return "";
  const full = digits.length === 10 ? `91${digits}` : digits;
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
  const charts = (Array.isArray(v.charts) ? v.charts : []).slice(0, 12).map(chartOf);
  return { name, whatsapp: phoneOf(v.whatsapp), readyDays: days(v.readyDays, "Ready pieces"), madeDays: days(v.madeDays, "Pieces made to order"), charts };
}

/** The chart for a piece, by the words the owner gave. Two charts for one piece is a doubt, so neither is used. */
export function chartFor(title: string, charts: Chart[]): Chart | null {
  const t = ` ${title.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ")} `;
  const fits = charts.filter((c) => c.words.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean).some((w) => t.includes(` ${w}`)));
  return fits.length === 1 ? fits[0] : null;
}

const DIGITS = "०१२३४५६७८९";
const latin = (t: string) => t.replace(/[०-९]/g, (d) => String(DIGITS.indexOf(d)));
/** Hindi digits as 0 to 9, and 4,999 or 1,25,000 without the commas. "36,30,38" stays three measurements. */
export const plainDigits = (t: string) => latin(t).replace(/\b\d{1,3}(?:,\d{2,3})*,\d{3}\b/g, (n) => n.replaceAll(",", ""));
/** "10000-15000" is a budget, not a phone number. */
const isRange = (m: string) => { const g = m.split(/\D+/).filter(Boolean); return g.length === 2 && g.every((n) => n.length <= 6 && Number(n) % 50 === 0); };
/** Phone, card and bank numbers, emails and payment ids go before anything is stored or sent to the AI. Measurements, budgets and pincodes stay. */
export const mask = (t: string) => t
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email removed]")
  .replace(/\b[\w.-]{2,}@[a-z]{2,}\b/gi, "[payment id removed]")
  .replace(/\+?\d(?:[\s().-]?\d){9,18}/g, (m) => (isRange(m) || !/\d{4}/.test(m) ? m : "[number removed]"));
/** What a shopper typed, as it is kept and used. */
export const said = (value: unknown) => mask(latin(text(value, 1000))).slice(0, LONGEST);

/** The page a request came from. Blank unless it is an ordinary secure address, so nothing else can match a store. */
export function hostOf(origin: string | null) { try { const url = new URL(origin ?? ""); return url.protocol === "https:" && !url.port ? url.hostname.toLowerCase() : ""; } catch { return ""; } }
/** The shop's own WhatsApp, opened by the shopper. Threadflo sends nothing. */
export const waLink = (number: string, words: string) => (number ? `https://wa.me/${number}?text=${encodeURIComponent(words)}` : null);

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const priceText = (minor: number, currency: string) => (currency === "INR" ? rupees(minor) : `${currency} ${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0 })}`);
