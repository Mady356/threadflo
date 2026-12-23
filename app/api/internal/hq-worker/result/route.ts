import { announce, announceShip, workerRoute } from "@/lib/living-map/hq-worker-http";
import { noticeFrom } from "@/lib/living-map/hq-notify";
import { recordResult } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Records the verified candidate, or afterwards what happened to its pull request. The job then waits for a founder. */
export const POST = workerRoute(async (db, device, body) => {
  const answer = await recordResult(db, device, body);
  // Founders are told after the Mac has its answer. Nothing about a notification can change or delay that answer.
  announce(db, noticeFrom("result", body, answer));
  announceShip(db, body, answer);
  return answer;
}, 32768);
