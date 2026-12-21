import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { monitorOnce, queueDueReconciliation } from "../lib/server/order-operations";

import { configuredPilot } from "../lib/server/merchant-agent-pilot";

async function main() {
  if (!configuredPilot().orders) throw new Error("order-operations pilot is disabled.");
  if (!intelligenceLocalDB()) throw new Error("Use the isolated local Intelligence database.");
  const batches = Number(process.argv[2] ?? 1);
  if (!Number.isInteger(batches) || batches < 1 || batches > 20) throw new Error("Choose between 1 and 20 batches.");
  if (process.argv[3]) await queueDueReconciliation(Number(process.argv[3]));
  for (let i = 0; i < batches; i++) {
    const result = await monitorOnce();
    console.log(JSON.stringify(result));
    if (result.status === "idle") break;
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(closeIntelligenceDB);
