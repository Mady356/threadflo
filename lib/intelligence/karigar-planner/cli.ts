/**
 * Offline CLI: reads a local JSON snapshot and prints the proposal as JSON.
 * It never fetches, writes records or contacts any service.
 *
 *   node --import tsx lib/intelligence/karigar-planner/cli.ts fixtures/agents/karigar-planner/snapshot.json
 */
import { readFileSync } from "node:fs";
import { planKarigars } from "./engine";
import { KARIGAR_SNAPSHOT_SCHEMA, type KarigarSnapshot } from "./types";

const path = process.argv[2];
if (!path) {
  console.error("Usage: karigar-planner <snapshot.json>");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, "utf8")) as KarigarSnapshot;
if (snapshot.schema !== KARIGAR_SNAPSHOT_SCHEMA) {
  console.error(`Expected schema ${KARIGAR_SNAPSHOT_SCHEMA}`);
  process.exit(2);
}
console.log(JSON.stringify(planKarigars(snapshot), null, 2));
