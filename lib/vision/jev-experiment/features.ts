import type { FeatureAssessment, FeatureNote } from "./collection";

export type ModelFeature = { feature: string; assessment: FeatureAssessment };

/** Feature judgments stay separate. They are not folded into one similarity score. */
export function featureAgreement(human: FeatureNote[], model: ModelFeature[]) {
  const compared = human.filter((note) => note.assessment === "match" || note.assessment === "different");
  const rows = compared.flatMap((note) => {
    const guess = model.find((item) => item.feature === note.feature);
    return guess && (guess.assessment === "match" || guess.assessment === "different") ? [{ feature: note.feature, agree: guess.assessment === note.assessment }] : [];
  });
  return { compared: rows.length, agreements: rows.filter((row) => row.agree).length, disagreements: rows.filter((row) => !row.agree).length, combinedScore: null as null };
}
