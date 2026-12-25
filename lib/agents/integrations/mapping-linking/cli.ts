/**
 * Offline: reads one local JSON snapshot ({ variants?, links? }) and prints the review proposal as JSON.
 * Never fetches, confirms, links or writes anything.
 *
 *   node --import tsx lib/agents/integrations/mapping-linking/cli.ts fixtures/agents/mapping-linking/snapshot.json
 */
import { readFileSync } from "node:fs";
import { runMappingLinking, type MappingLinkingSnapshot } from "./index";

const path = process.argv[2];
if (!path) {
  console.error("Usage: cli.ts <snapshot.json>");
  process.exit(2);
}
const snapshot = JSON.parse(
  readFileSync(path, "utf8"),
) as MappingLinkingSnapshot;
process.stdout.write(
  JSON.stringify(runMappingLinking(snapshot), null, 2) + "\n",
);
