import { announce, announceStart, workerRoute } from "@/lib/living-map/hq-worker-http";
import { noticeFrom } from "@/lib/living-map/hq-notify";
import { report } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A state transition, an event batch, or both. */
export const POST = workerRoute(async (db, device, body) => {
  const answer = await report(db, device, body);
  // Founders are told after the Mac has its answer. Nothing about a notification can change or delay that answer.
  announce(db, noticeFrom("report", body, answer));
  announceStart(db, body, answer);
  return answer;
}, 262144);
