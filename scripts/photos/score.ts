// Measures photo analysis on real product photos that stay on this computer.
// Name each photo by what it is: "saree 1.jpg", "kurta-blue.png", "lehenga 3.jpg".
//   npm run photos:judge -- "/path/to/folder"   makes judge.html. People answer there first, and put the saved file in the folder
//   npm run photos:read  -- "/path/to/folder"   the model reads every photo. OPENAI_VISION_MODEL=name tries another model
//   npm run photos:read  -- "/path/to/folder" jev   Jev reads them instead. photos:score then shows whether "Jev first" would work
//   npm run photos:read  -- "/path/to/folder" claude-haiku-5-5   Claude reads them instead
//   Each provider stops at 3 dollars a folder. PHOTO_SPEND_LIMIT=5 before a command changes that.
//   npm run photos:score -- "/path/to/folder"   compares every model with the people
// Reading sends the photos to OpenAI, TypeSafe (Jev) or Anthropic (Claude). The score holds counts only.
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
    console.log(models.map((f) => report(f.slice(6, -5), compare(people, load(join(folder, f)), labels))).join("\n\n"));
    if (!existsSync(join(folder, "scores-jev.json"))) return;
    const { cascade } = await import("./cascade"), scores = JSON.parse(readFileSync(join(folder, "scores-jev.json"), "utf8")), rate = (t: { right: number; said: number; rate: number }) => `${t.right} of ${t.said} (${Math.round(t.rate * 100)}%)`;
    for (const f of models.filter((m) => m !== "model-jev.json")) {
      const c = cascade(people, scores, load(join(folder, f)), labels);
      console.log(`\nJev first, ${f.slice(6, -5)} when unsure`); for (const t of c.table) console.log(`  sure from ${t.cutoff}: right ${rate(t)}, never needs the deeper model ${t.skipped} of ${t.of}`);
      console.log(c.cutoff === null ? "  No cut-off matched the deeper model alone." : `  Cut-off ${c.cutoff}, chosen on half the photos. On the other ${c.photos}: right ${rate(c.mixed!)}, against ${rate(c.alone)} alone; ${c.skipped} never needed the deeper model.`);
    }
    return;
  }
  const { readProductPhotos } = await import("../../lib/server/photo-reading"), { visionModel } = await import("../../lib/server/ai-model"), { claudeReader } = await import("./claude"), { limitSpending, SpendLimit } = await import("./spend");
  if (reader && !jev && !reader.startsWith("claude-")) throw Error("The reader is jev, or a Claude model such as claude-haiku-5-5. Leave it out for OpenAI.");
  const out = join(folder, `model-${(reader ?? visionModel()).replace(/[^a-z0-9.-]+/gi, "-")}.json`), scoresFile = join(folder, "scores-jev.json"), again = (path: string) => existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  // Photos already read are kept, so a stopped run carries on and nothing is paid for twice.
  const read: Answers = again(out), scores = jev ? again(scoresFile) : {}, todo = photos.filter((p) => !read[p.file]), { spent } = limitSpending(folder); let failed = 0, stopped = "";
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = todo.shift(); next && !stopped; next = todo.shift()) {
      try {
        const result = await readProductPhotos([{ assetId: "photo", bytes: readFileSync(join(folder, next.file)) }], blankProfile(next.category, ["photo"]), undefined, jev ? "jev" : reader ? claudeReader(reader) : "usual");
        if ("scores" in result) scores[next.file] = result.scores;
        read[next.file] = Object.fromEntries(result.proposal.observations.map((o) => [o.attribute_key, [o.value].flat().map(String)]));
        writeFileSync(out, JSON.stringify(read, null, 1), { mode: 0o600 }); if (jev) writeFileSync(scoresFile, JSON.stringify(scores, null, 1), { mode: 0o600 });
      } catch (error) { if (error instanceof SpendLimit) stopped = error.message; else { failed++; console.log(`  ${next.file}: ${error instanceof Error ? error.message : "failed"}`); if (failed > 10 && !Object.keys(read).length) stopped = "ten photos failed in a row"; } }
    }
  }));
  if (!Object.keys(read).length) throw Error(`No photo could be read, so nothing was saved.${stopped ? ` Stopped: ${stopped}.` : ""}`);
  console.log(`${stopped ? `Stopped: ${stopped}. ` : ""}Read ${Object.keys(read).length} of ${photos.length}, failed ${failed}. Spent so far, in dollars: ${JSON.stringify(spent)}.\nSaved ${out}.`);
}
if (process.argv[1]?.endsWith("photos/score.ts")) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
