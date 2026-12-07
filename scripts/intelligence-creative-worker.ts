import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { authorizeCreativeWorker, creativePool } from "../lib/server/intelligence-creative";
import { workCreative } from "../lib/intelligence/creative/store";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";

async function main() {
  const pool = creativePool();
  if (process.argv.includes("--setup")) {
    for (const phase of [1,2]) await pool.query(await readFile(`intelligence/sql/creative-phase-${phase}.sql`, "utf8"));
    console.log("Creative schema is ready in the isolated Intelligence store.");
    return;
  }
  let stop = false;
  process.once("SIGINT", () => { stop = true; });
  process.once("SIGTERM", () => { stop = true; });
  do {
    const task = await workCreative(pool, authorizeCreativeWorker);
    if (!task && !stop && !process.argv.includes("--once")) await sleep(1000);
  } while (!stop && !process.argv.includes("--once"));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(closeIntelligenceDB);
