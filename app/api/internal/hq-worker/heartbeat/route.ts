import { workerRoute } from "@/lib/living-map/hq-worker-http";
import { heartbeat } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Renews the lease and returns any pending founder control. For a parked plan this Mac proposed, returns its state without a lease. */
export const POST = workerRoute(heartbeat);
