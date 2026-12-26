import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { choicesIn, couldBe, newestReading } from "./photo-colour";
import { colourName, inShopWords, valueOf } from "./shop-colours";

/** Kinds of work, in the reader's own terms and in shop words. "Look", because a photo cannot prove how something was made. */
const WORK_NAMES: Record<string, string> = {
  embroidery_like: "Embroidery", metallic_thread_like: "Zari look", woven_pattern_like: "Woven", print_like: "Print", sequin_like: "Sequins",
  bead_like: "Beads", mirror_like: "Mirror work", applique_like: "Applique", cutwork_like: "Cutwork", plain_surface: "Plain",
};
export const PLAIN = "Plain", WORK = Object.values(WORK_NAMES);
export const workName = (value: string) => WORK_NAMES[value] ?? "";
/** The reader's "Not sure" note in the words staff see on the buttons. Any other note is left as it is. */
export const noteInWords = (note: string) => { const values = choicesIn(note); return values.length ? couldBe(values.map((v) => workName(v) || colourName(v))) : note; };

/** What the photo suggests besides the main colour: up to three each, best first. Staff tap the right ones. Nothing here is recorded by itself. */
export type PhotoDetails = { work: string[]; otherColours: string[] };
export const MOST = 3;
export function photoDetails(profile: ClothingProfile, assetId: string, words?: string[] | null): PhotoDetails {
  const main = valueOf(newestReading(profile, assetId, "colour.primary")?.values[0] ?? "");
  return {
    work: (newestReading(profile, assetId, "work.appearance")?.values ?? []).map(workName).filter(Boolean).slice(0, MOST),
    otherColours: (newestReading(profile, assetId, "colour.secondary")?.values ?? []).filter((v) => v !== main).map((v) => inShopWords(v, words)).slice(0, MOST),
  };
}

/** Several choices are kept as plain words with commas, the way staff would type them, so typing and tapping can be mixed. */
export const listed = (text: unknown) => String(text ?? "").split(",").map((word) => word.trim()).filter(Boolean);
export const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const includes = (text: unknown, word: string) => listed(text).some((each) => sameWord(each, word));
const without = (text: unknown, word: string) => listed(text).filter((each) => !sameWord(each, word));

/** Adds the word, or takes it out if it is already there. */
export const toggle = (text: unknown, word: string) => (includes(text, word) ? without(text, word) : [...listed(text), word]).join(", ");
/** The same for work, where Plain and any kind of work rule each other out. What staff typed themselves stays. */
export const toggleWork = (text: unknown, word: string) =>
  toggle(includes(text, word) ? text : listed(text).filter((each) => !(word === PLAIN ? WORK.some((kind) => sameWord(kind, each)) : sameWord(each, PLAIN))).join(", "), word);

/** Sliding on along the colour line changes the colour just added, instead of adding every colour it stops at. */
export function slideTo(text: unknown, last: string, colour: string): { text: string; last: string } {
  const rest = last ? without(text, last) : listed(text), there = rest.some((each) => sameWord(each, colour));
  return { text: (there ? rest : [...rest, colour]).join(", "), last: there ? "" : colour };
}
