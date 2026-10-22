import { bridgeRoute } from "@/lib/bridge/routes";
import { createPairingCode } from "@/lib/bridge/service";

export const POST = bridgeRoute(async (ctx, body) => createPairingCode(ctx, { locationId: typeof body.locationId === "string" ? body.locationId : null, storeEntityId: typeof body.storeEntityId === "string" ? body.storeEntityId : null }));
