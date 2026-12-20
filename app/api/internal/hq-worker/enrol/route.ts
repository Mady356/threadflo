import { pairingRoute } from "@/lib/living-map/hq-worker-http";
import { enrolDevice } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A Mac redeems a founder's one-time code for its device identity. */
export const POST = pairingRoute((db, _device, body) => enrolDevice(db, body));
