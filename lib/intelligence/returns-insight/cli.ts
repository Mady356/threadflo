/**
 * Offline CLI: reads a local JSON snapshot and prints the analysis as JSON.
 * It never fetches, writes records or contacts a service.
 *
 *   node --import tsx lib/intelligence/returns-insight/cli.ts fixtures/agents/returns-insight/snapshot.json
 */
import { readFileSync } from "node:fs";
import { analyzeReturns, type Snapshot } from "./engine";

const path = process.argv[2];
if (!path) {
  console.error("Usage: cli.ts <snapshot.json>");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, "utf8")) as Snapshot;
console.log(JSON.stringify(analyzeReturns(snapshot), null, 2));
