import { CLASSIFICATION_ENDPOINT } from "@/lib/vision/category/classification-provider";
import { CLASSIFICATION_MODEL } from "@/lib/vision/category/classification";
import { providerImage } from "@/lib/vision/caps/jev";
import type { PhotoAnswer, PhotoField } from "./photo-reading";

/** Below this the answer is left out. */
export const JEV_MINIMUM = 0.5;
/**
 * At or above this Jev's answer stands. Below it the deeper model is asked. On 111 cap photos (12 Dec 2026, checked against AI
 * labels) main colour was right 62 of 64 times at 0.8 or more, and 33 of 47 below. photos:score picks the number for garments.
 */
export const JEV_SURE = 0.8;
/**
 * Only main colour sends a photo to the deeper model. It costs nearly as much for one detail as for all, so what saves money is
 * photos that never reach it. On those cap photos 54% would have skipped it with colour alone, 17% with three details, none with all 18.
 */
export const WORTH_ASKING = new Set(["colour.primary"]);
const NONE = "cannot_tell";

/** Jev reads photos only for the one business named here, because its photos then go to TypeSafe as well as our usual provider. */
export const jevReads = (businessId?: string) => Boolean(businessId && process.env.TYPESAFE_API_KEY?.trim() && process.env.THREADFLO_JEV_PHOTO_BUSINESS_ID?.trim() === businessId);

/**
 * One question per detail, for the value that stands out most. Asking yes or no for every value made Jev say yes far too
 * often on caps (docs/vision/reliability/README.md), and costs more.
 */
export function jevQuestions(fields: PhotoField[], item?: string) {
  const about = `All photos show ONE product from an Indian ethnic-fashion shop.${item ? ` The shop recorded it as: ${item}. That is a fact, even if only folded or draped cloth shows.` : ""} Judge by appearance only. Ignore writing, price tags, people, props and the background.`;
  return Object.fromEntries(fields.map((f) => [f.id, {
    type: "choice",
    instructions: `${about} ${f.line.slice(f.id.length + 2)} Choose the one that stands out most. Choose ${NONE} if the photos do not show it.`,
    criteria: { ...Object.fromEntries(f.values.map((v) => [v, v.replaceAll("_", " ")])), [NONE]: "The photos do not show this clearly." },
  }]));
}

export type JevScores = Record<string, { value: string; score: number }>;
/** The same shape the usual reader returns, so every check and the review by a person stay the same. */
export async function askJev(images: Buffer[], fields: PhotoField[], photoFor: (field: PhotoField) => number, item?: string, signal?: AbortSignal) {
  const key = process.env.TYPESAFE_API_KEY?.trim(); if (!key) throw new Error("Jev is not configured");
  const names = images.map((_, i) => `photo_${i + 1}`), prepared = await Promise.all(images.map(providerImage));
  const response = await fetch(CLASSIFICATION_ENDPOINT, {
    method: "POST", signal: AbortSignal.any([AbortSignal.timeout(45_000), ...(signal ? [signal] : [])]),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "TypeSafe-Danger-Zone-Images": "true" },
    body: JSON.stringify({ model: CLASSIFICATION_MODEL, state: { photos: names }, assets: Object.fromEntries(prepared.map((b, i) => [names[i], { type: "image", format: "jpg", data_base64: b.toString("base64") }])), questions: jevQuestions(fields, item) }),
  });
  if (!response.ok) throw new Error(`Jev unavailable (${response.status})`);
  const body = await response.json(), scores: JevScores = {};
  if (body?.model !== CLASSIFICATION_MODEL) throw new Error("Jev answered with a different model");
  for (const field of fields) {
    const said = body.answers?.[field.id], score = said?.probabilities?.[said?.choice] ?? said?.confidence;
    if (said?.type !== "choice" || !(said.choice === NONE || field.values.includes(said.choice)) || typeof score !== "number" || !(score >= 0 && score <= 1)) throw new Error("Jev gave an unusable answer");
    scores[field.id] = { value: said.choice, score };
  }
  const details = fields.filter((f) => scores[f.id].value !== NONE && scores[f.id].score >= JEV_MINIMUM)
    .map((f) => ({ detail: f.id, values: [scores[f.id].value], photo: photoFor(f), clear: scores[f.id].score >= JEV_SURE, seen: "" }));
  const answer: PhotoAnswer = { product_visible: true, category: null, category_photo: null, details };
  return { answer, scores, model: CLASSIFICATION_MODEL };
}
