// Measures a fingerprint model on a shop's real item photos, which stay on this computer. The question: given one colour
// of a design, is another colour of the same design among the closest photos? That is what "do you have it in green?" needs.
//   python3 scripts/photos/register.py register.pdf "folder" --kinds S=saree,GH=lehenga --limit 100000
//       makes the folder from a shop's stock register, with designs.json saying which photos are the same design
//   npm run photos:alike -- "folder"
//       makes both fingerprints of every photo with the model in THREADFLO_PHOTO_FINGERPRINT, then prints the scores
// The photos are sent to that model's provider. Do it only for a shop that has agreed to that provider. "sample" sends
// nothing and tries the steps, but its scores say nothing about a real model. Fingerprints are kept in the folder, so a
// stopped run carries on and nothing is paid for twice. The score holds counts only.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

export type Print = { file: string; design: string; colour: number[]; grey: number[] };
type Hits = { top1: number; top5: number; top10: number };
export type Score = { photos: number; asked: number; colour: Hits; grey: Hits };
const close = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
/** For every photo whose design has another photo: how often one of those others is the closest, in the closest five, in the closest ten. */
export function score(prints: Print[]): Score {
  const asked = prints.filter((p) => prints.some((o) => o !== p && o.design === p.design)), none = (): Hits => ({ top1: 0, top5: 0, top10: 0 }), out: Score = { photos: prints.length, asked: asked.length, colour: none(), grey: none() };
  for (const p of asked) for (const kind of ["colour", "grey"] as const) {
    const first = prints.filter((o) => o !== p).map((o) => ({ same: o.design === p.design, near: close(p[kind], o[kind]) })).sort((a, b) => b.near - a.near).findIndex((o) => o.same);
    if (first < 1) out[kind].top1++; if (first < 5) out[kind].top5++; if (first < 10) out[kind].top10++;
  }
  return out;
}
const share = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}% (${n} of ${of})` : "none");
export const report = (s: Score, model: string) => [
  `${model}: ${s.photos} photos, ${s.asked} of them with another colour of their design in the folder.`,
  ...(["grey", "colour"] as const).map((kind) => `  ${kind === "grey" ? "with the colour taken out" : "with the colour left in   "}  another colour of the same design is the closest photo for ${share(s[kind].top1, s.asked)}, in the closest five for ${share(s[kind].top5, s.asked)}, in the closest ten for ${share(s[kind].top10, s.asked)}`),
].join("\n");

async function main() {
  const folder = process.argv[2]; if (!folder || !existsSync(join(folder, "designs.json"))) throw Error('Use: npm run photos:alike -- "/path/to/folder". The folder needs designs.json, which scripts/photos/register.py writes.');
  const { fingerprinter, printsOf } = await import("../../lib/server/photo-fingerprint"), maker = fingerprinter(); if (!maker) throw Error("Set THREADFLO_PHOTO_FINGERPRINT to gemini, voyage or sample, with its key, in .env.local.");
  const designs = JSON.parse(readFileSync(join(folder, "designs.json"), "utf8")) as Record<string, string>, most = Number(process.env.PHOTO_LIMIT ?? 1500);
  const files = readdirSync(folder).filter((f) => [".jpg", ".jpeg", ".png", ".webp"].includes(extname(f).toLowerCase()) && designs[f]).sort().slice(0, most);
  const kept = join(folder, `prints-${maker.model.replace(/[^a-z0-9.-]+/gi, "-")}.json`), prints: Record<string, { colour: number[]; grey: number[] }> = existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : {}, todo = files.filter((f) => !prints[f]);
  console.log(`${files.length} photos with a design, ${todo.length} still to fingerprint with ${maker.model}.`); let failed = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let next = todo.shift(); next && failed < 10; next = todo.shift()) {
      try { prints[next] = await printsOf(maker, readFileSync(join(folder, next))); if (Object.keys(prints).length % 25 === 0) writeFileSync(kept, JSON.stringify(prints), { mode: 0o600 }); }
      catch (error) { failed++; console.log(`  ${next}: ${error instanceof Error ? error.message : "failed"}`); }
    }
  }));
  writeFileSync(kept, JSON.stringify(prints), { mode: 0o600 });
  if (failed >= 10) throw Error("Ten photos failed, so it stopped. What was made is kept: run it again to carry on.");
  console.log(report(score(files.filter((f) => prints[f]).map((file) => ({ file, design: designs[file], ...prints[file] }))), maker.model));
}
if (process.argv[1]?.endsWith("photo-search/alike.ts")) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
