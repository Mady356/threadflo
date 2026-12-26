/**
 * How a shop's Instagram should feel, in the owner's own words, and what Threadflo makes of them. Shared by the screens and
 * the server: no database, no AI and no screen in here. Figma page 90, "Instagram · proposed", IG2 and IG3 (approved by
 * Maadhavan, 26 December 2026).
 */
export type Ground = "white" | "cream" | "dark" | "photo";
export type Pace = "slow" | "usual" | "quick";
/** Null means the owner did not say. Only what was said is shown back. */
export type Understood = { feel: string | null; wording: string | null; ask: string | null; price: "show" | "hide" | null; ground: Ground | null; pace: Pace | null };
/** Something the owner said "every time" to after changing the words of a post. */
export type Lasting = { kind: "swap"; from: string; to: string } | { kind: "drop" | "end" | "like"; words: string } | { kind: "tags" };
export type Rule = { id: string } & Lasting;
/** A direction that holds until the end of a day in India. */
export type Days = { id: string; words: string; until: string };
export type Style = { words: string; understood: Understood | null; rules: Rule[]; days: Days[] };

export const WORDS_MOST = 1500, DAYS_WORDS_MOST = 200, RULES_MOST = 20, DAYS_MOST = 5, LIKED_MOST = 3, ASK_MOST = 300;
export const NO_STYLE: Style = { words: "", understood: null, rules: [], days: [] };
export const GROUNDS: Record<Ground, { name: string; colour: string }> = {
  white: { name: "White background", colour: "#ffffff" }, cream: { name: "Cream background", colour: "#f6efe3" },
  dark: { name: "Dark background", colour: "#1e1a1b" }, photo: { name: "Soft copy of the photo behind", colour: "#ffffff" },
};
const PACES: Record<Pace, string> = { slow: "Slow reels", usual: "Reels at an even pace", quick: "Quick reels" };
/** What Threadflo understood, one line each. The line about photos says what it will really do, not what the AI called it. */
export function understoodRows(u: Understood): [string, string][] {
  const look = [u.ground && GROUNDS[u.ground].name, u.pace && PACES[u.pace]].filter(Boolean).join(". ");
  return ([["Feel", u.feel], ["Words", u.wording], ["Photos and reels", look], ["Price", u.price === "hide" ? "Never shown" : u.price === "show" ? "Shown" : ""], ["Buyers are asked to", u.ask]] as [string, string | null][]).filter((r): r is [string, string] => Boolean(r[1]));
}
/** One line for a small space: "Royal, but simple. No price". */
export const styleLine = (u: Understood | null) => (u ? [u.feel, u.price === "hide" ? "No price" : ""].filter(Boolean).join(". ") : "");

/** Somewhere to begin. Choosing one puts these words in the box, where the owner can change them. */
export const STARTS: { name: string; detail: string; words: string }[] = [
  { name: "Old family shop", detail: "Warm, plain, respectful", words: "We are an old family shop. Warm, plain and respectful. Nothing loud." },
  { name: "Festive and rich", detail: "Bright, full of colour", words: "Festive and rich, full of colour. Happy words. Reels can move a little faster." },
  { name: "Clean and modern", detail: "Few words, lots of space", words: "Clean and modern. Very few words. Plain white behind the clothes." },
];

const line = (v: unknown, most: number) => (typeof v === "string" ? v.normalize("NFC").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, " ").replace(/\s+/g, " ").trim().slice(0, most).trim() : "");
/** Words a person typed: line breaks stay, hidden characters go. */
export const plain = (v: unknown, most: number) => (typeof v === "string" ? v.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e]/g, " ").trim().slice(0, most).trim() : "");
const one = <T extends string>(v: unknown, from: readonly T[]): T | null => (from.includes(v as T) ? (v as T) : null);
/** Whatever comes from the AI or from a phone is cut to this shape before it is kept or used. */
export function cleanUnderstood(v: unknown): Understood {
  const o = Object(v) as Record<string, unknown>;
  return { feel: line(o.feel, 60) || null, wording: line(o.wording, 60) || null, ask: line(o.ask, 60) || null, price: one(o.price, ["show", "hide"] as const), ground: one(o.ground, ["white", "cream", "dark", "photo"] as const), pace: one(o.pace, ["slow", "usual", "quick"] as const) };
}
export function cleanRule(v: unknown): Lasting | null {
  const o = Object(v) as Record<string, unknown>, words = plain(o.words, 400);
  if (o.kind === "tags") return { kind: "tags" };
  if (o.kind === "swap") { const from = line(o.from, 80), to = line(o.to, 80); return from && to && from !== to ? { kind: "swap", from, to } : null; }
  if (o.kind === "drop" || o.kind === "end" || o.kind === "like") return words ? { kind: o.kind, words } : null;
  return null;
}
type Shown = [title: string, detail: string];
export function ruleShown(x: Lasting): Shown {
  const short = (s: string) => (s.length > 70 ? `${s.slice(0, 68).trimEnd()}…` : s);
  return x.kind === "swap" ? [`Write “${x.to}”`, `Not “${x.from}”`] : x.kind === "drop" ? [`Leave out “${short(x.words)}”`, "You took it out"] : x.kind === "end" ? [`End with “${short(x.words)}”`, "You added it"] : x.kind === "tags" ? ["Leave out hashtags", "You took them out"] : ["Write more like this", `“${short(x.words)}”`];
}
/** The question after a change: what changed, in one sentence. */
export function changeSaid(x: Lasting): string {
  return x.kind === "swap" ? `You changed “${x.from}” to “${x.to}”.` : x.kind === "drop" ? `You took out “${x.words}”.` : x.kind === "end" ? `You added “${x.words}” at the end.` : x.kind === "tags" ? "You took out the hashtags." : "You wrote this one mostly yourself. Threadflo can write more like it.";
}

