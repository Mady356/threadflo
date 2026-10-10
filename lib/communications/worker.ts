import { randomUUID } from "crypto";
import { commsDB, type CommsDB } from "./db";
import { processWebhookReceipts, sendDueOutbox } from "./delivery";
import { sweepProductionEvents } from "./production";

/**
 * One pass of Communications background work. Runs from the supervised
 * worker (scripts/communications-worker.ts) and opportunistically after
 * requests via `scheduleCommsWork()`. Safe to run concurrently.
 */

const PROCESS_WORKER = `web-${randomUUID().slice(0, 8)}`;
let lastSweep = 0;

export async function runCommsWorkerOnce(opts: { db?: CommsDB; workerId?: string; sweep?: boolean } = {}) {
  const db = opts.db ?? commsDB();
  const workerId = opts.workerId ?? PROCESS_WORKER;
  const received = await processWebhookReceipts(db, workerId);
  let swept = 0;
  if (opts.sweep ?? Date.now() - lastSweep > 30000) {
    lastSweep = Date.now();
    swept = await sweepProductionEvents(db);
  }
  // Inbound processing may have queued replies; send them in the same pass.
  const sent = await sendDueOutbox(db, workerId);
  return { received, swept, sent };
}

/** Runs a worker pass after the response, when inside a Next.js request. Never throws. */
export function scheduleCommsWork() {
  void import("next/server")
    .then(({ after }) => {
      try {
        after(() => runCommsWorkerOnce().catch((e) => console.error("[communications] worker pass", (e as Error).message)));
      } catch {
        // Outside a request (scripts/tests): the supervised worker picks it up.
      }
    })
    .catch(() => undefined);
}
