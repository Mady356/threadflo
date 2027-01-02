import { COLOUR_WORDS, colourName, knownColour, valueOf } from "@/lib/threadflo/shop-colours";
/**
 * Find from a photo (docs/integrations/photo-search.md). A customer shows a picture on her phone, or the owner sees a piece
 * he might buy, and the app shows the closest pieces the shop has. It only ever proposes: a person picks, and nothing here
 * says that two pieces are the same design. What the screens, the checks and the server share. Pure.
 */
/** Pieces sent to the phone for one search, closest first. Every choice after that is worked out on the phone, so it answers at once. */
export const MOST = 120;
/** A photo as the phone sends it: cropped to the garment and made smaller first. About 1 MB. */
export const PHOTO_MOST = 1_400_000;
/** What was asked for is kept this long, then deleted. */
export const ASKS_KEPT_DAYS = 180;
/** How far back the owner's check looks for what sold. */
export const LOOK_BACK_DAYS = 90;

/** Who may use the owner's check and see what customers showed: the people who run the shop. Anyone who sells may search. */
export const mayCheckPieces = (role: string | undefined) => ["owner", "admin", "manager"].includes(role || "");

/** One piece of the shop's stock that a search found. */
export type Piece = {
  id: string; /** The design its colours belong to. */ design: string; name: string;
  /** As the shop wrote them. */ kind: string; colour: string; fabric: string; work: string[];
  price: number | null; /** Where the sale is being made, and the shop's other places. */ here: number; elsewhere: number;
  /** Our own signed-in address. */ photo: string | null;
  /** How close its picture is, 0 to 1: as it is, and with the colour taken out. Null when that one was not made. */
  near: number | null; shape: number | null;
};
/** What the app worked out about her photo by itself. A guess, kept apart from what staff chose. */
export type Read = { colour: string };
/**
 * What she says she wants, as staff tap it. `colour` is "photo" for the colours in her photo, "any" when the colour does
 * not matter, or the colours she named.
 */
export type Wish = { kind: string; colour: "photo" | "any" | string[]; fabric: string[]; work: string[]; max: number | null; here: boolean };
export const NO_WISH: Wish = { kind: "", colour: "photo", fabric: [], work: [], max: null, here: false };
export type Outcome = "shown" | "liked" | "nothing";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The app's own colour values, such as "red" and "gold_tone", in the order they sit on the colour line. */
export const COLOURS = [...new Set(COLOUR_WORDS.map(([, value]) => value))];
const isColour = (value: string) => COLOURS.includes(value);
/** The app's own value for a colour the shop wrote, or nothing for a word it does not know ("As per photo", a code). */
export const colourOf = (word: string) => (isColour(word) ? word : knownColour(word) ? valueOf(word) : "");
/** The colour to draw beside one of the app's values. */
export const swatchOf = (value: string) => (COLOUR_WORDS.find(([word, own]) => own === value && same(word, colourName(value))) ?? COLOUR_WORDS.find(([, own]) => own === value))?.[2] ?? "";
export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
export const plural = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
export const times = (n: number) => (n === 1 ? "once" : `${n.toLocaleString("en-IN")} times`);

/** Whether a piece is what she asked for. `skip` leaves one question out, to count what each answer to it would give. */
export function matches(p: Piece, w: Wish, skip: "" | "kind" | "colour" | "fabric" | "work" = ""): boolean {
  if (skip !== "kind" && w.kind && !same(p.kind, w.kind)) return false;
  if (w.max !== null && (p.price === null || p.price > w.max)) return false;
  if (w.here && p.here <= 0) return false;
  if (skip !== "colour" && Array.isArray(w.colour) && w.colour.length && !w.colour.includes(colourOf(p.colour))) return false;
  if (skip !== "fabric" && w.fabric.length && !w.fabric.some((f) => same(f, p.fabric))) return false;
  if (skip !== "work" && w.work.length && !w.work.some((k) => p.work.some((own) => same(own, k)))) return false;
  return true;
}
/** True once she has asked for something that leaves pieces out. "Any colour" only changes the order. */
export const narrowed = (w: Wish) => Boolean(w.kind || w.max !== null || w.here || (Array.isArray(w.colour) && w.colour.length) || w.fabric.length || w.work.length);
/**
 * How close a piece is to what she showed. With the photo's own colours wanted, colour counts. Once she names another
 * colour, or says any colour will do, only the design counts. The 6 to 4 split is a first guess and has not been measured.
 */
