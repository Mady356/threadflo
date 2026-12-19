/**
 * Offline CLI: reads a local snapshot JSON and prints the analysis as JSON.
 * It never fetches, sends or writes anything.
 *
 *   node --import tsx lib/agents/integrations/customer-inbox/cli.ts <snapshot.json> [--no-drafts]
 */
import { readFileSync } from "node:fs";
import { analyseInbox } from "./engine";
import type { InboxSnapshot } from "./types";

const args = process.argv.slice(2);
const path = args.find((a) => !a.startsWith("--"));
if (!path) {
  process.stderr.write("usage: customer-inbox <snapshot.json> [--no-drafts]\n");
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(path, "utf8")) as InboxSnapshot;
if (
  snapshot?.version !== 1 ||
  !Array.isArray(snapshot.messages) ||
  !Array.isArray(snapshot.sources)
) {
  process.stderr.write(
    "snapshot must be version 1 with messages and sources arrays\n",
  );
  process.exit(2);
}
process.stdout.write(
  `${JSON.stringify(analyseInbox(snapshot, { drafts: !args.includes("--no-drafts") }), null, 2)}\n`,
);
