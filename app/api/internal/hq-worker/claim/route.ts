import { improveSoon, workerRoute } from "@/lib/living-map/hq-worker-http";
import { claimJob } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Long-poll: one open request per Mac instead of frequent polling. The rest is room for one model call after the answer.
export const maxDuration = 60;

export const POST = workerRoute(async (db, device, body, req) => {
  // A Mac that asks for work is also what starts HQ's own daily look (hq-improve.ts). The job it queues is handed out below.
  const reading = body.approved === true ? false : await improveSoon(db, req, device.id);
  const deadline = reading ? 0 : Date.now() + 25_000;
  for (;;) {
    const job = await claimJob(db, device, body.repository, body.deliver, body.pictures, body.ship, body.parts, body.approved);
    // A Mac that waits on its own plan looks once and goes back to waiting.
    if (job || body.approved === true || req.signal.aborted || Date.now() + 2500 > deadline) return { job };
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
});
