/**
 * Offline CLI for the Customer Assistance message helper. Reads one local JSON
 * input (MessageHelperInput) and prints the result. It never fetches, sends or
 * stores anything.
 *
 *   node --import tsx lib/intelligence/customer-assistance-message/cli.ts <input.json> [--no-draft]
 */
import { readFileSync } from "node:fs";
import { assistWithMessage } from "./engine";
import type { MessageHelperInput } from "./types";

const [path, ...flags] = process.argv.slice(2);
if (!path) {
  console.error("usage: cli.ts <input.json> [--no-draft]");
  process.exit(2);
}
const input = JSON.parse(readFileSync(path, "utf8")) as MessageHelperInput;
console.log(
  JSON.stringify(
    assistWithMessage(input, { draft: !flags.includes("--no-draft") }),
    null,
    2,
  ),
);
