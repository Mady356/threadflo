import { CLASSIFICATION_ENDPOINT } from "@/lib/vision/category/classification-provider";
import { providerImage } from "@/lib/vision/caps/jev";
import { couldBe, looksLike } from "@/lib/threadflo/photo-colour";
import { MOST } from "@/lib/threadflo/photo-details";
import { toldOf, valueOf } from "@/lib/threadflo/shop-colours";
import type { PhotoAnswer, PhotoField } from "./photo-reading";

/**
 * Pinned, because scores move between versions. On 230 shop photos (26 Dec 2026) 1.16 got 180 main colours right and 1.14 got 178,
 * at the same list price. TypeSafe supports 1.16 until at least December 2028.
 */
export const JEV_PHOTO_MODEL = "jev-1.16.0";
/** Below this an answer is left out, except the details staff choose themselves. */
export const JEV_MINIMUM = 0.5;
/**
 * At or above this Jev's main colour is one suggestion. Below it staff get a short choice. On the same 230 photos it was right 104 of 116
 * times at 0.8 or more and 76 of 114 below, and the right colour was one tap away on 204. 1.16 is surer of itself than 1.14, where the
 * mark was 0.7, so measure again when the version changes. A second model got few more of the unsure ones right, so a person is asked.
 */
export const JEV_SURE = 0.8;
const MAIN = "colour.primary", OTHER_COLOUR = "colour.secondary", WORK = "work.appearance";
/** Staff tap every work and other colour that is right. Guesses Jev gave under a 5% chance matched another reader no more often than chance, so they are not shown. */
const STAFF_PICK = new Set([OTHER_COLOUR, WORK]), WORTH_SHOWING = 0.1;
/** Without this Jev 1.14 gave the main colour again as the other colour on 198 of the 230 photos. With it 1.16 does so on about 10, and those guesses are dropped. */
const NOT_THE_MAIN = " The main colour is the one covering most of the cloth. Do NOT give the main colour here. Give the next most visible colour, the one used for the border, the pallu, the pattern or the thread work. It must be a different colour from the main one.";

/**
 * Work is asked a second time in these words, and the two sets of scores are averaged. Each way of asking leans its own way: the short
 * one calls cloth with zari "woven", this one sometimes calls plain weaving "zari". Measured on 2 Jan 2027 on museum photos of textiles,
 * where the museum states how each piece was made. On 220 photos kept back for checking, the right kind was among the choices on 170,
 * against 156 when asked once, and came first on 102 against 82. Embroidery did not change. Example photos for each kind did not help.
 */
const WORK_AGAIN = "How was its main decoration made? Look at how it sits on the cloth: flat colour on the surface, part of the weave, or stitched on top. Gold or silver that lies flat in the weave is zari weave, not embroidery.";
export const WORK_TOLD: Record<string, string> = {
  print_like: "Print or dye: colour put onto the cloth. The pattern is flat and has no thread of its own. Block print, digital print, hand painting, bandhani dots, batik.",
  woven_pattern_like: "Woven: the pattern is part of the cloth, made by its own coloured threads, and lies flat and even. Jamdani, ikat, checks, woven butis. No gold or silver.",
  metallic_thread_like: "Zari weave: gold or silver thread woven into the cloth. It shines and lies flat, often in the border, the pallu and butis. Banarasi, Kanjivaram, brocade.",
  embroidery_like: "Embroidery: thread stitched on top of finished cloth. It stands up from the surface, and the stitches show. Resham, chikankari, phulkari, kantha, zardozi.",
  sequin_like: "Sequins: small, flat, shiny discs stitched on.",
  bead_like: "Beads, stones, pearls or cutdana stitched on.",
  mirror_like: "Mirror work: small pieces of mirror, each held by stitches.",
  applique_like: "Applique or patchwork: cut pieces of other cloth stitched on, such as gota patti.",
  cutwork_like: "Cutwork or lace: open holes make the pattern.",
  plain_surface: "Plain: no pattern and no decoration.",
  other: "Decoration that none of the other names fits.",
};

const NONE = "cannot_tell";

/** Jev reads photos only for the one business named here, because its photos then go to TypeSafe as well as our usual provider. */
export const jevReads = (businessId?: string) => Boolean(businessId && process.env.TYPESAFE_API_KEY?.trim() && process.env.THREADFLO_JEV_PHOTO_BUSINESS_ID?.trim() === businessId);

const allowed = (field: PhotoField, words?: string[] | null) => field.key === MAIN && words ? [...words, "multicolour", "other"] : field.values;

const again = (field: PhotoField) => `${field.id}_again`;
/** Every question a detail is asked with. */
const asks = (field: PhotoField) => (field.key === WORK ? [field.id, again(field)] : [field.id]);

/**
 * One question per detail, for the value that stands out most, and a second one for work. Asking yes or no for every value made Jev say yes far too
 * often on caps (docs/vision/reliability/README.md), and costs more. For the main colour Jev chooses from the shop's own words, if we have them.
 */