export function closeness(p: Piece, w: Wish): number {
  const near = p.near ?? p.shape ?? 0, shape = p.shape ?? p.near ?? 0;
  return w.colour === "photo" ? 0.6 * near + 0.4 * shape : shape;
}
/**
 * How close a piece is for the owner asking "do I have this already?": the design counts most and its colour after, so the
 * same piece comes first, then the same design in another colour, then other designs. The 7 to 3 split is a first guess too.
 */
export const likeness = (p: Pick<Piece, "near" | "shape">) => 0.7 * (p.shape ?? p.near ?? 0) + 0.3 * (p.near ?? p.shape ?? 0);
const order = (w: Wish) => (a: Piece, b: Piece) => closeness(b, w) - closeness(a, w) || Number(b.here > 0) - Number(a.here > 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
/** The pieces that fit, closest first. Between two as close as each other, the one that is here comes first. */
export const ranked = (pieces: Piece[], w: Wish) => pieces.filter((p) => matches(p, w)).sort(order(w));
/**
 * How much of what she asked for a piece has. The kind counts for more than everything else together: someone who wants a
 * lehenga is not helped by a saree in the right colour. Being here counts least, since a piece in another place can be
 * fetched. The weights are a first guess and have not been measured.
 */
const met = (p: Piece, w: Wish) =>
  16 * Number(Boolean(w.kind) && same(p.kind, w.kind)) + 2 * Number(w.max !== null && p.price !== null && p.price <= w.max) + 2 * Number(Array.isArray(w.colour) && w.colour.includes(colourOf(p.colour)))
  + 2 * Number(w.fabric.some((f) => same(f, p.fabric))) + 2 * Number(w.work.some((k) => p.work.some((own) => same(own, k)))) + Number(w.here && p.here > 0);
/**
 * What the screen shows. When pieces fit all she asked, those. When none does, the screen is not left empty: it shows the
 * pieces that have the most of what she asked, closest first, and `fits` is 0 so the screen can say that none fits it all.
 */
export function shown(pieces: Piece[], w: Wish): { pieces: Piece[]; fits: number } {
  const fit = ranked(pieces, w); if (fit.length || !pieces.length) return { pieces: fit, fits: fit.length };
  const most = Math.max(...pieces.map((p) => met(p, w)));
  return { pieces: pieces.filter((p) => met(p, w) === most).sort(order(w)), fits: 0 };
}

export type Choice = { value: string; label: string; count: number };
/** What the shop has for each thing she could ask for next, so staff can answer "do you have it in green?" before she finishes asking. */
export type Choices = { kinds: Choice[]; colours: Choice[]; fabrics: Choice[]; work: Choice[]; total: number; low: number | null; high: number | null; here: number; elsewhere: number };
function tally(pieces: Piece[], values: (p: Piece) => string[], label: (value: string) => string): Choice[] {
  const found = new Map<string, Choice>();
  for (const p of pieces) for (const raw of new Set(values(p).map((v) => v.trim()).filter(Boolean))) {
    const key = raw.toLowerCase(), had = found.get(key);
    if (had) had.count++; else found.set(key, { value: raw, label: label(raw), count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
export function choices(pieces: Piece[], w: Wish): Choices {
  const fit = pieces.filter((p) => matches(p, w)), prices = fit.flatMap((p) => (p.price === null ? [] : [p.price])), as = (v: string) => v;
  return {
    kinds: tally(pieces.filter((p) => matches(p, w, "kind")), (p) => [p.kind], as),
    colours: tally(pieces.filter((p) => matches(p, w, "colour")), (p) => [colourOf(p.colour)], colourName),
    fabrics: tally(pieces.filter((p) => matches(p, w, "fabric")), (p) => [p.fabric], as),
    work: tally(pieces.filter((p) => matches(p, w, "work")), (p) => p.work, as),
    total: fit.length, low: prices.length ? Math.min(...prices) : null, high: prices.length ? Math.max(...prices) : null,
    here: fit.filter((p) => p.here > 0).length, elsewhere: fit.filter((p) => p.here <= 0 && p.elsewhere > 0).length,
  };
}
/**
 * The line above the pieces. They are only the closest the shop has, so a number is given as "3 of 40 fit" and never as
 * "3 pieces like this": how alike they are is for the person looking to judge.
 */
export function summary(c: Choices, w: Wish, of: number): string {
  if (!of) return "Nothing to show";
  if (!narrowed(w)) return `${plural(of, "piece")}, closest first`;
  if (!c.total) return "None fit all of that. Showing the closest.";
  const price = c.low === null ? "" : c.low === c.high ? rupees(c.low) : `${rupees(c.low)} to ${rupees(c.high!)}`;
  const place = c.elsewhere ? (c.here ? `${c.here} here, ${c.elsewhere} in another place` : "All in another place") : "";
  return [`${c.total.toLocaleString("en-IN")} of ${of.toLocaleString("en-IN")} fit`, price, place].filter(Boolean).join(" · ");
}
const STEPS = [500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000, 50000, 75000, 100000, 150000, 200000, 500000];
/**
 * Price limits worth offering: up to three that split the pieces she could still have, and her own budget when the visit
 * has one. Each comes with how many pieces it would leave.
 */
export function priceSteps(pieces: Piece[], w: Wish, budget: number | null = null): { value: number; count: number }[] {
  const prices = pieces.filter((p) => matches(p, { ...w, max: null })).flatMap((p) => (p.price === null ? [] : [p.price])).sort((a, b) => a - b);
  const under = (value: number) => prices.filter((p) => p <= value).length, steps = new Set<number>();
  for (const part of [0.25, 0.5, 0.75]) { const price = prices[Math.floor(prices.length * part)], step = STEPS.find((s) => s >= price); if (step && under(step) < prices.length) steps.add(step); }
  if (budget !== null && Number.isFinite(budget) && budget > 0 && budget < 1e8) steps.add(Math.round(budget));
  if (w.max !== null) steps.add(w.max);
  return [...steps].sort((a, b) => a - b).map((value) => ({ value, count: under(value) }));
}
/**
 * The colour most of the closest pieces share, when three of the five closest agree. It comes from the shop's own records of
 * those pieces, not from reading her photo, and it is only a guess at what she showed.
 */
export function likelyColour(pieces: Piece[]): string {
  const closest = pieces.filter((p) => p.near !== null && colourOf(p.colour)).sort((a, b) => b.near! - a.near! || a.id.localeCompare(b.id)).slice(0, 5), counts = new Map<string, number>();
  for (const p of closest) counts.set(colourOf(p.colour), (counts.get(colourOf(p.colour)) ?? 0) + 1);
  const [top] = [...counts].sort((a, b) => b[1] - a[1]);
  return top && top[1] >= 3 ? top[0] : "";
}
/** The other colours of the same design that the shop has. These are facts from its own list, not a guess from a picture. */
export const sameDesign = (pieces: Piece[], piece: Pick<Piece, "id" | "design">) => pieces.filter((p) => p.design === piece.design && p.id !== piece.id);
export const placeWords = (p: Pick<Piece, "here" | "elsewhere">) => (p.here > 0 ? `${p.here.toLocaleString("en-IN")} here` : p.elsewhere > 0 ? "In another place" : "None left");

/** What she asked for in a few words: "Lehenga · Green · Zari look · up to ₹8,000". */
export function wishWords(w: Wish, read: Read | null): string {
  const colour = w.colour === "any" ? "Any colour" : w.colour === "photo" ? (read?.colour ? colourName(read.colour) : "") : w.colour.map(colourName).join(" or ");
  return [w.kind, colour, ...w.fabric, ...w.work, w.max === null ? "" : `up to ${rupees(w.max)}`].filter(Boolean).join(" · ");
}
/** The line offered for the visit when nothing fits, beside the requests staff type themselves. Staff can change it before it is kept. */
export const requestText = (w: Wish, read: Read | null) => { const words = wishWords(w, read); return `Showed a photo${words ? `: ${words}` : ""}. Nothing like it in the shop.`; };

const words = (value: unknown, most: number, length: number) => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string").map((v) => v.trim().slice(0, length)).filter(Boolean))].slice(0, most) : []);
/** What a phone sent, made safe to keep. Anything odd becomes "no wish" for that part. */
export function wishFrom(value: unknown): Wish {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>, named = words(v.colour, 6, 30).filter(isColour), max = typeof v.max === "number" && Number.isFinite(v.max) && v.max > 0 && v.max < 1e8 ? Math.round(v.max) : null;
  return { kind: typeof v.kind === "string" ? v.kind.trim().slice(0, 60) : "", colour: v.colour === "any" ? "any" : named.length ? named : "photo", fabric: words(v.fabric, 6, 40), work: words(v.work, 6, 40), max, here: v.here === true };
}
export const readFrom = (value: unknown): Read | null => {
  const v = (value && typeof value === "object" ? value : null) as Record<string, unknown> | null;
  return v && typeof v.colour === "string" && isColour(v.colour) ? { colour: v.colour } : null;
};

export type AskedGroup = { words: string; asked: number; nothing: number };
/**
 * What customers showed lately, by kind and colour: how often, and how often the shop had nothing like it. A colour she
 * named is written as it is. One the app guessed from the closest pieces is written as "looks red", so nobody takes it for
 * something staff said.
 */
export function groupAsks(asks: { read: Read | null; wish: Wish; outcome: Outcome }[]): AskedGroup[] {
  const groups = new Map<string, AskedGroup>();
  for (const a of asks) {
    const colour = Array.isArray(a.wish.colour) ? a.wish.colour.map(colourName).join(" or ") : a.wish.colour === "photo" && a.read?.colour ? `looks ${colourName(a.read.colour).toLowerCase()}` : "";
    const words = [a.wish.kind, colour].filter(Boolean).join(" · "), label = words ? words.charAt(0).toUpperCase() + words.slice(1) : "Not said", key = label.toLowerCase(), group = groups.get(key) ?? { words: label, asked: 0, nothing: 0 };
    group.asked++; if (a.outcome === "nothing") group.nothing++; groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.nothing - a.nothing || b.asked - a.asked || a.words.localeCompare(b.words));
}
export type AskedLately = { days: number; asked: number; nothing: number; groups: AskedGroup[] };

/** A piece the shop has that is close to the one the owner is looking at, with what happened to it. */
export type Have = Piece & { /** The day it came into the records. */ since: string | null; /** Pieces of it sold in the days looked back. */ sold: number; /** Only for people who may see buying prices. */ paid: number | null; paidOn: string | null };
export type Checked = { have: Have[]; days: number; costs: boolean; ready: number };
/** What a search answers. `ask` is the record of this ask, to say later how it went. */
export type Found = { ask: string | null; pieces: Piece[]; read: Read | null; /** Photos of the branch that are ready to be searched. */ ready: number };
/**
 * Pieces like one of the shop's own. `design` is that item's design, whose colours come first. `source` is null when the
 * item itself cannot be sold, such as a design that is sold as its colours. `photo` is the picture the others were compared
 * with: the item's own, or its design's, or one of its colours' when neither has one.
 */
export type Liked = { source: Piece | null; design: string; photo: string | null; pieces: Piece[]; ready: number };
export type Prepared = { ready: number; made: number; /** Where to go on from, or null when every item has been looked at. */ next: number | null; looked: number };
export type PhotoSearchChange =
  | { do: "find"; location: string; photo: string }
  | { do: "like"; location: string; product: string }
  | { do: "said"; ask: string; wish: Wish; outcome: Outcome; shown: number }
  | { do: "prepare"; from?: number }
  | { do: "check"; photo: string };

/** The part of a photo to keep, as fractions of its width and height. */
export type Box = { x: number; y: number; w: number; h: number };
export type Handle = "move" | "nw" | "ne" | "sw" | "se";
/** Where the box starts: most of the photo, so a phone's frame and the table around it fall outside. */
export const START_BOX: Box = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
const SMALLEST = 0.15, within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** The box after a finger moved it, or one of its corners, by a fraction of the photo. It never leaves the photo and never closes up. */
export function movedBox(b: Box, handle: Handle, dx: number, dy: number): Box {
  if (handle === "move") return { ...b, x: within(b.x + dx, 0, 1 - b.w), y: within(b.y + dy, 0, 1 - b.h) };
  let left = b.x, top = b.y, right = b.x + b.w, bottom = b.y + b.h;
  if (handle === "nw" || handle === "sw") left = within(left + dx, 0, right - SMALLEST); else right = within(right + dx, left + SMALLEST, 1);
  if (handle === "nw" || handle === "ne") top = within(top + dy, 0, bottom - SMALLEST); else bottom = within(bottom + dy, top + SMALLEST, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}
