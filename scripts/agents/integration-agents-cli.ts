/**
 * Offline CLI for the integration agents. Reads one local JSON snapshot and
 * prints the agent's JSON result. It never fetches, writes or calls a service.
 *
 *   node --import tsx scripts/agents/integration-agents-cli.ts connection-health fixtures/agents/connection-health/snapshot.json
 *   node --import tsx scripts/agents/integration-agents-cli.ts books-posting fixtures/agents/books-posting/snapshot.json
 */
import { readFileSync } from "node:fs";
import { assessBooksPosting } from "../../lib/agents/integrations/books-posting";
import { assessConnectionHealth } from "../../lib/agents/integrations/connection-health";

const AGENTS = {
  "connection-health": assessConnectionHealth,
  "books-posting": assessBooksPosting,
} as const;
type AgentName = keyof typeof AGENTS;

function main(argv: string[]): number {
  const [name, file] = argv;
  if (!name || !(name in AGENTS) || !file) {
    process.stderr.write(
      "usage: integration-agents-cli.ts <connection-health|books-posting> <snapshot.json>\n",
    );
    return 2;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    process.stderr.write("could not read the snapshot as JSON\n");
    return 2;
  }
  const result = AGENTS[name as AgentName](raw);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.inputStatus === "ok" ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
