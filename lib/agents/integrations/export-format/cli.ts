/**
 * Offline: reads one local JSON snapshot ({ "input": ExportFormatInput } or the input itself) and prints the proposal.
 * Never fetches, imports or stores anything.
 *
 *   node --import tsx lib/agents/integrations/export-format/cli.ts fixtures/agents/export-format/indian-bank-statement.json
 */
import { readFileSync } from "node:fs";
import { proposeExportFormat, type ExportFormatInput } from "./engine";

const path = process.argv[2];
if (!path) {
  console.error("Usage: cli.ts <snapshot.json>");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(path, "utf8")) as {
  input?: ExportFormatInput;
} & Partial<ExportFormatInput>;
const input = (raw.input ?? raw) as ExportFormatInput;
process.stdout.write(
  JSON.stringify(proposeExportFormat(input), null, 2) + "\n",
);