const TAG = /#[\p{L}\p{M}\p{N}_]+/gu, bare = (t: string) => t.replace(/^[\s"“”'‘’(]+|[\s"“”'‘’).,!?।;:…-]+$/gu, "");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/**
 * What a person changed in words Threadflo wrote, when it is something that could hold for every post. Null when nothing
 * changed, or when the change is plainly about this one item, such as a number.
 */
export function changeOf(before: string, after: string): Lasting | null {
  const a = squash(before.normalize("NFC")), b = squash(after.normalize("NFC")); if (!a || !b || a === b) return null;
  if (a.match(TAG) && !b.match(TAG) && squash(a.replace(TAG, " ")) === b) return { kind: "tags" };
  // Capitals move when a word goes: "Beautiful maroon" becomes "Maroon".
  const x = a.split(" "), y = b.split(" "), same = (p: string, q: string) => p.toLocaleLowerCase() === q.toLocaleLowerCase(); let head = 0, tail = 0;
  while (head < Math.min(x.length, y.length) && same(x[head], y[head])) head++;
  while (tail < Math.min(x.length, y.length) - head && same(x[x.length - 1 - tail], y[y.length - 1 - tail])) tail++;
  const out = bare(x.slice(head, x.length - tail).join(" ")), into = bare(y.slice(head, y.length - tail).join(" ")), few = (s: string) => s.split(" ").length <= 6 && s.length <= 80;
  if (!out && !into) return null;
  if (head + tail === 0 || !few(out) || !few(into)) {
    // An addition at the very end is often the shop's name, address or phone number.
    if (!out && tail === 0 && into.length <= 400) return { kind: "end", words: into };
    return b.length >= 20 ? { kind: "like", words: b.slice(0, 400) } : null;
  }
  if (!out) return tail === 0 ? { kind: "end", words: into } : null;
  if (/\p{N}/u.test(out + into)) return null;
  return into ? { kind: "swap", from: out, to: into } : { kind: "drop", words: out };
}
const odd = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const whole = (w: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${odd(w).replace(/ /g, "\\s+")}(?![\\p{L}\\p{M}\\p{N}])`, "giu");
/** The owner's lasting changes, made again on new words. Not left to the AI. */
export function applyRules(words: string, rules: readonly Rule[]): string {
  let s = words;
  for (const r of rules) {
    if (r.kind === "swap") s = s.replace(whole(r.from), (found) => (/^\p{Lu}/u.test(found) ? r.to.charAt(0).toLocaleUpperCase() + r.to.slice(1) : r.to));
    if (r.kind === "drop") s = s.replace(whole(r.words), "");
    if (r.kind === "tags") s = s.replace(TAG, "");
  }
  s = s.replace(/[^\S\n]+/g, " ").replace(/ +([.,!?।;:])/g, "$1").replace(/,\s*([.,!?।])/g, "$1").replace(/([.!?।])(?:\s*[.,])+/g, "$1").replace(/^[\s,.;:]+/, "").replace(/ *\n */g, "\n").trim();
  for (const r of rules) if (r.kind === "end" && !s.includes(r.words)) s = `${s}\n${r.words}`;
  return s;
}
/** Today in India, as 2026-12-26. */
export const dayInIndia = (now: number) => new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export const daysNow = (days: readonly Days[], today: string) => days.filter((d) => d.until >= today);
export const untilWords = (day: string) => `Until ${new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}`;

/** What the screens ask the server for, besides InstagramChange. */
export type StyleChange =
  | { do: "style"; words: string; understood: Understood }
  | { do: "every"; rule: Lasting }
  | { do: "forget"; rule: string }
  | { do: "days"; id?: string; words: string; until: string }
  | { do: "undays"; id: string };
export type Example = { understood: Understood; words: string };
export type WordsAsk = { do: "words"; items: string[]; photo?: string; ask?: string; seen?: string[] };
export type ExampleAsk = { do: "example"; words: string; photo?: string; item?: string; liked?: string[] };
