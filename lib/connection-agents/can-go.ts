/**
 * Where the pieces of an online order are, and what to say of it: "Can go today", "Waits for Ramesh · 1 pc due Thursday",
 * "No piece anywhere for 1". Pure. It holds no piece and promises no date. What is not known is said to be not known, or
 * nothing is said: never zero, never a guessed date.
 */
import type { OnlineLine, OnlineOrder } from "@/lib/threadflo/online-orders";
import { count, daysBetween, shortDay } from "./lines";

/** Pieces of one item with karigars. `name` is null when it may not be shown or was never written. `due` is a date, "2026-12-31". */
export type Karigar = { name: string | null; due: string | null };
/** What is known of one matched item outside this shop. Asked only when this shop has too few. */
export type Elsewhere = {
  /** Free pieces in the business's other shops, and pieces there with no size or colour written. */
  otherShops: number; otherUnsure: number;
  /** A piece exists that nobody can send: held for someone, on its way, damaged. */
  kept: boolean;
  /** Pieces with karigars. Null: not known, because nobody wrote the size or the jobs could not be read. */
  making: number | null; karigars: Karigar[];
  /** An open order typed by hand names no item, so pieces counted with a karigar may not be all of them. */
  unsaid: boolean;
};
type Spot = "here" | "unsure" | "other_shop" | "karigar" | "not_known" | "kept" | "none" | "silent";
export type Found = { spot: Spot; need: number; here: number; short: number; missing: number; waiting: number; karigars: Karigar[] };

const NOTHING: Elsewhere = { otherShops: 0, otherUnsure: 0, kept: false, making: null, karigars: [], unsaid: false };
/** `here`: free pieces in this shop, null when no piece of the item was ever recorded. That is not the same as none. */
export function whereItem(need: number, here: number | null, unsure: number, away: Elsewhere = NOTHING): Found {
  const have = here ?? 0, short = Math.max(need - have, 0), base = { need, here: have, short, missing: 0, waiting: 0, karigars: away.karigars };
  if (here !== null && !short) return { ...base, spot: "here" };
  // A piece nobody wrote a size on may be the one asked for, and may not.
  if (unsure > 0) return { ...base, spot: "unsure" };
  if (away.otherShops >= short) return { ...base, spot: "other_shop" };
  if (away.otherUnsure > 0) return { ...base, spot: "unsure" };
  const left = short - away.otherShops, making = away.making ?? 0;
  if (making >= left) return { ...base, spot: "karigar", waiting: left };
  if (away.making === null || away.unsaid) return { ...base, spot: here === null ? "silent" : "not_known" };
  if (here === null) return { ...base, spot: "silent" };
  if (away.kept) return { ...base, spot: "kept" };
  return { ...base, spot: "none", missing: left - making };
}

const NO_DATE = "no due date";
const weekday = (day: string) => new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: "UTC" }).format(new Date(day + "T00:00:00Z"));
/** "due today", "due Thursday" (within a week), "due 12 Jan", "due 28 Dec, late", "no due date". The last day, when several are out. */
export function dueWords(karigars: Karigar[], now: Date): string {
  if (!karigars.length || karigars.some(one => !one.due || !/^\d{4}-\d{2}-\d{2}/.test(one.due))) return NO_DATE;
  const day = karigars.map(one => one.due!.slice(0, 10)).sort().at(-1)!, noon = day + "T06:30:00Z", ahead = -daysBetween(noon, now);
  return ahead < 0 ? `due ${shortDay(noon, now)}, late` : ahead === 0 ? "due today" : ahead === 1 ? "due tomorrow" : ahead < 7 ? `due ${weekday(day)}` : `due ${shortDay(noon, now)}`;
}
const unique = (karigars: Karigar[]) => [...new Map(karigars.map(one => [`${one.name}|${one.due}`, one])).values()];
export function who(karigars: Karigar[]): string {
  const names = [...new Set(karigars.map(one => one.name))];
  return names.length === 1 ? names[0] ?? "a karigar" : `${names.length} karigars`;
}

