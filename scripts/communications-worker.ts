// Supervised Communications worker: webhook receipts in, outbox out, Production catch-up.
// Run beside the app (no Next request lifetime): npm run communications:worker
import { randomUUID } from "node:crypto";
import { closeProductionDB } from "../lib/server/production-workspace";
import { runCommsWorkerOnce } from "../lib/communications/worker";

let stopped = false;
process.on("SIGTERM", () => { stopped = true; });
process.on("SIGINT", () => { stopped = true; });

async function main() {
  const workerId = `worker-${randomUUID().slice(0, 8)}`;
  const interval = Number(process.env.THREADFLO_COMMS_POLL_MS || 1000);
  console.log(`[communications-worker] ${workerId} started`);
  while (!stopped) {
    try {
      const r = await runCommsWorkerOnce({ workerId });
      if (r.received || r.sent || r.swept) console.log(`[communications-worker] received ${r.received} · sent ${r.sent} · projected ${r.swept}`);
    } catch (e) {
      console.error("[communications-worker] pass failed:", (e as Error).message);
    }
    if (process.argv.includes("--once")) break;
    await new Promise((r) => setTimeout(r, interval));
  }
  await closeProductionDB();
}
void main();
