/**
 * Asking for a piece that is sold out: the limits, the words and what the owner sees, with no database, network or screen here.
 * Taps are counted without a person. A number is kept only when a shopper types it. docs/agents/sold-out-pieces.md
 */
import { dayText, NotRight, phoneOf, waLink } from "./rules";

/** What one shop, one visitor and one phone number may add. A shop's day stops there, so nobody can fill an owner's list. */
export const ASK = { dayTaps: 20_000, dayAsks: 300, visitorTaps: 200, visitorAsks: 10, phoneAsks: 10, pieces: 2_000 };
/** Said on the page and to the owner. The database deletes by the same number (sold_out_clean). */
export const KEEP_DAYS = 60;
/** Fewer than this in a week says nothing, so nothing is said. Somebody waiting always counts. */
export const LEAST = 3;
/** Shopify's own number for one size of one piece. */
export const VARIANT = /^[1-9]\d{0,19}$/;

/** A shopper's own number. An Indian one has to be a mobile, or WhatsApp cannot reach it. */
export function shopperPhone(value: unknown) {
  const full = phoneOf(value);
  if (!full || (full.startsWith("91") && !/^91[6-9]\d{9}$/.test(full))) throw new NotRight("That WhatsApp number does not look complete.");
  return full;
}

/** One size as the database gives it. Its words come from the shop's Shopify, and are blank until they have been read once. */
export type Row = {
  variant: string; product: string | null; handle: string | null; title: string | null; choice: string | null; bySize: boolean; onSale: boolean | null; pieces: number | null; missing: boolean;
  readAt: string | null; stopped: boolean; /** Not made again in any size. */ whole: boolean; /** Times a shopper picked it in the last 7 days. */ week: number; /** Times its page opened with it showing. */ opens: number;
  asks: { id: string; phone: string; askedAt: string; messagedAt: string | null }[];
};
/** What Shopify says about one size. */
export type Size = { variant: string; product: string; handle: string; title: string; choice: string; bySize: boolean; onSale: boolean; pieces: number | null };

const SIZED = /\b(sizes?|colou?rs?|shades?|lengths?|age|waist|chest|bust|fit)\b/i;
/** "in XL" and "in Maroon / XL" read right. "in Custom" does not, so only sizes and colours are said that way. */
export const isBySize = (options: string[]) => options.length > 0 && options.every((name) => SIZED.test(name));
/** The piece, with the size asked for: "Maroon Silk Lehenga Set in XL", "Pookie cap (Custom)", "Classic Cap". */
export const named = ({ title, choice, bySize }: Pick<Row, "title" | "choice" | "bySize">) => `${title ?? ""}${choice ? (bySize ? ` in ${choice}` : ` (${choice})`) : ""}`;

const count = (n: number) => n.toLocaleString("en-IN");
const times = (verb: string, n: number) => (n === 1 ? `${verb} once this week` : `${verb} ${count(n)} times this week`);
const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);
export const waitingIn = (row: Pick<Row, "asks">) => row.asks.filter((a) => !a.messagedAt).length;
/** What can honestly be said about one size. Picking a size says which one was wanted. Opening a page does not, so then no size is named. */
export function wanted(row: Pick<Row, "choice" | "week" | "opens" | "asks">): { choice: string; words: string } {
  const choice = row.choice ?? "", asked = row.asks.length > 0, picked = row.week > 0 && (asked || row.week >= LEAST || row.opens < LEAST);
  return choice && (asked || picked) ? { choice, words: picked ? times("tapped", row.week) : "" } : { choice: "", words: row.opens ? times("opened", row.opens) : "" };
}
const enough = (row: Row) => row.onSale !== true && (row.week >= LEAST || row.opens >= LEAST);
/** Worth a line: somebody is waiting, or enough people wanted it and it is still sold out. A piece the owner has given up on, or one Shopify does not know, is not. */
export const worthSaying = (row: Row) => !row.stopped && !row.missing && row.title !== null && (waitingIn(row) > 0 || enough(row));
/** The one line on the item: "4 waiting for XL · tapped 23 times this week". Null when there is nothing worth saying. */
export function itemLine(rows: Row[]): string | null {
  const said = rows.filter(worthSaying); if (!said.length) return null;
  const sum = (of: (r: Row) => number) => said.reduce((n, r) => n + of(r), 0), sizes = (some: Row[]) => { const all = some.map((r) => wanted(r).choice).filter(Boolean); return all.length > 3 ? `${all.length} sizes` : list(all); };
  const waiting = sum(waitingIn), week = sum((r) => (r.choice ? r.week : 0)), opens = sum((r) => r.opens), which = sizes(said), back = said.filter((r) => r.onSale === true);
  const words = back.length ? `${back.length < said.length ? `${sizes(back)} ` : ""}on your store again` : week >= LEAST ? times("tapped", week) : opens >= LEAST ? times("opened", opens) : "";
  return waiting ? [`${count(waiting)} waiting${which ? ` for ${which}` : ""}`, words].filter(Boolean).join(" · ") : `${which ? `${which} ` : ""}${words}`.replace(/^o/, "O");
}

/** What the owner sends, from their own WhatsApp. Threadflo opens it and sends nothing. */
export function messageFor(shop: string, row: Pick<Row, "title" | "choice" | "bySize">, back: boolean, url: string | null) {
  const asked = `Namaste from ${shop}. You asked us for the ${named(row)}`;
  return back ? `${asked}. It is here again${url ? `: ${url}` : "."}` : `${asked} on our website. `;
}

