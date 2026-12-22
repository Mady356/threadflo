/**
 * Offline runner for the HQ release agents. Reads local JSON snapshots and prints the report.
 * It never fetches and never writes; recording a proposal is a separate, founder-authorized step.
 *
 *   node --import tsx scripts/hq-agents/analyze.ts release-steward <snapshot.json>
 *   node --import tsx scripts/hq-agents/analyze.ts stack-librarian <current.json> [previous.json]
 */
import { readFileSync } from "node:fs";
import { analyzeRelease } from "../../lib/living-map/agents/release-steward/steward";
import { analyzeStacks } from "../../lib/living-map/agents/stack-librarian/librarian";

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const [agent, first, second] = process.argv.slice(2);

if (agent === "release-steward" && first) {
  process.stdout.write(
    JSON.stringify(analyzeRelease(read(first)), null, 2) + "\n",
  );
} else if (agent === "stack-librarian" && first) {
  process.stdout.write(
    JSON.stringify(
      analyzeStacks(read(first), second ? read(second) : null),
      null,
      2,
    ) + "\n",
  );
} else {
  process.stderr.write(
    "usage: analyze.ts release-steward <snapshot.json> | stack-librarian <current.json> [previous.json]\n",
  );
  process.exit(2);
}
