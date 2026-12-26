// Would "Jev first, the deeper model when unsure" have worked on these photos? Worked out from saved answers, so it costs nothing.
import { createHash } from "node:crypto";
import { WORTH_ASKING } from "../../lib/server/photo-reading-jev";
import { compare, type Answers } from "./judge";

export type Scores = Record<string, Record<string, { value: string; score: number }>>;
export const CUTOFFS = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95];

export function merge(scores: Scores, deeper: Answers, cutoff: number): Answers {
  return Object.fromEntries(Object.keys(scores).filter((f) => deeper[f]).map((f) => [f, Object.fromEntries(Object.entries(scores[f]).flatMap(([key, { value, score }]) =>
    score >= cutoff ? (value === "cannot_tell" ? [] : [[key, [value]]]) : deeper[f][key] ? [[key, deeper[f][key]]] : []))]));
}
const tally = (people: Answers[], model: Answers, labels: Record<string, string>) => {
  const lines = compare(people, model, labels), right = lines.reduce((n, l) => n + l.right, 0), said = right + lines.reduce((n, l) => n + l.wrong + l.guessed, 0);
  return { right, said, rate: said ? right / said : 0 };
};
/** Photos that would never reach the deeper model, because Jev was sure of every detail worth asking about. */
export const skipped = (scores: Scores, files: string[], cutoff: number) => files.filter((f) => Object.entries(scores[f]).every(([k, s]) => !WORTH_ASKING.has(k) || s.score >= cutoff)).length;

/** The cut-off is chosen on one half of the photos and reported on the other, so it is not judged on the photos that chose it. */
export function cascade(people: Answers[], scores: Scores, deeper: Answers, labels: Record<string, string>) {
  const files = Object.keys(scores).filter((f) => deeper[f]), half = (n: number) => files.filter((f) => createHash("sha256").update(f).digest()[0] % 2 === n);
  const only = <T,>(all: Record<string, T>, keep: string[]) => Object.fromEntries(keep.map((f) => [f, all[f]]));
  const at = (keep: string[], cutoff: number) => tally(people, merge(only(scores, keep), only(deeper, keep), cutoff), labels), alone = (keep: string[]) => tally(people, only(deeper, keep), labels);
  const [choose, check] = [half(0), half(1)], target = alone(choose).rate, cutoff = CUTOFFS.find((c) => at(choose, c).rate >= target) ?? null;
  return { cutoff, photos: check.length, alone: alone(check), mixed: cutoff === null ? null : at(check, cutoff), skipped: cutoff === null ? 0 : skipped(scores, check, cutoff),
    table: CUTOFFS.map((c) => ({ cutoff: c, ...at(files, c), skipped: skipped(scores, files, c), of: files.length })) };
}
