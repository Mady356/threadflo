/**
 * HQ Pilots (docs/architecture/hq-pilots.md; Figma page 13, frames 125 and 126): one tile per pilot shop, built from
 * counts the merchant app sends. This file is safe for the browser: what the page is given, and the words it shows.
 * The rules that turn counts into a tile are in rules.ts, and storage is in store.ts.
 */

export class PilotsError extends Error { constructor(readonly code: string, readonly status = 400) { super(code); } }

export const shopKinds = ["real", "test"] as const;
export type ShopKind = (typeof shopKinds)[number];
export const shopKindLabel: Record<ShopKind, string> = { real: "A shop in the pilot", test: "Our own test business" };

/** A pilot shop, as a founder listed it in HQ. `business` is its business id in the merchant app. */
export type Shop = {
  id: string; version: number; name: string; business: string; kind: ShopKind;
  /** India days, YYYY-MM-DD. */
  startedOn: string; agreedOn: string | null; lastActiveOn: string | null;
};
export type ShopFields = Pick<Shop, "name" | "business" | "kind" | "startedOn" | "agreedOn">;

export type Tone = "warn" | "ok" | "muted";
export type Line = { label: string; value: string };
export type WorkingItem = { key: string; title: string; text: string };
export type Column = "failing" | "hard";

/** One thing that is not working, or that people find hard, in one shop. */
export type Problem = {
  /** The same problem has the same topic in every shop, so shops can be counted. */
  topic: string; column: Column; title: string; text: string;
  /** What the card under "Worth improving" is called, when it differs from the title. */
  improve: string | null;
  /** The Living Map item it belongs to, and that item's name. */
  area: string | null; areaName: string | null;
  /** The short tag on the "Worth improving" card. */
  tag: string;
  /** One line on what this part of the app does. */
  what: string;
  rows: Line[];
  breakdownTitle: string | null; breakdown: Line[];
  /** How often, for the order of "Worth improving" and the words on its card. */
  amount: number; unit: [one: string, many: string] | null;
};

/** Something that would show difficulty, which the app does not record yet. Drawn dashed. */
export type NotRecorded = { key: string; title: string; why: string };

export type Tile = {
  shop: Shop;
  /** "Day 12", or "Starts 5 Jan". */
  day: string;
  lastActive: string;
  tag: { text: string; tone: Tone };
  /** waiting: no counts have arrived for this shop. unknown: the app has no business with this id. */
  state: "ready" | "waiting" | "unknown";
  working: WorkingItem[]; failing: Problem[]; hard: Problem[]; notRecorded: NotRecorded[];
  unused: string[];
  /** Entries that wait for Tally to be opened: expected, so never counted as not working (decision INT-W01). */
  expected: string | null;
};

export type Improvement = { topic: string; title: string; column: Column; shops: string[]; summary: string; tag: string };
/** The card a problem is counted under. "Getting started" and "Getting past the first purchase" are one thing to improve. */
export const improveTopic = (topic: string) => topic.startsWith("first-days") ? "first-days" : topic;

/**
 * no_key: HQ has made no key for the app. never: a key exists and the app has not used it. asked: the app asks for the
 * list of shops and has had none to read. live: counts arrived in the last three hours. late: they are older.
 * failing: the app's last try failed after its last counts.
 */
export type LinkState = "no_key" | "never" | "asked" | "live" | "late" | "failing";
export type Link = { state: LinkState; keyMadeAt: string | null; askedAt: string | null; reportedAt: string | null; failedAt: string | null; problem: string | null };

export type PilotsView = {
  state: "ready" | "unstored" | "unavailable";
  /** Invented shops, shown only by a local design preview. */
  sample: boolean;
  tiles: Tile[]; improve: Improvement[]; link: Link;
  /** Kinds of record the app could not read on its last run, each with the code it gave. What they would show is unknown, not zero. */
  unread: Line[];
  /** The India days the counts cover, first and last. */
  window: { from: string; to: string } | null;
  readAt: string | null;
};

