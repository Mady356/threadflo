import { workerRoute } from "@/lib/living-map/hq-worker-http";
import { report } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A state transition, an event batch, or both. */
export const POST = workerRoute(report, 262144);
