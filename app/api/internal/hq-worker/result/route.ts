import { workerRoute } from "@/lib/living-map/hq-worker-http";
import { recordResult } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Records the verified candidate. The job then waits for a founder. */
export const POST = workerRoute(recordResult, 32768);
