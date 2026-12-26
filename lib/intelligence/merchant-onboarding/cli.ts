/**
 * Offline CLI: reads a local snapshot JSON file and prints the import proposal as JSON. It never fetches, writes
 * records or connects anything.
 *
 *   node --import tsx lib/intelligence/merchant-onboarding/cli.ts fixtures/agents/merchant-onboarding/snapshot.json
 */
import { readFileSync } from "node:fs";
import { buildImportProposal } from "./engine";
import type { OnboardingSnapshot } from "./types";

const path = process.argv[2];
if (!path) {
  process.stderr.write("Usage: cli.ts <snapshot.json>\n");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, "utf8")) as OnboardingSnapshot;
process.stdout.write(
  JSON.stringify(buildImportProposal(snapshot), null, 2) + "\n",
);
