import { workerRoute } from "@/lib/living-map/hq-worker-http";
import { claimJob } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Long-poll: one open request per Mac instead of frequent polling.
export const maxDuration = 30;

export const POST = workerRoute(async (db, device, body, req) => {
  const deadline = Date.now() + 25_000;
  for (;;) {
    const job = await claimJob(db, device, body.repository, body.deliver, body.pictures, body.ship, body.parts, body.approved);
    // A Mac that waits on its own plan looks once and goes back to waiting.
    if (job || body.approved === true || req.signal.aborted || Date.now() + 2500 > deadline) return { job };
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
});