export function jevQuestions(fields: PhotoField[], item?: string, words?: string[] | null) {
  const about = `All photos show ONE product from an Indian ethnic-fashion shop.${item ? ` The shop recorded it as: ${item}. That is a fact, even if only folded or draped cloth shows.` : ""} Judge by appearance only. Ignore writing, price tags, people, props and the background.`;
  const severalParts = new Set(fields.map((f) => f.target.component_id)).size > 1;
  return Object.fromEntries(fields.flatMap((f) => [[f.id, {
    type: "choice",
    instructions: `${about} ${f.line.slice(f.id.length + 2)} Choose the one that stands out most. Choose ${NONE} if the photos do not show it.${f.key === OTHER_COLOUR ? NOT_THE_MAIN : f.key === MAIN && words ? " Use the shop's own colour names." : ""}`,
    criteria: { ...Object.fromEntries(allowed(f, words).map((v) => [v, f.key === MAIN && words ? toldOf(v) : v.replaceAll("_", " ")])), [NONE]: "The photos do not show this clearly." },
  }], ...(f.key === WORK ? [[again(f), {
    type: "choice",
    instructions: `${about}${severalParts ? ` Look only at the ${f.part}.` : ""} ${WORK_AGAIN}`,
    criteria: { ...Object.fromEntries(f.values.map((v) => [v, WORK_TOLD[v] ?? v.replaceAll("_", " ")])), [NONE]: "The photo does not show it clearly enough to tell." },
  }]] : [])]));
}

/** The plain average of several answers to the same thing. */
function together(all: Record<string, number>[]) {
  const odds = Object.fromEntries([...new Set(all.flatMap(Object.keys))].map((v) => [v, all.reduce((sum, one) => sum + (one[v] ?? 0), 0) / all.length]));
  const [value, score] = Object.entries(odds).sort((x, y) => y[1] - x[1])[0];
  return { value, score, odds };
}

export type JevScores = Record<string, { value: string; score: number; choices?: string[] }>;
/** The same shape the usual reader returns, so every check and the review by a person stay the same. */
export async function askJev(images: Buffer[], fields: PhotoField[], photoFor: (field: PhotoField) => number, item?: string, signal?: AbortSignal, words?: string[] | null) {
  const key = process.env.TYPESAFE_API_KEY?.trim(); if (!key) throw new Error("Jev is not configured");
  const names = images.map((_, i) => `photo_${i + 1}`), prepared = await Promise.all(images.map(providerImage));
  const response = await fetch(CLASSIFICATION_ENDPOINT, {
    method: "POST", signal: AbortSignal.any([AbortSignal.timeout(45_000), ...(signal ? [signal] : [])]),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "TypeSafe-Danger-Zone-Images": "true" },
    body: JSON.stringify({ model: JEV_PHOTO_MODEL, state: { photos: names }, assets: Object.fromEntries(prepared.map((b, i) => [names[i], { type: "image", format: "jpg", data_base64: b.toString("base64") }])), questions: jevQuestions(fields, item, words) }),
  });
  if (!response.ok) throw new Error(`Jev unavailable (${response.status})`);
  const body = await response.json(), scores: JevScores = {};
  if (body?.model !== JEV_PHOTO_MODEL) throw new Error("Jev answered with a different model");
  const heard = (field: PhotoField, id: string) => {
    const said = body.answers?.[id], score = said?.probabilities?.[said?.choice] ?? said?.confidence;
    if (said?.type !== "choice" || !(said.choice === NONE || allowed(field, words).includes(said.choice)) || typeof score !== "number" || !(score >= 0 && score <= 1)) throw new Error("Jev gave an unusable answer");
    return { value: said.choice as string, score, odds: { ...said.probabilities, [said.choice]: score } as Record<string, number> };
  };
  const read = new Map(fields.map((field) => {
    const answers = asks(field).map((id) => heard(field, id)), { value, score, odds } = answers.length > 1 ? together(answers.map((a) => a.odds)) : answers[0];
    const guesses = Object.entries(odds).filter(([v]) => allowed(field, words).includes(v) && v !== "other").sort((x, y) => y[1] - x[1]);
    return [field.id, { value, score, guesses }];
  }));
  /** The short list staff choose from, best first, or nothing for a detail that is one plain suggestion. */
  const choicesFor = (field: PhotoField) => {
    const { score, guesses } = read.get(field.id)!, from = (least: number, not?: string) => guesses.filter(([v, p]) => p >= least && v !== not).slice(0, MOST).map(([v]) => v);
    if (field.key === MAIN) return score < JEV_SURE ? from(0.02) : undefined;
    if (!STAFF_PICK.has(field.key)) return undefined;
    const main = field.key === OTHER_COLOUR && fields.find((f) => f.key === MAIN && f.target.component_id === field.target.component_id);
    return from(WORTH_SHOWING, main ? valueOf(read.get(main.id)!.value) : undefined);
  };
  const details = fields.flatMap((field) => {
    const { value, score } = read.get(field.id)!, choices = choicesFor(field), detail = { detail: field.id, photo: photoFor(field) };
    scores[field.id] = { value, score, ...(choices ? { choices } : {}) };
    if (!choices) return value !== NONE && score >= JEV_MINIMUM ? [{ ...detail, values: [valueOf(value)], clear: score >= JEV_SURE, seen: words && field.key === MAIN ? looksLike(value) : "" }] : [];
    if (!choices.length) return [];
    const alone = choices.length === 1 && field.key !== MAIN;
    return [{ ...detail, values: [valueOf(choices[0])], clear: alone && choices[0] === value && score >= JEV_SURE, seen: alone ? "" : couldBe(choices) }];
  });
  const answer: PhotoAnswer = { product_visible: true, category: null, category_photo: null, details };
  return { answer, scores, model: JEV_PHOTO_MODEL };
}
