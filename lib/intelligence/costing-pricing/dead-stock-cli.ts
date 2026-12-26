/**
 * Offline CLI: reads a local JSON snapshot and prints the result as JSON.
 * It never fetches, writes records, sends or contacts a service.
 *
 *   node --import tsx lib/intelligence/costing-pricing/dead-stock-cli.ts fixtures/agents/costing-pricing/dead-stock.json
 */
import { readFileSync } from "node:fs";
import { analyzeDeadStock, type DeadStockSnapshot } from "./dead-stock-rescue";

const [path, key] = process.argv.slice(2);
if (!path) {
  console.error("Usage: dead-stock-cli.ts <snapshot.json> [key]");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(path, "utf8"));
const snapshot = (key ? raw[key] : raw) as DeadStockSnapshot;
console.log(JSON.stringify(analyzeDeadStock(snapshot), null, 2));
