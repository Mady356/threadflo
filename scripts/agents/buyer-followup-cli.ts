/**
 * Offline CLI for the wholesale buyer follow-up agent. Reads a LOCAL JSON snapshot and prints positions,
 * the prioritised follow-up list and staff drafts as JSON. It never fetches, sends or marks anything paid.
 *
 *   node --import tsx scripts/agents/buyer-followup-cli.ts fixtures/agents/buyer-followup/snapshot.json
 */
import { readFileSync } from "node:fs";
import {
  buildFollowups,
  type FollowupSnapshot,
} from "../../lib/intelligence/buyer-followup";

const path = process.argv[2];
if (!path) {
  console.error("usage: buyer-followup-cli.ts <snapshot.json>");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, "utf8")) as FollowupSnapshot;
console.log(JSON.stringify(buildFollowups(snapshot), null, 2));
