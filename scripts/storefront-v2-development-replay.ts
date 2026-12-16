/**
 * Development-only replay of a disclosed (non-independent) Storefront V2 corpus through the live engine.
 * Usage: node --import tsx scripts/storefront-v2-development-replay.ts --public DIR --tasks FILE --out DIR [--only ID]
 * It never reads an oracle; results are for engineering iteration and must not be reported as independent evidence.
 */
import fs from "node:fs"; import path from "node:path"; import http from "node:http";
import { runGeneralInvestigation } from "../lib/server/storefront-general-inspector";
const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
async function main() {
  const publicDir = path.resolve(arg("--public")!), tasks = JSON.parse(fs.readFileSync(arg("--tasks")!, "utf8")) as Array<{ id: string; shop: string; startPath: string; objectiveText: string; viewport: "desktop" | "mobile" }>;
  const out = path.resolve(arg("--out")!), only = arg("--only"); fs.mkdirSync(out, { recursive: true });
  const server = http.createServer((req, res) => {
    if (!["GET", "HEAD"].includes(req.method || "")) { res.writeHead(405); res.end(); return; }
    const name = decodeURIComponent(new URL(req.url || "/", "http://127.0.0.1").pathname), rel = name.endsWith("/") ? name + "index.html" : name + ".html";
    const file = path.resolve(publicDir, "." + rel);
    if (!file.startsWith(publicDir) || !fs.existsSync(file)) { res.writeHead(404, { "content-type": "text/html" }); res.end("<h1>Not found</h1>"); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(fs.readFileSync(file));
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r)); const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    for (const task of tasks.filter(t => !only || only.split(",").includes(t.id))) {
      const result = await runGeneralInvestigation({ target: { id: task.shop, name: task.shop, origin, startUrl: origin + task.startPath, allowedPathPrefixes: [task.startPath], kind: "controlled_test", approval: { id: "development-replay", expiresAt: "2099-01-01T00:00:00.000Z" }, robotsPolicy: "allowed" },
        mode: "directed", objectiveText: task.objectiveText, viewport: task.viewport, approach: "deterministic", budget: { maxPages: 8, maxInteractions: 40, maxRuntimeMs: 45000, maxModelCalls: 0, maxModelTokens: 0 } } as Parameters<typeof runGeneralInvestigation>[0]);
      fs.writeFileSync(path.join(out, `${task.id}.raw.json`), JSON.stringify(result, null, 2));
      console.log(`### ${task.id} ${task.objectiveText}\n-> ${result.evaluation.outcome} pages=${result.usage.pages} int=${result.usage.interactions} ${result.usage.elapsedMs}ms | ${result.evaluation.summary.slice(0, 700)}`);
    }
  } finally { server.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
