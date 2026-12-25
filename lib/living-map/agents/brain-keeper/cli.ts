/**
 * Offline review: reads a local PR snapshot and decision index, prints the report as JSON.
 * It never fetches, never reads the Brain and never writes anywhere.
 *
 *   node --import tsx lib/living-map/agents/brain-keeper/cli.ts <snapshot.json> [decision-index.json]
 */
import { readFileSync } from "node:fs";
import { analyze } from "./engine";
import type { DecisionIndex, PrSnapshot } from "./types";

const [snapshotPath, indexPath] = process.argv.slice(2);
if (!snapshotPath) {
  process.stderr.write("usage: cli.ts <snapshot.json> [decision-index.json]\n");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as PrSnapshot;
const index = indexPath
  ? (JSON.parse(readFileSync(indexPath, "utf8")) as DecisionIndex)
  : null;
process.stdout.write(`${JSON.stringify(analyze(snapshot, index), null, 2)}\n`);