export const emptyLink: Link = { state: "no_key", keyMadeAt: null, askedAt: null, reportedAt: null, failedAt: null, problem: null };

/** What the page says when HQ refuses something. */
export const pilotMessages: Record<string, string> = {
  invalid_command: "HQ couldn’t read that. Check each box and try again.",
  invalid_name: "Give the shop a name of up to 40 letters, on one line, with no phone number or email in it.",
  invalid_business: "That is not a business ID. It looks like 1a2b3c4d-1234-4abc-8def-1234567890ab.",
  invalid_started: "Choose the day the pilot started, or will start.",
  invalid_agreed: "Choose the day the shop agreed. It cannot be after today.",
  agreement_needed: "A shop in the pilot needs the day it agreed that Threadflo may see these counts.",
  duplicate_shop: "That business is already on the page.",
  too_many: "The page holds up to 40 shops. Remove one first.",
  stale: "Someone changed this shop while you were editing. Reload and try again.",
  not_found: "That shop is no longer on the page. Reload to see the list.",
  pilots_unstored: "Pilots is not set up yet.",
  sample_only: "This is the design preview. Nothing is saved here.",
  workspace_unavailable: "HQ couldn’t reach its database. Nothing is lost. Try again in a minute.",
};

/** What the app said went wrong on its side, in plain words. Anything else is shown as the code it sent. */
export const linkProblems: Record<string, string> = {
  rows_function_missing: "The app’s database does not have the counting function yet. It comes with the migration 20270101200000_pilot_pulse_rows.sql.",
  rows_unreadable: "The app could not read any of its records.",
  database_unavailable: "The app could not reach its own database.",
  snapshot_refused: "HQ refused what the app sent, because it held something other than counts and codes.",
  snapshot_too_large: "What the app sent was too large for HQ to keep.",
};
export const linkProblem = (code: string | null) => code ? linkProblems[code] ?? "The app reported a problem (" + code.replace(/_/g, " ") + ")." : null;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayNumber = (day: string) => Math.round(Date.parse(day + "T00:00:00Z") / 86_400_000);
/** Whole days from one India day to a later one. */
export const daysBetween = (earlier: string, later: string) => dayNumber(later) - dayNumber(earlier);
/** The India calendar day of an instant. India has no daylight saving, so a fixed +5:30 is exact. */
export const indiaDay = (instant: string | number | Date) => new Date(new Date(instant).getTime() + 330 * 60_000).toISOString().slice(0, 10);
/** "28 Dec", with the year only when the day is most of a year away. */
export function shortDay(day: string, today: string) {
  const [year, month, date] = day.split("-").map(Number);
  return date + " " + MONTHS[month - 1] + (Math.abs(daysBetween(day, today)) < 300 ? "" : " " + year);
}
/** "today", "yesterday", "Mon 28 Dec". */
export function dayWords(day: string, today: string) {
  const ago = daysBetween(day, today);
  if (ago === 0) return "today";
  if (ago === 1) return "yesterday";
  return WEEKDAYS[new Date(day + "T00:00:00Z").getUTCDay()] + " " + shortDay(day, today);
}
/** "10:05 am today", "4:30 pm yesterday", "4:30 pm on Mon 28 Dec", in India time. */
export function timeWords(instant: string, now: string | number | Date = Date.now()) {
  const local = new Date(new Date(instant).getTime() + 330 * 60_000), hour = local.getUTCHours(), minute = local.getUTCMinutes();
  const clock = (hour % 12 || 12) + ":" + String(minute).padStart(2, "0") + (hour < 12 ? " am" : " pm");
  const day = indiaDay(instant), today = indiaDay(now), ago = daysBetween(day, today);
  return clock + (ago === 0 ? " today" : ago === 1 ? " yesterday" : " on " + dayWords(day, today));
}
export const plural = (count: number, one: string, many = one + "s") => count + " " + (count === 1 ? one : many);
