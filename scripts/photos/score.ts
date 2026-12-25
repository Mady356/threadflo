// Measures photo analysis on real product photos that stay on this computer.
// Name each photo by what it is: "saree 1.jpg", "kurta-blue.png", "lehenga 3.jpg".
//   npm run photos:read  -- "/path/to/folder"   reads every photo and writes answers.csv beside them
//   npm run photos:score -- "/path/to/folder"   after a person has corrected it, prints how often each detail was right
// Reading sends the photos to OpenAI. The score holds counts only.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { registry } from "../../lib/smart-capture/validation";
import { fromCsv, score, toCsv, type Row } from "../bills/score";
import { blankProfile } from "./profile";

export const categoryOf = (file: string) => Object.keys(registry.category_regions).filter((c) => c !== "unknown").find((c) => file.toLowerCase().startsWith(c)) ?? null;

async function main() {
  const [command, folder] = process.argv.slice(2), sheet = join(folder ?? "", "answers.csv");
  if (!folder || !existsSync(folder) || !["read", "score"].includes(command)) throw Error('Use: npm run photos:read -- "/path/to/folder", then npm run photos:score -- "/path/to/folder"');
  if (command === "score") { if (!existsSync(sheet)) throw Error("There is no answers.csv in that folder. Run photos:read first."); console.log(score(fromCsv(readFileSync(sheet, "utf8"))).replace("Bills:", "Photos:")); return; }
  if (existsSync(sheet)) throw Error("answers.csv is already there. Move it first, so corrections are not lost.");
  const { readProductPhotos } = await import("../../lib/server/photo-reading"), rows: Row[] = [];
  for (const file of readdirSync(folder).filter((f) => [".jpg", ".jpeg", ".png", ".webp"].includes(extname(f).toLowerCase())).sort()) {
    const category = categoryOf(file);
    if (!category) { console.log(`  ${file}: skipped. Start its name with saree, kurta, lehenga, dupatta, blouse, dress, bottom, jacket, fabric or cap.`); continue; }
    try {
      const { proposal } = await readProductPhotos([{ assetId: "photo", bytes: readFileSync(join(folder, file)) }], blankProfile(category, ["photo"]));
      rows.push({ file, field: "Kind of product", read: proposal.category_suggestion?.category ?? "", right: "" },
        ...proposal.observations.map((o) => ({ file, field: [o.attribute_key.replaceAll(".", " "), o.target.region_id].filter(Boolean).join(", ").replaceAll("_", " "), read: [o.value].flat().join("; ").replaceAll("_", " "), right: "" })));
      console.log(`  ${file}: ${proposal.observations.length} detail(s)`);
    } catch (error) { rows.push({ file, field: "Could be read", read: "no", right: "yes" }); console.log(`  ${file}: ${error instanceof Error ? error.message : "failed"}`); }
  }
  writeFileSync(sheet, toCsv(rows), { mode: 0o600 });
  console.log(`\nOpen ${sheet}, compare each line with its photo and fill the last column where it is wrong. Then run photos:score.`);
}
if (process.argv[1]?.endsWith("photos/score.ts")) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
