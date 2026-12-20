import { pairingRoute } from "@/lib/living-map/hq-worker-http";
import { exchangeDeviceSecret } from "@/lib/living-map/hq-worker";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Exchange the device secret (kept in the macOS keychain) for a 15-minute access token. */
export const POST = pairingRoute((db, _device, body) => exchangeDeviceSecret(db, body));
