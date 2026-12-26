/**
 * Colour words Indian shops use, side by side as they sit on the colour line. Each row: the word, the app's own value for it, its colour on
 * the line, what Jev is told it means, and other names or spellings a shop may use. A word that is not here can still be typed and saved;
 * the photo reader just never offers it.
 */
export const COLOUR_WORDS: [word: string, value: string, swatch: string, told: string, also?: string][] = [
  ["White", "white", "#fafafa", "Pure or bright white."],
  ["Ivory", "ivory", "#faf5e6", "White with a warm tint.", "off white, offwhite, half white, cream, creme"],
  ["Beige", "beige", "#e1cdaa", "Pale brown, like sand.", "fawn, biscuit, skin, nude, chiku, chikoo, sand"],
  ["Gold", "gold_tone", "#d4af37", "The cloth itself looks gold.", "golden, antique gold"],
  ["Mustard", "mustard", "#d2aa28", "Dark, brownish yellow.", "mustard yellow, musturd"],
  ["Yellow", "yellow", "#f5d728", "Clear yellow.", "haldi, haldi yellow"],
  ["Lemon", "yellow", "#f2ee76", "Pale, slightly green yellow.", "lemon yellow"],
  ["Peach", "peach", "#fabea0", "Pale pinkish orange.", "peech"],
  ["Gajri", "peach", "#f47c68", "Strong pinkish orange, like a carrot.", "gajari, gajri pink, coral, carrot"],
  ["Orange", "orange", "#f0781e", "Orange.", "kesari, kesariya, saffron"],
  ["Rust", "orange", "#b4532a", "Dark reddish orange, like rusted iron.", "rust orange, brick, brick red"],
  ["Copper", "copper_tone", "#b87333", "The cloth itself looks copper."],
  ["Brown", "brown", "#784b28", "Brown.", "coffee, coffee brown, chocolate, chocolate brown, tan"],
  ["Maroon", "maroon", "#800020", "Dark red with some brown in it.", "marroon, maroom, meroon, mehroon, mahroon"],
  ["Wine", "maroon", "#5e1a35", "Dark purplish red, like red wine.", "wine red, burgundy"],
  ["Red", "red", "#c81e28", "Clear, bright red.", "tomato, tomato red, cherry red"],
  ["Rani", "pink", "#cf1f74", "Rani pink: a strong, deep magenta pink.", "rani pink, magenta, fuchsia, fuschia, hot pink"],
  ["Pink", "pink", "#f082aa", "Pink, from pale to strong.", "baby pink, light pink, gulabi, rose, rose pink"],
  ["Onion", "pink", "#c58a8f", "Dusty, brownish pink, like onion skin.", "onion pink, dusty pink, dusty rose"],
  ["Mauve", "lavender", "#b58aa5", "Pale, greyish pink-purple.", "mauv, mov"],
  ["Lavender", "lavender", "#beaae1", "Pale purple.", "lavendar, lilac"],
  ["Purple", "purple", "#6e288c", "Purple.", "violet, jamun, jamuni, jamni, baingani"],
  ["Navy", "navy", "#141e5a", "Very dark blue.", "navy blue, nevy blue, ink blue, midnight blue"],
  ["Royal blue", "blue", "#1c39bb", "Strong, deep, bright blue.", "royal"],
  ["Blue", "blue", "#2850c8", "Blue."],
  ["Sky blue", "blue", "#87bfe8", "Pale, clear blue, like the sky.", "sky, light blue, baby blue, powder blue"],
  ["Firozi", "blue", "#14b5c6", "Bright greenish blue, like turquoise.", "firoji, feroza, firoza, ferozi, turquoise, aqua"],
  ["Teal", "teal", "#008080", "Dark greenish blue.", "teal blue, teal green, rama, rama green, rama blue, peacock, peacock blue, peacock green, morpich"],
  ["Sea green", "green", "#5fb8a0", "Pale bluish green.", "c green"],
  ["Pista", "green", "#bcd9a2", "Pale, soft yellowish green, like pistachio.", "pista green, pistachio, mint, mint green, light green"],
  ["Parrot green", "green", "#6cbf2a", "Bright yellowish green.", "parrot, lime green"],
  ["Green", "green", "#28963c", "Green."],
  ["Bottle green", "green", "#0d4b35", "Very dark green, like a glass bottle.", "bottle, dark green"],
  ["Olive", "green", "#6e6b2b", "Dull, brownish green.", "olive green, mehendi, mehndi, mehandi, mehendi green, henna"],
  ["Black", "black", "#141414", "Black."],
  ["Grey", "grey", "#808080", "Grey.", "gray, charcoal, ash, steel grey"],
  ["Silver", "silver_tone", "#bebec3", "The cloth itself looks silver."],
  ["Multicolour", "multicolour", "linear-gradient(90deg,#c81e28,#f5d728,#28963c,#2850c8)", "Several colours, with no main one.", "multi, multicolor, multi color, mix, mixed"],
];
const NAMES: Record<string, string> = { gold_tone: "Gold", silver_tone: "Silver", copper_tone: "Copper" };
/** One of the app's own values in plain words. */
export const colourName = (value: string) => NAMES[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");

const tidy = (word: string) => word.toLowerCase().replace(/[^a-z]+/g, " ").trim().replace(/ colou?r$/, "");
const PLACES = new Map(COLOUR_WORDS.flatMap(([word, , , , also], place) => [word, ...(also?.split(", ") ?? [])].map((each) => [tidy(each), place] as const)));
const placeOf = (word: string) => PLACES.get(tidy(word)) ?? -1;
export const knownColour = (word: string) => placeOf(word) >= 0;
/** The app's own value for a shop's word, which is what goes on the item. One of the app's values comes back as it is. */
export const valueOf = (word: string) => COLOUR_WORDS[placeOf(word)]?.[1] ?? word;
export const toldOf = (word: string) => COLOUR_WORDS[placeOf(word)]?.[3] ?? word;

export type SavedColour = { item: string; colour: string | null };
/** Plain colours any shop meets sooner or later, so a new colour in the shop always has something close. */
const BASIC = ["White", "Gold", "Yellow", "Orange", "Brown", "Red", "Pink", "Purple", "Blue", "Green", "Black", "Grey"].map(placeOf);
const ENOUGH = 25, MORE = 12, MANY = placeOf("Multicolour");
/**
 * The shop's own colour words, as it spells them, from what its items already say: the plain colours and up to twelve more it uses most.
 * Always one of the names in the table above, so nothing staff typed freely is ever sent to the reader.
 * Null until 25 items have a colour the app knows; the reader's own list is used until then.
 * On 230 photos of one shop (26 Dec 2026) the shop's exact word was in front of staff on 55% with our list, on 68% and 74% with words from
 * 25 of its other items, and on 79% with words from 434. Ten items were too few to help, and adding words to our own list did not help.
 */
export function shopWords(saved: Iterable<SavedColour>): string[] | null {
  const uses = new Map<number, Map<string, number>>(), counted = new Set<string>();
  for (const { item, colour } of saved) {
    const place = placeOf(colour ?? ""), once = `${item} ${place}`; if (place < 0 || counted.has(once)) continue;
    const word = tidy(colour!), spellings = uses.get(place) ?? new Map<string, number>();
    counted.add(once); uses.set(place, spellings.set(word, (spellings.get(word) ?? 0) + 1));
  }
  if (counted.size < ENOUGH) return null;
  const often = (place: number) => [...uses.get(place)!.values()].reduce((sum, n) => sum + n, 0);
  const more = [...uses.keys()].filter((place) => place !== MANY && !BASIC.includes(place)).sort((a, b) => often(b) - often(a) || a - b).slice(0, MORE);
  return [...BASIC, ...more].sort((a, b) => a - b).map((place) => {
    const word = [...(uses.get(place) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0]; return word ? word.charAt(0).toUpperCase() + word.slice(1) : COLOUR_WORDS[place][0];
  });
}
/** One of the app's colours the way this shop writes it: "Golden" for Gold, "Off white" for Ivory. */
export function inShopWords(value: string, words?: string[] | null) { const ours = colourName(value), place = placeOf(ours); return (place >= 0 && words?.find((word) => placeOf(word) === place)) || ours; }

export type LineStop = { value: string; swatch: string; label?: string };
const stop = (place: number, value = COLOUR_WORDS[place][0]): LineStop => ({ value, swatch: COLOUR_WORDS[place][2], ...(place === MANY ? { label: "Many" } : {}) });
/** Every main colour the photo reader can give, neighbours side by side, for staff to slide along. */
export const COLOUR_LINE: readonly LineStop[] = COLOUR_WORDS.flatMap(([word, value], place) => word === colourName(value) ? [stop(place)] : []);
/** The same line in the shop's own words, once it has enough of them. */
export const lineOf = (words?: string[] | null): readonly LineStop[] => words?.length ? [...words.map((word) => stop(placeOf(word), word)), stop(MANY)] : COLOUR_LINE;
/** Where a colour sits on the line, or its closest neighbour when the line does not have it. -1 for a word the app does not know. */
export function placeOnLine(colour: string, line: readonly LineStop[] = COLOUR_LINE) {
  const place = placeOf(colour); if (place < 0) return -1;
  const away = (at: LineStop) => Math.abs(placeOf(at.value) - place) + (valueOf(at.value) === valueOf(colour) ? 0 : 0.5);
  return line.reduce((best, at, index) => away(at) < away(line[best]) ? index : best, 0);
}
