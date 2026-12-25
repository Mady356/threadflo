/**
 * Offline CLI: reads a local JSON snapshot and prints the plan as JSON.
 * It never fetches, writes records or contacts any service.
 *
 *   node --import tsx lib/intelligence/festive-planner/cli.ts fixtures/agents/festive-planner/snapshot.json
 */
import { readFileSync } from "node:fs";
import { planFestive } from "./engine";
import { FESTIVE_SNAPSHOT_SCHEMA, type FestiveSnapshot } from "./types";

const path = process.argv[2];
if (!path) {
  console.error("Usage: festive-planner <snapshot.json>");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, "utf8")) as FestiveSnapshot;
if (snapshot.schema !== FESTIVE_SNAPSHOT_SCHEMA) {
  console.error(`Expected schema ${FESTIVE_SNAPSHOT_SCHEMA}`);
  process.exit(2);
}
console.log(JSON.stringify(planFestive(snapshot), null, 2));
