/**
 * Which pieces of a Threadflo item are the choice an online shop is selling, like "Rust / M".
 *
 * One item can hold several sizes, written on each piece, so a person's match alone is not enough. A piece is what its own label
 * says, or else what its item says. With neither, nobody knows its size: it is "unknown", and never counted for one.
 * Sell refuses the wrong size by the same rule (pieceMatchesRequested).
 */
export type ItemFacts = { size?: unknown; colour?: unknown };
export type Fit = "yes" | "no" | "unknown";

/** What shops write for a piece that comes in one size, like a cap or a dupatta. It names no size. */
const ONE_SIZE = /^(?:(?:one|free)[ -]?size(?: fits (?:all|most))?|default title)$/;
const plain = (value: unknown) => { const text = String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase(); return ONE_SIZE.test(text) ? "" : text; };
const option = (options: Record<string, string>, name: RegExp) => plain(Object.entries(options).find(([key]) => name.test(key))?.[1]);

function fit(piece: unknown, item: unknown, wanted: string): Fit {
  const own = plain(piece), of = plain(item);
  if (own) return own === of || own === wanted || (!of && !wanted) ? "yes" : "no";
  return !wanted || of ? "yes" : "unknown";
}
/** `piece` is a stock row's metadata, `options` the shop's own words for the choice. */
export function pieceFits(piece: Record<string, unknown> | null | undefined, item: ItemFacts | undefined, options: Record<string, string>): Fit {
  const size = fit(piece?.pieceSize || piece?.size, item?.size, option(options, /\bsizes?\b/i)), colour = fit(piece?.pieceColour, item?.colour, option(options, /\bcolou?rs?\b/i));
  return size === "no" || colour === "no" ? "no" : size === "unknown" || colour === "unknown" ? "unknown" : "yes";
}