/** What Threadflo knows about the item this size is matched to. Null parts are not known, and are not shown. */
export type Facts = {
  item: string; entity: string; /** Pieces of this very size free to sell. */ shop: number | null; planned: number; making: number;
  /** The item holds every size, so what is being made cannot be said for one. */ allSizes: boolean;
  made: { pieces: number; days: number | null } | null; bought: { pieces: number; day: string | null; supplier: string | null } | null;
};
const pcs = (n: number) => `${count(n)} ${n === 1 ? "pc" : "pcs"}`;
/** Plain rows for the page, in the order an owner decides: how many are left, how many are coming, how long it takes. */
export function factRows(facts: Facts | null): { label: string; value: string }[] {
  if (!facts) return [];
  const all = facts.allSizes ? ", all sizes" : "";
  return [
    ...(facts.shop === null ? [] : [{ label: "In the shop", value: pcs(facts.shop) }]),
    { label: `With a karigar${all}`, value: pcs(facts.making) }, ...(facts.planned ? [{ label: `Planned${all}`, value: pcs(facts.planned) }] : []),
    ...(facts.made ? [{ label: `Last made${all}`, value: `${pcs(facts.made.pieces)}${facts.made.days ? ` in ${facts.made.days} ${facts.made.days === 1 ? "day" : "days"}` : ""}` }] : []),
    ...(facts.bought && !facts.made ? [{ label: "Last bought", value: [pcs(facts.bought.pieces), facts.bought.supplier, facts.bought.day && dayText(facts.bought.day)].filter(Boolean).join(", ") }] : []),
  ];
}
/** A piece that has only ever come from a supplier is not made here, so the page does not offer to make it. */
export const madeHere = (facts: Facts | null) => !facts || Boolean(facts.made || facts.making || facts.planned || !facts.bought);

export type Waiting = { id: string; phone: string; asked: string; messaged: boolean; /** More are waiting than came back. */ ifLeft: boolean; href: string };
export type Asked = {
  variant: string; product: string; title: string; /** The size asked for. Blank when it comes one way only, or when nobody said which size. */ choice: string; bySize: boolean; /** It comes in sizes, and this is about all of them. */ whole: boolean;
  line: string; week: number; opens: number; waiting: number; people: Waiting[]; stopped: boolean; back: boolean; left: number | null; url: string | null; siblings: string[];
};
export type SoldOut = {
  /** The shop is connected to Shopify, and it is the store this was switched on for. */ connected: boolean; live: boolean; shop: string; address: string; editor: string | null;
  /** A page of the store has used it, so the block is really there. */ seen: boolean; waiting: number; pieces: Asked[]; stopped: Asked[];
  /** Shopify could not be read just now, so names and stock are from the last time. */ stale: boolean;
};

export function askedPiece(row: Row, rows: Row[], shop: string, address: string): Asked {
  const url = row.handle && address ? `https://${address}/products/${row.handle}?variant=${row.variant}` : null, back = row.onSale === true && !row.missing, waiting = waitingIn(row), // A store that sells on past zero has no number to go by.
    left = back && row.pieces !== null && row.pieces > 0 ? row.pieces : null;
  let place = 0;
  const people = row.asks.map((a): Waiting => {
    const messaged = a.messagedAt !== null, turn = messaged ? 0 : ++place;
    return { id: a.id, phone: `•••• ${a.phone.slice(-4)}`, asked: dayText(a.askedAt), messaged, ifLeft: left !== null && turn > left, href: waLink(a.phone, messageFor(shop, row, back, url)) ?? "" };
  });
  const { choice, words } = !row.stopped ? wanted(row) : row.whole && row.choice ? { choice: "", words: row.bySize ? "Every size" : "Every choice" } : { choice: row.choice ?? "", words: "" };
  return {
    variant: row.variant, product: row.product ?? "", title: row.title ?? "", choice, bySize: row.bySize, whole: Boolean(row.choice) && !choice, week: choice ? row.week : 0, opens: row.opens, waiting, people, stopped: row.stopped, back, left, url,
    line: [choice, words].filter(Boolean).join(" · ").replace(/^o/, "O"), siblings: rows.filter((r) => r !== row && r.product !== null && r.product === row.product && worthSaying(r)).map((r) => r.variant),
  };
}
export type ShopRow = { shop: string; domains: string[]; live: boolean };
export function soldOutView(input: { rows: Row[]; shopRow: ShopRow | null; connection: { account_id: string; account_name: string | null } | null; clientId?: string; stale?: boolean }): SoldOut {
  const { rows, shopRow, connection, clientId = "", stale = false } = input, connected = Boolean(connection && (!shopRow || shopRow.shop === connection.account_id)), shop = connection?.account_name || connection?.account_id || "", address = shopRow?.domains[0] ?? connection?.account_id ?? "";
  const all = rows.filter((r) => r.title !== null && (!r.missing || r.asks.length > 0)), piece = (r: Row) => askedPiece(r, rows, shop, address);
  return {
    connected, live: Boolean(shopRow?.live && connected), shop, address, seen: rows.length > 0, waiting: all.filter((r) => !r.stopped).reduce((n, r) => n + waitingIn(r), 0),
    pieces: all.filter((r) => !r.stopped && (r.asks.length > 0 || enough(r))).map(piece), stopped: all.filter((r) => r.stopped).map(piece), stale,
    editor: connection && clientId ? `https://${connection.account_id}/admin/themes/current/editor?context=apps&activateAppId=${clientId}/agent` : null,
  };
}