/** What is to be sent of each matched item: two lines of one item need their pieces together. */
export function needed(order: OnlineOrder): Map<string, number> {
  const need = new Map<string, number>();
  for (const line of order.lines) if (line.item && line.toSend > 0) need.set(line.item, (need.get(line.item) ?? 0) + line.toSend);
  return need;
}
/** An order this has anything to say about: unsent, and not already waiting for another reason the screen gives. */
export const speaksOf = (order: OnlineOrder) => order.status === "to_send" && !order.waits && !order.tooOld && !order.test;
export function findAll(order: OnlineOrder, away: Map<string, Elsewhere>): Map<string, Found> {
  const line = new Map(order.lines.flatMap(one => one.item ? [[one.item, one] as const] : []));
  return new Map([...needed(order)].map(([item, need]) => [item, whereItem(need, line.get(item)!.inStock, line.get(item)!.unsure, away.get(item))]));
}

const NO_LINES = new Set<string>();
/** A line with something to print or choose (4 · Custom orders keeps which): a plain piece in the shop is not what was ordered. */
const toMake = (line: OnlineLine, custom: Set<string>) => line.toSend > 0 && custom.has(line.id);

/**
 * The words on the order's row. The screen adds how many items it has. Null: nothing certain to say, and the row stays as it was.
 * The worst news comes first. "Can go today" is said only when every single thing to send is matched and counted here.
 */
export function orderWords(order: OnlineOrder, found: Map<string, Found>, now: Date, custom: Set<string> = NO_LINES): string | null {
  if (!speaksOf(order)) return null;
  if (order.lines.some(line => toMake(line, custom))) return "To be made first";
  const all = [...found.values()], of = (spot: Spot) => all.filter(one => one.spot === spot);
  const missing = of("none").reduce((sum, one) => sum + one.missing, 0);
  if (missing) return `No piece anywhere for ${missing}`;
  if (of("not_known").length) return "Not in the shop · karigar not known";
  if (of("kept").length) return "No free piece in the shop";
  const waiting = of("karigar");
  if (waiting.length) {
    const karigars = unique(waiting.flatMap(one => one.karigars)), due = dueWords(karigars, now);
    return `Waits for ${who(karigars)} · ${count(waiting.reduce((sum, one) => sum + one.waiting, 0), "pc", "pcs")}${due === NO_DATE ? "," : ""} ${due}`;
  }
  if (of("other_shop").length) return "In another shop of yours";
  const sure = all.length > 0 && all.every(one => one.spot === "here") && !order.moreLines && order.lines.every(line => line.toSend <= 0 || line.item);
  return sure ? "Can go today" : null;
}

/** What to say of one item on the order, after the number of pieces. Null: the usual stock words stay. */
export function lineWords(line: OnlineLine, found: Found | undefined, now: Date, custom: Set<string> = NO_LINES): string | null {
  if (toMake(line, custom)) return "to be made first";
  if (!found || !line.item || line.toSend <= 0) return null;
  const sent = line.quantity - line.toSend, before = [sent > 0 && `${sent} sent`, found.spot !== "here" && found.here > 0 && `${found.here} in the shop`].filter(Boolean), rest = found.here > 0 ? "the rest " : "";
  const words: Partial<Record<Spot, string>> = {
    here: "in the shop", other_shop: `${rest}in another shop of yours`, karigar: `${rest}with ${who(unique(found.karigars))} · ${dueWords(found.karigars, now)}`,
    not_known: `${found.here ? "" : "none in the shop · "}karigar not known`, kept: "no free piece", none: found.here || found.missing < found.short ? `no piece anywhere for ${found.missing}` : "no piece anywhere",
  };
  return words[found.spot] ? [...before, words[found.spot]].join(" · ") : null;
}
