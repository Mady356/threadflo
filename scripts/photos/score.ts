// Measures photo analysis on real product photos that stay on this computer.
// Name each photo by what it is: "saree 1.jpg", "kurta-blue.png", "lehenga 3.jpg".
//   npm run photos:judge -- "/path/to/folder"   makes judge.html. People answer there first, and put the saved file in the folder
//   npm run photos:read  -- "/path/to/folder"   the model reads every photo. OPENAI_VISION_MODEL=name tries another model
//   npm run photos:read  -- "/path/to/folder" jev   Jev reads them instead, and its scores and cost are saved. Needs TYPESAFE_API_KEY
//   npm run photos:score -- "/path/to/folder"   compares every model with the people
// Reading sends the photos to OpenAI, or to TypeSafe for Jev. The score holds counts only.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { registry } from "../../lib/smart-capture/validation";
import { blankProfile } from "./profile";
import { compare, judgePage, questions, report, type Answers } from "./judge";

export const categoryOf = (file: string) => Object.keys(registry.category_regions).filter((c) => c !== "unknown").find((c) => file.toLowerCase().startsWith(c)) ?? null;
const load = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Answers;

async function main() {
  const [command, folder, reader] = process.argv.slice(2), jev = reader === "jev";
  if (!folder || !existsSync(folder) || !["judge", "read", "score"].includes(command)) throw Error('Use photos:judge, photos:read, then photos:score, each with -- "/path/to/folder"');
  const all = readdirSync(folder), named = (start: string) => all.filter((f) => f.startsWith(start) && f.endsWith(".json")).sort();
  const photos = all.filter((f) => [".jpg", ".jpeg", ".png", ".webp"].includes(extname(f).toLowerCase())).sort().flatMap((file) => {
    const category = categoryOf(file);
    if (!category && command !== "score") console.log(`  ${file}: skipped. Start its name with saree, kurta, lehenga, dupatta, blouse, dress, bottom, jacket, fabric or cap.`);
    return category ? [{ file, category, questions: questions(blankProfile(category, ["photo"])) }] : [];
  });
  if (command === "judge") {
    if (!photos.length) throw Error("No photos to judge in that folder.");
    writeFileSync(join(folder, "judge.html"), judgePage(photos.map(({ file, questions }) => ({ file, questions }))), { mode: 0o600 });
    console.log(`${photos.length} photo(s). Open ${join(folder, "judge.html")}, answer, press “Save my answers” and move the saved people-….json into that folder.`); return;
  }
  if (command === "score") {
    const people = named("people-").map((f) => load(join(folder, f))), models = named("model-");
    if (!people.length) throw Error("No people-….json in that folder. Run photos:judge first."); if (!models.length) throw Error("No model-….json in that folder. Run photos:read first.");
    const labels = Object.fromEntries(photos.flatMap((p) => p.questions.map((q) => [q.id, q.label])));
    console.log(models.map((f) => report(f.slice(6, -5), compare(people, load(join(folder, f)), labels))).join("\n\n")); return;
  }
  const { readProductPhotos } = await import("../../lib/server/photo-reading"), { visionModel } = await import("../../lib/server/ai-model"), read: Answers = {}, scores: Record<string, unknown> = {}; let usd = 0;
  const out = join(folder, `model-${(jev ? "jev" : visionModel()).replace(/[^a-z0-9.-]+/gi, "-")}.json`); let failed = 0;
  for (const { file, category } of photos) {
    try {
      const result = await readProductPhotos([{ assetId: "photo", bytes: readFileSync(join(folder, file)) }], blankProfile(category, ["photo"]), undefined, jev ? "jev" : "usual"), { proposal } = result;
      if ("scores" in result) { scores[file] = result.scores; usd += result.usd ?? 0; }
      read[file] = Object.fromEntries(proposal.observations.map((o) => [o.attribute_key, [o.value].flat().map(String)]));
      console.log(`  ${file}: ${proposal.observations.length} detail(s)`);
    } catch (error) { failed++; console.log(`  ${file}: ${error instanceof Error ? error.message : "failed"}`); }
  }
  if (!Object.keys(read).length) throw Error("No photo could be read, so nothing was saved.");
  writeFileSync(out, JSON.stringify(read, null, 1), { mode: 0o600 });
  if (jev) { writeFileSync(join(folder, "scores-jev.json"), JSON.stringify(scores, null, 1), { mode: 0o600 }); console.log(`\nJev cost $${usd.toFixed(5)} for ${Object.keys(read).length} photo(s).`); }
  console.log(`\nSaved ${out}. Not read, and left out of the score: ${failed}. Do not open it before everyone has judged.`);
}
if (process.argv[1]?.endsWith("photos/score.ts")) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
