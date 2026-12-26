/**
 * Offline CLI: reads a local JSON snapshot and prints the result as JSON.
 * It never fetches, writes records, sends or contacts a service.
 *
 *   node --import tsx lib/intelligence/costing-pricing/quote-cli.ts fixtures/agents/costing-pricing/quotes.json bridal
 */
import { readFileSync } from "node:fs";
import { buildQuote, type QuoteSnapshot } from "./quote-builder";

const [path, key] = process.argv.slice(2);
if (!path) {
  console.error("Usage: quote-cli.ts <snapshot.json> [key]");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(path, "utf8"));
const snapshot = (key ? raw[key] : raw) as QuoteSnapshot;
console.log(JSON.stringify(buildQuote(snapshot), null, 2));
